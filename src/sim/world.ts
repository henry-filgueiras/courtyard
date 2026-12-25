import { uniform } from '../random/identity';
import {
  CONFIG, DT, TICK_RATE, isWeapon,
  type BuildKind, type Config, type EnemyKind, type WeaponKind, type WeaponSpec,
} from './config';
import { dragAt, travel, union, type Field } from './field';
import { rayArc, rayDisc, rotateToward, wrap } from './geometry';
import {
  HEIGHT, blockedBy, centre, flowField, placementProblem, rayWall, waypoint,
  type Flow,
} from './grid';

/* ---------- authoritative state ---------- */

/**
 * What drag did to a body on the last tick, written down as the rules applied it. A label: no rule reads it, and
 * the digest leaves it out. Bodies that nothing slowed have no sources.
 */
export interface Motion {
  /** Share of its ordinary speed: 1 = unhindered, null = it was not going anywhere. */
  move: number | null;
  /** The same for a gun's traverse or a carrier's plate. null = nothing on it turns. */
  turn: number | null;
  /** Signed angle still to turn when this tick's turning was done, in radians. */
  owed: number;
  /** The wells that slowed it, in build order. */
  sources: number[];
}

const STILL: Motion = { move: null, turn: null, owed: 0, sources: [] };

export interface Threat {
  source: number;
  value: number;
}

export interface Enemy {
  id: number;
  kind: EnemyKind;
  x: number;
  y: number;
  px: number;
  py: number;
  heading: number;
  lane: number;
  health: number;
  maxHealth: number;
  speed: number;
  /** Centre bearing of the plate; meaningless for unshielded bodies. */
  shield: number;
  threats: Threat[];
  /** Attacker the plate is turning toward, or null when facing the direction of travel. */
  focus: number | null;
  motion: Motion;
}

export type Reason = 'moving' | 'building' | 'no-target' | 'charging' | 'shield' | 'aiming' | 'firing' | 'inert';

/** The complete firing decision. The HUD draws from this object and nothing else. */
export interface Gate {
  deployed: boolean;
  charged: boolean;
  target: number | null;
  aligned: boolean;
  /** Is the line from gun to target worth firing along? 'shield' = armour would absorb it. */
  path: 'none' | 'clear' | 'shield';
  /** Where armour stops the shot, when path is 'shield'. */
  block: { x: number; y: number } | null;
  /** True only on the tick the weapon fires: eligible and fired are the same event. */
  fired: boolean;
  reason: Reason;
}

/** A schedule in ticks. Drag on the way makes all of it slip by the time lost, so it can hold fractions. */
export interface Transit {
  kind: 'moving' | 'building';
  fromX: number;
  fromY: number;
  start: number;
  /** Tick at which travel ends and deployment begins. */
  arrive: number;
  end: number;
}

export interface Unit {
  id: number;
  kind: BuildKind;
  c: number;
  r: number;
  x: number;
  y: number;
  barrel: number;
  /** Ticks of recharge accumulated; ready when it reaches chargeTicks. */
  charge: number;
  chargeTicks: number;
  shots: number;
  lastShot: number;
  transit: Transit | null;
  gate: Gate;
  motion: Motion;
  /** Whose armor stopped the traced shot, when gate.path is 'shield'. A label, like motion. */
  blocker: number | null;
}

export interface Projectile {
  id: number;
  /** Which firing event this is. A label only: the rules never read it, and the digest leaves it out. */
  shot: string;
  source: number;
  x: number;
  y: number;
  vx: number;
  vy: number;
  damage: number;
  left: number;
  /** Labels, like the shot: the drag on it this tick, and the ticks it has lost to drag so far. */
  motion: Motion;
  late: number;
}

/** Stages of a tick, in order. 'orders' is the gap between ticks, after the named tick has finished. */
export type Phase = 'spawn' | 'walk' | 'shields' | 'transit' | 'projectiles' | 'weapons' | 'outcome' | 'orders';

/**
 * What happened, stated as fact. `shot` is "<unit>#<ordinal>": the third round of unit 2 is "2#3", and every
 * impact, miss and kill it causes carries the same label. Transitions are emitted as they are decided, so
 * the order of a tick's events is the order in which they happened.
 */
