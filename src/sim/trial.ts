import { buildSetup, type RunConfig } from '../scenarios';
import { CONFIG_HASH, SIM_VERSION, TICK_RATE, type BuildKind, type EnemyKind } from './config';
import { capture, worldDigest, type Frame } from './frame';
import { placementProblem } from './grid';
import { makeRecipe, type Recipe } from './recipe';
import { Recorder, type Recorded } from './recorder';
import { Tally, type Fate, type RunSummary } from './summary';
import { createWorld, issue, step, type LayoutItem, type Order, type World } from './world';

/**
 * Ghost Trials: play a recipe twice from tick 0, the second time with one machine starting somewhere else or
 * facing another way. Both plays use the ordinary simulation, encounter and seed. Nothing here resumes from
 * a Frame; a Frame is a picture, not a state.
 */

/** Item numbers count from 1 and equal the ids those machines get. */
export type Change = { item: number; to: { c: number; r: number } | { facing: number } };

/** Disagreements shorter than this are timing noise, not a divergence. A quarter of a second. */
export const SLACK = TICK_RATE / 4;
/** Two minutes of frames for two runs is about 80 MB, which a tablet can hold. */
export const HORIZON = 120 * TICK_RATE;

export function applyChange(layout: readonly LayoutItem[], change: Change): LayoutItem[] {
  return layout.map((i, k) => (k + 1 === change.item ? { ...i, ...change.to } : { ...i }));
}

/** The placement and budget rules of the game, plus: it must be one change, and a real one. */
export function changeProblem(run: RunConfig, layout: readonly LayoutItem[], change: Change): string | null {
  const item = layout[change.item - 1];
  if (!item) return `There is no machine ${change.item} in the starting layout`;
  if ('facing' in change.to) {
    if (item.kind === 'barricade') return 'A barricade has no facing';
    if (!Number.isInteger(change.to.facing) || change.to.facing < 0 || change.to.facing > 7) return 'Facing runs from 0 to 7';
    if (change.to.facing === item.facing) return 'That is how it already faces';
  } else {
    const { c, r } = change.to;
    if (c === item.c && r === item.r) return 'That is where it already stands';
    const occupants = layout.map((i, k) => ({ id: k + 1, kind: i.kind, c: i.c, r: i.r }));
    const problem = placementProblem({ c, r, occupants, moving: change.item });
    if (problem) return problem;
  }
  try {
    createWorld(buildSetup(run, applyChange(layout, change)));
  } catch (error) {
    return error instanceof Error ? error.message : 'That layout is not allowed';
  }
  return null;
}

/* ---------- who is who ---------- */

/**
 * Ids come from one counter that projectiles also use, so an extra shot renumbers every later enemy. Runs are
 * therefore matched by role: the machine's place in the layout or order list, the enemy's place in the march.
 */
export class Roster {
  private readonly keys = new Map<number, string>();
  private readonly ids = new Map<string, number>();
  readonly kinds = new Map<string, BuildKind | EnemyKind>();
  add(key: string, id: number, kind: BuildKind | EnemyKind): void {
    this.keys.set(id, key);
    this.ids.set(key, id);
    this.kinds.set(key, kind);
  }
  key(id: number): string;
  key(id: number | null): string | null;
  key(id: number | null): string | null {
    return id === null ? null : this.keys.get(id) ?? `unknown-${id}`;
  }
  id(key: string | null): number | null {
    return key === null ? null : this.ids.get(key) ?? null;
  }
  all(): string[] {
    return [...this.ids.keys()];
  }
}

const KIND_NAMES: Record<BuildKind | EnemyKind, string> = { rattler: 'Rattler', lance: 'Lance', barricade: 'Barricade', carrier: 'carrier', runner: 'runner' };

