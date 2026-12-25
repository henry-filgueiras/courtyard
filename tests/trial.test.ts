import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { PRESETS, buildSetup, type RunConfig } from '../src/scenarios';
import { differencesAt, divergences, splits, type Divergence } from '../src/sim/divergence';
import { makeRecipe, parseRecipe, runRecipe, type Recipe } from '../src/sim/recipe';
import { Roster } from '../src/sim/roster';
import { applyChange, changeProblem, compare, runTrialNow, type Change, type Comparison, type Side } from '../src/sim/trial';
import { createWorld, issue, step, type LayoutItem, type World } from '../src/sim/world';

const layoutOf = (id: string): LayoutItem[] => PRESETS.find((p) => p.id === id)!.layout;
const run: RunConfig = { encounter: 'challenge', seed: 1, assault: 0, rho: 0 };
const plan = (preset = 'flank'): Recipe => makeRecipe(run, layoutOf(preset), null, 'test');
const FACTS = { build: 'test', frames: false } as const;
/** For questions that are settled early in the battle. */
const BRIEF = { ...FACTS, horizon: 1800 } as const;
const EAST: Change = { item: 3, to: { c: 21, r: 4 } };

describe('one changed start', () => {
  it('obeys the placement and budget rules, and must be a real change', () => {
    const say = (change: Change): string | null => changeProblem(run, layoutOf('flank'), change);
    expect(say({ item: 3, to: { c: 21, r: 4 } })).toBeNull();
    expect(say({ item: 3, to: { facing: 0 } })).toBeNull();
    expect(say({ item: 3, to: { c: 12, r: 4 } })).toBe('Wall');
    expect(say({ item: 3, to: { c: 8, r: 8 } })).toBe('Occupied');
    expect(say({ item: 3, to: { c: 11, r: 0 } })).toBe('Keep the gates clear');
    expect(say({ item: 3, to: { c: 19, r: 3 } })).toMatch(/already stands/);
    expect(say({ item: 3, to: { facing: 4 } })).toMatch(/already faces/);
    expect(say({ item: 9, to: { facing: 0 } })).toMatch(/no machine 9/);
    const bars = Array.from({ length: 21 }, (_, i): LayoutItem => ({ kind: 'barricade', c: i + 1, r: 13, facing: 0 }));
    expect(changeProblem({ ...run, encounter: 'sandbox' }, [...bars, { kind: 'barricade', c: 3, r: 3, facing: 0 }], { item: 22, to: { c: 22, r: 13 } })).toBe('Would seal the route');
    expect(() => runTrialNow(plan(), { item: 3, to: { c: 12, r: 4 } }, FACTS)).toThrow('Wall');
  });

  it('turns the losing lesson into a win, and both exported recipes stand on their own', () => {
    const base = plan('sameside');
    const untouched = JSON.stringify(base);
    const { comparison: c } = runTrialNow(base, EAST, FACTS);
    expect([c.original.summary.outcome, c.ghost.summary.outcome]).toEqual(['lost', 'won']);
    expect(c.change.text).toBe('Lance 3 starts at column 21, row 4 instead of column 6, row 7');
    expect(c.ghost.recipe.layout).toEqual(applyChange(base.layout, EAST));
    for (const side of [c.original, c.ghost]) {
      const { recipe } = parseRecipe(JSON.stringify(side.recipe));
      expect(runRecipe(recipe).exact).toBe(true);
    }
    expect(JSON.stringify(base)).toBe(untouched);
    expect(runTrialNow(base, EAST, FACTS).comparison).toEqual(c);
  });

  it('keeps a frame for every tick when asked, and stops at the horizon', () => {
    const { original, ghost } = runTrialNow(plan(), { item: 3, to: { c: 17, r: 4 } }, { build: 'test', horizon: 900 });
    for (const s of [original, ghost]) {
      expect(s.frames.map((f) => f.tick)).toEqual(Array.from({ length: 901 }, (_, i) => i));
      expect(s.summary.outcome).toBe('running');
    }
  });
});

