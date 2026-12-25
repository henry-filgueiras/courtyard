import { digest } from '../random/identity';
import type { BuildKind, EnemyKind } from './config';
import { TICK_RATE } from './config';
import { desiredShield, type Gate, type Motion, type SimEvent, type Threat, type Transit, type World } from './world';

/** Immutable picture of one finished tick. Live play and replay draw from the same frames. */
export interface Frame {
  tick: number;
  units: UnitView[];
  enemies: EnemyView[];
  /** Velocities are the real ones, after drag. */
  projectiles: { id: number; shot: string; x: number; y: number; vx: number; vy: number; motion: Motion }[];
  events: SimEvent[];
  budget: number;
  integrity: number | null;
  kills: number;
  leaks: number;
  remaining: number;
  outcome: World['outcome'];
}

export interface UnitView {
  id: number;
  kind: BuildKind;
  c: number;
  r: number;
  x: number;
  y: number;
  barrel: number;
  charge: number;
  chargeSeconds: number;
  shots: number;
  lastShot: number;
  transit: Transit | null;
  gate: Gate;
  motion: Motion;
  blocker: number | null;
}

export interface EnemyView {
  id: number;
  kind: EnemyKind;
  x: number;
  y: number;
  heading: number;
  health: number;
  maxHealth: number;
  /** Full walking speed, in units per second. What it really does is this times motion.move. */
  speed: number;
  shield: number;
  desired: number;
  focus: number | null;
  threat: number;
  /** Remembered attackers after this tick's impacts. The focus was decided before them. */
  threats: Threat[];
  motion: Motion;
}

export function capture(w: World): Frame {
  return {
    tick: w.tick,
    units: w.units.map((u) => ({
      id: u.id, kind: u.kind, c: u.c, r: u.r, x: u.x, y: u.y, barrel: u.barrel,
      charge: u.chargeTicks ? u.charge / u.chargeTicks : 0, chargeSeconds: u.chargeTicks / TICK_RATE,
      shots: u.shots, lastShot: u.lastShot, transit: u.transit, gate: u.gate,
      motion: u.motion, blocker: u.blocker,
    })),
    enemies: w.enemies.map((e) => ({
      id: e.id, kind: e.kind, x: e.x, y: e.y, heading: e.heading, health: e.health, maxHealth: e.maxHealth, speed: e.speed,
      shield: e.shield, desired: desiredShield(w, e), focus: e.focus,
      threat: e.threats.find((t) => t.source === e.focus)?.value ?? 0,
      threats: e.threats.map((t) => ({ ...t })), motion: e.motion,
    })),
    projectiles: w.projectiles.map(({ id, shot, x, y, vx, vy, motion }) => ({ id, shot, x, y, vx: vx * (motion.move ?? 1), vy: vy * (motion.move ?? 1), motion })),
    events: w.events,
    budget: w.budget, integrity: w.integrity, kills: w.kills, leaks: w.leaks,
    remaining: w.setup.spawns.length - w.spawned + w.enemies.length,
    outcome: w.outcome,
  };
}

/** Fingerprint of the full authoritative state, for checking reproductions. */
export function worldDigest(w: World): string {
  // Labels such as a projectile's shot or a body's motion are not state, and old recipes must keep verifying.
  const projectiles = w.projectiles.map(({ id, source, x, y, damage, left, vx, vy }) => ({ id, source, x, y, damage, left, vx, vy }));
  const state = [w.tick, w.units, w.enemies, projectiles, w.budget, w.integrity, w.kills, w.leaks, w.outcome];
  return digest(JSON.stringify(state, (key, value: unknown) => (key === 'motion' || key === 'blocker' ? undefined : value)));
}
