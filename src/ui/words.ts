import { CONFIG, TICK_RATE, isWeapon, type BuildKind } from '../sim/config';
import type { EnemyView, Frame, UnitView } from '../sim/frame';
import { heldBy, reasonOf, slowed } from '../sim/observe';
import type { RunSummary } from '../sim/summary';

export const NAMES: Record<BuildKind, string> = { rattler: 'Rattler', lance: 'Lance', barricade: 'Barricade', well: 'Drag Well' };

/** Speed left inside a field, as a percentage. */
const LEFT = `${Math.round((1 - CONFIG.well.strength) * 100)}%`;
export const listed = (names: string[]): string => (names.length < 2 ? names.join('') : `${names.slice(0, -1).join(', ')} and ${names.at(-1)}`);
const counted = (n: number, one: string, many = `${one}s`): string => `${n} ${n === 1 ? one : many}`;
export const called = (u: { kind: BuildKind; id: number }): string => `${NAMES[u.kind]} ${u.id}`;

/** The gate's one primary reason, in a sentence. The frame adds what the reason alone cannot say. */
export function explain(u: UnitView, planning = false, at?: Frame): string {
  if (u.kind === 'rattler' && u.gate.aligned && !u.transit) return 'Sustained fire.';
  switch (reasonOf(u)) {
    case 'moving': return u.motion.sources.length ? `In transit, slowed to ${LEFT} by a Drag Well.` : 'In transit, offline until it deploys.';
    case 'building': return 'Under construction.';
    case 'no-target': return planning ? `Reach ${CONFIG.weapons[u.kind as 'lance'].range}, recharge ${u.chargeSeconds.toFixed(2)} s.` : 'Watching. Nothing in reach.';
    case 'charging': return `Charging, ${Math.floor(u.charge * 100)}%.`;
    case 'shield': {
      const plate = at?.enemies.find((e) => e.id === u.blocker)?.motion;
      return plate && slowed(plate) && Math.abs(plate.owed) > 0.01 ? 'Ready. Holding because armor blocks the shot, and a Drag Well slows that plate.' : 'Ready. Holding because armor blocks the shot.';
    }
    case 'aiming': return slowed(u.motion) ? `Shot is clear. Turning at ${LEFT} speed, held by a Drag Well.` : 'Shot is clear. Turning to line up.';
    case 'firing': return 'Firing.';
    case 'inert': return u.kind === 'barricade' ? 'Stops walkers, not shots.' : planning || !at ? `Slows all moving and turning inside its circle to ${LEFT}, yours included.` : holding(at, u.id);
  }
}

function holding(at: Frame, well: number): string {
  const { machines, enemies, rounds } = heldBy(at, well);
  const yours = at.units.filter((u) => machines.includes(u.id) && isWeapon(u.kind)).map(called);
  const parts = [...(enemies.length ? [counted(enemies.length, 'enemy', 'enemies')] : []), ...yours, ...(rounds ? [counted(rounds, 'round')] : [])];
  return parts.length ? `Slowing ${listed(parts)}.` : 'Nothing is moving inside its circle.';
}

export const healthOf = (e: EnemyView): string => `Health ${Math.ceil(e.health)} of ${e.maxHealth}.`;

/**
 * What the wells did in a run, from its totals. It says what was so, at the same time as what; whether another
 * place would have been better is a question for Ghost.
 */
export function dragReport(s: RunSummary): string {
  if (!s.wells.length) return '';
  const said = s.wells.map((w) => `Drag Well ${w.unit} slowed ${w.enemies ? counted(w.enemies, 'enemy', 'enemies') : 'no enemies'}.`);
  const waited = (g: RunSummary['guns'][number]): number => g.drag.aiming + g.drag.behindPlate;
  const worst = s.guns.reduce<RunSummary['guns'][number] | null>((a, g) => (!a || waited(g) > waited(a) ? g : a), null);
  if (worst && waited(worst) >= TICK_RATE) {
    const time = (ticks: number): string => `${(ticks / TICK_RATE).toFixed(1)} s`;
    const { aiming, behindPlate } = worst.drag;
    const parts = [...(aiming ? [`${time(aiming)} creeping toward a clear shot`] : []), ...(behindPlate ? [`${time(behindPlate)} behind a slowed plate`] : [])];
    said.push(`${NAMES[worst.kind]} ${worst.unit}, fully charged, spent ${listed(parts)}.`);
  }
  return said.join(' ');
}