export type Fact =
  | { type: 'spawn'; enemy: number; kind: EnemyKind; /** Position in the encounter's spawn list. */ index: number }
  | { type: 'leak'; enemy: number; x: number; y: number }
  | { type: 'focus'; enemy: number; from: number | null; to: number | null; /** Remembered threat of each at the decision. */ held: number; rival: number }
  | { type: 'deployed'; unit: number }
  /** Drag took hold of a machine or an enemy, passed to other wells, or let go (no sources). `was` lists the wells before. `speed` is the share left. */
  | { type: 'drag'; unit: number | null; enemy: number | null; speed: number; sources: number[]; was: number[] }
  | { type: 'target'; unit: number; from: number | null; to: number | null; pass: number }
  | { type: 'gate'; unit: number; pass: number; was: Reason; reason: Reason; deployed: boolean; charged: boolean; target: number | null; path: Gate['path']; aligned: boolean; fired: boolean; blocker: number | null }
  | { type: 'shot'; shot: string; source: number; weapon: WeaponKind; target: number; projectile: number | null; /** Damage the gate expected to deliver. */ expected: number; x0: number; y0: number; x1: number; y1: number }
  | { type: 'impact'; shot: string; source: number; weapon: WeaponKind; enemy: number; part: 'body' | 'shield'; x: number; y: number; damage: number; carried: boolean; /** Ticks lost to drag on the way. */ late: number }
  | { type: 'wall'; shot: string; source: number; x: number; y: number; late: number }
  /** A projectile flew its full distance and met nothing. */
  | { type: 'spent'; shot: string; source: number; x: number; y: number; late: number }
  | { type: 'kill'; shot: string; enemy: number; kind: EnemyKind; source: number; x: number; y: number }
  | { type: 'order'; unit: number; action: 'place' | 'move' }
  | { type: 'outcome'; outcome: 'won' | 'lost' };
export type SimEvent = Fact & { tick: number; phase: Phase };

/* ---------- decision evidence: the numbers the rules used, copied out as they are used ---------- */

export interface Stop {
  kind: 'shield' | 'wall' | 'spent' | 'range';
  enemy: number | null;
  x: number;
  y: number;
}

/** One enemy as one gun weighed it. */
export interface Candidate {
  enemy: number;
  distance: number;
  /** Why it could not be chosen at all, or null if it was scored. */
  excluded: 'outside' | 'range' | 'wall' | null;
  /** Weighted parts of the score. They add up to it exactly. */
  terms: { exposed: number; near: number; turn: number; progress: number; keep: number } | null;
  score: number | null;
  /** Damage a shot along this bearing would deliver to bodies, right now. */
  delivered: number | null;
  /** What would end that shot, or the wall that hides the enemy. */
  stop: Stop | null;
}

export interface Selection {
  /** 0 = before any gun fired this tick; in later passes only a gun whose target died chooses again. */
  pass: number;
  /** Bearing of the barrel when the candidates were scored. */
  barrel: number;
  candidates: Candidate[];
  chosen: number | null;
}

/** Behind one gate reading. null fields mean there was no target to measure against. */
export interface Evidence {
  aim: number;
  /** Signed angle still to turn, in radians. */
  aimError: number;
  /** Damage the shot is expected to deliver, traced as a straight ray at this instant. */
  delivered: number;
  /** Least damage worth firing for. */
  required: number;
  stop: Stop;
}

export interface Evaluation {
  pass: number;
  gate: Gate;
  evidence: Evidence | null;
}

/** Listens to decisions as they are made. The rules never read anything back from it. */
export interface Probe {
  wants(unit: number): boolean;
  selection(unit: number, s: Selection): void;
  evaluation(unit: number, e: Evaluation): void;
}

export interface LayoutItem {
  kind: BuildKind;
  c: number;
  r: number;
  /** Initial barrel bearing in eighths of a turn; 0 = east, 6 = north. */
  facing: number;
}

export type Order =
  | { type: 'place'; kind: BuildKind; c: number; r: number; facing: number }
  | { type: 'move'; id: number; c: number; r: number };
/** An order applies between ticks: after `tick` completes and before `tick + 1` begins. */
export type StampedOrder = Order & { tick: number };

export interface Spawn {
  tick: number;
  kind: EnemyKind;
}

export interface Setup {
  seed: number;
  layout: readonly LayoutItem[];
  budget: number;
  /** null = leaks are counted but never end the run. */
  integrity: number | null;
  spawns: readonly Spawn[];
  /** Per-assault sampled values, fixed for the whole run. */
  lanceRecharge?: number;
  carrierSpeed?: number;
  config?: Config;
}

export interface World {
  config: Config;
  setup: Setup;
  tick: number;
  phase: Phase;
  units: Unit[];
  enemies: Enemy[];
  projectiles: Projectile[];
  flow: Flow;
  /** Drag in force during the current tick, from the wells that stood deployed when it began. */
  fields: Field[];
  spawned: number;
  nextId: number;
  budget: number;
  integrity: number | null;
  kills: number;
  leaks: number;
  outcome: 'running' | 'won' | 'lost';
  events: SimEvent[];
  log: StampedOrder[];
}