/** "Lance 3", "Rattler placed by order 1", "carrier no. 7". */
export function nameOf(roster: Roster, key: string | null): string {
  if (key === null) return 'nothing';
  const [role, n] = key.split('-') as [string, string];
  const kind = KIND_NAMES[roster.kinds.get(key)!] ?? 'something';
  return role === 'start' ? `${kind} ${n}` : role === 'order' ? `${kind} placed by order ${n}` : `${kind} no. ${n}`;
}

/* ---------- playing one side ---------- */

export interface Refusal {
  order: number;
  tick: number;
  problem: string;
}

export interface Side {
  recipe: Recipe;
  roster: Roster;
  /** Every tick from 0 to `end`, or empty when only the facts were wanted. */
  frames: Frame[];
  events: Recorded[];
  fates: Fate[];
  summary: RunSummary;
  end: number;
  refused: Refusal[];
  /** Digest at the tick the original recipe was taken, for checking against its recording. */
  digestAt: string | null;
}

export interface TrialOptions {
  build: string;
  horizon?: number;
  frames?: boolean;
}

/** Plays one side, pausing now and then so that a page can stay responsive. Yields the tick reached. */
function* play(base: Recipe, layout: LayoutItem[], original: Roster | null, opts: TrialOptions): Generator<number, Side> {
  const world = createWorld(buildSetup(base, layout));
  const roster = new Roster();
  world.units.forEach((u) => roster.add(`start-${u.id}`, u.id, u.kind));
  const recorder = new Recorder(null, Infinity);
  const tally = new Tally();
  const frames: Frame[] = [];
  const refused: Refusal[] = [];
  const horizon = opts.horizon ?? HORIZON;
  let next = 0;
  let digestAt: string | null = null;

  const settle = (): void => {
    for (const e of world.events) if (e.type === 'spawn') roster.add(`enemy-${e.index + 1}`, e.enemy, e.kind);
    for (; next < base.orders.length && base.orders[next]!.tick === world.tick; next++) {
      const problem = obey(world, base.orders[next]!, next + 1, roster, original);
      if (problem) refused.push({ order: next + 1, tick: world.tick, problem });
    }
    if (world.tick === base.tick) digestAt = worldDigest(world);
    recorder.observe(world);
    tally.observe(world);
    if (opts.frames !== false) frames.push(capture(world));
  };
  settle();
  while (world.outcome === 'running' && world.tick < horizon) {
    step(world);
    settle();
    if (world.tick % 64 === 0) yield world.tick;
  }
  return {
    recipe: makeRecipe(base, layout, world, opts.build), roster, frames, events: recorder.matching({}), fates: tally.fates,
    summary: tally.summary(world), end: world.tick, refused, digestAt,
  };
}

/** Reissues an order to the machine that has the same role here. */
function obey(world: World, order: Order & { tick: number }, n: number, roster: Roster, original: Roster | null): string | null {
  if (order.type === 'move') {
    const id = original ? roster.id(original.key(order.id)) : order.id;
    return id === null ? 'The machine it moves was never built' : issue(world, { type: 'move', id, c: order.c, r: order.r });
  }
  const { kind, c, r, facing } = order;
  const problem = issue(world, { type: 'place', kind, c, r, facing });
  if (!problem) roster.add(`order-${n}`, world.units.at(-1)!.id, kind);
  return problem;
}

/* ---------- comparing ---------- */

export type BookmarkKind = 'target' | 'focus' | 'shot' | 'impact' | 'fate';

export interface Moment {
  tick: number | null;
  /** What was so on this side: an entity key, a result, or null for nothing. */
  value: string | null;
  text: string;
}

/** The first lasting disagreement of one kind. It says that the runs differ here, not that this decided them. */
export interface Bookmark {
  kind: BookmarkKind;
  /** The earlier of the two sides' ticks: where to look first. */
  tick: number;
  subject: string;
  ids: { original: number | null; ghost: number | null };
  original: Moment;
  ghost: Moment;
  text: string;
}