describe('who is who', () => {
  it('does not mistake renumbering for a tactical difference', () => {
    const base = plan();
    const { original } = runTrialNow(base, { item: 3, to: { c: 17, r: 4 } }, FACTS);
    // The same run again, with every enemy and projectile renumbered as an extra shot would do.
    const shift = (id: number): number => (id > 4 ? id + 1000 : id);
    const roster = new Roster();
    for (const key of original.roster.all()) roster.add(key, shift(original.roster.id(key)!), original.roster.kinds.get(key)!);
    const ROLES = ['unit', 'source', 'enemy', 'target', 'from', 'to', 'blocker', 'projectile'];
    const events = original.events.map((e) => Object.fromEntries(Object.entries(e).map(([k, v]) => [k, ROLES.includes(k) && typeof v === 'number' ? shift(v) : v]))) as unknown as Side['events'];
    const twin: Side = { ...original, roster, events, fates: original.fates.map((f) => ({ ...f, enemy: shift(f.enemy) })) };
    const c = compare(base, { item: 4, to: { facing: 2 } }, original, twin, FACTS);
    expect(c.bookmarks).toEqual([]);
    expect(c.fates).toEqual([]);
    expect(divergences(original, twin)).toEqual([]); // not on any tick, however closely one looks
    expect(c.exact).toEqual([]);
    expect(c.common.original).toEqual(c.common.ghost);
    expect(c.correspondence.filter((x) => x.original !== x.ghost).length).toBeGreaterThan(20);
  });

  it('points each bookmark at something true of both runs', () => {
    const { comparison: c, original, ghost } = runTrialNow(plan('sameside'), EAST, FACTS);
    expect(c.bookmarks.map((b) => b.kind).sort()).toEqual(['fate', 'focus', 'impact', 'shot', 'target']);
    expect(c.bookmarks.map((b) => b.tick)).toEqual(c.bookmarks.map((b) => b.tick).sort((x, y) => x - y));
    const shot = c.bookmarks.find((b) => b.kind === 'shot')!;
    for (const [side, told] of [[original, shot.original], [ghost, shot.ghost]] as const) {
      const fired = side.events.filter((e) => e.type === 'shot' && e.source === 3)[0]!;
      expect(fired).toMatchObject({ tick: told.tick, target: side.roster.id(told.value) });
    }
    const fate = c.bookmarks.find((b) => b.kind === 'fate')!;
    expect(original.fates[0]).toMatchObject({ fate: fate.original.value, tick: fate.original.tick });
    expect(ghost.fates[0]).toMatchObject({ fate: fate.ghost.value, tick: fate.ghost.tick, by: 3 });
  });

  it('reissues later orders to the same role, and reports those that no longer fit', () => {
    const w = createWorld(buildSetup(run, layoutOf('flank')));
    let bar = 0;
    while (w.tick < 1600) {
      if (w.tick === 1200) {
        expect(issue(w, { type: 'place', kind: 'barricade', c: 14, r: 9, facing: 0 })).toBeNull();
        bar = w.units.at(-1)!.id;
        expect(issue(w, { type: 'place', kind: 'barricade', c: 21, r: 4, facing: 0 })).toBeNull();
      }
      if (w.tick === 1500) expect(issue(w, { type: 'move', id: bar, c: 14, r: 10 })).toBeNull();
      step(w);
    }
    const base = makeRecipe(run, layoutOf('flank'), w, 'test');
    // Rattler 2 out of reach fires fewer rounds, so the placed barricade gets another id.
    const moved = runTrialNow(base, { item: 2, to: { c: 1, r: 1 } }, BRIEF);
    expect(moved.comparison.reproduced).toBe(true);
    expect(moved.comparison.ghost.refusedOrders).toEqual([]);
    const ghostBar = moved.ghost.roster.id('order-1')!;
    expect(ghostBar).not.toBe(bar);
    expect(moved.comparison.ghost.recipe.orders[2]).toMatchObject({ type: 'move', id: ghostBar, tick: 1500 });
    // A Lance that starts where the second barricade would go.
    const blocked = runTrialNow(base, EAST, BRIEF).comparison;
    expect(blocked.ghost.refusedOrders).toEqual([{ order: 2, tick: 1200, problem: 'Occupied' }]);
    expect(blocked.ghost.recipe.orders).toHaveLength(2);
  });
});

describe('to the exact tick', () => {
  const { comparison: c, original, ghost } = runTrialNow(plan('sameside'), EAST, { build: 'test' });

  it('finds every stretch of disagreement, and calls the end of the shorter run open', () => {
    expect(splits([[1, 'x'], [5, 'y'], [9, 'x']], [[1, 'x'], [7, 'y']], 20)).toEqual([{ from: 5, to: 7, a: 'y', b: 'x', stops: [5, 7] }, { from: 9, to: null, a: 'x', b: 'y', stops: [9] }]);
    expect(splits([[2, 'x'], [4, 'z'], [6, null]], [], 20)).toEqual([{ from: 2, to: 6, a: 'x', b: null, stops: [2, 4, 6] }]); // one stretch, in two forms
    expect(splits([[3, 'x'], [3, null]], [], 20)).toEqual([]); // changed and changed back within one tick
    expect(splits([[3, 'x']], [], 3)).toEqual([]);
  });

  it('sees what the bookmarks leave out: a flicker of three ticks, and a death one Lance sooner', () => {
    const { comparison } = runTrialNow(plan('flank'), { item: 3, to: { c: 17, r: 4 } }, FACTS);
    const [exact, lasting] = [comparison.exact, comparison.bookmarks].map((list) => (kind: string) => list.find((x) => x.kind === kind)!) as [(k: string) => Comparison['exact'][0], (k: string) => Comparison['bookmarks'][0]];
    expect(exact('focus')).toMatchObject({ lasted: 3 });
    expect(exact('focus').tick).toBeLessThan(lasting('focus').tick);
    expect(exact('fate').text).toBe('Carrier no. 1 is stopped at tick 1181 by Lance 4 in the original and is stopped at tick 1122 by Lance 3 in the ghost.');
    for (const b of comparison.bookmarks) expect(exact(b.kind).tick).toBeLessThanOrEqual(b.tick);
  });

  it('agrees with the pictures: every gate and target difference is there on its first tick and gone on its last', () => {
    const every = divergences(original, ghost).filter((d) => d.kind === 'gate' || d.kind === 'target');
    expect(every.length).toBeGreaterThan(100);
    const has = (d: Divergence, tick: number): boolean => differencesAt(original, ghost, tick).some((x) => x.subject === d.subject && x.what === (d.kind === 'gate' ? 'state' : 'target'));
    for (const d of every) {
      expect(has(d, d.tick)).toBe(true);
      expect(has(d, d.tick - 1)).toBe(false);
      if (d.lasted !== null) expect(has(d, d.tick + d.lasted)).toBe(false);
    }
  });

  it('compares one tick without a tolerance, and nothing after the shorter run', () => {
    expect(differencesAt(original, ghost, 0)).toEqual([{ subject: 'start-3', what: 'cell', original: '6, 7', ghost: '21, 4' }]);
    const shot = c.exact.find((d) => d.kind === 'shot')!;
    expect(differencesAt(original, ghost, shot.tick)).toContainEqual({ subject: 'start-3', what: 'state', original: 'blocked', ghost: 'fires' });
    expect(differencesAt(original, original, 2000)).toEqual([]);
    expect(differencesAt(original, ghost, original.end)).not.toEqual([]);
    expect(differencesAt(original, ghost, original.end + 1)).toEqual([]);
  });
});