/* ---------- construction ---------- */

const IDLE: Gate = { deployed: true, charged: false, target: null, aligned: false, path: 'none', block: null, fired: false, reason: 'no-target' };

export function createWorld(setup: Setup): World {
  const config = setup.config ?? CONFIG;
  const w: World = {
    config, setup, tick: 0, phase: 'orders', units: [], enemies: [], projectiles: [],
    flow: flowField(blockedBy([])), fields: [], spawned: 0, nextId: 1, budget: setup.budget,
    integrity: setup.integrity, kills: 0, leaks: 0, outcome: 'running', events: [], log: [],
  };
  for (const item of setup.layout) {
    const problem = placementProblem({ c: item.c, r: item.r, occupants: w.units });
    const price = config.prices[item.kind];
    if (problem || price > w.budget) throw new Error(`Invalid layout: ${problem ?? 'Over budget'} at ${item.c},${item.r}`);
    w.budget -= price;
    addUnit(w, item.kind, item.c, item.r, item.facing);
  }
  w.flow = flowField(blockedBy(w.units));
  return w;
}

export function chargeTicks(w: Pick<World, 'config' | 'setup'>, kind: BuildKind): number {
  if (!isWeapon(kind)) return 0;
  const seconds = kind === 'lance' ? w.setup.lanceRecharge ?? w.config.weapons.lance.recharge : w.config.weapons[kind].recharge;
  return Math.max(1, Math.round(seconds * TICK_RATE));
}

function addUnit(w: World, kind: BuildKind, c: number, r: number, facing: number): Unit {
  const unit: Unit = {
    id: w.nextId++, kind, c, r, x: centre(c), y: centre(r), barrel: wrap((facing * Math.PI) / 4),
    charge: 0, chargeTicks: chargeTicks(w, kind), shots: 0, lastShot: -1e6, transit: null,
    gate: isWeapon(kind) ? IDLE : { ...IDLE, reason: 'inert' }, motion: STILL, blocker: null,
  };
  w.units.push(unit);
  return unit;
}

function emit(w: World, fact: Fact): void {
  w.events.push({ ...fact, tick: w.tick, phase: w.phase });
}

/** Writes down what drag did, and reports it only when other wells are doing it than on the tick before. */
function note(w: World, body: Unit | Enemy, motion: Motion): void {
  const was = body.motion.sources;
  body.motion = motion;
  if (was.join() === motion.sources.join()) return;
  const speed = Math.min(1, ...w.fields.filter((f) => motion.sources.includes(f.source)).map((f) => f.multiplier));
  const machine = 'barrel' in body;
  emit(w, { type: 'drag', unit: machine ? body.id : null, enemy: machine ? null : body.id, speed, sources: motion.sources, was });
}

/* ---------- live orders ---------- */

export function orderProblem(w: World, o: Order): string | null {
  if (w.outcome !== 'running') return 'The assault is over';
  const walkers = w.enemies.map((e) => ({ x: e.x, y: e.y, radius: w.config.enemies[e.kind].radius }));
  if (o.type === 'place') {
    if (w.config.prices[o.kind] > w.budget) return 'Not enough budget';
    return placementProblem({ c: o.c, r: o.r, occupants: w.units, walkers });
  }
  const unit = w.units.find((u) => u.id === o.id);
  if (!unit) return 'No such unit';
  if (unit.transit) return 'Already in transit';
  if (unit.c === o.c && unit.r === o.r) return 'Already there';
  return placementProblem({ c: o.c, r: o.r, occupants: w.units, moving: o.id, walkers });
}

/** Applies between ticks and records the order. Relocation takes simulated time; the new cell is reserved at once. */
export function issue(w: World, o: Order): string | null {
  const problem = orderProblem(w, o);
  if (problem) return problem;
  const ticks = (s: number): number => Math.round(s * TICK_RATE);
  let unit: Unit;
  if (o.type === 'place') {
    w.budget -= w.config.prices[o.kind];
    unit = addUnit(w, o.kind, o.c, o.r, o.facing);
    const end = w.tick + ticks(w.config.build[o.kind]);
    unit.transit = { kind: 'building', fromX: unit.x, fromY: unit.y, start: w.tick, arrive: w.tick, end };
  } else {
    unit = w.units.find((u) => u.id === o.id)!;
    const from = { x: unit.x, y: unit.y };
    unit.c = o.c;
    unit.r = o.r;
    const travel = Math.hypot(centre(o.c) - from.x, centre(o.r) - from.y) / w.config.relocate.speed;
    const arrive = w.tick + ticks(travel);
    unit.transit = { kind: 'moving', fromX: from.x, fromY: from.y, start: w.tick, arrive, end: arrive + ticks(w.config.relocate.deploy) };
  }
  w.flow = flowField(blockedBy(w.units));
  w.log.push({ ...o, tick: w.tick });
  w.events = [...w.events]; // the frame already taken of this tick keeps its own list
  emit(w, { type: 'order', unit: unit.id, action: o.type });
  const gate = offline(unit);
  retarget(w, unit, null, 0);
  noteGate(w, unit, unit.gate, { gate, evidence: null }, 0);
  unit.gate = gate;
  return null;
}

