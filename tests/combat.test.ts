import { describe, expect, it } from 'vitest';
import { uniform } from '../src/random/identity';
import { PRESETS, buildSetup } from '../src/scenarios';
import { CONFIG, type Config } from '../src/sim/config';
import { capture, worldDigest } from '../src/sim/frame';
import { rayArc, rayDisc, wrap } from '../src/sim/geometry';
import { checkTick } from '../src/sim/invariants';
import { createWorld, issue, step, traceShot, type Enemy, type LayoutItem, type Setup, type Unit, type World } from '../src/sim/world';

const deg = Math.PI / 180;
const preset = (id: string): LayoutItem[] => PRESETS.find((p) => p.id === id)!.layout;
const run = { encounter: 'challenge', seed: 7, assault: 0, rho: 0 } as const;

/** An open stretch of courtyard with chosen guns and one hand-placed, stationary enemy. */
function bench(layout: LayoutItem[], config: Config = CONFIG): World {
  const setup: Setup = { seed: 1, layout, budget: 9999, integrity: null, spawns: [{ tick: 1e9, kind: 'carrier' }], config };
  return createWorld(setup);
}
function put(w: World, x: number, y: number, over: Partial<Enemy> = {}): Enemy {
  const kind = over.kind ?? 'carrier';
  const health = w.config.enemies[kind].health;
  const e: Enemy = {
    id: w.nextId++, kind, x, y, px: x, py: y, heading: -Math.PI / 2, lane: 0, health, maxHealth: health,
    speed: 0, shield: -Math.PI / 2, threats: [], focus: null, motion: { move: 1, turn: 1, owed: 0, sources: [] }, ...over,
  };
  w.enemies.push(e);
  return e;
}
const LANCE_EAST: LayoutItem = { kind: 'lance', c: 18, r: 8, facing: 4 }; // centre (740, 340)
const ready = (w: World): void => w.units.forEach((u) => (u.charge = u.chargeTicks));

