import { TICK_RATE, isWeapon } from './config';
import type { EnemyView, Frame, UnitView } from './frame';
import { closedGates, type GateName } from './observe';
import { nameOf, type Roster } from './roster';
import type { Fate } from './summary';
import type { Side } from './trial';

/**
 * Where two runs disagree, to the tick and with nothing left out. Bookmarks (trial.ts) keep only what lasts;
 * this keeps everything. Both read what each run recorded while deciding, and match by role.
 */

/** The last tick that both runs simulated. After it there is only one run, and nothing to compare. */
export const commonEnd = (a: Side, b: Side): number => Math.min(a.end, b.end);

/* ---------- values that hold from one change to the next ---------- */

export type Track = [tick: number, value: string | null][];

/** A stretch of ticks during which two tracks hold different values. */
export interface Split {
  from: number;
  /** First tick on which they agree again, or null if they still differ at the end of what was compared. */
  to: number | null;
  /** The values on the first tick. */
  a: string | null;
  b: string | null;
  /** Every tick on which the disagreement began, took another form, or ended. */
  stops: number[];
}

/** Every stretch of disagreement before tick `until`. Several changes on one tick count as one, the last. */
export function splits(a: Track, b: Track, until: number): Split[] {
  const out: Split[] = [];
  let [i, j] = [0, 0];
  let va: string | null = null;
  let vb: string | null = null;
  let open: Split | null = null;
  for (;;) {
    const t = Math.min(a[i]?.[0] ?? Infinity, b[j]?.[0] ?? Infinity);
    if (t >= until) return out;
    const was: [string | null, string | null] = [va, vb];
    for (; a[i]?.[0] === t; i++) va = a[i]![1];
    for (; b[j]?.[0] === t; j++) vb = b[j]![1];
    if (va === vb) {
      if (open) {
        open.to = t;
        open.stops.push(t);
      }
      open = null;
    } else if (!open) out.push((open = { from: t, to: null, a: va, b: vb, stops: [t] }));
    else if (va !== was[0] || vb !== was[1]) open.stops.push(t);
  }
}

/** A machine's false conditions, in the words of `waiting.together`: "charged+path", or "none" on a tick it fires. */
const waitingOn = (g: Parameters<typeof closedGates>[0]): string => closedGates(g).join('+') || 'none';

/** Who slowed something, as keys: "start-3", or "start-3+start-5" where equal fields overlap. null = nobody. */
const wells = (side: Side, sources: readonly number[]): string | null => sources.map((id) => side.roster.key(id)).join('+') || null;
/** "is slowed by Drag Well 3". */
export const slowedBy = (roster: Roster, keys: string | null): string =>
  keys ? `is slowed by ${keys.split('+').map((k) => nameOf(roster, k)).join(' and ')}` : 'is not slowed';

export function tracks(side: Side, type: 'target' | 'focus' | 'gate' | 'drag'): Map<string, Track> {
  const out = new Map<string, Track>();
  for (const e of side.events) {
    if (e.type !== type) continue;
    const key = side.roster.key(e.type === 'focus' ? e.enemy : e.type === 'drag' ? (e.unit ?? e.enemy)! : e.unit);
    const list = out.get(key) ?? [];
    out.set(key, list);
    list.push([e.tick, e.type === 'gate' ? waitingOn(e) : e.type === 'drag' ? wells(side, e.sources) : side.roster.key(e.to)]);
  }
  return out;
}

export interface Shot {
  tick: number;
  target: string;
  /** What it met, in order: "body enemy-3", "shield enemy-4". Empty = a miss. null = still flying at the end. */
  result: string[] | null;
  landed: number;
}

