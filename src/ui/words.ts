import { CONFIG, type BuildKind } from '../sim/config';
import type { EnemyView, UnitView } from '../sim/frame';

export const NAMES: Record<BuildKind, string> = { rattler: 'Rattler', lance: 'Lance', barricade: 'Barricade' };

/** The gate's one primary reason, in a sentence. */
export function explain(u: UnitView, planning = false): string {
  if (u.kind === 'rattler' && u.gate.aligned && !u.transit) return 'Sustained fire.';
  switch (u.gate.reason) {
    case 'moving': return 'In transit, offline until it deploys.';
    case 'building': return 'Under construction.';
    case 'no-target': return planning ? `Reach ${CONFIG.weapons[u.kind as 'lance'].range}, recharge ${u.chargeSeconds.toFixed(2)} s.` : 'Watching. Nothing in reach.';
    case 'charging': return `Charging, ${Math.floor(u.charge * 100)}%.`;
    case 'shield': return 'Ready. Holding because armor blocks the shot.';
    case 'aiming': return 'Shot is clear. Turning to line up.';
    case 'firing': return 'Firing.';
    case 'inert': return 'Stops walkers, not shots.';
  }
}

export const healthOf = (e: EnemyView): string => `Health ${Math.ceil(e.health)} of ${e.maxHealth}.`;