describe('first clear tick', () => {
  it('holds while armour blocks, then fires exactly once on the tick the plate clears', () => {
    const w = bench([LANCE_EAST]);
    const lance = w.units[0]!;
    ready(w);
    // Plate faces the lance; a remembered attacker due west pulls it round.
    const e = put(w, 500, 340, { shield: 0 });
    const west = issue(w, { type: 'place', kind: 'barricade', c: 5, r: 8, facing: 0 });
    expect(west).toBeNull();
    e.threats = [{ source: w.units[1]!.id, value: 1e6 }];
    const half = CONFIG.enemies.carrier.shield!.halfWidth;
    let fired = 0;
    let held = 0;
    for (let i = 0; i < 200; i++) {
      step(w);
      const covered = Math.abs(wrap(e.shield)) <= half + 1e-9;
      const shots = w.events.filter((v) => v.type === 'shot').length;
      if (fired === 0) {
        expect(lance.gate.path === 'shield').toBe(covered);
        expect(lance.gate.block !== null).toBe(covered);
        expect(shots).toBe(covered ? 0 : 1);
      }
      if (covered) held++;
      fired += shots;
      if (fired) break;
    }
    expect(held).toBeGreaterThan(20);
    expect(fired).toBe(1);
    expect(lance.charge).toBe(0);
    expect(lance.gate).toMatchObject({ fired: true, path: 'clear', block: null });
    step(w);
    expect(w.events.some((v) => v.type === 'shot')).toBe(false);
  });

  it('keeps turning, with no obstruction marker, when the shot is clear but not aligned', () => {
    const w = bench([{ ...LANCE_EAST, facing: 6 }]);
    ready(w);
    put(w, 500, 340, { shield: Math.PI });
    const lance = w.units[0]!;
    const need = Math.ceil(90 / (75 / 120));
    for (let i = 1; i <= need; i++) {
      step(w);
      const shot = w.events.some((v) => v.type === 'shot');
      expect(shot).toBe(i === need);
      expect(lance.gate.block).toBeNull();
      if (!shot) expect(lance.gate).toMatchObject({ path: 'clear', aligned: false, reason: 'aiming' });
    }
  });

  it('never leaves a gun eligible but unfired, nor a stale marker, across whole battles', () => {
    for (const id of ['flank', 'sameside']) {
      const w = createWorld(buildSetup(run, preset(id)));
      while (w.outcome === 'running') {
        step(w);
        for (const u of w.units) {
          const g = u.gate;
          const shot = w.events.some((e) => e.type === 'shot' && e.source === u.id);
          expect(g.fired).toBe(shot);
          expect(g.deployed && g.charged && g.aligned && g.path === 'clear').toBe(shot);
          expect(g.block !== null).toBe(g.path === 'shield');
          if (!shot && g.target !== null) expect(w.enemies.some((e) => e.id === g.target)).toBe(true);
          if (g.path === 'shield' && !shot) {
            // Re-ask the geometry from scratch: the marker must describe the finished tick.
            const t = w.enemies.find((e) => e.id === g.target)!;
            const trace = traceShot(w, u.x, u.y, Math.atan2(t.y - u.y, t.x - u.x), 100, 440);
            expect(trace.stop.kind).toBe('shield');
          }
        }
      }
    }
  });

  it('re-evaluates waiting guns when a kill clears their line in the same tick', () => {
    const w = bench([LANCE_EAST, { kind: 'lance', c: 14, r: 14, facing: 6 }]);
    ready(w);
    const [a, b] = w.units as [World['units'][0], World['units'][0]];
    const back = put(w, 460, 340, { shield: Math.PI }); // exposed to the east, behind the blocker
    put(w, 520, 340, { shield: -0.3, health: 50 }); // plate toward gun a, flank toward gun b
    a.barrel = Math.PI;
    a.gate = { ...a.gate, target: back.id };
    b.barrel = Math.atan2(340 - b.y, 520 - b.x);
    b.gate = { ...b.gate, target: back.id + 1 };
    step(w);
    const shooters = w.events.flatMap((e) => (e.type === 'shot' ? [e.source] : []));
    expect(shooters).toEqual([b.id, a.id]);
    expect(back.health).toBe(back.maxHealth - 100);
  });
});

describe('a wound counts on the tick it happens', () => {
  const EAST_AND_WEST: LayoutItem[] = [LANCE_EAST, { kind: 'lance', c: 5, r: 8, facing: 0 }];
  const shooters = (w: World): number[] => w.events.flatMap((e) => (e.type === 'shot' ? [e.source] : []));
  /** Both guns look at the same body along the same row. The eastern one is first in build order, so it reads first. */
  const duel = (front: number, target: number): { w: World; east: Unit; west: Unit; near: Enemy } => {
    const w = bench(EAST_AND_WEST);
    ready(w);
    const near = put(w, 560, 340, { shield: Math.PI, health: front });
    const far = put(w, 500, 340, { shield: 0, health: target });
    const [east, west] = w.units as [Unit, Unit];
    east.barrel = Math.PI;
    for (const u of [east, west]) u.gate = { ...u.gate, target: far.id };
    return { w, east, west, near };
  };

  it('can make a waiting shot worthwhile, which is then fired at once', () => {
    // 30 damage is too little against 130 health. The western shot leaves 30, and now it is enough.
    const { w, east, west } = duel(30, 130);
    step(w);
    expect(shooters(w)).toEqual([west.id, east.id]);
    expect(checkTick(w)).toEqual([]);
    step(w);
    expect(shooters(w)).toEqual([]);
  });

  it('can spoil a line that read as clear, and the indicator says so on the same tick', () => {
    // A runner's worth of body in front is reason enough to fire, until another gun has nearly finished it.
    const w = bench([LANCE_EAST, { kind: 'lance', c: 14, r: 14, facing: 6 }]);
    ready(w);
    const [a, b] = w.units as [Unit, Unit];
    a.charge = 0;
    a.barrel = Math.PI;
    const front = put(w, 560, 340, { shield: Math.PI, health: 130 });
    const back = put(w, 500, 340, { shield: 0 });
    b.barrel = Math.atan2(front.y - b.y, front.x - b.x);
    a.gate = { ...a.gate, target: back.id };
    b.gate = { ...b.gate, target: front.id };
    step(w);
    expect(shooters(w)).toEqual([b.id]);
    expect(front.health).toBe(30);
    expect(w.events.flatMap((e) => (e.type === 'gate' && e.unit === a.id ? [[e.pass, e.path]] : []))).toEqual([[1, 'clear'], [2, 'shield']]);
    expect(a.gate).toMatchObject({ charged: false, path: 'shield', reason: 'charging' });
    expect(checkTick(w)).toEqual([]);
  });

  it('leaves no stale reading in the battle where version 2 left one', () => {
    // Found by checking 200 random layouts. Lance 2 showed a clear line on tick 8784 after Lance 3 had spoiled it.
    const layout: LayoutItem[] = [{ kind: 'lance', c: 13, r: 13, facing: 5 }, { kind: 'lance', c: 16, r: 5, facing: 7 }, { kind: 'lance', c: 16, r: 8, facing: 3 }];
    const w = createWorld(buildSetup({ ...run, seed: 365993 }, layout));
    while (w.outcome === 'running') {
      step(w);
      expect(checkTick(w)).toEqual([]);
    }
    expect(w.tick).toBeGreaterThan(8784);
  });
});

