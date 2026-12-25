import type { Frame, UnitView } from '../sim/frame';

/**
 * Where to draw the hold markers. A hand says "this shot is blocked", so it sits on the line of the shot it is
 * about: the one the gate traced, from the gun to the armor that stops it. Where several lines meet at one body,
 * each hand slides a little way back along its own line, to where it has most room from the other lines, the
 * other hands and the machines.
 */

export interface Point {
  x: number;
  y: number;
}

export interface Hold {
  unit: number;
  /** Where the line leaves the gun. */
  from: Point;
  hand: Point;
  /** Where armor stops the shot. */
  block: Point;
  /** Bearing of the line. */
  angle: number;
}

/** The line starts beyond the muzzle. */
const MUZZLE = 36;
/** Closest and farthest a hand sits from the armor. */
const NEAR = 17;
const FAR = 92;
/** Room wanted between a hand and another gun's line, another hand, and a machine. */
export const LINE_GAP = 16;
export const HAND_GAP = 26;
const MACHINE_GAP = 32;
const STEP = 2;

export function holds(at: Pick<Frame, 'units' | 'enemies'>): Hold[] {
  const lines = at.units.flatMap((u) => {
    const end = u.gate.block ?? at.enemies.find((e) => e.id === u.gate.target);
    return u.kind === 'lance' && end ? [{ unit: u.id, from: muzzle(u, end), end }] : [];
  });
  const placed: Hold[] = [];
  for (const u of at.units) {
    const { block, charged } = u.gate;
    if (!block || !charged) continue; // ready, and armor on this exact tick is why it waits
    const angle = Math.atan2(block.y - u.y, block.x - u.x);
    const from = muzzle(u, block);
    const along = (d: number): Point => ({ x: block.x - Math.cos(angle) * d, y: block.y - Math.sin(angle) * d });
    const others = lines.filter((l) => l.unit !== u.id);
    const room = Math.min(FAR, Math.hypot(block.x - from.x, block.y - from.y) - NEAR);
    let hand = along(NEAR);
    let best = -Infinity;
    for (let d = NEAR; d <= room && best < 1; d += STEP) {
      const p = along(d);
      // Two hands must never merge into one. After that, the more room from lines and machines the better.
      const alone = Math.min(1, ...placed.map((h) => Math.hypot(p.x - h.hand.x, p.y - h.hand.y) / HAND_GAP));
      const space = alone < 1 ? alone - 1 : Math.min(
        1, ...others.map((l) => toSegment(p, l.from, l.end) / LINE_GAP), ...at.units.map((v) => Math.hypot(p.x - v.x, p.y - v.y) / MACHINE_GAP),
      );
      if (space > best) [best, hand] = [space, p];
    }
    placed.push({ unit: u.id, from, hand, block, angle });
  }
  return placed;
}

function muzzle(u: UnitView, end: Point): Point {
  const angle = Math.atan2(end.y - u.y, end.x - u.x);
  return { x: u.x + Math.cos(angle) * MUZZLE, y: u.y + Math.sin(angle) * MUZZLE };
}

export function toSegment(p: Point, a: Point, b: Point): number {
  const [dx, dy] = [b.x - a.x, b.y - a.y];
  const t = Math.min(1, Math.max(0, ((p.x - a.x) * dx + (p.y - a.y) * dy) / (dx * dx + dy * dy || 1)));
  return Math.hypot(p.x - a.x - dx * t, p.y - a.y - dy * t);
}
