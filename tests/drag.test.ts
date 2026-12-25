import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { ENCOUNTERS, STUDIES, buildSetup, type RunConfig, type StudyId } from '../src/scenarios';
import { CONFIG, CONFIG_HASH, DT, SIM_VERSION, type Config } from '../src/sim/config';
import { dragAt, travel, type Field } from '../src/sim/field';
import { capture, worldDigest } from '../src/sim/frame';
import { wrap } from '../src/sim/geometry';
import { checkTick } from '../src/sim/invariants';
import { describeFrame, explainEntity, gateLanes, heldBy } from '../src/sim/observe';
import { makeRecipe, parseRecipe, runRecipe } from '../src/sim/recipe';
import { Recorder } from '../src/sim/recorder';
import { Tally, type RunSummary } from '../src/sim/summary';
import { runTrialNow, type Comparison } from '../src/sim/trial';
import { createWorld, issue, step, type Enemy, type LayoutItem, type Setup, type World } from '../src/sim/world';

const SLOW = 1 - CONFIG.well.strength;
const R = CONFIG.well.radius;
const item = (kind: LayoutItem['kind'], c: number, r: number, facing = 0): LayoutItem => ({ kind, c, r, facing });

/** An empty yard with chosen machines. The one scheduled enemy never comes. */
function bench(layout: LayoutItem[], over: Partial<Config> = {}): World {
  const setup: Setup = { seed: 1, layout, budget: 9999, integrity: null, spawns: [{ tick: 1e9, kind: 'carrier' }], config: { ...CONFIG, ...over } };
  return createWorld(setup);
}
function put(w: World, x: number, y: number, over: Partial<Enemy> = {}): Enemy {
  const kind = over.kind ?? 'carrier';
  const health = w.config.enemies[kind].health;
  const e: Enemy = {
    id: w.nextId++, kind, x, y, px: x, py: y, heading: -Math.PI / 2, lane: 0, health, maxHealth: health,
    speed: 0, shield: -Math.PI / 2, threats: [], focus: null, motion: { move: null, turn: null, owed: 0, sources: [] }, ...over,
  };
  w.enemies.push(e);
  return e;
}
const dragEvents = (w: World): object[] => w.events.filter((e) => e.type === 'drag').map(({ type, unit, enemy, speed, sources }) => ({ type, unit, enemy, speed, sources }));

const field = (source: number, x: number, multiplier = SLOW, radius = 100): Field => ({ source, x, y: 0, radius, multiplier });

describe('one calculation for every slowed thing', () => {
  it('owns its edge, and nothing beyond it', () => {
    const f = [field(1, 0)];
    expect(dragAt(f, 100, 0)).toEqual({ multiplier: SLOW, sources: [1] });
    expect(dragAt(f, 100.0001, 0)).toEqual({ multiplier: 1, sources: [] });
    expect(dragAt([], 0, 0)).toEqual({ multiplier: 1, sources: [] });
  });

  it('takes the strongest of overlapping fields, never their product, in any order', () => {
    const [weak, strong, twin] = [field(1, 0, 0.7), field(2, 10, 0.4), field(3, 20, 0.4)];
    expect(dragAt([weak, strong], 5, 0)).toEqual({ multiplier: 0.4, sources: [2] });
    expect(dragAt([strong, weak], 5, 0)).toEqual({ multiplier: 0.4, sources: [2] });
    expect(dragAt([weak, strong, twin], 5, 0)).toEqual({ multiplier: 0.4, sources: [2, 3] });
    expect(travel([strong, twin], 0, 0, 10, 0).share).toBeCloseTo(0.4, 12);
  });

  it('cuts a step at the edge, however long the step is', () => {
    const f = [field(1, 0, 0.5)];
    // 100 outside takes 100, then the rest of the time buys half as much.
    expect(travel(f, -200, 0, 150, 0).share * 150).toBeCloseTo(125, 9);
    // Out again: 50 inside costs 100 of the 150.
    expect(travel(f, 50, 0, 150, 0).share * 150).toBeCloseTo(100, 9);
    // One step over the whole field still pays for crossing it: 200 inside costs 400.
    const across = travel(f, -500, 0, 1000, 0);
    expect(across.share * 1000).toBeCloseTo(800, 9);
    expect(across.sources).toEqual([1]);
    expect(travel(f, -500, 101, 1000, 0)).toEqual({ share: 1, sources: [] });
    expect(travel(f, 0, 0, 0, 0).sources).toEqual([1]);
  });
});