describe('geometry', () => {
  it('plate edges are inclusive and the flank beyond them is open', () => {
    const half = CONFIG.enemies.carrier.shield!.halfWidth;
    const shootFrom = (bearing: number): 'shield' | 'body' => {
      const ox = Math.cos(bearing) * 200;
      const oy = Math.sin(bearing) * 200;
      const plate = rayArc(ox, oy, -ox / 200, -oy / 200, 0, 0, 22, 0, half);
      return plate <= rayDisc(ox, oy, -ox / 200, -oy / 200, 0, 0, 11) ? 'shield' : 'body';
    };
    for (const s of [1, -1]) {
      expect(shootFrom(s * half)).toBe('shield');
      expect(shootFrom(s * (half - 0.01 * deg))).toBe('shield');
      expect(shootFrom(s * (half + 0.01 * deg))).toBe('body');
    }
    expect(shootFrom(Math.PI)).toBe('body');
  });

  it('bullets are stopped by the plate and reach an exposed flank, without tunnelling', () => {
    const fast = structuredClone(CONFIG);
    fast.weapons.rattler.projectileSpeed = 12000; // 100 units per tick, far wider than any body
    for (const config of [CONFIG, fast]) {
      for (const [shield, part] of [[0, 'shield'], [Math.PI, 'body']] as const) {
        const w = bench([{ kind: 'rattler', c: 15, r: 8, facing: 4 }], config);
        ready(w);
        put(w, 500, 340, { shield });
        let first: string | null = null;
        for (let i = 0; i < 60 && !first; i++) {
          step(w);
          const hit = w.events.find((e) => e.type === 'impact');
          if (hit?.type === 'impact') first = hit.part;
        }
        expect(first).toBe(part);
      }
    }
  });

  it('walls stop beams', () => {
    const w = bench([]);
    put(w, 420, 460 - 80, { shield: Math.PI });
    expect(traceShot(w, 420, 580, -Math.PI / 2, 100, 440).stop.kind).toBe('wall');
  });

  it('leftover damage carries through a kill, and only when the rule is on', () => {
    for (const overpenetration of [true, false]) {
      const w = bench([LANCE_EAST], { ...CONFIG, overpenetration });
      ready(w);
      put(w, 560, 340, { kind: 'runner' });
      const back = put(w, 480, 340, { shield: Math.PI });
      while (!w.units[0]!.shots) step(w);
      expect(back.health).toBe(back.maxHealth - (overpenetration ? 55 : 0));
    }
  });
});