/* ---------- one tick ---------- */

/**
 * Update order (docs/ARCHITECTURE.md): fields, spawn, walk, shields, transit, projectiles, weapons, outcome.
 * Weapons run last, so every gate describes the same finished world that the frame shows.
 */
export function step(w: World, probe?: Probe): void {
  if (w.outcome !== 'running') return;
  w.tick++;
  w.events = [];
  w.fields = activeFields(w.config, w.units);
  for (const [phase, run] of PHASES) {
    w.phase = phase;
    run(w, probe);
  }
  w.phase = 'orders';
}

const PHASES: [Phase, (w: World, probe?: Probe) => void][] = [
  ['spawn', spawn], ['walk', walk], ['shields', turnShields], ['transit', advanceTransit],
  ['projectiles', flyProjectiles], ['weapons', runWeapons], ['outcome', settle],
];

/** One well, one circle. A well that is under construction or on the move has none, nor one that lands during this tick. */
export const fieldOf = (config: Config, well: Pick<Unit, 'id' | 'x' | 'y'>): Field =>
  ({ source: well.id, x: well.x, y: well.y, radius: config.well.radius, multiplier: 1 - config.well.strength });
export const activeFields = (config: Config, units: readonly Pick<Unit, 'id' | 'kind' | 'x' | 'y' | 'transit'>[]): Field[] =>
  units.filter((u) => u.kind === 'well' && !u.transit).map((u) => fieldOf(config, u));

function spawn(w: World): void {
  for (; w.spawned < w.setup.spawns.length; w.spawned++) {
    const s = w.setup.spawns[w.spawned]!;
    if (s.tick > w.tick) break;
    const spec = w.config.enemies[s.kind];
    const lane = (uniform(w.setup.seed, 'lane', w.spawned) * 2 - 1) * w.config.laneJitter;
    const x = 12 * 40 + lane;
    const y = HEIGHT + 24;
    const enemy: Enemy = {
      id: w.nextId++, kind: s.kind, x, y, px: x, py: y, heading: -Math.PI / 2, lane,
      health: spec.health, maxHealth: spec.health,
      speed: s.kind === 'carrier' ? w.setup.carrierSpeed ?? spec.speed : spec.speed,
      shield: -Math.PI / 2, threats: [], focus: null, motion: STILL,
    };
    w.enemies.push(enemy);
    emit(w, { type: 'spawn', enemy: enemy.id, kind: s.kind, index: w.spawned });
  }
}

function walk(w: World): void {
  for (const e of w.enemies) {
    e.px = e.x;
    e.py = e.y;
    const goal = waypoint(w.flow, e.x, e.y, e.lane, w.config.enemies[e.kind].radius);
    const dx = goal.x - e.x;
    const dy = goal.y - e.y;
    const d = Math.hypot(dx, dy);
    const stride = e.speed * DT;
    const went = travel(w.fields, e.x, e.y, d > 0 ? (dx / d) * stride : 0, d > 0 ? (dy / d) * stride : 0);
    const s = stride * went.share;
    if (d > 1e-6) e.heading = Math.atan2(dy, dx);
    if (d <= s) {
      e.x = goal.x;
      e.y = goal.y;
    } else {
      e.x += (dx / d) * s;
      e.y += (dy / d) * s;
    }
    note(w, e, { move: went.share, turn: null, owed: 0, sources: went.sources });
    if (e.y < -10) {
      e.health = 0;
      w.leaks++;
      if (w.integrity !== null) w.integrity--;
      emit(w, { type: 'leak', enemy: e.id, x: e.x, y: e.y });
    }
  }
  w.enemies = w.enemies.filter((e) => e.health > 0);
}