describe('what a well slows', () => {
  it('a march and a plate, and says so once', () => {
    const w = bench([item('well', 11, 7)]);
    const [x, y] = [w.units[0]!.x, w.units[0]!.y];
    const inside = put(w, x, y + 40, { speed: 60, shield: Math.PI / 2 });
    const outside = put(w, x + R + 40, y, { speed: 60, shield: Math.PI / 2 });
    const [y0, x1] = [inside.y, outside.x];
    step(w);
    expect(Math.hypot(inside.x - x, inside.y - y0)).toBeCloseTo(60 * DT * SLOW, 9);
    expect(Math.hypot(outside.x - x1, outside.y - y)).toBeCloseTo(60 * DT, 9);
    const { turn } = CONFIG.enemies.carrier.shield!;
    expect(Math.abs(wrap(inside.shield - Math.PI / 2))).toBeCloseTo(turn * DT * SLOW, 9);
    expect(Math.abs(wrap(outside.shield - Math.PI / 2))).toBeCloseTo(turn * DT, 9);
    expect(inside.motion).toMatchObject({ move: SLOW, turn: SLOW, sources: [1] });
    expect(outside.motion).toMatchObject({ move: 1, turn: 1, sources: [] });
    expect(dragEvents(w)).toEqual([{ type: 'drag', unit: null, enemy: inside.id, speed: SLOW, sources: [1] }]);
    step(w);
    expect(dragEvents(w)).toEqual([]);
  });

  it('a barrel, but not its recharge', () => {
    const [free, slowed] = [bench([item('lance', 4, 7, 6)]), bench([item('lance', 4, 7, 6), item('well', 4, 9)])];
    for (const w of [free, slowed]) {
      put(w, 560, 300);
      step(w);
    }
    const turned = (w: World): number => Math.abs(wrap(w.units[0]!.barrel + Math.PI / 2));
    expect(turned(free)).toBeCloseTo(CONFIG.weapons.lance.traverse * DT, 9);
    expect(turned(slowed)).toBeCloseTo(CONFIG.weapons.lance.traverse * DT * SLOW, 9);
    for (let i = 0; i < 200; i++) for (const w of [free, slowed]) step(w);
    expect(slowed.units[0]!.charge).toBe(free.units[0]!.charge);
  });

  it('a round in flight, which still flies its full distance, hits as hard and never skips the field', () => {
    for (const projectileSpeed of [CONFIG.weapons.rattler.projectileSpeed!, 60_000]) {
      const weapons = { ...CONFIG.weapons, rattler: { ...CONFIG.weapons.rattler, projectileSpeed } };
      const fly = (layout: LayoutItem[]): { ticks: number; late: number; damage: number } => {
        const w = bench([item('rattler', 5, 7, 0), ...layout], { weapons });
        put(w, 430, 300, { shield: 0, health: 1e6 });
        w.units[0]!.charge = w.units[0]!.chargeTicks;
        let fired = 0;
        for (let i = 0; i < 600; i++) {
          step(w);
          if (!fired && w.events.some((e) => e.type === 'shot')) fired = w.tick;
          const hit = w.events.find((e) => e.type === 'impact');
          if (hit?.type === 'impact') return { ticks: w.tick - fired, late: hit.late, damage: hit.damage };
        }
        throw new Error('never landed');
      };
      const [free, slowed] = [fly([]), fly([item('well', 8, 9)])];
      expect(free.late).toBe(0);
      expect(slowed.late).toBeGreaterThan(0);
      expect(slowed.damage).toBe(free.damage);
      expect(Math.abs(slowed.ticks - free.ticks - slowed.late)).toBeLessThanOrEqual(1);
    }
  });

  it('neither a beam nor a memory', () => {
    const run = (layout: LayoutItem[]): [number, number, number] => {
      const w = bench([item('lance', 18, 8, 4), ...layout]);
      const e = put(w, 500, 340, { shield: Math.PI });
      e.threats = [{ source: 1, value: 1000 }];
      w.units[0]!.charge = w.units[0]!.chargeTicks;
      step(w);
      const beam = w.events.find((v) => v.type === 'impact');
      return [w.tick, beam?.type === 'impact' ? beam.damage : 0, e.threats[0]!.value];
    };
    expect(run([item('well', 12, 9)])).toEqual(run([]));
  });
});