describe('tactics come from placement alone', () => {
  const play = (layout: LayoutItem[]): World => {
    const w = createWorld(buildSetup(run, layout));
    while (w.outcome === 'running') step(w);
    return w;
  };
  const mirror = (l: LayoutItem[]): LayoutItem[] => l.map((i) => ({ ...i, c: 23 - i.c, facing: (12 - i.facing) % 8 }));

  it('opposed sides hold; the same machines on one side fall, on either side', () => {
    expect(play(preset('flank')).outcome).toBe('won');
    expect(play(preset('sameside')).outcome).toBe('lost');
    expect(play(mirror(preset('flank'))).kills).toBeGreaterThan(play(mirror(preset('sameside'))).kills + 5);
  });

  it('the first Lance shot of the default layout is opened by Rattler fire', () => {
    const firstShot = (layout: LayoutItem[]): { tick: number; held: number; world: World } => {
      const w = createWorld(buildSetup(run, layout));
      let held = 0;
      while (w.outcome === 'running' && !w.events.some((e) => e.type === 'shot' && e.weapon === 'lance')) {
        step(w);
        if (w.units.some((u) => u.kind === 'lance' && u.gate.reason === 'shield')) held++;
      }
      return { tick: w.tick, held, world: w };
    };
    const real = firstShot(preset('flank'));
    expect(real.held).toBeGreaterThan(120);
    expect(real.world.enemies[0]!.threats.map((t) => real.world.units.find((u) => u.id === t.source)!.kind)).toContain('rattler');
    // Counterfactual: identical Lances with no Rattlers wait longer for a worse reason.
    const alone = firstShot(preset('flank').filter((i) => i.kind !== 'rattler'));
    expect(alone.tick).toBeGreaterThan(real.tick + 60);
    expect(play(preset('flank')).kills).toBeGreaterThan(2 * play(preset('flank').filter((i) => i.kind !== 'rattler')).kills);
  });
});

describe('determinism', () => {
  const play = (n: number, watch: (w: World) => void = () => {}): string => {
    const w = createWorld(buildSetup(run, preset('flank')));
    for (let i = 0; i < n; i++) {
      if (i === 900) issue(w, { type: 'move', id: 2, c: 9, r: 9 });
      step(w);
      watch(w);
    }
    return worldDigest(w);
  };
  it('repeats exactly; observing frames or drawing decoration changes nothing', () => {
    const plain = play(4000);
    expect(play(4000)).toBe(plain);
    expect(play(4000, (w) => { capture(w); uniform('decor', w.tick); })).toBe(plain);
  });

  it('relocation takes simulated time and the gun is offline until deployed', () => {
    const w = bench([LANCE_EAST]);
    ready(w);
    put(w, 500, 340, { shield: Math.PI });
    expect(issue(w, { type: 'move', id: 1, c: 18, r: 6 })).toBeNull();
    const u = w.units[0]!;
    expect(u).toMatchObject({ x: 740, y: 340 }); // nothing teleports at the moment of the order
    const end = u.transit!.end;
    while (w.tick < end - 1) {
      step(w);
      expect(u.gate.reason).toBe('moving');
      expect(u.shots).toBe(0);
    }
    step(w);
    expect(u).toMatchObject({ transit: null, x: 740, y: 260 });
  });

  it('refuses sealed routes, gates, walls, occupied cells and overspending', () => {
    const bars = Array.from({ length: 21 }, (_, i): LayoutItem => ({ kind: 'barricade', c: i + 1, r: 13, facing: 0 }));
    const w = bench(bars);
    const place = (c: number, r: number): string | null => issue(w, { type: 'place', kind: 'barricade', c, r, facing: 0 });
    expect(place(22, 13)).toBe('Would seal the route');
    expect(place(11, 15)).toBe('Keep the gates clear');
    expect(place(12, 4)).toBe('Wall');
    expect(place(3, 13)).toBe('Occupied');
    w.budget = 5;
    expect(place(3, 3)).toBe('Not enough budget');
    expect(w.log).toHaveLength(0);
  });
});
