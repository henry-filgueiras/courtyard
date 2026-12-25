import { sampleAssault } from '../random/conspirator';
import { CONFIG, TICK_RATE, type EnemyKind } from '../sim/config';
import type { LayoutItem, Setup, Spawn } from '../sim/world';

export type StudyId = 'study-1' | 'study-2' | 'study-3';
export type EncounterId = 'challenge' | 'sandbox' | 'assault' | StudyId;

export interface Encounter {
  id: EncounterId;
  name: string;
  blurb: string;
  budget: number;
  integrity: number | null;
  /** Field Studies only: the plan it opens with, and one line about what to look for. */
  study?: { start: LayoutItem[]; note: string };
}

const item = (kind: LayoutItem['kind'], c: number, r: number, facing = 6): LayoutItem => ({ kind, c, r, facing });

export const ENCOUNTERS: Record<EncounterId, Encounter> = {
  challenge: { id: 'challenge', name: 'Challenge', blurb: 'Five waves. Three breaches and the exit falls.', budget: 340, integrity: 3 },
  sandbox: { id: 'sandbox', name: 'Sandbox', blurb: 'Deep pockets, long assault, no defeat. Break things.', budget: 1200, integrity: null },
  assault: { id: 'assault', name: 'Conspirator', blurb: 'Recharge, march speed and headcount are sampled afresh each assault.', budget: 340, integrity: 2 },
  'study-1': {
    id: 'study-1', name: '1 · Overstay', blurb: 'Two Lances on one side, and 50 left to spend. Two breaches and the exit falls.', budget: 250, integrity: 2,
    study: {
      start: [item('lance', 20, 8, 4), item('lance', 20, 2, 4)],
      note: 'A carrier takes three Lance hits, and walks out after two. A Drag Well slows its march. It does not slow a recharge.',
    },
  },
  'study-2': {
    id: 'study-2', name: '2 · Close Quarters', blurb: 'The well is right where the Lance shoots. Two breaches and the exit falls.', budget: 200, integrity: 2,
    study: {
      start: [item('rattler', 6, 5, 0), item('lance', 15, 9, 4), item('well', 14, 8)],
      note: 'A sensible plan that falls. Watch the barrel and the plates, then move the well and run it again.',
    },
  },
  'study-3': {
    id: 'study-3', name: '3 · Rush Hour', blurb: 'Carriers and runners together, and no single answer. Three breaches and the exit falls.', budget: 350, integrity: 3,
    study: {
      start: [item('lance', 18, 10, 4), item('lance', 5, 12, 0), item('lance', 10, 9, 0)],
      note: 'The last 50 buys a Rattler or a Drag Well. Rebuild it all if you like, then let Ghost try the other idea.',
    },
  },
};
export const STUDIES: StudyId[] = ['study-1', 'study-2', 'study-3'];

type Group = [seconds: number, kind: EnemyKind, count: number, gap: number];

const CHALLENGE: Group[] = [
  [1, 'carrier', 1, 0],
  [13, 'carrier', 2, 2.6],
  [17, 'runner', 2, 1],
  [30, 'carrier', 3, 2.2],
  [44, 'runner', 3, 0.8],
  [46, 'carrier', 4, 1.9],
  [62, 'carrier', 8, 1.4],
  [66, 'runner', 4, 0.7],
];

const WAVES: Record<StudyId, Group[]> = {
  'study-1': [[1, 'carrier', 2, 4], [14, 'carrier', 3, 2.4], [28, 'carrier', 4, 2]],
  'study-2': [[1, 'carrier', 2, 4], [12, 'carrier', 3, 2.4], [24, 'carrier', 4, 2], [27, 'runner', 2, 1]],
  'study-3': [
    [1, 'carrier', 2, 3], [8, 'runner', 5, 0.6], [16, 'carrier', 4, 1.8], [20, 'runner', 5, 0.5],
    [32, 'carrier', 6, 1.4], [35, 'runner', 7, 0.4], [50, 'carrier', 9, 1.1], [52, 'runner', 8, 0.5],
  ],
};

function expand(groups: Group[]): Spawn[] {
  return groups
    .flatMap(([t, kind, count, gap]) => Array.from({ length: count }, (_, i) => ({ tick: Math.round((t + i * gap) * TICK_RATE), kind })))
    .sort((a, b) => a.tick - b.tick);
}

function sandboxWaves(): Group[] {
  return Array.from({ length: 30 }, (_, n): Group[] => [
    [1 + n * 15, 'carrier', 1 + Math.floor(n / 2), 1.8],
    [6 + n * 15, 'runner', n % 3 === 0 ? 0 : 1 + Math.floor(n / 3), 0.8],
  ]).flat();
}

export interface RunConfig {
  encounter: EncounterId;
  seed: number;
  assault: number;
  rho: number;
}

export function buildSetup(run: RunConfig, layout: readonly LayoutItem[]): Setup {
  const { budget, integrity } = ENCOUNTERS[run.encounter];
  const base = { seed: run.seed, layout, budget, integrity };
  if (run.encounter === 'challenge') return { ...base, spawns: expand(CHALLENGE) };
  if (run.encounter === 'sandbox') return { ...base, spawns: expand(sandboxWaves()) };
  if (run.encounter !== 'assault') return { ...base, spawns: expand(WAVES[run.encounter]) };
  const t = sampleAssault(run.seed, run.assault, run.rho);
  return { ...base, spawns: expand([[1, 'carrier', t.count, 1.8]]), lanceRecharge: t.recharge, carrierSpeed: t.speed };
}

export interface Preset {
  id: string;
  name: string;
  note: string;
  layout: LayoutItem[];
}

export const PRESETS: Preset[] = [
  {
    id: 'flank', name: 'Open flank',
    note: 'The Rattlers draw the shield west. Watch what the Lances do about it.',
    layout: [item('rattler', 8, 8, 0), item('rattler', 7, 6, 0), item('lance', 19, 3, 4), item('lance', 17, 6, 4)],
  },
  {
    id: 'sameside', name: 'Same side (a lesson)',
    note: 'Same machines, all on the west. Every gun looks into the same plate.',
    layout: [item('rattler', 8, 8, 0), item('rattler', 7, 6, 0), item('lance', 6, 7, 0), item('lance', 5, 9, 0)],
  },
  { id: 'empty', name: 'Empty yard', note: 'A clean floor.', layout: [] },
];

export const spent = (layout: readonly LayoutItem[]): number => layout.reduce((s, i) => s + CONFIG.prices[i.kind], 0);