describe('wells on the move', () => {
  it('have no field from the order until the tick after they land, and none while under construction', () => {
    const w = bench([item('well', 11, 7)]);
    const [e] = [put(w, 460, 300, { speed: 0.001 })];
    step(w);
    expect(e.motion.sources).toEqual([1]);
    expect(issue(w, { type: 'move', id: 1, c: 12, r: 7 })).toBeNull();
    step(w);
    expect(w.fields).toEqual([]);
    expect(dragEvents(w)).toContainEqual({ type: 'drag', unit: null, enemy: e.id, speed: 1, sources: [] });
    while (w.units[0]!.transit) {
      step(w);
      expect(w.fields).toEqual([]);
    }
    step(w);
    expect(w.fields).toHaveLength(1);
    expect(e.motion.sources).toEqual([1]);

    expect(issue(w, { type: 'place', kind: 'well', c: 4, r: 4, facing: 0 })).toBeNull();
    const built = w.units.at(-1)!;
    let ticks = 0;
    for (; built.transit; ticks++) {
      step(w);
      expect(w.fields.map((f) => f.source)).toEqual([1]);
    }
    expect(ticks).toBe(CONFIG.build.well * 120);
    step(w);
    expect(w.fields.map((f) => f.source)).toEqual([1, built.id]);
  });

  it('slow a machine that is carried through another field by exactly the time it loses there', () => {
    const trip = (layout: LayoutItem[]): number => {
      const w = bench([item('lance', 4, 7), ...layout]);
      expect(issue(w, { type: 'move', id: 1, c: 19, r: 7 })).toBeNull();
      let ticks = 0;
      for (; w.units[0]!.transit; ticks++) step(w);
      expect(w.units[0]).toMatchObject({ x: 780, y: 300 });
      return ticks;
    };
    const w = bench([item('lance', 4, 7)]);
    issue(w, { type: 'move', id: 1, c: 19, r: 7 });
    const { start, arrive } = w.units[0]!.transit!;
    const perUnit = (arrive - start) / 600;
    // The straight line passes 40 below the well's centre.
    const chord = 2 * Math.sqrt(R ** 2 - 40 ** 2);
    const lost = trip([item('well', 11, 8)]) - trip([]);
    expect(Math.abs(lost - chord * perUnit * (1 / SLOW - 1))).toBeLessThanOrEqual(1);
    expect(trip([item('well', 11, 8), item('well', 11, 6)]) - trip([])).toBe(lost); // two wells, one slowdown
  });
});

const RUN = (encounter: StudyId, seed = 1): RunConfig => ({ encounter, seed, assault: 0, rho: 0 });
const opening = (id: StudyId): LayoutItem[] => ENCOUNTERS[id].study!.start;
function play(id: StudyId, layout: LayoutItem[], seed = 1): RunSummary {
  const w = createWorld(buildSetup(RUN(id, seed), layout));
  const tally = new Tally();
  tally.observe(w);
  while (w.outcome === 'running' && w.tick < 14_400) {
    step(w);
    tally.observe(w);
  }
  return tally.summary(w);
}