export function shotsOf(side: Side): Map<string, Shot[]> {
  const guns = new Map<string, Shot[]>();
  const byLabel = new Map<string, Shot>();
  for (const e of side.events) {
    if (e.type === 'shot') {
      const shot: Shot = { tick: e.tick, target: side.roster.key(e.target), result: null, landed: e.tick };
      byLabel.set(e.shot, shot);
      const key = side.roster.key(e.source);
      if (!guns.has(key)) guns.set(key, []);
      guns.get(key)!.push(shot);
    } else if (e.type === 'impact' || e.type === 'wall' || e.type === 'spent') {
      const shot = byLabel.get(e.shot)!;
      shot.result ??= [];
      shot.landed = e.tick;
      if (e.type === 'impact') shot.result.push(`${e.part} ${side.roster.key(e.enemy)}`);
    }
  }
  return guns;
}

export const goneAt = (side: Side, key: string): number => side.fates.find((f) => side.roster.key(f.enemy) === key)?.tick ?? Infinity;

/* ---------- every disagreement, to the tick ---------- */

export type DivergenceKind = 'target' | 'gate' | 'focus' | 'drag' | 'shot' | 'impact' | 'fate';

export interface Divergence {
  kind: DivergenceKind;
  /** The first tick on which the runs disagree about this. */
  tick: number;
  /** Ticks until they agree again. null = not before the shorter run ends, or something that cannot be undone. */
  lasted: number | null;
  subject: string;
  /** An entity key, a set of false conditions, a result; null for nothing. */
  original: string | null;
  ghost: string | null;
  /** Every tick on which this disagreement began, took another form, or ended. */
  stops: number[];
}

/** In order of time. Timing noise is included, so a lively battle can have thousands. */
export function divergences(a: Side, b: Side): Divergence[] {
  const last = commonEnd(a, b);
  const out: Divergence[] = [];
  for (const kind of ['target', 'gate', 'focus', 'drag'] as const) {
    const [ta, tb] = [tracks(a, kind), tracks(b, kind)];
    for (const subject of new Set([...ta.keys(), ...tb.keys()])) {
      // Only enemies have an end; for a machine goneAt is never.
      const until = kind === 'focus' || kind === 'drag' ? Math.min(last + 1, goneAt(a, subject), goneAt(b, subject)) : last + 1;
      for (const s of splits(ta.get(subject) ?? [], tb.get(subject) ?? [], until)) {
        out.push({ kind, tick: s.from, lasted: s.to === null ? null : s.to - s.from, subject, original: s.a, ghost: s.b, stops: s.stops });
      }
    }
  }

  const [sa, sb] = [shotsOf(a), shotsOf(b)];
  for (const subject of new Set([...sa.keys(), ...sb.keys()])) {
    const [la, lb] = [sa.get(subject) ?? [], sb.get(subject) ?? []];
    for (let i = 0; i < Math.max(la.length, lb.length); i++) {
      const [x, y] = [la[i], lb[i]];
      const tick = Math.min(x?.tick ?? Infinity, y?.tick ?? Infinity);
      if (tick > last) break;
      const say = (s: Shot | undefined): string | null => (s && s.tick <= last ? `${i + 1}@${s.tick} ${s.target}` : null);
      if (say(x) !== say(y)) {
        out.push({ kind: 'shot', tick, lasted: null, subject, original: say(x), ghost: say(y), stops: [tick] });
        break; // past this point the numbering no longer pairs like with like
      }
      const met = (s: Shot): string | null => (s.result && s.landed <= last ? `${i + 1}@${s.landed} ${s.result.join(', ')}` : null);
      const [mx, my] = [met(x!), met(y!)];
      if (mx === my) continue;
      const at = Math.min(mx ? x!.landed : Infinity, my ? y!.landed : Infinity);
      out.push({ kind: 'impact', tick: at, lasted: null, subject, original: mx, ghost: my, stops: [at] });
    }
  }

  const others = new Map(b.fates.map((f) => [b.roster.key(f.enemy), f]));
  for (const f of a.fates) {
    const subject = a.roster.key(f.enemy);
    const g = others.get(subject);
    if (!g) continue;
    const say = (side: Side, x: Fate): string | null => (x.tick !== null && x.tick <= last ? `${x.fate}@${x.tick}${x.by === null ? '' : ` ${side.roster.key(x.by)}`}` : null);
    const [original, ghost] = [say(a, f), say(b, g)];
    if (original === ghost) continue;
    const tick = Math.min(original ? f.tick! : Infinity, ghost ? g.tick! : Infinity);
    out.push({ kind: 'fate', tick, lasted: null, subject, original, ghost, stops: [tick] });
  }
  return out.sort((x, y) => x.tick - y.tick);
}