export interface FateChange {
  enemy: string;
  kind: EnemyKind;
  original: { fate: Fate['fate']; tick: number | null; by: string | null };
  ghost: { fate: Fate['fate']; tick: number | null; by: string | null };
}

export interface Comparison {
  format: 'courtyard-comparison';
  version: 1;
  build: string;
  simulation: number;
  config: string;
  /** False when the original was recorded under other rules or tuning. Then neither side reproduces it. */
  compatible: boolean;
  problems: string[];
  /** Did the original, replayed here, match the state its recipe recorded? null = the recipe recorded none, or not reached. */
  reproduced: boolean | null;
  change: { item: number; machine: BuildKind; from: LayoutItem; to: LayoutItem; text: string };
  /** Both sides stop here if the assault has not ended by itself. */
  horizon: number;
  /** After this tick the recipe holds no more orders; both sides play on without any. */
  recordedTick: number;
  original: { recipe: Recipe; summary: RunSummary };
  ghost: { recipe: Recipe; summary: RunSummary; refusedOrders: Refusal[] };
  bookmarks: Bookmark[];
  fates: FateChange[];
  /** Which id each role had on each side. */
  correspondence: { key: string; kind: BuildKind | EnemyKind; original: number | null; ghost: number | null }[];
}

export interface Trial {
  comparison: Comparison;
  original: Side;
  ghost: Side;
}

/** Reasons a recipe cannot be reproduced by this build at all, however faithfully it is replayed. */
export function incompatibilities(r: Pick<Recipe, 'version' | 'config'>): string[] {
  const out: string[] = [];
  if (r.version !== SIM_VERSION) out.push(`Recorded under simulation version ${r.version}; this build runs version ${SIM_VERSION}.`);
  if (r.config !== CONFIG_HASH) out.push(`Recorded under tuning ${r.config || 'unknown'}; this build uses ${CONFIG_HASH}.`);
  return out;
}

export function* runTrial(base: Recipe, change: Change, opts: TrialOptions): Generator<{ side: 'original' | 'ghost'; tick: number }, Trial> {
  const problem = changeProblem(base, base.layout, change);
  if (problem) throw new Error(problem);
  const drive = function* (side: 'original' | 'ghost', g: Generator<number, Side>): Generator<{ side: 'original' | 'ghost'; tick: number }, Side> {
    for (;;) {
      const r = g.next();
      if (r.done) return r.value;
      yield { side, tick: r.value };
    }
  };
  const original = yield* drive('original', play(base, base.layout, null, opts));
  const ghost = yield* drive('ghost', play(base, applyChange(base.layout, change), original.roster, opts));
  return { comparison: compare(base, change, original, ghost, opts), original, ghost };
}

/** For callers with nothing to keep responsive. */
export function runTrialNow(base: Recipe, change: Change, opts: TrialOptions): Trial {
  const g = runTrial(base, change, opts);
  for (;;) {
    const r = g.next();
    if (r.done) return r.value;
  }
}

export function compare(base: Recipe, change: Change, a: Side, b: Side, opts: TrialOptions): Comparison {
  const problems = incompatibilities(base);
  const compatible = !problems.length;
  const reproduced = !compatible || !base.digest || a.digestAt === null ? null : a.digestAt === base.digest;
  if (reproduced === false) problems.push('The original, replayed here, ends in a different state from its recording. It may come from another browser engine.');
  if (a.refused.length) problems.push(`${a.refused.length} of the original's own orders could not be repeated here.`);
  const [from, to] = [base.layout[change.item - 1]!, applyChange(base.layout, change)[change.item - 1]!];
  const keys = [...new Set([...a.roster.all(), ...b.roster.all()])];
  return {
    format: 'courtyard-comparison', version: 1, build: opts.build, simulation: SIM_VERSION, config: CONFIG_HASH,
    compatible, problems, reproduced,
    change: { item: change.item, machine: from.kind, from: { ...from }, to: { ...to }, text: describeChange(change, from) },
    horizon: opts.horizon ?? HORIZON, recordedTick: base.tick,
    original: { recipe: a.recipe, summary: a.summary },
    ghost: { recipe: b.recipe, summary: b.summary, refusedOrders: b.refused },
    bookmarks: findBookmarks(a, b), fates: changedFates(a, b),
    correspondence: keys.map((key) => ({ key, kind: (a.roster.kinds.get(key) ?? b.roster.kinds.get(key))!, original: a.roster.id(key), ghost: b.roster.id(key) })),
  };
}

