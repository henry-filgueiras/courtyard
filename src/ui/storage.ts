import { parseLayout } from '../sim/recipe';
import { ENCOUNTERS, buildSetup, type EncounterId } from '../scenarios';
import { createWorld, type LayoutItem } from '../sim/world';

/** Preferences and the last plan. Any failure (blocked storage, old or damaged data) means defaults. */
export interface Saved {
  layout: LayoutItem[] | null;
  encounter: EncounterId;
  rho: number;
  tips: boolean;
}

const KEY = 'courtyard.v2';

export function load(): Saved {
  const saved: Saved = { layout: null, encounter: 'challenge', rho: 0.85, tips: true };
  try {
    const o = JSON.parse(localStorage.getItem(KEY) ?? 'null') as Record<string, unknown> | null;
    if (!o || typeof o !== 'object') return saved;
    if (typeof o.encounter === 'string' && Object.hasOwn(ENCOUNTERS, o.encounter)) saved.encounter = o.encounter as EncounterId;
    if (typeof o.rho === 'number' && o.rho >= 0 && o.rho <= 1) saved.rho = o.rho;
    saved.tips = o.tips !== false;
    const layout = parseLayout(o.layout);
    createWorld(buildSetup({ encounter: saved.encounter, seed: 1, assault: 0, rho: 0 }, layout));
    saved.layout = layout;
  } catch {
    /* fall through to defaults */
  }
  return saved;
}

export function save(s: Saved): void {
  try {
    localStorage.setItem(KEY, JSON.stringify(s));
  } catch {
    /* storage unavailable: the session still works */
  }
}
