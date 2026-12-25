import { closedGates } from './observe';
import { isWeapon } from './config';
import { evaluateGate, type World } from './world';

export interface Violation {
  tick: number;
  unit: number;
  rule: 'eligible-but-unfired' | 'fired-while-ineligible' | 'shot-count' | 'obstruction-marker' | 'stale-target' | 'stale-reading';
  detail: string;
}

/**
 * Checks one finished tick. The second half asks evaluateGate again about the finished world: every gun that
 * did not fire must still get the answer its indicator is showing. Asking has no side effects.
 */
export function checkTick(w: World): Violation[] {
  const found: Violation[] = [];
  for (const u of w.units) {
    if (!isWeapon(u.kind)) continue;
    const say = (rule: Violation['rule'], detail: string): void => void found.push({ tick: w.tick, unit: u.id, rule, detail });
    const g = u.gate;
    const closed = closedGates(g);
    const shots = w.events.filter((e) => e.type === 'shot' && e.source === u.id).length;
    if (shots > 1) say('shot-count', `${shots} shots in one tick`);
    if (!shots && !closed.length) say('eligible-but-unfired', 'every condition held and nothing was fired');
    if (shots && closed.length) say('fired-while-ineligible', `fired while waiting on ${closed.join(', ')}`);
    if (g.fired !== shots > 0) say('shot-count', `the gate says fired=${g.fired}, the events say ${shots}`);
    if ((g.block !== null) !== (g.path === 'shield')) say('obstruction-marker', `marker ${g.block ? 'shown' : 'absent'} with path "${g.path}"`);
    if (shots || !g.deployed) continue;
    const target = w.enemies.find((e) => e.id === g.target) ?? null;
    if (g.target !== null && !target) {
      say('stale-target', `still aimed at enemy ${g.target}, which is gone`);
      continue;
    }
    const now = evaluateGate(w, u, target).gate;
    if (now.fired) say('eligible-but-unfired', 'the finished tick satisfies every condition');
    else if (JSON.stringify(now) !== JSON.stringify(g)) say('stale-reading', `shows ${closed.join('+') || 'none'}, now ${closedGates(now).join('+') || 'none'}`);
  }
  return found;
}
