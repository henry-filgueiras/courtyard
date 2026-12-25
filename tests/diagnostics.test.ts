import { describe, expect, it } from 'vitest';
import { PRESETS, buildSetup, type RunConfig } from '../src/scenarios';
import { CONFIG_HASH, SIM_VERSION } from '../src/sim/config';
import { capture, worldDigest } from '../src/sim/frame';
import { checkTick } from '../src/sim/invariants';
import { describeFrame, explainEntity, gateLanes, toText, type Span } from '../src/sim/observe';
import { parseRecipe, runRecipe } from '../src/sim/recipe';
import { Recorder, checkQuery } from '../src/sim/recorder';
import { Tally } from '../src/sim/summary';
import { createWorld, issue, step, type Enemy, type LayoutItem, type World } from '../src/sim/world';

const layoutOf = (id: string): LayoutItem[] => PRESETS.find((p) => p.id === id)!.layout;
const CHALLENGE: RunConfig = { encounter: 'challenge', seed: 1, assault: 0, rho: 0 };
const start = (preset = 'flank', run = CHALLENGE): World => createWorld(buildSetup(run, layoutOf(preset)));

/**
 * Recorded with build 88cfb14, before events carried labels and before any diagnostics existed. That was
 * simulation version 2. No wound changes another gun's mind in these battles, so version 3 plays them the same.
 */
const BEFORE: { run: RunConfig; preset: string; tick: number; kills: number; leaks: number; digest: string }[] = [
  { run: { encounter: 'challenge', seed: 1, assault: 0, rho: 0 }, preset: 'flank', tick: 10654, kills: 26, leaks: 1, digest: '8de9a7220c11' },
  { run: { encounter: 'challenge', seed: 7, assault: 0, rho: 0 }, preset: 'flank', tick: 10394, kills: 27, leaks: 0, digest: 'b3ade8da21a6' },
  { run: { encounter: 'challenge', seed: 1, assault: 0, rho: 0 }, preset: 'sameside', tick: 4243, kills: 2, leaks: 3, digest: '3ddad18327bd' },
  { run: { encounter: 'sandbox', seed: 3, assault: 0, rho: 0 }, preset: 'flank', tick: 20000, kills: 46, leaks: 0, digest: 'd7f906c32052' },
  { run: { encounter: 'assault', seed: 1, assault: 0, rho: 0.85 }, preset: 'flank', tick: 2326, kills: 4, leaks: 0, digest: '861c5d70c6d1' },
  { run: { encounter: 'assault', seed: 5, assault: 2, rho: 0.85 }, preset: 'flank', tick: 1876, kills: 2, leaks: 0, digest: '18bf571a016e' },
];
const OLD_RECIPE = "{\"format\": \"courtyard-run\", \"version\": 2, \"config\": \"9b72bebd672a\", \"build\": \"golden\", \"encounter\": \"challenge\", \"seed\": 42, \"assault\": 0, \"rho\": 0, \"layout\": [{\"kind\": \"rattler\", \"c\": 8, \"r\": 8, \"facing\": 0}, {\"kind\": \"rattler\", \"c\": 7, \"r\": 6, \"facing\": 0}, {\"kind\": \"lance\", \"c\": 19, \"r\": 3, \"facing\": 4}, {\"kind\": \"lance\", \"c\": 17, \"r\": 6, \"facing\": 4}], \"orders\": [{\"type\": \"place\", \"kind\": \"barricade\", \"c\": 14, \"r\": 9, \"facing\": 0, \"tick\": 500}, {\"type\": \"move\", \"id\": 1, \"c\": 9, \"r\": 7, \"tick\": 700}], \"tick\": 10331, \"digest\": \"75998a1eacc2\"}";

