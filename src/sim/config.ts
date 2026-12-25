import { digest } from '../random/identity';

/** The single source of truth for gameplay constants. Distances in board units, times in seconds. */
export const TICK_RATE = 120;
export const DT = 1 / TICK_RATE;
export const CELL = 40;

const deg = Math.PI / 180;

export type WeaponKind = 'rattler' | 'lance';
export type BuildKind = WeaponKind | 'barricade' | 'well';
export type EnemyKind = 'carrier' | 'runner';

export interface WeaponSpec {
  range: number;
  traverse: number;
  damage: number;
  /** Seconds from empty to ready. */
  recharge: number;
  /** Below this delivered damage (or the target's remaining health, if less) a shot is held. */
  minWorth: number;
  /** null = immediate ray. */
  projectileSpeed: number | null;
  /** Generic target scoring. No weapon knows that any other weapon exists. */
  score: { exposed: number; near: number; turn: number; progress: number; keep: number };
}

export interface EnemySpec {
  radius: number;
  health: number;
  speed: number;
  shield: { radius: number; halfWidth: number; turn: number } | null;
}

export const CONFIG = {
  weapons: {
    rattler: {
      range: 270, traverse: 220 * deg, damage: 5, recharge: 0.125, minWorth: 0, projectileSpeed: 640,
      score: { exposed: 0.5, near: 1, turn: 0.3, progress: 0.4, keep: 0.35 },
    },
    lance: {
      range: 440, traverse: 75 * deg, damage: 100, recharge: 2, minWorth: 45, projectileSpeed: null,
      score: { exposed: 1.2, near: 0.2, turn: 0.5, progress: 0.8, keep: 0.25 },
    },
  } satisfies Record<WeaponKind, WeaponSpec> as Record<WeaponKind, WeaponSpec>,
  enemies: {
    carrier: { radius: 11, health: 210, speed: 36, shield: { radius: 22, halfWidth: 80 * deg, turn: 105 * deg } },
    runner: { radius: 8, health: 45, speed: 66, shield: null },
  } satisfies Record<EnemyKind, EnemySpec> as Record<EnemyKind, EnemySpec>,
  threat: {
    perImpact: 2,
    perDamage: 0.25,
    perBlocked: 0.4,
    /** Seconds for remembered threat to fall by 1/e. */
    memory: 1.6,
    /** A rival must exceed the current focus by this factor to turn the shield. */
    switchFactor: 1.3,
    floor: 1,
  },
  /** Mechanical drag: a deployed well takes this share of speed from everything that moves or turns inside its circle. */
  well: { radius: 110, strength: 0.6 },
  /** Optional mechanic: damage left over after a kill carries on along the ray. Set false to remove. */
  overpenetration: true,
  prices: { rattler: 50, lance: 100, barricade: 10, well: 50 } as Record<BuildKind, number>,
  relocate: { speed: 85, deploy: 0.8 },
  build: { rattler: 2, lance: 3, barricade: 1.5, well: 2 } as Record<BuildKind, number>,
  laneJitter: 6,
};

export type Config = typeof CONFIG;
export const isWeapon = (kind: BuildKind): kind is WeaponKind => kind === 'rattler' || kind === 'lance';
/** 4: adds the Drag Well. A battle without one plays as it did under version 3. */
export const SIM_VERSION = 4;
export const CONFIG_HASH = digest(JSON.stringify(CONFIG) + SIM_VERSION);