describe('the Field Studies', () => {
  const moved = (c: number, r: number): LayoutItem[] => opening('study-2').map((u) => (u.kind === 'well' ? { ...u, c, r } : u));

  it('1: a well makes a third shot possible, and a barricade in its place does not', () => {
    for (const seed of [1, 2, 3]) {
      expect(play('study-1', opening('study-1'), seed)).toMatchObject({ outcome: 'lost', kills: 0 });
      for (const [c, r] of [[12, 7], [13, 9]] as const) {
        expect(play('study-1', [...opening('study-1'), item('well', c, r)], seed)).toMatchObject({ outcome: 'won', kills: 9 });
        expect(play('study-1', [...opening('study-1'), item('barricade', c, r)], seed)).toMatchObject({ outcome: 'lost', kills: 0 });
      }
    }
  });

  it('2: the same well loses where it starts and wins two cells away, and the harm is drag, not the detour', () => {
    for (const seed of [1, 2, 3]) {
      const trap = play('study-2', opening('study-2'), seed);
      expect(trap.outcome).toBe('lost');
      expect(trap.kills).toBeLessThanOrEqual(4);
      expect(trap.guns.find((g) => g.kind === 'lance')!.drag.aiming).toBeGreaterThan(240);
      const block = opening('study-2').map((u) => (u.kind === 'well' ? { ...u, kind: 'barricade' as const } : u));
      expect(play('study-2', block, seed).kills).toBeGreaterThanOrEqual(8);
      for (const [c, r] of [[12, 7], [11, 6]] as const) expect(play('study-2', moved(c, r), seed).outcome).toBe('won');
    }
  });

  it('3: opens on a losing plan that several different ideas can save', () => {
    const start = opening('study-3');
    const layouts: LayoutItem[][] = [
      [...start, item('well', 12, 8)],
      [...start, item('rattler', 11, 5)],
      [item('lance', 15, 12, 4), item('rattler', 8, 7), item('rattler', 8, 12), item('rattler', 14, 11, 4), item('rattler', 12, 6), item('well', 10, 10)],
      [item('lance', 7, 3), item('lance', 18, 7, 4), item('rattler', 9, 6), item('rattler', 14, 5, 4), item('rattler', 17, 3, 4)],
    ];
    expect(play('study-3', start).outcome).toBe('lost');
    for (const l of layouts) for (const seed of [1, 2]) expect(play('study-3', l, seed).outcome).toBe('won');
  });

  it('keep every rule of the game on every tick, wells or not', () => {
    for (const id of STUDIES) {
      const well = item('well', 12, 8);
      const w = createWorld(buildSetup(RUN(id), opening(id).some((u) => u.kind === 'well') ? opening(id) : [...opening(id), well]));
      const bad: unknown[] = [];
      for (let i = 0; i < 6000 && w.outcome === 'running'; i++) {
        if (i === 1500) expect(issue(w, { type: 'move', id: w.units.at(-1)!.id, c: 9, r: 9 })).toBeNull();
        step(w);
        bad.push(...checkTick(w));
      }
      expect(bad).toEqual([]);
    }
  });
});