const COMPASS = ['east', 'southeast', 'south', 'southwest', 'west', 'northwest', 'north', 'northeast'];
export function describeChange(change: Change, from: LayoutItem): string {
  const name = `${KIND_NAMES[from.kind]} ${change.item}`;
  return 'facing' in change.to
    ? `${name} starts facing ${COMPASS[change.to.facing]} instead of ${COMPASS[from.facing]}`
    : `${name} starts at column ${change.to.c}, row ${change.to.r} instead of column ${from.c}, row ${from.r}`;
}

const at = (tick: number | null): string => (tick === null ? 'never' : `${(tick / TICK_RATE).toFixed(2)} s`);

/** A value that holds from one change to the next. */
type Track = [tick: number, value: string | null][];

function tracks(side: Side, type: 'target' | 'focus'): Map<string, Track> {
  const out = new Map<string, Track>();
  for (const e of side.events) {
    if (e.type !== type) continue;
    const key = side.roster.key(e.type === 'target' ? e.unit : e.enemy);
    const list = out.get(key) ?? [];
    out.set(key, list);
    list.push([e.tick, side.roster.key(e.to)]);
  }
  return out;
}

/** First stretch of at least SLACK ticks during which two tracks hold different values. */
function firstSplit(a: Track, b: Track, until: number): { tick: number; a: string | null; b: string | null } | null {
  const ticks = [...new Set([...a, ...b].map(([t]) => t))].filter((t) => t < until).sort((x, y) => x - y);
  const value = (track: Track, t: number): string | null => track.filter(([s]) => s <= t).at(-1)?.[1] ?? null;
  let since: { tick: number; a: string | null; b: string | null } | null = null;
  for (const t of ticks) {
    if (since && t - since.tick >= SLACK) return since;
    const [va, vb] = [value(a, t), value(b, t)];
    if (va === vb) since = null;
    else since ??= { tick: t, a: va, b: vb };
  }
  return since && until - since.tick >= SLACK ? since : null;
}

interface Shot {
  tick: number;
  target: string;
  /** What it met, in order: "body enemy-3", "shield enemy-4". Empty = a miss. null = still flying at the end. */
  result: string[] | null;
  landed: number;
}