function turnShields(w: World): void {
  const t = w.config.threat;
  const fade = Math.exp(-DT / t.memory);
  for (const e of w.enemies) {
    for (const th of e.threats) th.value *= fade;
    e.threats = e.threats.filter((th) => th.value > t.floor * 0.05);
    const top = e.threats.reduce<Threat | null>((a, b) => (!a || b.value > a.value ? b : a), null);
    const held = e.threats.find((th) => th.source === e.focus);
    const was = e.focus;
    if (!held || held.value < t.floor) e.focus = top && top.value >= t.floor ? top.source : null;
    else if (top && top.value > held.value * t.switchFactor) e.focus = top.source;
    const shield = w.config.enemies[e.kind].shield;
    if (!shield) continue;
    if (e.focus !== was) emit(w, { type: 'focus', enemy: e.id, from: was, to: e.focus, held: held?.value ?? 0, rival: top?.value ?? 0 });
    const { multiplier, sources } = dragAt(w.fields, e.x, e.y);
    const desired = desiredShield(w, e);
    e.shield = rotateToward(e.shield, desired, shield.turn * DT * multiplier);
    note(w, e, { ...e.motion, turn: multiplier, owed: wrap(desired - e.shield), sources: union(e.motion.sources, sources) });
  }
}

export function desiredShield(w: World, e: Enemy): number {
  const u = e.focus === null ? undefined : w.units.find((v) => v.id === e.focus);
  return u ? Math.atan2(u.y - e.y, u.x - e.x) : e.heading;
}

/** Carrying a machine is movement like any other, so drag on the way delays it. Setting it up afterward is not. */
function advanceTransit(w: World): void {
  for (const u of w.units) {
    let t = u.transit;
    if (!t) continue;
    const span = t.arrive - t.start;
    let motion = STILL;
    if (w.tick - 1 < t.arrive) {
      const { share, sources } = travel(w.fields, u.x, u.y, (centre(u.c) - t.fromX) / span, (centre(u.r) - t.fromY) / span);
      const lost = 1 - share;
      if (lost > 0) t = u.transit = { ...t, start: t.start + lost, arrive: t.arrive + lost, end: t.end + lost };
      motion = { ...STILL, move: share, sources };
    }
    note(w, u, motion);
    const f = t.arrive > t.start ? Math.min(1, (w.tick - t.start) / (t.arrive - t.start)) : 1;
    u.x = t.fromX + (centre(u.c) - t.fromX) * f;
    u.y = t.fromY + (centre(u.r) - t.fromY) * f;
    if (w.tick >= t.end) {
      u.transit = null;
      emit(w, { type: 'deployed', unit: u.id });
    }
  }
}

function threaten(w: World, e: Enemy, source: number, dealt: number, blocked: number): void {
  const t = w.config.threat;
  const value = t.perImpact + t.perDamage * dealt + t.perBlocked * blocked;
  const known = e.threats.find((th) => th.source === source);
  if (known) known.value += value;
  else e.threats.push({ source, value });
}

/** One shot arriving somewhere. */
interface Blow {
  shot: string;
  source: Unit;
  damage: number;
  x: number;
  y: number;
  /** Leftover damage that already passed through another body. */
  carried: boolean;
  late: number;
}

const hundredths = (x: number): number => Math.round(x * 100) / 100;

function strike(w: World, e: Enemy, b: Blow): void {
  const { shot, source: { id: source, kind }, x, y, carried, late } = b;
  const dealt = Math.min(b.damage, e.health);
  e.health -= dealt;
  threaten(w, e, source, dealt, 0);
  emit(w, { type: 'impact', shot, source, weapon: kind as WeaponKind, enemy: e.id, part: 'body', x, y, damage: dealt, carried, late });
  if (e.health <= 0) {
    w.kills++;
    emit(w, { type: 'kill', shot, enemy: e.id, kind: e.kind, source, x: e.x, y: e.y });
  }
}

function absorb(w: World, e: Enemy, b: Blow): void {
  const { shot, source: { id: source, kind }, x, y, carried, late } = b;
  threaten(w, e, source, 0, b.damage);
  emit(w, { type: 'impact', shot, source, weapon: kind as WeaponKind, enemy: e.id, part: 'shield', x, y, damage: 0, carried, late });
}