describe('whole runs and the time they share', () => {
  it('adds up both runs over the same ticks, and the shorter one is all of itself', () => {
    const { comparison: { common, original, ghost, fates, bookmarks }, ghost: side } = runTrialNow(plan('sameside'), EAST, FACTS);
    expect(common).toMatchObject({ tick: original.summary.tick, endedFirst: 'original' });
    const { kills, leaks, standing, shots, damage, spawned } = original.summary;
    expect(common.original).toMatchObject({ kills, leaks, standing, shots, damage, arrived: spawned });
    // The longer run, stopped on that tick, is what its half of the comparison describes.
    const w = createWorld(buildSetup(run, applyChange(layoutOf('sameside'), EAST)));
    while (w.tick < common.tick) step(w);
    expect(common.ghost).toMatchObject({ kills: w.kills, leaks: w.leaks, standing: w.enemies.length, arrived: w.spawned, shots: w.units.reduce((n, u) => n + u.shots, 0) });
    expect(common.ghost.kills).toBeLessThan(ghost.summary.kills);
    // More shots over the whole run, fewer over the same time: the two questions have different answers here.
    expect(ghost.summary.shots).toBeGreaterThan(original.summary.shots);
    expect(common.ghost.shots).toBeLessThan(common.original.shots);
    // What only the longer run lived to see is marked, and is not offered as the place where they part.
    expect(fates.filter((f) => f.later)).toHaveLength(3);
    for (const f of fates) expect(f.later).toBe(f.original.fate === 'standing' && side.fates.find((x) => side.roster.key(x.enemy) === f.enemy)!.tick! > common.tick);
    for (const b of bookmarks) expect(b.tick).toBeLessThanOrEqual(common.tick);
  });

  it('knows when both stopped together', () => {
    const { common } = runTrialNow(plan(), { item: 3, to: { c: 17, r: 4 } }, { ...FACTS, horizon: 900 }).comparison;
    expect(common).toMatchObject({ tick: 900, endedFirst: null });
  });
});

describe('honesty about versions', () => {
  const recorded = (): Recipe => {
    const w: World = createWorld(buildSetup(run, layoutOf('flank')));
    while (w.tick < 600) step(w);
    return makeRecipe(run, layoutOf('flank'), w, 'test');
  };
  it('claims reproduction only for the same rules, the same tuning and the same digest', () => {
    const base = recorded();
    expect(runTrialNow(base, EAST, BRIEF).comparison).toMatchObject({ compatible: true, reproduced: true, problems: [] });
    const tuned = runTrialNow({ ...base, config: 'other-tuning' }, EAST, BRIEF).comparison;
    expect(tuned).toMatchObject({ compatible: false, reproduced: null });
    expect(tuned.problems[0]).toMatch(/tuning other-tuning/);
    expect(runTrialNow({ ...base, version: 1 }, EAST, BRIEF).comparison.problems[0]).toMatch(/simulation version 1/);
    const drifted = runTrialNow({ ...base, digest: 'ffffffffffff' }, EAST, BRIEF).comparison;
    expect(drifted).toMatchObject({ compatible: true, reproduced: false });
    expect(drifted.problems[0]).toMatch(/different state/);
  });

  it('the documented example still comes out as documented', () => {
    const example = JSON.parse(readFileSync(new URL('../docs/examples/one-lance-east.json', import.meta.url), 'utf8')) as Comparison;
    const { comparison } = runTrialNow(plan('sameside'), EAST, FACTS);
    const strip = (c: Comparison): object => ({ ...c, build: '', original: { ...c.original, recipe: { ...c.original.recipe, build: '' } }, ghost: { ...c.ghost, recipe: { ...c.ghost.recipe, build: '' } } });
    expect(strip(comparison)).toEqual(strip(example));
  });
});
