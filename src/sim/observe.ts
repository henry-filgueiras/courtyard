import { CONFIG, TICK_RATE } from './config';
import type { EnemyView, Frame, UnitView } from './frame';
import type { Decision, Recorder } from './recorder';
import type { Evidence, Gate } from './world';

/** Plain-data views of frames and recorded decisions. Everything returned here is detached and JSON-safe. */

export type GateName = 'deployed' | 'charged' | 'target' | 'path' | 'aligned';
export const GATES: readonly GateName[] = ['deployed', 'charged', 'target', 'path', 'aligned'];

type Conditions = Pick<Gate, GateName>;

/** All five conditions at once. null = not evaluated, because an earlier one left nothing to measure. */
export function gateStates(g: Conditions): Record<GateName, boolean | null> {
  const known = g.target !== null;
  return {
    deployed: g.deployed, charged: g.charged, target: g.deployed ? known : null,
    path: known ? g.path === 'clear' : null, aligned: known ? g.aligned : null,
  };
}

export const closedGates = (g: Conditions): GateName[] => {
  const states = gateStates(g);
  return GATES.filter((k) => states[k] === false);
};

/** A copy that shares nothing with the original and holds only what JSON can. */
export const detach = <T>(value: T): T => JSON.parse(JSON.stringify(value)) as T;

export function describeUnit(u: UnitView): object {
  const { id, kind, c, r, x, y, barrel, charge, shots, lastShot, transit, gate } = u;
  const gun = kind !== 'barricade';
  return {
    id, kind, cell: { c, r }, x, y, transit, shots, lastShot: lastShot < 0 ? null : lastShot,
    ...(gun ? {
      barrel, target: gate.target, reason: gate.reason, gates: gateStates(gate), waitingOn: closedGates(gate), fired: gate.fired, block: gate.block,
      charge: { fraction: charge, seconds: u.chargeSeconds, readyInTicks: Math.round((1 - charge) * u.chargeSeconds * TICK_RATE) },
    } : { reason: gate.reason }),
  };
}

export function describeFrame(f: Frame): object {
  const { tick, outcome, budget, integrity, kills, leaks, remaining, enemies, projectiles } = f;
  return detach({ tick, outcome, budget, integrity, kills, leaks, remaining, units: f.units.map(describeUnit), enemies, projectiles });
}

const WHY = {
  'not-watched': 'Candidate detail was not being recorded for this machine at this tick. It is recorded for the selected machine, or for every machine with ?debug=1.',
  discarded: 'Candidate detail for this tick has been discarded to stay within its memory limit.',
};

/** Why a machine did what it did on one tick, or what an enemy's plate is responding to. null = nobody by that id. */
export function explainEntity(frame: Frame, recorder: Recorder, id: number): object | null {
  const u = frame.units.find((x) => x.id === id);
  if (u) return detach(explainUnit(u, frame.tick, recorder));
  const e = frame.enemies.find((x) => x.id === id);
  return e ? detach(explainEnemy(e, frame.tick, recorder)) : null;
}

function explainUnit(u: UnitView, tick: number, recorder: Recorder): object {
  if (u.kind === 'barricade') return { entity: 'unit', tick, ...describeUnit(u) };
  const detail = recorder.decision(u.id, tick);
  const spec = CONFIG.weapons[u.kind];
  return {
    entity: 'unit', tick, ...describeUnit(u),
    // A straight ray at the instant of the decision. For projectiles it is a forecast: the plate may move first.
    delivery: spec.projectileSpeed ? 'projectile' : 'immediate',
    lastTargetChange: recorder.latest('target', u.id, tick), lastGateChange: recorder.latest('gate', u.id, tick),
    decision: detail.status === 'recorded' ? { status: 'recorded', ...finalReading(detail.decision), ...detail.decision } : { ...detail, note: WHY[detail.why] },
  };
}

/** The reading the trigger obeyed: the last evaluation of the tick. */
export function finalReading(d: Decision): { final: Evidence | null; blocker: Evidence['stop'] | null } {
  const last = d.evaluations.at(-1);
  const final = last?.evidence ?? null;
  return { final, blocker: last && final && last.gate.path !== 'clear' ? final.stop : null };
}

function explainEnemy(e: EnemyView, tick: number, recorder: Recorder): object {
  const { switchFactor, floor, memory } = CONFIG.threat;
  return {
    entity: 'enemy', tick, ...e,
    lastFocusChange: recorder.latest('focus', e.id, tick),
    rule: { switchFactor, floor, memorySeconds: memory, note: 'The focus is chosen before this tick\'s impacts are added to the threats listed here.' },
  };
}

/** JSON with one line per simple object, so an event list reads like a log and still parses. */
export function toText(value: unknown, pad = ''): string {
  const flat = (v: unknown): boolean => typeof v !== 'object' || v === null || Object.values(v).every((x) => typeof x !== 'object' || x === null);
  if (flat(value)) return JSON.stringify(value);
  const inner = `${pad} `;
  const rows = Array.isArray(value) ? value.map((v) => inner + toText(v, inner))
    : Object.entries(value as object).filter(([, v]) => v !== undefined).map(([k, v]) => `${inner}${JSON.stringify(k)}: ${toText(v, inner)}`);
  return `${Array.isArray(value) ? '[' : '{'}\n${rows.join(',\n')}\n${pad}${Array.isArray(value) ? ']' : '}'}`;
}

/* ---------- a machine's conditions over time ---------- */

/** From the first tick on which something held up to, but not including, the first on which it did not. */
export type Span = [from: number, to: number];

export interface Lanes {
  charged: Span[];
  /** The shot would have been worth firing. */
  clear: Span[];
  /** Armor stood in the way. Neither this nor `clear` holds while there is no target. */
  armor: Span[];
  aligned: Span[];
  /** Ticks on which it fired. */
  fired: number[];
}

/** Folds the gate that was recorded on each tick into spans. Reads the decision; never makes it again. */
export function gateLanes(frames: readonly Frame[], unit: number | null, from: number, to: number): Lanes {
  const lanes: Lanes = { charged: [], clear: [], armor: [], aligned: [], fired: [] };
  const first = frames[0]?.tick ?? 0;
  for (let t = Math.max(from, first); t <= to; t++) {
    const gate = frames[t - first]?.units.find((u) => u.id === unit)?.gate;
    if (!gate) continue;
    const states = gateStates(gate);
    const mark = (lane: Span[], on: boolean | null): void => {
      if (!on) return;
      const last = lane.at(-1);
      if (last?.[1] === t) last[1] = t + 1;
      else lane.push([t, t + 1]);
    };
    mark(lanes.charged, states.charged);
    mark(lanes.clear, states.path);
    mark(lanes.armor, gate.path === 'shield');
    mark(lanes.aligned, states.aligned);
    if (gate.fired) lanes.fired.push(t);
  }
  return lanes;
}