describe('diagnostics leave the game alone', () => {
  it('plays exactly as it did before diagnostics existed', () => {
    for (const { run, preset, ...was } of BEFORE) {
      const w = start(preset, run);
      while (w.outcome === 'running' && w.tick < was.tick) step(w);
      expect({ tick: w.tick, kills: w.kills, leaks: w.leaks, digest: worldDigest(w) }).toEqual(was);
    }
  });

  it('refuses a recipe from the older rules by name, although this battle never meets the changed one', () => {
    expect(() => parseRecipe(OLD_RECIPE)).toThrow('This recipe is for simulation version 2; this build runs version 4.');
    const restated = { ...JSON.parse(OLD_RECIPE), version: SIM_VERSION, config: CONFIG_HASH };
    const { recipe, warning } = parseRecipe(JSON.stringify(restated));
    expect(warning).toBeNull();
    expect(recipe.orders).toHaveLength(2);
    expect(runRecipe(recipe).exact).toBe(true);
  });

  it('gives the same world on every tick with full recording, reading and exporting', () => {
    const [plain, watched] = [start(), start()];
    const recorder = new Recorder('all');
    const tally = new Tally();
    recorder.observe(watched);
    for (let i = 0; i < 4000; i++) {
      for (const w of [plain, watched]) if (i === 900) expect(issue(w, { type: 'move', id: 2, c: 9, r: 9 })).toBeNull();
      step(plain);
      step(watched, recorder);
      recorder.observe(watched);
      tally.observe(watched);
      if (i % 50 === 0) {
        const f = capture(watched);
        describeFrame(f);
        for (const u of f.units) explainEntity(f, recorder, u.id);
        recorder.query({ limit: 50 });
        checkTick(watched);
        tally.summary(watched);
      }
      if (i % 10 === 0) expect(worldDigest(watched)).toBe(worldDigest(plain));
    }
    expect(watched.nextId).toBe(plain.nextId);
  });

  it('hands out copies: scribbling on them reaches nothing', () => {
    const w = start();
    const recorder = new Recorder('all');
    while (!w.events.some((e) => e.type === 'shot' && e.weapon === 'lance')) {
      step(w, recorder);
      recorder.observe(w);
    }
    const before = [worldDigest(w), toText(describeFrame(capture(w))), JSON.stringify(recorder.query())];
    const vandalize = (o: unknown): void => {
      if (typeof o !== 'object' || o === null) return;
      for (const k of Object.keys(o)) {
        vandalize((o as Record<string, unknown>)[k]);
        (o as Record<string, unknown>)[k] = 'spoiled';
      }
    };
    const f = capture(w);
    vandalize(describeFrame(f));
    for (const x of [...f.units, ...f.enemies]) {
      const told = explainEntity(f, recorder, x.id);
      expect(JSON.parse(JSON.stringify(told))).toEqual(told); // nothing JSON would drop or change
      vandalize(told);
    }
    expect([worldDigest(w), toText(describeFrame(capture(w))), JSON.stringify(recorder.query())]).toEqual(before);
  });
});

