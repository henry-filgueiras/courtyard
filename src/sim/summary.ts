import type { BuildKind, EnemyKind } from './config';
import { TICK_RATE, isWeapon } from './config';
import { GATES, closedGates, gateStates, slowed, type GateName } from './observe';
import type { Reason, World } from './world';

export interface GunSummary {
  unit: number;
  kind: BuildKind;
  cell: { c: number; r: number };
  shots: number;
  damage: number;
  kills: number;
  /** Impacts, by what they met. A shot can have several, or none. */
  impacts: { body: number; shield: number };
  missed: number;
  waiting: {
    /** Ticks by the single reason the HUD shows. */
    byReason: Partial<Record<Reason, number>>;
    /** Ticks each condition was false. These overlap, because conditions fail together. */
    byGate: Record<GateName, number>;
    /** Ticks by the exact set of false conditions. These do not overlap. */
    together: Record<string, number>;
  };
  targets: { acquired: number; switched: number; /** Switches made because the old target was gone. */ forced: number; released: number };
  /**
   * Ticks spent slowed by wells. These are things that were so at the same time, not a finding that the well
   * was to blame: some of the turning would have been needed anyway.
   */
  drag: {
    /** Standing in a field. */
    ticks: number;
    /** Charged, with a clear shot, and still turning toward it slowly. */
    aiming: number;
    /** Charged, and stopped by a plate that was itself turning slowly. */
    behindPlate: number;
    /** Rounds that lost a tick or more on the way. */
    lateRounds: number;
  };
  /** Ticks of first opportunities; null = never. */
  first: { target: number | null; ready: number | null; heldByArmor: number | null; clearLine: number | null; shot: number | null; damage: number | null };
}

export interface WellSummary {
  unit: number;
  cell: { c: number; r: number };
  /** Ticks on which its field was in force. */
  ticks: number;
  /** Different enemies it slowed, and the ticks that adds up to over all of them. */
  enemies: number;
  enemyTicks: number;
}

export interface Fate {
  enemy: number;
  index: number;
  kind: EnemyKind;
  spawned: number;
  fate: 'killed' | 'leaked' | 'standing';
  tick: number | null;
  by: number | null;
  shot: string | null;
}

export interface RunSummary {
  tick: number;
  seconds: number;
  outcome: World['outcome'];
  integrity: number | null;
  spawned: number;
  kills: number;
  leaks: number;
  standing: number;
  shots: number;
  damage: number;
  leaked: { enemy: number; index: number; kind: EnemyKind; tick: number }[];
  guns: GunSummary[];
  wells: WellSummary[];
}

/** Adds up a run while it is played. Reads the world after each tick and never writes to it. */
export class Tally {
  readonly fates: Fate[] = [];
  private readonly guns = new Map<number, GunSummary>();
  private readonly byEnemy = new Map<number, Fate>();
  private readonly wells = new Map<number, WellSummary & { met: Set<number> }>();
  private tick = -1;
  private seen = 0;

