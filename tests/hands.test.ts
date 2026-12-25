import { describe, expect, it } from 'vitest';
import { HAND_GAP, LINE_GAP, holds, toSegment, type Hold } from '../src/render/hands';
import { PRESETS, buildSetup } from '../src/scenarios';
import { capture, type Frame } from '../src/sim/frame';
import { createWorld, step } from '../src/sim/world';

const run = { encounter: 'challenge', seed: 1, assault: 0, rho: 0 } as const;
function* battle(preset: string): Generator<Frame> {
  const w = createWorld(buildSetup(run, PRESETS.find((p) => p.id === preset)!.layout));
  while (w.outcome === 'running') {
    step(w);
    yield capture(w);
  }
}
const at = (preset: string, tick: number): Frame => [...battle(preset)].find((f) => f.tick === tick)!;
const apart = (a: Hold, b: Hold): number => Math.hypot(a.hand.x - b.hand.x, a.hand.y - b.hand.y);

describe('hold markers', () => {
  it('belong to exactly the guns that armor is holding, each on the line of its own traced shot', () => {
    for (const preset of ['flank', 'sameside']) {
      let seen = 0;
      for (const f of battle(preset)) {
        const found = holds(f);
        expect(found.map((h) => h.unit)).toEqual(f.units.filter((u) => u.gate.charged && u.gate.path === 'shield').map((u) => u.id));
        for (const h of found) {
          seen++;
          const u = f.units.find((x) => x.id === h.unit)!;
          expect(h.block).toEqual(u.gate.block);
          expect(toSegment(h.hand, h.from, h.block)).toBeLessThan(1e-6);
          // The line starts at this gun and runs along the shot, wherever the barrel happens to point.
          expect(toSegment(h.from, u, h.block)).toBeLessThan(1e-6);
        }
      }
      expect(seen).toBeGreaterThan(100);
    }
  });

  it('never merge, although both guns of the lesson look at one plate for most of the battle', () => {
    let both = 0;
    for (const f of battle('sameside')) {
      const [a, b] = holds(f);
      if (!a || !b) continue;
      both++;
      expect(apart(a, b)).toBeGreaterThanOrEqual(HAND_GAP);
    }
    expect(both).toBeGreaterThan(2000);
  });

  it('stay with the gun that waits while its neighbor fires', () => {
    // On both ticks Lance 4 fires and Lance 3 is held; on the first, Lance 3 has not finished turning.
    for (const [tick, aligned] of [[2498, false], [3291, true]] as const) {
      const f = at('sameside', tick);
      const [three, four] = [f.units[2]!, f.units[3]!];
      expect(four.gate.fired).toBe(true);
      expect(three.gate).toMatchObject({ charged: true, path: 'shield', fired: false, aligned });
      const found = holds(f);
      expect(found.map((h) => h.unit)).toEqual([three.id]);
      const beam = f.events.find((e) => e.type === 'shot' && e.source === four.id)!;
      if (beam.type !== 'shot') throw new Error('no beam');
      expect(toSegment(found[0]!.hand, { x: beam.x0, y: beam.y0 }, { x: beam.x1, y: beam.y1 })).toBeGreaterThan(LINE_GAP);
    }
  });
});
