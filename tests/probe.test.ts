import { spawnSync } from 'node:child_process';
import { describe, expect, it } from 'vitest';
import { PRESETS, buildSetup } from '../src/scenarios';
import { makeRecipe } from '../src/sim/recipe';
import { Recorder } from '../src/sim/recorder';
import { createWorld, step } from '../src/sim/world';

const probe = (args: string[], input = ''): { status: number | null; out: string; err: string } => {
  const r = spawnSync(process.execPath, ['bin/probe.mjs', ...args], { input, encoding: 'utf8', maxBuffer: 1e8 });
  return { status: r.status, out: r.stdout, err: r.stderr };
};
const run = { encounter: 'challenge', seed: 5, assault: 0, rho: 0 } as const;

describe('the headless runner', () => {
  it('prints one JSON document, the same one every time', () => {
    const args = ['flank', '--ticks', '2400', '--events', 'shot,kill', '--entity', '3', '--explain', '3@2000', '--invariants'];
    const [a, b] = [probe(args), probe(args)];
    expect(a).toMatchObject({ status: 0, err: '' });
    expect(b.out).toBe(a.out);
    const d = JSON.parse(a.out);
    expect(d).toMatchObject({ format: 'courtyard-probe', stopped: { tick: 2400, because: 'tick-limit' }, invariants: { ticks: 2400, violations: 0 } });
    expect(d.explanations[0]).toMatchObject({ id: 3, tick: 2000, decision: { status: 'recorded' } });
    expect(d.events.events.every((e: { type: string }) => ['shot', 'kill'].includes(e.type))).toBe(true);
  });

  it('checks a recipe against its recording and plays on when asked', () => {
    const w = createWorld(buildSetup(run, PRESETS[0]!.layout));
    while (w.tick < 1500) step(w);
    const text = JSON.stringify(makeRecipe(run, PRESETS[0]!.layout, w, 'test'));
    expect(JSON.parse(probe(['-'], text).out)).toMatchObject({ reproduced: true, stopped: { tick: 1500, because: 'recorded-tick' } });
    const on = JSON.parse(probe(['-', '--ticks', 'end', '--compact'], text).out);
    expect(on).toMatchObject({ reproduced: true, stopped: { because: 'outcome' } });
    const bundle = JSON.stringify({ format: 'courtyard-diagnostic', recipe: JSON.parse(text) });
    expect(JSON.parse(probe(['-', '--explain', '4@1100'], bundle).out).explanations[0].decision.status).toBe('recorded');
  });

  it('replays a bundle and compares what happened, not only the digest', () => {
    const recorder = new Recorder();
    const w = createWorld(buildSetup(run, PRESETS[0]!.layout));
    while (w.tick < 1500) {
      step(w);
      recorder.observe(w);
    }
    const recipe = { ...makeRecipe(run, PRESETS[0]!.layout, w, 'test'), digest: '0123456789ab' };
    const items = structuredClone(recorder.matching({}).slice(-300));
    const bundle = (): string => JSON.stringify({ format: 'courtyard-diagnostic', recipe, events: { items } });
    const same = probe(['-'], bundle());
    expect(same.status).toBe(0);
    expect(JSON.parse(same.out)).toMatchObject({ reproduced: false, recording: { events: items.length, agrees: true, firstDifference: null } });
    items[40]!.tick++;
    const other = probe(['-'], bundle());
    expect(other.status).toBe(2);
    expect(JSON.parse(other.out).recording).toMatchObject({ agrees: false, firstDifference: { recorded: { seq: items[40]!.seq } } });
  });

  it('replays a comparison and notices a claim that is not true', () => {
    const { out } = probe(['sameside', '--move', '3:21,4']);
    expect(JSON.parse(probe(['-'], out).out).verified).toMatchObject({ matches: true, exact: true, differs: [] });
    // As when an iPad's export is replayed in Node: other last bits, same battle.
    const elsewhere = JSON.parse(out);
    elsewhere.original.recipe.digest = elsewhere.ghost.recipe.digest = '0123456789ab';
    const rounded = probe(['-'], JSON.stringify(elsewhere));
    expect(rounded).toMatchObject({ status: 0, err: expect.stringContaining('round some arithmetic differently') });
    expect(JSON.parse(rounded.out).verified).toMatchObject({ matches: true, exact: false });
    const lie = JSON.parse(out);
    lie.ghost.summary.leaks = 0;
    const caught = probe(['-'], JSON.stringify(lie));
    expect(caught.status).toBe(2);
    expect(JSON.parse(caught.out).verified.differs).toEqual(['ghost.summary']);
  });

  it('explains mistakes on stderr and keeps stdout empty', () => {
    for (const [args, message] of [[['nope'], /neither a preset nor a readable file/], [['flank', '--move', '3:12,4'], /Wall/], [['flank', '--move', '3'], /looks like/],
      [['flank', '--events', 'shot', '--limit', 'x'], /whole number/], [['flank', '--sped', '1'], /sped/], [[], /Usage/]] as const) {
      const r = probe([...args]);
      expect(r).toMatchObject({ status: 1, out: '' });
      expect(r.err).toMatch(message);
    }
  });
});