describe('drag on the record', () => {
  const layout = opening('study-2');

  it('replays exactly, and watching changes nothing', () => {
    const [plain, watched] = [0, 0].map(() => createWorld(buildSetup(RUN('study-2'), layout))) as [World, World];
    const recorder = new Recorder('all');
    const tally = new Tally();
    for (let i = 0; i < 3000; i++) {
      for (const w of [plain, watched]) {
        if (i === 700) expect(issue(w, { type: 'move', id: 3, c: 12, r: 7 })).toBeNull();
        if (i === 1800) expect(issue(w, { type: 'move', id: 2, c: 18, r: 9 })).toBeNull();
      }
      step(plain);
      step(watched, recorder);
      recorder.observe(watched);
      tally.observe(watched);
      if (i % 100) continue;
      const f = capture(watched);
      for (const x of [...f.units, ...f.enemies]) explainEntity(f, recorder, x.id);
      describeFrame(f);
      expect(worldDigest(watched)).toBe(worldDigest(plain));
    }
    const { recipe, warning } = parseRecipe(JSON.stringify(makeRecipe(RUN('study-2'), layout, plain, 'test')));
    expect(warning).toBeNull();
    expect(recipe.orders).toHaveLength(2);
    expect(runRecipe(recipe).exact).toBe(true);
  });

  it('quotes the speeds and wells the rules used, and stays small', () => {
    const w = createWorld(buildSetup(RUN('study-2'), layout));
    const recorder = new Recorder('all');
    const frames = [];
    let drags = 0;
    while (w.tick < 2800) {
      step(w, recorder);
      recorder.observe(w);
      drags += w.events.filter((e) => e.type === 'drag').length;
      frames.push(capture(w));
    }
    // One when the well takes hold of a body and one when it lets go: nothing per tick.
    expect(drags).toBeLessThan(2 * (w.enemies.length + w.kills + w.leaks + w.units.length));
    const f = frames[2740 - 1]!;
    const lance = explainEntity(f, recorder, 2) as Record<string, unknown>;
    expect(lance).toMatchObject({ motion: { turn: SLOW, sources: [3] }, traverse: { full: CONFIG.weapons.lance.traverse, now: CONFIG.weapons.lance.traverse * SLOW }, lastDragChange: { type: 'drag', unit: 2, sources: [3] } });
    expect(explainEntity(f, recorder, 3)).toMatchObject({ field: { inForce: true, radius: R, multiplier: SLOW, holding: heldBy(f, 3) } });
    const held = f.enemies.find((e) => e.motion.sources.length)!;
    expect(explainEntity(f, recorder, held.id)).toMatchObject({ march: { full: held.speed, now: held.speed * SLOW }, lastDragChange: { enemy: held.id, sources: [3] } });
    expect(gateLanes(frames, 2, 2700, 2799).dragged.length).toBeGreaterThan(0);
    expect(recorder.matching({ types: ['drag'], entityIds: [3] }).length).toBe(recorder.matching({ types: ['drag'] }).length);
  });

  it('tells the two halves of a Ghost Trial apart by it', () => {
    const recipe = makeRecipe(RUN('study-2'), layout, null, 'test');
    const { comparison } = runTrialNow(recipe, { item: 3, to: { c: 12, r: 7 } }, { build: 'test', frames: false });
    expect(comparison.original.summary.outcome).toBe('lost');
    expect(comparison.ghost.summary.outcome).toBe('won');
    expect(comparison.bookmarks[0]).toMatchObject({ kind: 'drag', tick: 1, text: 'Lance 2 is slowed by Drag Well 3 in the original and is not slowed in the ghost.' });
  });

  it.each([['close-quarters', 'lost', 'won'], ['overstay', 'lost', 'won']])('the documented %s still comes out as documented', (name, before, after) => {
    const example = JSON.parse(readFileSync(new URL(`../docs/examples/${name}.json`, import.meta.url), 'utf8')) as Comparison;
    expect([example.original.summary.outcome, example.ghost.summary.outcome]).toEqual([before, after]);
    for (const side of [example.original, example.ghost]) {
      const { recipe, warning } = parseRecipe(JSON.stringify(side.recipe));
      expect(warning).toBeNull();
      expect(runRecipe(recipe).exact).toBe(true);
    }
  });
});

describe('recipes from before the well', () => {
  const old = JSON.parse(readFileSync(new URL('./fixtures/one-lance-east.v3.json', import.meta.url), 'utf8')) as Comparison;

  it('are read as they were meant, and still play to the last bit', () => {
    for (const side of [old.original, old.ghost]) {
      expect(side.recipe.version).toBe(3);
      const { recipe, warning, from } = parseRecipe(JSON.stringify(side.recipe));
      expect({ warning, from, version: recipe.version, config: recipe.config }).toEqual({ warning: null, from: 3, version: SIM_VERSION, config: CONFIG_HASH });
      expect(runRecipe(recipe).exact).toBe(true);
    }
  });

  it('cannot hold what did not exist, and keep their tuning warning', () => {
    const with3 = (over: object): string => JSON.stringify({ ...old.original.recipe, ...over });
    expect(() => parseRecipe(with3({ encounter: 'study-1' }))).toThrow(/Version 3 had no Drag Wells/);
    expect(() => parseRecipe(with3({ layout: [item('well', 12, 7)] }))).toThrow(/Version 3 had no Drag Wells/);
    expect(parseRecipe(with3({ config: 'other' })).warning).toMatch(/Tuning differs/);
  });
});
