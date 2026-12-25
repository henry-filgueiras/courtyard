import { uniform } from '../random/identity';
import {
  CONFIG, DT, TICK_RATE,
  type BuildKind, type Config, type EnemyKind, type WeaponKind, type WeaponSpec,
} from './config';
import { rayArc, rayDisc, rotateToward, wrap } from './geometry';
import {
  HEIGHT, blockedBy, centre, flowField, placementProblem, rayWall, waypoint,
  type Flow,
} from './grid';

/* ---------- authoritative state ---------- */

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
}

export interface Projectile {
  id: number;
  source: number;
  x: number;
  y: number;
  vx: number;
  vy: number;
  damage: number;
  left: number;
}

export type SimEvent =
  | { type: 'shot'; tick: number; source: number; weapon: WeaponKind; target: number; x0: number; y0: number; x1: number; y1: number }
  | { type: 'impact'; tick: number; source: number; weapon: WeaponKind; enemy: number; part: 'body' | 'shield'; x: number; y: number; damage: number; carried: boolean }
  | { type: 'wall'; tick: number; source: number; x: number; y: number }
  | { type: 'kill'; tick: number; enemy: number; kind: EnemyKind; source: number; x: number; y: number }
  | { type: 'leak'; tick: number; enemy: number; x: number; y: number }
  | { type: 'spawn'; tick: number; enemy: number }
  | { type: 'order'; tick: number; unit: number; action: 'place' | 'move' }
  | { type: 'deployed'; tick: number; unit: number };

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
  units: Unit[];
  enemies: Enemy[];
  projectiles: Projectile[];
  flow: Flow;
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
    config, setup, tick: 0, units: [], enemies: [], projectiles: [],
    flow: flowField(blockedBy([])), spawned: 0, nextId: 1, budget: setup.budget,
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
  if (kind === 'barricade') return 0;
  const seconds = kind === 'lance' ? w.setup.lanceRecharge ?? w.config.weapons.lance.recharge : w.config.weapons[kind].recharge;
  return Math.max(1, Math.round(seconds * TICK_RATE));
}

function addUnit(w: World, kind: BuildKind, c: number, r: number, facing: number): Unit {
  const unit: Unit = {
    id: w.nextId++, kind, c, r, x: centre(c), y: centre(r), barrel: wrap((facing * Math.PI) / 4),
    charge: 0, chargeTicks: chargeTicks(w, kind), shots: 0, lastShot: -1e6, transit: null,
    gate: kind === 'barricade' ? { ...IDLE, reason: 'inert' } : IDLE,
  };
  w.units.push(unit);
  return unit;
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
  unit.gate = offline(unit);
  w.flow = flowField(blockedBy(w.units));
  w.log.push({ ...o, tick: w.tick });
  w.events = [...w.events, { type: 'order', tick: w.tick, unit: unit.id, action: o.type }];
  return null;
}

/* ---------- one tick ---------- */

/**
 * Update order (docs/ARCHITECTURE.md): spawn, walk, shields, transit, projectiles, weapons, outcome.
 * Weapons run last, so every gate describes the same finished world that the frame shows.
 */
export function step(w: World): void {
  if (w.outcome !== 'running') return;
  w.tick++;
  w.events = [];
  spawn(w);
  walk(w);
  turnShields(w);
  advanceTransit(w);
  flyProjectiles(w);
  runWeapons(w);
  settle(w);
}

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
      shield: -Math.PI / 2, threats: [], focus: null,
    };
    w.enemies.push(enemy);
    w.events.push({ type: 'spawn', tick: w.tick, enemy: enemy.id });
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
    const s = e.speed * DT;
    if (d > 1e-6) e.heading = Math.atan2(dy, dx);
    if (d <= s) {
      e.x = goal.x;
      e.y = goal.y;
    } else {
      e.x += (dx / d) * s;
      e.y += (dy / d) * s;
    }
    if (e.y < -10) {
      e.health = 0;
      w.leaks++;
      if (w.integrity !== null) w.integrity--;
      w.events.push({ type: 'leak', tick: w.tick, enemy: e.id, x: e.x, y: e.y });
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
    if (!held || held.value < t.floor) e.focus = top && top.value >= t.floor ? top.source : null;
    else if (top && top.value > held.value * t.switchFactor) e.focus = top.source;
    const shield = w.config.enemies[e.kind].shield;
    if (!shield) continue;
    e.shield = rotateToward(e.shield, desiredShield(w, e), shield.turn * DT);
  }
}

