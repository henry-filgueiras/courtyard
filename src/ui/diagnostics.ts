import { CONFIG_HASH, SIM_VERSION, TICK_RATE } from '../sim/config';
import { worldDigest, type Frame } from '../sim/frame';
import { describeFrame, detach, explainEntity, toText } from '../sim/observe';
import type { Recipe } from '../sim/recipe';
import { checkQuery, type EventQuery, type Recorded, type Recorder } from '../sim/recorder';
import type { Comparison } from '../sim/trial';
import type { World } from '../sim/world';

/**
 * Everything the page can tell about itself, for programs (window.courtyardDebug) and for people (the
 * diagnostic bundle). It reads and copies. It never steps, draws a random number or hands out a live object.
 */

export const API_VERSION = 1;
const BEFORE = 1000;
const AFTER = 200;

export interface Clock {
  /** plan = nothing has run; live = showing the newest tick; replay = showing an earlier one. */
  mode: 'plan' | 'live' | 'replay';
  playing: boolean;
  speed: number;
  /** How far the world has been simulated. */
  liveTick: number;
  /** Which tick is on screen. */
  displayedTick: number;
  outcome: World['outcome'];
  /** Ticks that can still be shown and explained. */
  history: { fromTick: number; toTick: number };
  /** The Ghost Trials view is open, covering this run without changing it. */
  trialOpen: boolean;
}

export interface DiagnosticsHost {
  build: string;
  debug: boolean;
  clock(): Clock;
  frame(tick: number): Frame;
  world(): World;
  recorder(): Recorder;
  recipe(): Recipe;
  selected(): number | null;
  comparison(): Comparison | null;
}

interface Bundle {
  format: 'courtyard-diagnostic';
  [key: string]: unknown;
}

declare global {
  interface Window {
    courtyardDebug?: ReturnType<typeof createDiagnostics>['api'];
  }
}

export function createDiagnostics(host: DiagnosticsHost) {
  const about = (): object => ({
    api: API_VERSION, build: host.build, simulation: SIM_VERSION, config: CONFIG_HASH, tickRate: TICK_RATE, detail: host.debug ? 'every machine' : 'selected machine',
    clock: host.clock(),
  });
  /** Every answer is a detached copy, and a bad question gets an answer too. */
  const answer = (make: () => object): object => {
    try {
      return detach({ ok: true, ...about(), ...make() });
    } catch (error) {
      return detach({ ok: false, ...about(), error: error instanceof Error ? error.message : String(error) });
    }
  };

  function frameAt(tick: number | undefined): Frame {
    const { displayedTick, history: { fromTick, toTick } } = host.clock();
    const t = tick ?? displayedTick;
    if (!Number.isInteger(t)) throw new Error('A tick is a whole number.');
    if (t < fromTick || t > toTick) throw new Error(`Tick ${t} is not in memory. This page holds ticks ${fromTick} to ${toTick}; the recipe rebuilds the rest.`);
    return host.frame(t);
  }

  const api = Object.freeze({
    version: API_VERSION,
    /** The object only exists once it can be used; this is here to be waited for. */
    ready: true as const,

    about: (): object => answer(() => ({})),

    snapshot: (view: 'displayed' | 'live' = 'displayed'): object => answer(() => {
      if (view !== 'displayed' && view !== 'live') throw new Error('snapshot takes "displayed" or "live".');
      const { liveTick } = host.clock();
      const frame = frameAt(view === 'live' ? liveTick : undefined);
      const historical = frame.tick < liveTick;
      return {
        view, historical, frame: describeFrame(frame), digest: historical ? null : worldDigest(host.world()),
        ...(historical ? { note: 'A past frame is a picture, not a complete state. exportRun() returns what is needed to rebuild it.' } : {}),
      };
    }),

    explain: (id: number, options: { tick?: number } = {}): object => answer(() => {
      const frame = frameAt(options?.tick);
      const explanation = explainEntity(frame, host.recorder(), id);
      if (!explanation) throw new Error(`Nothing has id ${String(id)} at tick ${frame.tick}. Machines: ${frame.units.map((u) => u.id).join(', ') || 'none'}. Enemies: ${frame.enemies.map((e) => e.id).join(', ') || 'none'}.`);
      return { historical: frame.tick < host.clock().liveTick, explanation };
    }),

    events: (query: EventQuery = {}): object => answer(() => host.recorder().query(checkQuery(query))),

    exportRun: (): object => detach(bundle()),

    comparison: (): object => answer(() => ({ comparison: host.comparison() })),
  });

  function bundle(): Bundle {
    const clock = host.clock();
    const recorder = host.recorder();
    const tick = clock.displayedTick;
    const frame = host.frame(tick);
    const id = host.selected();
    const selected = id === null ? null : explainEntity(frame, recorder, id);
    const [before, after] = [recorder.matching({ toTick: tick }), recorder.matching({ fromTick: tick + 1 })];
    const items: Recorded[] = [...before.slice(-BEFORE), ...after.slice(0, AFTER)];
    const { available } = recorder.query({ limit: 1 });
    const omittedBefore = Math.max(0, before.length - BEFORE) + available.discarded;
    const omittedAfter = Math.max(0, after.length - AFTER);

    const limitations: string[] = [];
    const unexplained = (selected as { decision?: { status: string; note?: string } } | null)?.decision;
    if (id === null) limitations.push('Nothing was selected, so no single decision is explained here.');
    if (unexplained?.status === 'unavailable') limitations.push(`${unexplained.note} Rebuild it with: npm run -s probe -- <this file> --explain ${id}@${tick}`);
    if (omittedBefore) limitations.push(`${omittedBefore} earlier events are not listed. Replaying the recipe recovers them.`);
    if (omittedAfter) limitations.push(`${omittedAfter} later events are not listed.`);
    if (tick < clock.liveTick) limitations.push(`The screen showed tick ${tick}, a recording. The world had already reached tick ${clock.liveTick}, where the recipe ends.`);
    limitations.push('The recipe reproduces this run exactly in the same build and browser engine. Other engines may round differently.');
    return {
      format: 'courtyard-diagnostic', version: 1, ...about(), recipe: host.recipe(),
      view: { tick, historical: tick < clock.liveTick, frame: describeFrame(frame) },
      selected, events: { omittedBefore, omittedAfter, items }, limitations,
    };
  }

  return { api, bundleText: (): string => toText(detach(bundle())) };
}