/** The first of each kind, which is where to start looking. */
export const firstOfEach = (all: readonly Divergence[]): Divergence[] => all.filter((d, i) => all.findIndex((x) => x.kind === d.kind) === i);

const WAITING: Record<GateName, string> = { deployed: 'offline', charged: 'charging', target: 'no target', path: 'blocked', aligned: 'turning' };
/** "charging, blocked", or "fires". */
export const waitingWords = (closed: string | null): string =>
  closed === null ? 'idle' : closed === 'none' ? 'fires' : closed.split('+').map((k) => WAITING[k as GateName]).join(', ');

const sentence = (s: string): string => s[0]!.toUpperCase() + s.slice(1);

/** One divergence in a sentence. Ticks rather than seconds, because a single tick can be the whole story. */
export function describeDivergence(d: Omit<Divergence, 'stops'>, a: Side, b: Side): string {
  const tell = (side: Side, v: string | null): string => {
    const name = (key: string): string => nameOf(side.roster, key);
    const [head, ...rest] = (v ?? '').split(' ') as [string, ...string[]];
    const [what, tick] = head.split('@') as [string, string | undefined];
    switch (d.kind) {
      case 'target': return v ? `aims at ${name(v)}` : 'has no target';
      case 'gate': return v === 'none' ? 'fires' : `is waiting (${waitingWords(v)})`;
      case 'focus': return v ? `turns its plate toward ${name(v)}` : 'is unprovoked';
      case 'drag': return slowedBy(side.roster, v);
      case 'shot': return v ? `fires shot ${what} at tick ${tick} on ${name(rest[0]!)}` : 'has not fired that shot';
      case 'impact': {
        if (!v) return 'has that round still in flight';
        const met = rest.join(' ').split(', ').filter(Boolean).map((r) => landedOn(side.roster, r)).join(', then ');
        return met ? `lands shot ${what} at tick ${tick} on ${met}` : `misses with shot ${what} at tick ${tick}`;
      }
      case 'fate': return !v ? 'is still standing' : what === 'killed' ? `is stopped at tick ${tick} by ${name(rest[0]!)}` : `gets through at tick ${tick}`;
    }
  };
  const side = a.roster.kinds.has(d.subject) ? a : b;
  return `${sentence(nameOf(side.roster, d.subject))} ${tell(a, d.original)} in the original and ${tell(b, d.ghost)} in the ghost.`;
}

/** "the plate of carrier no. 1", from a shot's recorded result. */
export function landedOn(roster: Roster, result: string): string {
  const [part, key] = result.split(' ') as [string, string];
  return `the ${part === 'shield' ? 'plate' : 'body'} of ${nameOf(roster, key)}`;
}

/* ---------- one tick, side by side ---------- */

export interface Difference {
  subject: string;
  what: 'present' | 'cell' | 'state' | 'target' | 'charge' | 'barrel' | 'position' | 'health' | 'focus' | 'plate' | 'drag';
  original: string;
  ghost: string;
}