describe('the flight recorder', () => {
  it('links every impact, miss and kill to the shot that caused it', () => {
    const w = start();
    const recorder = new Recorder(null, Infinity);
    while (w.outcome === 'running') {
      step(w);
      recorder.observe(w);
    }
    const shots = new Map<string, { source: number; tick: number; weapon: string; met: number; dealt: number; carried: boolean[] }>();
    for (const e of recorder.matching({})) {
      if (e.type === 'shot') {
        expect(shots.has(e.shot)).toBe(false);
        shots.set(e.shot, { source: e.source, tick: e.tick, weapon: e.weapon, met: 0, dealt: 0, carried: [] });
      } else if ('shot' in e) {
        const s = shots.get(e.shot)!;
        expect(s.source).toBe(e.source);
        expect(e.tick).toBeGreaterThanOrEqual(s.tick);
        if (e.type === 'kill') continue;
        s.met++;
        if (e.type === 'impact') {
          s.dealt += e.damage;
          s.carried.push(e.carried);
        }
      }
    }
    const lances = [...shots.values()].filter((s) => s.weapon === 'lance');
    for (const s of shots.values()) if (s.weapon === 'rattler') expect(s.met).toBeLessThanOrEqual(1);
    expect(lances.some((s) => s.met > 1)).toBe(true); // overpenetration really happens in this run
    for (const s of lances) {
      expect(s.dealt).toBeLessThanOrEqual(100);
      expect(s.carried).toEqual(s.carried.map((_, i) => i > 0));
    }
    expect(recorder.query({ shots: ['1#1'] }).events.map((e) => e.type)).toEqual(['shot', 'impact']);
  });

  it('records transitions completely: folding them gives back every gate, target and focus', () => {
    const w = start('sameside');
    const gates = new Map<number, string>();
    const targets = new Map<number, number | null>();
    const focus = new Map<number, number | null>();
    const flags = (g: { deployed: boolean; charged: boolean; path: string; aligned: boolean; fired: boolean; reason: string }): string => [g.deployed, g.charged, g.path, g.aligned, g.fired, g.reason].join();
    for (const u of w.units) gates.set(u.id, flags(u.gate));
    let transitions = 0;
    while (w.outcome === 'running') {
      if (w.tick === 700) expect(issue(w, { type: 'move', id: 1, c: 9, r: 9 })).toBeNull();
      for (const e of w.tick === 700 ? w.events : []) if (e.type === 'gate') gates.set(e.unit, flags(e));
      step(w);
      for (const e of w.events) {
        if (e.type === 'gate') [transitions] = [transitions + 1, gates.set(e.unit, flags(e))];
        if (e.type === 'target') {
          if (w.tick !== 701) expect(targets.get(e.unit) ?? null).toBe(e.from);
          targets.set(e.unit, e.to);
        }
        if (e.type === 'focus') focus.set(e.enemy, e.to);
      }
      for (const u of w.units) {
        expect(gates.get(u.id)).toBe(flags(u.gate));
        if (!u.transit) expect(targets.get(u.id) ?? null).toBe(u.gate.target);
      }
      for (const e of w.enemies) if (w.config.enemies[e.kind].shield) expect(focus.get(e.id) ?? null).toBe(e.focus);
    }
    expect(transitions).toBeLessThan(w.tick * w.units.length * 0.2); // far fewer than one per gun per tick
  });

  it('stays within its limits and says what is missing', () => {
    const w = start();
    const recorder = new Recorder('all', 400, 600);
    while (w.tick < 4000) {
      step(w, recorder);
      recorder.observe(w);
    }
    const all = recorder.query({ limit: 2000 });
    expect(all.events.length).toBeLessThanOrEqual(500);
    expect(all.available.discarded).toBeGreaterThan(0);
    expect(all.missing).toEqual({ fromTick: 0, toTick: all.available.fromTick - 1 });
    expect(all.events[0]!.tick).toBeGreaterThanOrEqual(all.available.fromTick);
    expect(recorder.query({ fromTick: all.available.fromTick }).missing).toBeNull();
    expect(recorder.decision(1, 1000)).toEqual({ status: 'unavailable', why: 'discarded' });
    expect(recorder.decision(1, 4000).status).toBe('recorded');
    // Pages join up without gaps or repeats, even inside a tick.
    const seen: number[] = [];
    for (let after = 0, more = true; more;) {
      const page = recorder.query({ afterSeq: after, limit: 7 });
      seen.push(...page.events.map((e) => e.seq));
      more = page.truncated;
      after = page.nextSeq ?? 0;
    }
    expect(seen).toEqual(all.events.map((e) => e.seq));
    expect(() => checkQuery({ fromtick: 3 })).toThrow(/Unknown event filter "fromtick"/);
    expect(() => checkQuery({ limit: 0 })).toThrow(/whole number/);
    expect(() => checkQuery({ entityIds: '3' })).toThrow(/list of numbers/);
  });

  it('says so when a machine was not being watched', () => {
    const w = start();
    const recorder = new Recorder(3);
    step(w, recorder);
    recorder.observe(w);
    expect(recorder.decision(3, 1).status).toBe('recorded');
    expect(explainEntity(capture(w), recorder, 4)).toMatchObject({ decision: { status: 'unavailable', why: 'not-watched' } });
  });
});