  observe(w: World): void {
    const fresh = w.tick !== this.tick;
    const events = fresh ? w.events : w.events.slice(this.seen);
    this.tick = w.tick;
    this.seen = w.events.length;
    for (const u of w.units) {
      if (isWeapon(u.kind) && !this.guns.has(u.id)) this.guns.set(u.id, blank(u.id, u.kind));
      if (u.kind === 'well' && !this.wells.has(u.id)) this.wells.set(u.id, { unit: u.id, cell: { c: u.c, r: u.r }, ticks: 0, enemies: 0, enemyTicks: 0, met: new Set() });
    }
    const gone = (enemy: number): boolean => this.byEnemy.get(enemy)?.fate !== 'standing';
    for (const e of events) {
      if (e.type === 'spawn') {
        const f: Fate = { enemy: e.enemy, index: e.index, kind: e.kind, spawned: e.tick, fate: 'standing', tick: null, by: null, shot: null };
        this.fates.push(f);
        this.byEnemy.set(e.enemy, f);
      } else if (e.type === 'leak') Object.assign(this.byEnemy.get(e.enemy)!, { fate: 'leaked', tick: e.tick });
      else if (e.type === 'kill') {
        Object.assign(this.byEnemy.get(e.enemy)!, { fate: 'killed', tick: e.tick, by: e.source, shot: e.shot });
        this.guns.get(e.source)!.kills++;
      } else if (e.type === 'impact') {
        const g = this.guns.get(e.source)!;
        g.impacts[e.part]++;
        g.damage += e.damage;
        if (e.damage > 0) g.first.damage ??= e.tick;
        if (e.late >= 1) g.drag.lateRounds++;
      } else if (e.type === 'wall' || e.type === 'spent') {
        const g = this.guns.get(e.source)!;
        g.missed++;
        if (e.late >= 1) g.drag.lateRounds++;
      }
      else if (e.type === 'shot') {
        const g = this.guns.get(e.source)!;
        g.shots++;
        g.first.shot ??= e.tick;
      } else if (e.type === 'target') {
        const t = this.guns.get(e.unit)!.targets;
        if (e.from === null) t.acquired++;
        else if (e.to === null) t.released++;
        else {
          t.switched++;
          if (gone(e.from)) t.forced++;
        }
      }
    }
    if (fresh && w.tick) {
      for (const f of w.fields) this.wells.get(f.source)!.ticks++;
      for (const e of w.enemies) for (const id of e.motion.sources) {
        const well = this.wells.get(id)!;
        well.enemies = well.met.add(e.id).size;
        well.enemyTicks++;
      }
    }
    for (const u of w.units) {
      const well = this.wells.get(u.id);
      if (well) well.cell = { c: u.c, r: u.r };
      const g = this.guns.get(u.id);
      if (!g) continue;
      g.cell = { c: u.c, r: u.r };
      if (!fresh || w.tick === 0) continue;
      const states = gateStates(u.gate);
      const { byReason, byGate, together } = g.waiting;
      byReason[u.gate.reason] = (byReason[u.gate.reason] ?? 0) + 1;
      for (const k of GATES) if (states[k] === false) byGate[k]++;
      const key = closedGates(u.gate).join('+') || 'none';
      together[key] = (together[key] ?? 0) + 1;
      if (slowed(u.motion)) {
        g.drag.ticks++;
        if (states.charged && states.path && !states.aligned) g.drag.aiming++;
      }
      const plate = u.blocker === null || !states.charged ? undefined : w.enemies.find((e) => e.id === u.blocker)?.motion;
      if (plate && slowed(plate) && Math.abs(plate.owed) > 1e-9) g.drag.behindPlate++;
      if (states.target) {
        g.first.target ??= w.tick;
        if (states.charged) g.first.ready ??= w.tick;
        if (states.path) g.first.clearLine ??= w.tick;
        if (states.charged && u.gate.path === 'shield') g.first.heldByArmor ??= w.tick;
      }
    }
  }

  summary(w: World): RunSummary {
    const guns = [...this.guns.values()].map((g) => structuredClone(g));
    const sum = (f: (g: GunSummary) => number): number => guns.reduce((n, g) => n + f(g), 0);
    return {
      tick: w.tick, seconds: w.tick / TICK_RATE, outcome: w.outcome, integrity: w.integrity,
      spawned: w.spawned, kills: w.kills, leaks: w.leaks, standing: w.enemies.length,
      shots: sum((g) => g.shots), damage: sum((g) => g.damage),
      leaked: this.fates.filter((f) => f.fate === 'leaked').map(({ enemy, index, kind, tick }) => ({ enemy, index, kind, tick: tick! })),
      guns, wells: [...this.wells.values()].map(({ unit, cell, ticks, enemies, enemyTicks }) => ({ unit, cell, ticks, enemies, enemyTicks })),
    };
  }
}

const blank = (unit: number, kind: BuildKind): GunSummary => ({
  unit, kind, cell: { c: 0, r: 0 }, shots: 0, damage: 0, kills: 0, impacts: { body: 0, shield: 0 }, missed: 0,
  waiting: { byReason: {}, byGate: { deployed: 0, charged: 0, target: 0, path: 0, aligned: 0 }, together: {} },
  targets: { acquired: 0, switched: 0, forced: 0, released: 0 },
  drag: { ticks: 0, aiming: 0, behindPlate: 0, lateRounds: 0 },
  first: { target: null, ready: null, heldByArmor: null, clearLine: null, shot: null, damage: null },
});
