import { describe, expect, it } from 'vitest';
import { BASELINE, jointTails, sampleAssault, sampleBatch } from '../src/random/conspirator';
import { normalCDF, normalQuantile, poissonQuantile, truncatedNormalQuantile } from '../src/random/distributions';
import { uniform } from '../src/random/identity';

const N = 5000;
const SEED = 2024;

describe('quantiles', () => {
  it('match known values', () => {
    for (const [x, p] of [[0, 0.5], [1, 0.841344746068543], [-1.959963984540054, 0.025], [3, 0.998650101968370], [-6, 9.865876450377e-10]] as const) {
      expect(normalCDF(x)).toBeCloseTo(p, 12);
      expect(normalQuantile(p)).toBeCloseTo(x, 7);
    }
    expect(truncatedNormalQuantile(0.5, 2, 0.3, 1, 3)).toBeCloseTo(2, 12);
    expect(truncatedNormalQuantile(1e-15, 2, 0.3, 1, 3)).toBeCloseTo(1, 6);
    expect(truncatedNormalQuantile(1 - 1e-15, 2, 0.3, 1, 3)).toBeCloseTo(3, 6);
    // Poisson(4): P(0)=.018316, P(<=1)=.091578, P(<=4)=.628837
    expect([0.018, 0.0184, 0.0915, 0.0916, 0.6288, 0.6289].map((u) => poissonQuantile(u, 4))).toEqual([0, 1, 1, 2, 4, 5]);
  });
});

/** Largest gap between an empirical sample and its declared CDF. */
function ks(xs: number[], cdf: (x: number) => number): number {
  const s = [...xs].sort((a, b) => a - b);
  return Math.max(...s.map((x, i) => Math.max(Math.abs(cdf(x) - i / s.length), Math.abs(cdf(x) - (i + 1) / s.length))));
}

describe('the Conspirator', () => {
  const tails: number[] = [];
  it.each([0, 0.5, 0.85, 1])('rho = %f preserves every declared marginal', (rho) => {
    const batch = sampleBatch(SEED, N, rho);
    const { recharge: r, speed: s } = BASELINE;
    const lo = normalCDF((r.lo - r.mean) / r.sd);
    const hi = normalCDF((r.hi - r.mean) / r.sd);
    const limit = 2.2 / Math.sqrt(N);
    expect(ks(batch.map((t) => t.recharge), (x) => (normalCDF((x - r.mean) / r.sd) - lo) / (hi - lo))).toBeLessThan(limit);
    expect(ks(batch.map((t) => t.speed), (x) => (x - s.lo) / (s.hi - s.lo))).toBeLessThan(limit);
    let p = Math.exp(-4);
    for (let k = 0; k <= 9; k++) {
      expect(Math.abs(batch.filter((t) => t.count === k).length / N - p)).toBeLessThan(0.025);
      p *= 4 / (k + 1);
    }
    expect(batch.some((t) => t.count === 0)).toBe(true);
    tails.push(jointTails(batch).pair);
  });

  it('changes how often extremes coincide', () => {
    expect(tails[0]).toBeGreaterThan(0.004);
    expect(tails[0]).toBeLessThan(0.017); // independent: 0.1 * 0.1
    for (let i = 1; i < tails.length; i++) expect(tails[i]!).toBeGreaterThan(tails[i - 1]! + 0.01);
    expect(tails.at(-1)).toBeCloseTo(0.1, 1);
  });

  it('shares one percentile at rho = 1 and stays paired across settings', () => {
    const t = sampleAssault(SEED, 11, 1);
    expect(t.u[0]).toBe(t.u[1]);
    expect(t.u[1]).toBe(t.u[2]);
    const near = sampleAssault(SEED, 11, 0.3);
    const nearer = sampleAssault(SEED, 11, 0.3001);
    expect(Math.abs(near.u[0] - nearer.u[0])).toBeLessThan(1e-3);
  });

  it('is untouched by unrelated draws', () => {
    const before = sampleAssault(SEED, 4, 0.6);
    for (let i = 0; i < 50; i++) uniform(SEED, 4, 'sparkle', i);
    expect(sampleAssault(SEED, 4, 0.6)).toEqual(before);
  });
});