/** Swept in the target's moving frame, so nothing tunnels between ticks. */
function flyProjectiles(w: World): void {
  const kept: Projectile[] = [];
  for (const p of w.projectiles) {
    const went = travel(w.fields, p.x, p.y, p.vx * DT, p.vy * DT);
    const dx = p.vx * DT * went.share;
    const dy = p.vy * DT * went.share;
    p.motion = { ...STILL, move: went.share, sources: went.sources };
    p.late += 1 - went.share;
    const late = hundredths(p.late);
    let best = rayWall(p.x, p.y, dx, dy, 1);
    let hit: { e: Enemy; part: 'body' | 'shield' } | null = null;
    for (const e of w.enemies) {
      if (e.health <= 0) continue;
      const c = contact(w, e, p.x, p.y, dx - (e.x - e.px), dy - (e.y - e.py), e.px, e.py);
      if (c.t <= 1 && c.t < best) {
        best = c.t;
        hit = { e, part: c.part };
      }
    }
    if (best <= 1) {
      const x = p.x + dx * best;
      const y = p.y + dy * best;
      const blow = { shot: p.shot, source: w.units.find((u) => u.id === p.source)!, damage: p.damage, x, y, carried: false, late };
      if (!hit) emit(w, { type: 'wall', shot: p.shot, source: p.source, x, y, late });
      else (hit.part === 'shield' ? absorb : strike)(w, hit.e, blow);
      continue;
    }
    p.x += dx;
    p.y += dy;
    p.left -= Math.hypot(dx, dy);
    if (p.left > 0) kept.push(p);
    else emit(w, { type: 'spent', shot: p.shot, source: p.source, x: p.x, y: p.y, late });
  }
  w.projectiles = kept;
  w.enemies = w.enemies.filter((e) => e.health > 0);
}

/** First thing a ray meets on one enemy: plate or body. Shared by bullets, beams and targeting. */
function contact(
  w: World, e: Enemy, ox: number, oy: number, dx: number, dy: number, cx = e.x, cy = e.y,
): { t: number; part: 'body' | 'shield' } {
  const spec = w.config.enemies[e.kind];
  const body = rayDisc(ox, oy, dx, dy, cx, cy, spec.radius);
  const plate = spec.shield ? rayArc(ox, oy, dx, dy, cx, cy, spec.shield.radius, e.shield, spec.shield.halfWidth) : Infinity;
  return plate <= body ? { t: plate, part: 'shield' } : { t: body, part: 'body' };
}

export interface Trace {
  hits: { enemy: Enemy; damage: number; x: number; y: number }[];
  /** Total damage that would reach bodies. */
  delivered: number;
  stop: { kind: 'shield' | 'wall' | 'spent' | 'range'; enemy: Enemy | null; x: number; y: number };
}

/** The single answer to "what would this shot do?", used for scoring, gating and firing alike. */
export function traceShot(w: World, ox: number, oy: number, angle: number, damage: number, range: number): Trace {
  const dx = Math.cos(angle);
  const dy = Math.sin(angle);
  const wall = rayWall(ox, oy, dx, dy, range);
  const limit = Math.min(wall, range);
  const contacts = w.enemies
    .filter((e) => e.health > 0)
    .map((enemy) => ({ enemy, ...contact(w, enemy, ox, oy, dx, dy) }))
    .filter((c) => c.t <= limit)
    .sort((a, b) => a.t - b.t || a.enemy.id - b.enemy.id);
  const trace: Trace = {
    hits: [], delivered: 0,
    stop: { kind: wall <= range ? 'wall' : 'range', enemy: null, x: ox + dx * limit, y: oy + dy * limit },
  };
  let energy = damage;
  for (const c of contacts) {
    const x = ox + dx * c.t;
    const y = oy + dy * c.t;
    if (c.part === 'shield') {
      trace.stop = { kind: 'shield', enemy: c.enemy, x, y };
      break;
    }
    const dealt = Math.min(energy, c.enemy.health);
    trace.hits.push({ enemy: c.enemy, damage: dealt, x, y });
    trace.delivered += dealt;
    energy -= dealt;
    if (energy <= 0 || !w.config.overpenetration) {
      trace.stop = { kind: 'spent', enemy: c.enemy, x, y };
      break;
    }
  }
  return trace;
}

/**
 * Where to point: at the body for rays, at the intercept for projectiles. A gun leads an enemy by the speed it
 * sees, and trusts its own rounds to fly at full speed: no gun knows about wells.
 */
function bearing(u: Unit, spec: WeaponSpec, e: Enemy): number {
  let tx = e.x;
  let ty = e.y;
  if (spec.projectileSpeed) {
    const vx = (e.x - e.px) / DT;
    const vy = (e.y - e.py) / DT;
    for (let i = 0; i < 2; i++) {
      const t = Math.hypot(tx - u.x, ty - u.y) / spec.projectileSpeed;
      tx = e.x + vx * t;
      ty = e.y + vy * t;
    }
  }
  return Math.atan2(ty - u.y, tx - u.x);
}