export function desiredShield(w: World, e: Enemy): number {
  const u = e.focus === null ? undefined : w.units.find((v) => v.id === e.focus);
  return u ? Math.atan2(u.y - e.y, u.x - e.x) : e.heading;
}

function advanceTransit(w: World): void {
  for (const u of w.units) {
    const t = u.transit;
    if (!t) continue;
    const f = t.arrive > t.start ? Math.min(1, (w.tick - t.start) / (t.arrive - t.start)) : 1;
    u.x = t.fromX + (centre(u.c) - t.fromX) * f;
    u.y = t.fromY + (centre(u.r) - t.fromY) * f;
    if (w.tick >= t.end) {
      u.transit = null;
      w.events.push({ type: 'deployed', tick: w.tick, unit: u.id });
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

function strike(w: World, e: Enemy, source: Unit, damage: number, x: number, y: number, carried: boolean): void {
  const weapon = source.kind as WeaponKind;
  const dealt = Math.min(damage, e.health);
  e.health -= dealt;
  threaten(w, e, source.id, dealt, 0);
  w.events.push({ type: 'impact', tick: w.tick, source: source.id, weapon, enemy: e.id, part: 'body', x, y, damage: dealt, carried });
  if (e.health <= 0) {
    w.kills++;
    w.events.push({ type: 'kill', tick: w.tick, enemy: e.id, kind: e.kind, source: source.id, x: e.x, y: e.y });
  }
}

function absorb(w: World, e: Enemy, source: Unit, damage: number, x: number, y: number, carried: boolean): void {
  threaten(w, e, source.id, 0, damage);
  w.events.push({ type: 'impact', tick: w.tick, source: source.id, weapon: source.kind as WeaponKind, enemy: e.id, part: 'shield', x, y, damage: 0, carried });
}

/** Swept in the target's moving frame, so nothing tunnels between ticks. */
function flyProjectiles(w: World): void {
  const kept: Projectile[] = [];
  for (const p of w.projectiles) {
    const dx = p.vx * DT;
    const dy = p.vy * DT;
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
      const source = w.units.find((u) => u.id === p.source)!;
      if (!hit) w.events.push({ type: 'wall', tick: w.tick, source: p.source, x, y });
      else if (hit.part === 'shield') absorb(w, hit.e, source, p.damage, x, y, false);
      else strike(w, hit.e, source, p.damage, x, y, false);
      continue;
    }
    p.x += dx;
    p.y += dy;
    p.left -= Math.hypot(dx, dy);
    if (p.left > 0) kept.push(p);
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

/** Where to point: at the body for rays, at the intercept for projectiles. */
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

function chooseTarget(w: World, u: Unit, spec: WeaponSpec): Enemy | null {
  let best: Enemy | null = null;
  let bestScore = -Infinity;
  for (const e of w.enemies) {
    const dx = e.x - u.x;
    const dy = e.y - u.y;
    const d = Math.hypot(dx, dy);
    if (e.y > HEIGHT || d > spec.range || rayWall(u.x, u.y, dx / d, dy / d, d) <= d) continue;
    const aim = bearing(u, spec, e);
    const worth = Math.min(1, traceShot(w, u.x, u.y, aim, spec.damage, spec.range).delivered / spec.damage);
    const s = spec.score;
    const score =
      s.exposed * worth + s.near * (1 - d / spec.range) + s.turn * (1 - Math.abs(wrap(aim - u.barrel)) / Math.PI) +
      s.progress * (1 - e.y / HEIGHT) + (u.gate.target === e.id ? s.keep : 0);
    if (score > bestScore) {
      best = e;
      bestScore = score;
    }
  }
  return best;
}

function offline(u: Unit): Gate {
  return { ...IDLE, deployed: false, charged: u.charge >= u.chargeTicks, reason: u.transit?.kind ?? 'moving' };
}

/** THE firing predicate. Both the trigger and every indicator read its result. */
export function evaluateGate(w: World, u: Unit, target: Enemy | null): Gate {
  if (u.transit) return offline(u);
  const spec = w.config.weapons[u.kind as WeaponKind];
  const charged = u.charge >= u.chargeTicks;
  if (!target) return { ...IDLE, charged };
  const aim = bearing(u, spec, target);
  const aligned = Math.abs(wrap(aim - u.barrel)) < 1e-9;
  const trace = traceShot(w, u.x, u.y, aim, spec.damage, spec.range);
  const worthy = trace.delivered >= Math.min(spec.minWorth, target.health);
  const shielded = !worthy && trace.stop.kind === 'shield';
  const fired = charged && aligned && worthy;
  return {
    deployed: true, charged, target: target.id, aligned,
    path: worthy ? 'clear' : shielded ? 'shield' : 'none',
    block: shielded ? { x: trace.stop.x, y: trace.stop.y } : null,
    fired,
    reason: fired ? 'firing' : !charged ? 'charging' : shielded ? 'shield' : 'aiming',
  };
}

function fire(w: World, u: Unit): void {
  const kind = u.kind as WeaponKind;
  const spec = w.config.weapons[kind];
  const target = u.gate.target!;
  u.charge = 0;
  u.shots++;
  u.lastShot = w.tick;
  const x0 = u.x + Math.cos(u.barrel) * 18;
  const y0 = u.y + Math.sin(u.barrel) * 18;
  if (spec.projectileSpeed) {
    w.projectiles.push({
      id: w.nextId++, source: u.id, x: u.x, y: u.y, damage: spec.damage, left: spec.range * 1.15,
      vx: Math.cos(u.barrel) * spec.projectileSpeed, vy: Math.sin(u.barrel) * spec.projectileSpeed,
    });
    w.events.push({ type: 'shot', tick: w.tick, source: u.id, weapon: kind, target, x0, y0, x1: x0, y1: y0 });
    return;
  }
  const trace = traceShot(w, u.x, u.y, u.barrel, spec.damage, spec.range);
  w.events.push({ type: 'shot', tick: w.tick, source: u.id, weapon: kind, target, x0, y0, x1: trace.stop.x, y1: trace.stop.y });
  let left = spec.damage;
  trace.hits.forEach((h, i) => {
    strike(w, h.enemy, u, h.damage, h.x, h.y, i > 0);
    left -= h.damage;
  });
  if (trace.stop.kind === 'shield') absorb(w, trace.stop.enemy!, u, left, trace.stop.x, trace.stop.y, trace.hits.length > 0);
}

/**
 * Recharge and turn once, then evaluate to a fixed point: a shot can kill the body that was
 * shielding someone else's target, so unfired guns look again before the tick closes. Nothing is
 * ever left eligible but unfired. Each gun fires at most once per tick; ties resolve in build order.
 */
function runWeapons(w: World): void {
  const guns = w.units.filter((u) => u.kind !== 'barricade');
  for (const u of guns) {
    if (u.transit) {
      u.gate = offline(u);
      continue;
    }
    const spec = w.config.weapons[u.kind as WeaponKind];
    u.charge = Math.min(u.chargeTicks, u.charge + 1);
    const target = chooseTarget(w, u, spec);
    if (target) u.barrel = rotateToward(u.barrel, bearing(u, spec, target), spec.traverse * DT);
    u.gate = { ...u.gate, target: target?.id ?? null, fired: false };
  }
  const waiting = new Set(guns.filter((u) => !u.transit));
  let changed = true;
  while (changed) {
    changed = false;
    for (const u of waiting) {
      const spec = w.config.weapons[u.kind as WeaponKind];
      const target = w.enemies.find((e) => e.id === u.gate.target) ?? chooseTarget(w, u, spec);
      u.gate = evaluateGate(w, u, target);
      if (!u.gate.fired) continue;
      waiting.delete(u);
      fire(w, u);
      const before = w.enemies.length;
      w.enemies = w.enemies.filter((e) => e.health > 0);
      if (w.enemies.length < before) changed = true;
    }
  }
}

function settle(w: World): void {
  if (w.integrity !== null && w.integrity <= 0) w.outcome = 'lost';
  else if (w.spawned === w.setup.spawns.length && !w.enemies.length) {
    // Even an empty assault gets a moment of watch, so "nobody came" is visible.
    if (w.tick >= 3 * TICK_RATE) w.outcome = 'won';
  }
}
