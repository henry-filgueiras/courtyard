/** Standard normal CDF (G. West 2005 / Hart 1968, double precision). */
export function normalCDF(x: number): number {
  const z = Math.abs(x);
  let c = 0;
  if (z <= 37) {
    const e = Math.exp((-z * z) / 2);
    if (z < 7.07106781186547) {
      let n = 3.52624965998911e-2 * z + 0.700383064443688;
      n = n * z + 6.37396220353165;
      n = n * z + 33.912866078383;
      n = n * z + 112.079291497871;
      n = n * z + 221.213596169931;
      n = n * z + 220.206867912376;
      let d = 8.83883476483184e-2 * z + 1.75566716318264;
      d = d * z + 16.064177579207;
      d = d * z + 86.7807322029461;
      d = d * z + 296.564248779674;
      d = d * z + 637.333633378831;
      d = d * z + 793.826512519948;
      d = d * z + 440.413735824752;
      c = (e * n) / d;
    } else {
      const f = z + 1 / (z + 2 / (z + 3 / (z + 4 / (z + 0.65))));
      c = e / (f * 2.506628274631);
    }
  }
  return x > 0 ? 1 - c : c;
}

/** Inverse standard normal CDF (Acklam, refined by one Halley step). */
export function normalQuantile(p: number): number {
  if (p <= 0) return -Infinity;
  if (p >= 1) return Infinity;
  const tail = (q: number): number =>
    (((((-7.784894002430293e-3 * q - 0.3223964580411365) * q - 2.400758277161838) * q - 2.549732539343734) * q +
      4.374664141464968) * q + 2.938163982698783) /
    ((((7.784695709041462e-3 * q + 0.3224671290700398) * q + 2.445134137142996) * q + 3.754408661907416) * q + 1);
  let x: number;
  if (p < 0.02425) x = tail(Math.sqrt(-2 * Math.log(p)));
  else if (p > 1 - 0.02425) x = -tail(Math.sqrt(-2 * Math.log(1 - p)));
  else {
    const q = p - 0.5;
    const r = q * q;
    x =
      ((((((-39.69683028665376 * r + 220.9460984245205) * r - 275.9285104469687) * r + 138.357751867269) * r -
        30.66479806614716) * r + 2.506628277459239) * q) /
      (((((-54.47609879822406 * r + 161.5858368580409) * r - 155.6989798598866) * r + 66.80131188771972) * r -
        13.28068155288572) * r + 1);
  }
  const u = (normalCDF(x) - p) * Math.sqrt(2 * Math.PI) * Math.exp((x * x) / 2);
  return Number.isFinite(u) ? x - u / (1 + (x * u) / 2) : x;
}

/** Normal(mean, sd) conditioned on [lo, hi]: truncation is part of the distribution, not a clamp. */
export function truncatedNormalQuantile(u: number, mean: number, sd: number, lo: number, hi: number): number {
  const a = normalCDF((lo - mean) / sd);
  const b = normalCDF((hi - mean) / sd);
  const x = mean + sd * normalQuantile(a + u * (b - a));
  return x < lo ? lo : x > hi ? hi : x; // guards rounding at the exact endpoints only
}

export function uniformQuantile(u: number, lo: number, hi: number): number {
  return lo + u * (hi - lo);
}

/** Generalized inverse CDF: the smallest k with P(X <= k) >= u. Zero is a real outcome. */
export function poissonQuantile(u: number, mean: number): number {
  let k = 0;
  let p = Math.exp(-mean);
  let c = p;
  while (c < u && k < 200) {
    k++;
    p *= mean / k;
    c += p;
  }
  return k;
}
