import { describe, expect, it } from 'vitest';
import { PRESETS, buildSetup } from '../src/scenarios';
import { MAX_RECIPE_BYTES, makeRecipe, parseRecipe, runRecipe } from '../src/sim/recipe';
import { createWorld, issue, step } from '../src/sim/world';

const run = { encounter: 'challenge', seed: 42, assault: 3, rho: 0.8 } as const;
const layout = PRESETS[0]!.layout;

function played(): string {
  const w = createWorld(buildSetup(run, layout));
  for (let i = 0; i < 2000; i++) {
    if (i === 500) expect(issue(w, { type: 'place', kind: 'barricade', c: 14, r: 9, facing: 0 })).toBeNull();
    if (i === 700) expect(issue(w, { type: 'move', id: 1, c: 9, r: 7 })).toBeNull();
    step(w);
  }
  return JSON.stringify(makeRecipe(run, layout, w, 'test'));
}

describe('run recipes', () => {
  it('round-trip through JSON and reproduce the exact state', () => {
    const { recipe, warning } = parseRecipe(played());
    expect(warning).toBeNull();
    expect(recipe.orders).toHaveLength(2);
    expect(runRecipe(recipe).exact).toBe(true);
  });

  it('report a wrong version, changed tuning and hostile input readably', () => {
    const good = JSON.parse(played());
    const bad = (over: object) => () => parseRecipe(JSON.stringify({ ...good, ...over }));
    expect(bad({ version: 1 })).toThrow(/version 1; this build runs version 3/);
    expect(parseRecipe(JSON.stringify({ ...good, config: 'old' })).warning).toMatch(/Tuning differs/);
    expect(() => parseRecipe('alert(1)')).toThrow(/not valid JSON/);
    expect(() => parseRecipe('x'.repeat(MAX_RECIPE_BYTES + 1))).toThrow(/too large/);
    expect(bad({ encounter: 'constructor' })).toThrow(/Unknown encounter/);
    expect(bad({ seed: 1.5 })).toThrow(/seed/);
    expect(bad({ rho: null })).toThrow(/rho/);
    expect(bad({ tick: 1e12 })).toThrow(/tick/);
    expect(bad({ layout: [...layout, layout[0]] })).toThrow(/Occupied/);
    expect(bad({ layout: Array(9).fill(0).map((_, i) => ({ kind: 'lance', c: i + 1, r: 2, facing: 0 })) })).toThrow(/budget/);
    expect(bad({ orders: Array(2000).fill(good.orders[0]) })).toThrow(/oversized/);
  });
});