/** Everything that differs between two pictures of the same tick. Compares recorded values for equality, without a tolerance. */
export function differencesAt(a: Side, b: Side, tick: number): Difference[] {
  if (tick > commonEnd(a, b)) return [];
  const [fa, fb] = [a.frames[tick], b.frames[tick]];
  if (!fa || !fb) throw new Error('Frames were not kept for this trial.');
  const out: Difference[] = [];
  for (const subject of new Set([...a.roster.all(), ...b.roster.all()])) {
    const note = (what: Difference['what'], x: string, y: string): void => void (x !== y && out.push({ subject, what, original: x, ghost: y }));
    const number = (what: Difference['what'], x: number, y: number, unit: string): void => void (x !== y && note(what, ...apart(x, y, unit)));
    const find = <T extends { id: number }>(list: (f: Frame) => T[]): [T | undefined, T | undefined] =>
      [list(fa).find((x) => x.id === a.roster.id(subject)), list(fb).find((x) => x.id === b.roster.id(subject))];
    const named = (side: Side, id: number | null, none: string): string => (id === null ? none : nameOf(side.roster, side.roster.key(id)));

    const drag = (side: Side, x: UnitView | EnemyView): string => {
      const keys = wells(side, x.motion.sources);
      return keys ? keys.split('+').map((k) => nameOf(side.roster, k)).join(', ') : 'none';
    };

    const [u, v] = find<UnitView>((f) => f.units);
    const [e, g] = find<EnemyView>((f) => f.enemies);
    if (u && v) {
      note('cell', `${u.c}, ${u.r}`, `${v.c}, ${v.r}`);
      note('drag', drag(a, u), drag(b, v));
      if (!isWeapon(u.kind)) continue;
      note('state', waitingWords(waitingOn(u.gate)), waitingWords(waitingOn(v.gate)));
      note('target', named(a, u.gate.target, 'none'), named(b, v.gate.target, 'none'));
      const ticks = (x: UnitView): string => `${Math.round(x.charge * x.chargeSeconds * TICK_RATE)} of ${Math.round(x.chargeSeconds * TICK_RATE)}`;
      note('charge', ticks(u), ticks(v));
      number('barrel', degrees(u.barrel), degrees(v.barrel), '°');
    } else if (e && g) {
      number('health', e.health, g.health, '');
      note('focus', named(a, e.focus, 'none'), named(b, g.focus, 'none'));
      note('drag', drag(a, e), drag(b, g));
      if (e.kind === 'carrier') number('plate', degrees(e.shield), degrees(g.shield), '°');
      if (e.x !== g.x || e.y !== g.y) {
        const [[x0, x1], [y0, y1]] = [apart(e.x, g.x, ''), apart(e.y, g.y, '')];
        note('position', `${x0}, ${y0}`, `${x1}, ${y1}`);
      }
    } else {
      const here = (x: UnitView | EnemyView | undefined): string => (x ? 'on the field' : 'not there');
      note('present', here(u ?? e), here(v ?? g));
    }
  }
  return out;
}

const degrees = (angle: number): number => ((angle * 180) / Math.PI + 360) % 360;
/** Two different numbers, with as many decimals as it takes to see that they differ. */
function apart(x: number, y: number, unit: string): [string, string] {
  let digits = 1;
  while (x !== y && digits < 15 && x.toFixed(digits) === y.toFixed(digits)) digits++;
  const say = (v: number): string => `${Number.isInteger(x) && Number.isInteger(y) ? v : v.toFixed(digits)}${unit}`;
  return [say(x), say(y)];
}

/* ---------- totals over the same stretch of time ---------- */

export interface Totals {
  arrived: number;
  kills: number;
  leaks: number;
  standing: number;
  shots: number;
  damage: number;
  lanceDamage: number;
}

/** What one run had added up to by the end of a tick. */
export function totalsThrough(side: Side, tick: number): Totals {
  const t: Totals = { arrived: 0, kills: 0, leaks: 0, standing: 0, shots: 0, damage: 0, lanceDamage: 0 };
  for (const e of side.events) {
    if (e.tick > tick) break;
    if (e.type === 'spawn') t.arrived++;
    else if (e.type === 'kill') t.kills++;
    else if (e.type === 'leak') t.leaks++;
    else if (e.type === 'shot') t.shots++;
    else if (e.type === 'impact') {
      t.damage += e.damage;
      if (e.weapon === 'lance') t.lanceDamage += e.damage;
    }
  }
  t.standing = t.arrived - t.kills - t.leaks;
  return t;
}