describe('explanations quote the decision itself', () => {
  it('scores add up, the best eligible candidate wins, and the evidence matches what the shot did', () => {
    const w = start('flank', { ...CHALLENGE, seed: 7 });
    const recorder = new Recorder('all', Infinity, Infinity);
    let [held, fired, walled] = [0, 0, 0];
    while (w.tick < 6000) {
      step(w, recorder);
      recorder.observe(w);
      for (const u of w.units) {
        const d = recorder.decision(u.id, w.tick);
        if (d.status !== 'recorded') throw new Error('no detail');
        for (const s of d.decision.selections) {
          const scored = s.candidates.filter((c) => c.excluded === null);
          for (const c of scored) expect(c.terms!.exposed + c.terms!.near + c.terms!.turn + c.terms!.progress + c.terms!.keep).toBe(c.score);
          for (const c of s.candidates) if (c.excluded === 'wall') { walled++; expect(c.stop!.kind).toBe('wall'); }
          expect(s.chosen).toBe(scored.reduce<(typeof scored)[number] | null>((a, b) => (!a || b.score! > a.score! ? b : a), null)?.enemy ?? null);
        }
        const last = d.decision.evaluations.at(-1)!;
        expect(last.gate).toEqual(u.gate); // the evidence belongs to the reading the trigger obeyed
        if (u.gate.path === 'shield') {
          held++;
          expect(last.evidence!.stop).toMatchObject({ kind: 'shield', ...u.gate.block });
          expect(w.enemies.some((e) => e.id === last.evidence!.stop.enemy)).toBe(true);
        }
        if (u.kind === 'lance' && u.gate.fired) {
          fired++;
          const dealt = w.events.reduce((n, e) => n + (e.type === 'impact' && e.source === u.id ? e.damage : 0), 0);
          expect(dealt).toBe(last.evidence!.delivered);
        }
      }
    }
    expect(held).toBeGreaterThan(100);
    expect(fired).toBeGreaterThan(10);
    expect(walled).toBeGreaterThan(0);
  });

  it('keeps the first reading when a kill changes the answer within one tick', () => {
    // Gun 1 is blocked by the body that gun 2 is about to remove. Afterwards nothing is left to recompute from.
    const w = bench([LANCE_EAST, { kind: 'lance', c: 14, r: 14, facing: 6 }]);
    const [a, b] = w.units as [World['units'][0], World['units'][0]];
    const back = put(w, 460, 340, { shield: Math.PI });
    const front = put(w, 520, 340, { shield: -0.3, health: 50 });
    a.barrel = Math.PI;
    a.gate = { ...a.gate, target: back.id };
    b.barrel = Math.atan2(340 - b.y, 520 - b.x);
    b.gate = { ...b.gate, target: front.id };
    const recorder = new Recorder('all');
    step(w, recorder);
    recorder.observe(w);
    const told = explainEntity(capture(w), recorder, a.id) as { decision: { evaluations: { pass: number; gate: { reason: string }; evidence: { stop: { kind: string; enemy: number } } }[] } };
    expect(told.decision.evaluations.map((e) => [e.pass, e.gate.reason])).toEqual([[1, 'shield'], [2, 'firing']]);
    expect(told.decision.evaluations[0]!.evidence.stop).toMatchObject({ kind: 'shield', enemy: front.id });
    const order = w.events.flatMap((e) => (e.type === 'kill' ? [`kill ${e.enemy}`] : e.type === 'shot' ? [`shot ${e.shot}`] : e.type === 'gate' && e.unit === a.id ? [`gate ${e.reason} by ${e.blocker}`] : []));
    expect(order).toEqual([`gate shield by ${front.id}`, `shot ${b.id}#1`, `kill ${front.id}`, 'gate firing by null', `shot ${a.id}#1`]);
  });
});

describe('the invariant report', () => {
  it('is clean across whole battles', () => {
    for (const [preset, seed] of [['flank', 1], ['sameside', 1], ['flank', 9]] as const) {
      const w = start(preset, { ...CHALLENGE, seed });
      while (w.outcome === 'running') {
        step(w);
        expect(checkTick(w)).toEqual([]);
      }
    }
  });

  it('notices tampering', () => {
    const w = start();
    while (w.units[3]!.gate.path !== 'shield') step(w);
    w.units[3]!.gate = { ...w.units[3]!.gate, block: null };
    expect(checkTick(w).map((v) => v.rule)).toContain('obstruction-marker');
  });
});

