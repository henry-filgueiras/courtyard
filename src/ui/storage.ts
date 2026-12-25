import { parseLayout } from '../sim/recipe';
import { ENCOUNTERS, STUDIES, buildSetup, type EncounterId, type StudyId } from '../scenarios';
import { createWorld, type LayoutItem } from '../sim/world';

/** Preferences and the last plans. Any failure (blocked storage, old or damaged data) means defaults. */
export interface Saved {
  /** The plan shared by every encounter that is not a Field Study. */
  layout: LayoutItem[] | null;
  /** Each study keeps its own. */
  studies: Partial<Record<StudyId, LayoutItem[]>>;
  encounter: EncounterId;
  rho: number;
  tips: boolean;
}

const KEY = 'courtyard.v2';

/** One damaged plan costs that plan and nothing else. */
function plan(value: unknown, encounter: EncounterId): LayoutItem[] | null {
  try {
    const layout = parseLayout(value);
    createWorld(buildSetup({ encounter, seed: 1, assault: 0, rho: 0 }, layout));
    return layout;
  } catch {
    return null;
  }
}

export function load(): Saved {
  const saved: Saved = { layout: null, studies: {}, encounter: 'challenge', rho: 0.85, tips: true };
  try {
    const o = JSON.parse(localStorage.getItem(KEY) ?? 'null') as Record<string, unknown> | null;
    if (!o || typeof o !== 'object') return saved;
    if (typeof o.encounter === 'string' && Object.hasOwn(ENCOUNTERS, o.encounter)) saved.encounter = o.encounter as EncounterId;
    if (typeof o.rho === 'number' && o.rho >= 0 && o.rho <= 1) saved.rho = o.rho;
    saved.tips = o.tips !== false;
    saved.layout = plan(o.layout, ENCOUNTERS[saved.encounter].study ? 'sandbox' : saved.encounter);
    const studies = (typeof o.studies === 'object' && o.studies !== null ? o.studies : {}) as Record<string, unknown>;
    for (const id of STUDIES) {
      const kept = plan(studies[id], id);
      if (kept) saved.studies[id] = kept;
    }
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