/** Everything one gun can say about one enemy: whether it may be chosen, and how good a choice it is. */
function appraise(w: World, u: Unit, spec: WeaponSpec, e: Enemy): Candidate {
  const dx = e.x - u.x;
  const dy = e.y - u.y;
  const distance = Math.hypot(dx, dy);
  const no = (excluded: Candidate['excluded'], stop: Stop | null = null): Candidate =>
    ({ enemy: e.id, distance, excluded, terms: null, score: null, delivered: null, stop });
  if (e.y > HEIGHT) return no('outside');
  if (distance > spec.range) return no('range');
  const wall = rayWall(u.x, u.y, dx / distance, dy / distance, distance);
  if (wall <= distance) return no('wall', { kind: 'wall', enemy: null, x: u.x + (dx / distance) * wall, y: u.y + (dy / distance) * wall });
  const aim = bearing(u, spec, e);
  const trace = traceShot(w, u.x, u.y, aim, spec.damage, spec.range);
  const s = spec.score;
  const terms = {
    exposed: s.exposed * Math.min(1, trace.delivered / spec.damage),
    near: s.near * (1 - distance / spec.range),
    turn: s.turn * (1 - Math.abs(wrap(aim - u.barrel)) / Math.PI),
    progress: s.progress * (1 - e.y / HEIGHT),
    keep: u.gate.target === e.id ? s.keep : 0,
  };
  return {
    enemy: e.id, distance, excluded: null, terms, delivered: trace.delivered, stop: stopOf(trace),
    score: terms.exposed + terms.near + terms.turn + terms.progress + terms.keep,
  };
}

const stopOf = ({ stop }: Trace): Stop => ({ kind: stop.kind, enemy: stop.enemy?.id ?? null, x: stop.x, y: stop.y });

function chooseTarget(w: World, u: Unit, spec: WeaponSpec, pass: number, probe?: Probe): Enemy | null {
  let best: Enemy | null = null;
  let bestScore = -Infinity;
  const candidates = w.enemies.map((e) => {
    const c = appraise(w, u, spec, e);
    if (c.score !== null && c.score > bestScore) {
      best = e;
      bestScore = c.score;
    }
    return c;
  });
  const chosen = best as Enemy | null;
  if (probe?.wants(u.id)) probe.selection(u.id, { pass, barrel: u.barrel, candidates, chosen: chosen?.id ?? null });
  return chosen;
}

function offline(u: Unit): Gate {
  return { ...IDLE, deployed: false, charged: u.charge >= u.chargeTicks, reason: u.transit?.kind ?? 'moving' };
}

/**
 * THE firing predicate. Both the trigger and every indicator read its gate, and every explanation quotes
 * its evidence, so a reason shown to a person is the reason the gun had.
 */
export function evaluateGate(w: World, u: Unit, target: Enemy | null): Omit<Evaluation, 'pass'> {
  if (u.transit) return { gate: offline(u), evidence: null };
  const spec = w.config.weapons[u.kind as WeaponKind];
  const charged = u.charge >= u.chargeTicks;
  if (!target) return { gate: { ...IDLE, charged }, evidence: null };
  const aim = bearing(u, spec, target);
  const aimError = wrap(aim - u.barrel);
  const aligned = Math.abs(aimError) < 1e-9;
  const trace = traceShot(w, u.x, u.y, aim, spec.damage, spec.range);
  const required = Math.min(spec.minWorth, target.health);
  const worthy = trace.delivered >= required;
  const shielded = !worthy && trace.stop.kind === 'shield';
  const fired = charged && aligned && worthy;
  return {
    gate: {
      deployed: true, charged, target: target.id, aligned,
      path: worthy ? 'clear' : shielded ? 'shield' : 'none',
      block: shielded ? { x: trace.stop.x, y: trace.stop.y } : null,
      fired,
      reason: fired ? 'firing' : !charged ? 'charging' : shielded ? 'shield' : 'aiming',
    },
    evidence: { aim, aimError, delivered: trace.delivered, required, stop: stopOf(trace) },
  };
}

function retarget(w: World, u: Unit, to: number | null, pass: number): void {
  if (u.gate.target !== to) emit(w, { type: 'target', unit: u.id, from: u.gate.target, to, pass });
}

/** Reports a change in any single condition, not just in the one reason that a person is shown first. */
function noteGate(w: World, u: Unit, was: Gate, { gate, evidence }: Omit<Evaluation, 'pass'>, pass: number): void {
  const { deployed, charged, target, path, aligned, fired, reason } = gate;
  if (deployed === was.deployed && charged === was.charged && path === was.path && aligned === was.aligned && fired === was.fired && reason === was.reason) return;
  emit(w, { type: 'gate', unit: u.id, pass, was: was.reason, reason, deployed, charged, target, path, aligned, fired, blocker: path === 'shield' ? evidence!.stop.enemy : null });
}

