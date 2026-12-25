import type { Evaluation, Probe, Selection, SimEvent, World } from './world';

/** Flight recorder: a bounded list of what happened, and the evidence behind decisions for watched machines. */

export const MAX_EVENTS = 20_000;
/** Candidate evaluations kept, over all watched machines. One gun weighing ten enemies costs ten rows a tick. */
export const MAX_ROWS = 40_000;
export const MAX_PAGE = 2_000;
const DEFAULT_PAGE = 500;

/** `seq` numbers events across the whole run, so order within a tick survives filtering. */
export type Recorded = SimEvent & { seq: number };

/** Every choice and every gate reading one machine made during one tick, in order. */
export interface Decision {
  tick: number;
  unit: number;
  selections: Selection[];
  evaluations: Evaluation[];
}

export type Detail =
  | { status: 'recorded'; decision: Decision }
  | { status: 'unavailable'; why: 'not-watched' | 'discarded' };

export interface EventQuery {
  fromTick?: number;
  toTick?: number;
  types?: string[];
  /** Matches an event that mentions any of these machines, enemies or projectiles in any role. */
  entityIds?: number[];
  /** Matches one shot from trigger to result, for example ["3#1"]. */
  shots?: string[];
  /** Continue after this event; pass the previous page's nextSeq. */
  afterSeq?: number;
  limit?: number;
}

export interface EventPage {
  events: Recorded[];
  matched: number;
  /** True when more events matched than were returned. */
  truncated: boolean;
  nextSeq: number | null;
  available: { fromTick: number; toTick: number; discarded: number };
  /** Part of the requested range that has already been discarded, if any. */
  missing: { fromTick: number; toTick: number } | null;
}

export class Recorder implements Probe {
  private events: Recorded[] = [];
  private seq = 0;
  private tick = -1;
  private seen = 0;
  private from = 0;
  private readonly detail = new Map<number, Map<number, Decision>>();
  private pending = new Map<number, Decision>();
  private rows = 0;
  private discardedThrough = -1;
  /** Which machines pay for candidate detail. */
  watch: 'all' | number | null;
  private readonly maxEvents: number;
  private readonly maxRows: number;

  constructor(watch: 'all' | number | null = null, maxEvents = MAX_EVENTS, maxRows = MAX_ROWS) {
    this.watch = watch;
    this.maxEvents = maxEvents;
    this.maxRows = maxRows;
  }

  /* ---------- probe: called by the rules while they decide ---------- */

  wants(unit: number): boolean {
    return this.watch === 'all' || this.watch === unit;
  }
  selection(unit: number, s: Selection): void {
    this.open(unit).selections.push(s);
  }
  evaluation(unit: number, e: Evaluation): void {
    this.open(unit).evaluations.push(e);
  }
  private open(unit: number): Decision {
    let d = this.pending.get(unit);
    if (!d) this.pending.set(unit, (d = { tick: 0, unit, selections: [], evaluations: [] }));
    return d;
  }

  /* ---------- called after each tick, and again after each order ---------- */

  observe(w: World): void {
    const seen = w.tick === this.tick ? this.seen : 0;
    this.tick = w.tick;
    this.seen = w.events.length;
    for (let i = seen; i < w.events.length; i++) this.events.push({ seq: ++this.seq, ...w.events[i]! });
    if (this.events.length > this.maxEvents * 1.25) this.trim();
    if (!this.pending.size) return;
    for (const d of this.pending.values()) {
      d.tick = w.tick;
      this.rows += size(d);
    }
    this.detail.set(w.tick, this.pending);
    this.pending = new Map();
    for (const [tick, held] of this.detail) {
      if (this.rows <= this.maxRows) break;
      for (const d of held.values()) this.rows -= size(d);
      this.detail.delete(tick);
      this.discardedThrough = tick;
    }
  }

  /** Drops whole ticks, so a tick that is still listed is listed completely. */
  private trim(): void {
    let cut = this.events.length - this.maxEvents;
    while (cut < this.events.length && this.events[cut]!.tick === this.events[cut - 1]!.tick) cut++;
    this.from = this.events[cut - 1]!.tick + 1;
    this.events = this.events.slice(cut);
  }

  /* ---------- reading ---------- */

  decision(unit: number, tick: number): Detail {
    const decision = this.detail.get(tick)?.get(unit);
    if (decision) return { status: 'recorded', decision };
    return { status: 'unavailable', why: tick <= this.discardedThrough ? 'discarded' : 'not-watched' };
  }

  query(input: EventQuery = {}): EventPage {
    const q = checkQuery(input);
    const [from, to] = [q.fromTick ?? 0, q.toTick ?? Infinity];
    const matches = this.matching(q);
    const limit = Math.min(MAX_PAGE, q.limit ?? DEFAULT_PAGE);
    const events = matches.slice(0, limit);
    const truncated = matches.length > events.length;
    return {
      events, matched: matches.length, truncated, nextSeq: truncated ? events.at(-1)!.seq : null,
      available: { fromTick: this.from, toTick: Math.max(0, this.tick), discarded: this.seq - this.events.length },
      missing: from < this.from ? { fromTick: from, toTick: Math.min(this.from - 1, to) } : null,
    };
  }

  matching(q: EventQuery): Recorded[] {
    const { fromTick = 0, toTick = Infinity, afterSeq = 0 } = q;
    const types = q.types && new Set(q.types);
    const ids = q.entityIds && new Set(q.entityIds);
    const shots = q.shots && new Set(q.shots);
    return this.events.filter((e) => e.seq > afterSeq && e.tick >= fromTick && e.tick <= toTick && (!types || types.has(e.type))
      && (!ids || mentions(e, ids)) && (!shots || ('shot' in e && shots.has(e.shot))));
  }

  /** The newest event of a kind about one entity, at or before a tick. Machines and enemies share one id space. */
  latest(type: SimEvent['type'], entity: number, tick: number): Recorded | null {
    return this.matching({ toTick: tick, types: [type], entityIds: [entity] }).at(-1) ?? null;
  }
}

const size = (d: Decision): number => d.selections.reduce((n, s) => n + s.candidates.length, 1);

const ROLES = ['unit', 'source', 'enemy', 'target', 'from', 'to', 'blocker', 'projectile'] as const;
function mentions(e: SimEvent, ids: ReadonlySet<number>): boolean {
  const o = e as unknown as Record<string, unknown>;
  return ROLES.some((k) => typeof o[k] === 'number' && ids.has(o[k])) || (e.type === 'drag' && [...e.sources, ...e.was].some((id) => ids.has(id)));
}

/** Queries arrive from consoles and command lines, so a mistake should say what it was. */
export function checkQuery(input: unknown): EventQuery {
  if (typeof input !== 'object' || input === null || Array.isArray(input)) throw new Error('An event query must be an object.');
  const known = { fromTick: 'int', toTick: 'int', afterSeq: 'int', limit: 'int', types: 'string', shots: 'string', entityIds: 'number' } as const;
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(input)) {
    if (v === undefined || v === null) continue;
    const want = known[k as keyof typeof known];
    if (!want) throw new Error(`Unknown event filter "${k}". Known filters: ${Object.keys(known).join(', ')}.`);
    const good = want === 'int' ? Number.isInteger(v) && (v as number) >= (k === 'limit' ? 1 : 0)
      : Array.isArray(v) && v.length <= 200 && v.every((x) => typeof x === want);
    if (!good) throw new Error(`Event filter "${k}" must be ${want === 'int' ? 'a whole number' : `a list of ${want}s`}.`);
    out[k] = v;
  }
  return out as EventQuery;
}
