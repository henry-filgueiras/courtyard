export const TAU = Math.PI * 2;

/** Wrap to (-pi, pi]. */
export function wrap(a: number): number {
  a %= TAU;
  if (a > Math.PI) a -= TAU;
  else if (a <= -Math.PI) a += TAU;
  return a;
}

/** Turn by at most `step`; lands exactly on `to` when within reach, so "aligned" is an equality. */
export function rotateToward(from: number, to: number, step: number): number {
  const d = wrap(to - from);
  return Math.abs(d) <= step ? wrap(to) : wrap(from + Math.sign(d) * step);
}

/** Both parameters t where o + t*d meets the circle, ascending, or null. */
export function rayCircle(
  ox: number, oy: number, dx: number, dy: number, cx: number, cy: number, r: number,
): [number, number] | null {
  const a = dx * dx + dy * dy;
  if (a === 0) return null;
  const fx = ox - cx;
  const fy = oy - cy;
  const b = fx * dx + fy * dy;
  const disc = b * b - a * (fx * fx + fy * fy - r * r);
  if (disc < 0) return null;
  const s = Math.sqrt(disc);
  return [(-b - s) / a, (-b + s) / a];
}

/** First t >= 0 at which the ray enters (or starts inside) the disc. */
export function rayDisc(ox: number, oy: number, dx: number, dy: number, cx: number, cy: number, r: number): number {
  const hit = rayCircle(ox, oy, dx, dy, cx, cy, r);
  if (!hit || hit[1] < 0) return Infinity;
  return Math.max(0, hit[0]);
}

/** First t >= 0 at which the ray crosses the arc centred on `facing`. Edges are inclusive. */
export function rayArc(
  ox: number, oy: number, dx: number, dy: number,
  cx: number, cy: number, r: number, facing: number, halfWidth: number,
): number {
  const hit = rayCircle(ox, oy, dx, dy, cx, cy, r);
  if (!hit) return Infinity;
  for (const t of hit) {
    if (t < 0) continue;
    const at = Math.atan2(oy + t * dy - cy, ox + t * dx - cx);
    if (Math.abs(wrap(at - facing)) <= halfWidth + 1e-9) return t;
  }
  return Infinity;
}