function shotsOf(side: Side): Map<string, Shot[]> {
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

function findBookmarks(a: Side, b: Side): Bookmark[] {
  const until = Math.min(a.end, b.end);
  const found: Bookmark[] = [];
  /** Keeps the earliest of each kind. */
  const offer = (kind: BookmarkKind, tick: number, subject: string, original: Moment, ghost: Moment): void => {
    const known = found.findIndex((x) => x.kind === kind);
    if (known >= 0 && found[known]!.tick <= tick) return;
    const side = a.roster.kinds.has(subject) ? a : b;
    const mark: Bookmark = {
      kind, tick, subject, ids: { original: a.roster.id(subject), ghost: b.roster.id(subject) }, original, ghost,
      text: `${sentence(nameOf(side.roster, subject))} ${original.text} in the original and ${ghost.text} in the ghost.`,
    };
    if (known >= 0) found[known] = mark;
    else found.push(mark);
  };

  for (const type of ['target', 'focus'] as const) {
    const [ta, tb] = [tracks(a, type), tracks(b, type)];
    for (const key of new Set([...ta.keys(), ...tb.keys()])) {
      // An enemy's focus can only be compared while it is alive on both sides.
      const last = type === 'target' ? until : Math.min(until, goneAt(a, key), goneAt(b, key));
      const split = firstSplit(ta.get(key) ?? [], tb.get(key) ?? [], last);
      if (!split) continue;
      const say = (side: Side, v: string | null): Moment => ({
        tick: split.tick, value: v,
        text: type === 'target' ? v ? `aims at ${nameOf(side.roster, v)}` : 'has no target' : v ? `turns its plate toward ${nameOf(side.roster, v)}` : 'is unprovoked',
      });
      offer(type, split.tick, key, say(a, split.a), say(b, split.b));
    }
  }

  const [sa, sb] = [shotsOf(a), shotsOf(b)];
  for (const gun of new Set([...sa.keys(), ...sb.keys()])) {
    const [la, lb] = [sa.get(gun) ?? [], sb.get(gun) ?? []];
    for (let i = 0; i < Math.max(la.length, lb.length); i++) {
      const [x, y] = [la[i], lb[i]];
      const tick = Math.min(x?.tick ?? Infinity, y?.tick ?? Infinity);
      if (tick + SLACK > until) break; // the other side may have been about to do the same
      if (!x || !y || x.target !== y.target || Math.abs(x.tick - y.tick) > SLACK) {
        const say = (side: Side, s: Shot | undefined): Moment => ({
          tick: s?.tick ?? null, value: s?.target ?? null, text: s ? `fires shot ${i + 1} at ${at(s.tick)} on ${nameOf(side.roster, s.target)}` : `never fires shot ${i + 1}`,
        });
        offer('shot', tick, gun, say(a, x), say(b, y));
        break; // past this point the numbering no longer pairs like with like
      }
      // The same shot at the same enemy at the same time, meeting something else.
      if (x.result && y.result && x.result.join() !== y.result.join()) {
        const say = (side: Side, s: Shot): Moment => ({
          tick: s.landed, value: s.result!.join(', ') || null,
          text: s.result!.length ? `lands shot ${i + 1} on ${s.result!.map((r) => landed(side.roster, r)).join(', then ')}` : `misses with shot ${i + 1}`,
        });
        offer('impact', Math.min(x.landed, y.landed), gun, say(a, x), say(b, y));
      }
    }
  }

  for (const f of changedFates(a, b)) {
    const say = (side: Side, s: FateChange['original']): Moment => ({
      tick: s.tick, value: s.fate, text: s.fate === 'killed' ? `is stopped by ${nameOf(side.roster, s.by)} at ${at(s.tick)}` : s.fate === 'leaked' ? `gets through at ${at(s.tick)}` : 'is still standing at the end',
    });
    offer('fate', Math.min(f.original.tick ?? Infinity, f.ghost.tick ?? Infinity), f.enemy, say(a, f.original), say(b, f.ghost));
  }
  return found.sort((x, y) => x.tick - y.tick);
}

const sentence = (s: string): string => s[0]!.toUpperCase() + s.slice(1);
function landed(roster: Roster, result: string): string {
  const [part, key] = result.split(' ') as [string, string];
  return `the ${part === 'shield' ? 'plate' : 'body'} of ${nameOf(roster, key)}`;
}

const goneAt = (side: Side, key: string): number => side.fates.find((f) => side.roster.key(f.enemy) === key)?.tick ?? Infinity;

/** Enemies that arrived on both sides and met a different end. */
function changedFates(a: Side, b: Side): FateChange[] {
  const other = new Map(b.fates.map((f) => [b.roster.key(f.enemy), f]));
  const told = (side: Side, f: Fate): FateChange['original'] => ({ fate: f.fate, tick: f.tick, by: side.roster.key(f.by) });
  return a.fates.flatMap((f) => {
    const enemy = a.roster.key(f.enemy);
    const g = other.get(enemy);
    return g && g.fate !== f.fate ? [{ enemy, kind: f.kind, original: told(a, f), ghost: told(b, g) }] : [];
  });
}