/** Returns whether a body was hurt, and so whether what the other guns read may have changed. */
function fire(w: World, u: Unit, expected: number): boolean {
  const weapon = u.kind as WeaponKind;
  const spec = w.config.weapons[weapon];
  const target = u.gate.target!;
  u.charge = 0;
  u.shots++;
  u.lastShot = w.tick;
  const shot = `${u.id}#${u.shots}`;
  const x0 = u.x + Math.cos(u.barrel) * 18;
  const y0 = u.y + Math.sin(u.barrel) * 18;
  const said = { type: 'shot', shot, source: u.id, weapon, target, expected, x0, y0 } as const;
  if (spec.projectileSpeed) {
    const id = w.nextId++;
    w.projectiles.push({
      id, shot, source: u.id, x: u.x, y: u.y, damage: spec.damage, left: spec.range * 1.15, motion: STILL, late: 0,
      vx: Math.cos(u.barrel) * spec.projectileSpeed, vy: Math.sin(u.barrel) * spec.projectileSpeed,
    });
    emit(w, { ...said, projectile: id, x1: x0, y1: y0 });
    return false;
  }
  const trace = traceShot(w, u.x, u.y, u.barrel, spec.damage, spec.range);
  emit(w, { ...said, projectile: null, x1: trace.stop.x, y1: trace.stop.y });
  let left = spec.damage;
  trace.hits.forEach((h, i) => {
    strike(w, h.enemy, { shot, source: u, damage: h.damage, x: h.x, y: h.y, carried: i > 0, late: 0 });
    left -= h.damage;
  });
  if (trace.stop.kind === 'shield') absorb(w, trace.stop.enemy!, { shot, source: u, damage: left, x: trace.stop.x, y: trace.stop.y, carried: trace.hits.length > 0, late: 0 });
  return trace.hits.length > 0;
}

/**
 * Recharge and turn once, then evaluate to a fixed point. A shot can remove the body that was shielding
 * someone else's target, and a wound alone can change what another shot would deliver or what counts as
 * worthwhile, so unfired guns look again before the tick closes. Each gun fires at most once per tick; ties
 * resolve in build order. Targets are chosen once a tick: only a gun whose target is gone chooses again.
 */
function runWeapons(w: World, probe?: Probe): void {
  const guns = w.units.filter((u) => isWeapon(u.kind));
  /** Each gun's last reading, so that a change is reported by the evaluation that saw it. */
  const last = new Map(guns.map((u) => [u, u.gate]));
  for (const u of guns) {
    if (u.transit) {
      u.gate = offline(u);
      u.blocker = null;
      continue;
    }
    const spec = w.config.weapons[u.kind as WeaponKind];
    u.charge = Math.min(u.chargeTicks, u.charge + 1);
    const target = chooseTarget(w, u, spec, 0, probe);
    const { multiplier, sources } = dragAt(w.fields, u.x, u.y);
    const aim = target ? bearing(u, spec, target) : u.barrel;
    if (target) u.barrel = rotateToward(u.barrel, aim, spec.traverse * DT * multiplier);
    note(w, u, { move: null, turn: multiplier, owed: wrap(aim - u.barrel), sources });
    retarget(w, u, target?.id ?? null, 0);
    u.gate = { ...u.gate, target: target?.id ?? null, fired: false };
  }
  const waiting = new Set(guns.filter((u) => !u.transit));
  let changed = true;
  for (let pass = 1; changed; pass++) {
    changed = false;
    for (const u of waiting) {
      const spec = w.config.weapons[u.kind as WeaponKind];
      let target = w.enemies.find((e) => e.id === u.gate.target) ?? null;
      if (!target) {
        target = chooseTarget(w, u, spec, pass, probe);
        retarget(w, u, target?.id ?? null, pass);
      }
      const verdict = evaluateGate(w, u, target);
      noteGate(w, u, last.get(u)!, verdict, pass);
      if (probe?.wants(u.id)) probe.evaluation(u.id, { pass, ...verdict });
      last.set(u, (u.gate = verdict.gate));
      u.blocker = verdict.gate.block ? verdict.evidence!.stop.enemy : null;
      if (!u.gate.fired) continue;
      waiting.delete(u);
      if (!fire(w, u, verdict.evidence!.delivered)) continue;
      w.enemies = w.enemies.filter((e) => e.health > 0);
      changed = true;
    }
  }
}

function settle(w: World): void {
  if (w.integrity !== null && w.integrity <= 0) end(w, 'lost');
  else if (w.spawned === w.setup.spawns.length && !w.enemies.length) {
    // Even an empty assault gets a moment of watch, so "nobody came" is visible.
    if (w.tick >= 3 * TICK_RATE) end(w, 'won');
  }
}

function end(w: World, outcome: 'won' | 'lost'): void {
  w.outcome = outcome;
  emit(w, { type: 'outcome', outcome });
}