describe('the timeline', () => {
  it('folds the recorded gates into spans, and a shot stands where all of them hold', () => {
    const w = start('sameside');
    const frames = [capture(w)];
    while (w.outcome === 'running') {
      step(w);
      frames.push(capture(w));
    }
    // Begin in the middle, as the page does once early frames have been dropped.
    const [from, to] = [1200, 4000];
    const kept = frames.slice(1000);
    for (const id of [3, 4]) {
      const lanes = gateLanes(kept, id, from, to);
      const on = (spans: Span[], t: number): boolean => spans.some(([a, b]) => a <= t && t < b);
      for (let t = from; t <= to; t++) {
        const { gate } = frames[t]!.units.find((u) => u.id === id)!;
        expect([on(lanes.charged, t), on(lanes.clear, t), on(lanes.armor, t), on(lanes.aligned, t), lanes.fired.includes(t)])
          .toEqual([gate.charged, gate.path === 'clear', gate.path === 'shield', gate.aligned, gate.fired]);
        expect(lanes.fired.includes(t)).toBe(on(lanes.charged, t) && on(lanes.clear, t) && on(lanes.aligned, t));
      }
      expect(lanes.fired).toEqual(frames.flatMap((f) => (f.tick >= from && f.tick <= to && f.events.some((e) => e.type === 'shot' && e.source === id) ? [f.tick] : [])));
      expect(lanes.fired.length).toBeGreaterThan(0);
      for (const spans of [lanes.charged, lanes.clear, lanes.armor, lanes.aligned]) spans.forEach(([a], i) => i && expect(a).toBeGreaterThan(spans[i - 1]![1])); // no needless seams
    }
    expect(gateLanes(kept, 99, from, to)).toEqual({ charged: [], clear: [], armor: [], aligned: [], dragged: [], fired: [] });
  });
});

describe('the summary', () => {
  it('agrees with the world and keeps simultaneous conditions apart', () => {
    const w = start('sameside');
    const tally = new Tally();
    tally.observe(w);
    while (w.outcome === 'running') {
      step(w);
      tally.observe(w);
    }
    const s = tally.summary(w);
    expect(s).toMatchObject({ outcome: 'lost', kills: w.kills, leaks: 3, spawned: s.kills + s.leaks + s.standing });
    expect(s.leaked).toHaveLength(3);
    for (const g of s.guns) {
      expect(g.shots).toBe(w.units.find((u) => u.id === g.unit)!.shots);
      const total = (o: Record<string, number>): number => Object.values(o).reduce((a, b) => a + b, 0);
      expect(total(g.waiting.together)).toBe(w.tick);
      expect(total(g.waiting.byReason)).toBe(w.tick);
      expect(g.waiting.together.none).toBe(g.shots);
      const overlapping = Object.entries(g.waiting.together).filter(([k]) => k.split('+').includes('charged')).reduce((n, [, v]) => n + v, 0);
      expect(g.waiting.byGate.charged).toBe(overlapping);
    }
    // Held by armor and empty at once: the HUD can only say "charging", the report keeps both.
    expect(s.guns[3]!.waiting.together['charged+path']).toBeGreaterThan(0);
  });
});

/* ---------- a small open range with stationary enemies ---------- */

const LANCE_EAST: LayoutItem = { kind: 'lance', c: 18, r: 8, facing: 4 };
function bench(layout: LayoutItem[]): World {
  const w = createWorld({ seed: 1, layout, budget: 9999, integrity: null, spawns: [{ tick: 1e9, kind: 'carrier' }] });
  for (const u of w.units) u.charge = u.chargeTicks;
  return w;
}
function put(w: World, x: number, y: number, over: Partial<Enemy>): Enemy {
  const e: Enemy = { id: w.nextId++, kind: 'carrier', x, y, px: x, py: y, heading: -Math.PI / 2, lane: 0, health: 210, maxHealth: 210, speed: 0, shield: 0, threats: [], focus: null, motion: { move: 1, turn: 1, owed: 0, sources: [] }, ...over };
  w.enemies.push(e);
  return e;
}
