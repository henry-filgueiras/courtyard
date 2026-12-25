import { rayCircle } from './geometry';

/**
 * Mechanical drag. Everything that is slowed, whatever it is, asks one of the two functions below: a body that
 * turns asks about the point it turns on, and a body that travels asks about the step it is taking.
 */

/** The circle around one deployed well. */
export interface Field {
  source: number;
  x: number;
  y: number;
  radius: number;
  /** Share of ordinary speed left inside. */
  multiplier: number;
}

const NONE: number[] = [];

/**
 * The drag at a point. The edge belongs to the field. Where fields overlap the strongest one counts, alone:
 * they never multiply. `sources` lists the wells that set the result, so equal ones are named together.
 */
export function dragAt(fields: readonly Field[], x: number, y: number): { multiplier: number; sources: number[] } {
  let multiplier = 1;
  let sources = NONE;
  for (const f of fields) {
    if (f.multiplier > multiplier || (x - f.x) ** 2 + (y - f.y) ** 2 > f.radius ** 2) continue;
    sources = f.multiplier < multiplier ? [f.source] : [...sources, f.source];
    multiplier = f.multiplier;
  }
  return { multiplier, sources };
}

/**
 * The share of a straight step that is completed in the time the whole step would ordinarily take. The step is
 * cut where it crosses an edge and each piece is walked at its own speed, so no step is too long to be slowed.
 */
export function travel(fields: readonly Field[], x: number, y: number, dx: number, dy: number): { share: number; sources: number[] } {
  if (!fields.length) return { share: 1, sources: NONE };
  const cuts = fields.flatMap((f) => rayCircle(x, y, dx, dy, f.x, f.y, f.radius) ?? []).filter((t) => t > 0 && t < 1).sort((a, b) => a - b);
  let sources = NONE;
  let time = 1;
  let from = 0;
  for (const to of [...cuts, 1]) {
    const middle = (from + to) / 2;
    const here = dragAt(fields, x + dx * middle, y + dy * middle);
    sources = union(sources, here.sources);
    const takes = (to - from) / here.multiplier;
    if (takes >= time) return { share: from + time * here.multiplier, sources };
    time -= takes;
    from = to;
  }
  return { share: 1, sources };
}

export function union(a: number[], b: number[]): number[] {
  if (!b.length || a === b) return a;
  return a.length ? [...new Set([...a, ...b])].sort((x, y) => x - y) : b;
}
