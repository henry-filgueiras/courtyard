import { normalCDF, normalQuantile, poissonQuantile, truncatedNormalQuantile, uniformQuantile } from './distributions';
import { uniform } from './identity';

/** Declared marginals. The Conspirator may never change these: only how they move together. */
export const BASELINE = {
  recharge: { mean: 2, sd: 0.3, lo: 1, hi: 3 },
  speed: { lo: 26, hi: 54 },
  count: { mean: 4 },
} as const;

export interface AssaultTuple {
  recharge: number;
  speed: number;
  count: number;
  /** Percentiles behind each value, in tuple order. */
  u: [number, number, number];
}

const SLOTS = ['recharge', 'speed', 'count'] as const;

/**
 * One-factor Gaussian copula. H and every epsilon are keyed by identity and do not depend
 * on rho, so the same assault under two personalities is a paired comparison.
 */
export function sampleAssault(seed: number, assault: number, rho: number): AssaultTuple {
  const shared = normalQuantile(uniform(seed, assault, 'conspirator', 'H'));
  const u = SLOTS.map((slot) => {
    const own = normalQuantile(uniform(seed, assault, 'conspirator', slot));
    return normalCDF(Math.sqrt(rho) * shared + Math.sqrt(1 - rho) * own);
  }) as [number, number, number];
  const { recharge: r, speed: s, count: n } = BASELINE;
  return {
    recharge: truncatedNormalQuantile(u[0], r.mean, r.sd, r.lo, r.hi),
    speed: uniformQuantile(u[1], s.lo, s.hi),
    count: poissonQuantile(u[2], n.mean),
    u,
  };
}

export function sampleBatch(seed: number, n: number, rho: number): AssaultTuple[] {
  return Array.from({ length: n }, (_, i) => sampleAssault(seed, i, rho));
}

export interface TailReport {
  /** Slow recharge AND fast march, both in their own worst tenth. */
  pair: number;
  /** ...and a crowd of 7 or more as well. */
  triple: number;
}

export function jointTails(batch: AssaultTuple[]): TailReport {
  const slow = truncatedNormalQuantile(0.9, 2, 0.3, 1, 3);
  const fast = uniformQuantile(0.9, BASELINE.speed.lo, BASELINE.speed.hi);
  let pair = 0;
  let triple = 0;
  for (const t of batch) {
    if (t.recharge >= slow && t.speed >= fast) {
      pair++;
      if (t.count >= 7) triple++;
    }
  }
  return { pair: pair / batch.length, triple: triple / batch.length };
}
