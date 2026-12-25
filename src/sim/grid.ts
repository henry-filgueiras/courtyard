import { CELL, type BuildKind } from './config';

/** '#' blocks sight, fire and walking. 'S' enemy gate, 'N' protected exit. */
const MAP = [
  '###########NN###########',
  '#......................#',
  '#......................#',
  '#......................#',
  '#....#.....####...#....#',
  '#......................#',
  '#......................#',
  '#......................#',
  '#......................#',
  '#......................#',
  '#......................#',
  '#....#...####.....#....#',
  '#......................#',
  '#......................#',
  '#......................#',
  '###########SS###########',
];

export const ROWS = MAP.length;
export const COLS = MAP[0]!.length;
export const WIDTH = COLS * CELL;
export const HEIGHT = ROWS * CELL;

const GLYPHS = MAP.join('');
export const at = (c: number, r: number): number => r * COLS + c;
export const inside = (c: number, r: number): boolean => c >= 0 && r >= 0 && c < COLS && r < ROWS;
export const isWall = (c: number, r: number): boolean => !inside(c, r) || GLYPHS[at(c, r)] === '#';
export const centre = (i: number): number => (i + 0.5) * CELL;
export const cellOf = (x: number): number => Math.floor(x / CELL);

const cells = (glyph: string): number[] => [...GLYPHS].flatMap((g, i) => (g === glyph ? [i] : []));
export const EXITS = cells('N');
export const ENTRANCES = cells('S');

export interface Occupant {
  id: number;
  kind: BuildKind;
  c: number;
  r: number;
}

export function blockedBy(occupants: readonly Occupant[]): Uint8Array {
  const b = new Uint8Array(COLS * ROWS);
  for (let i = 0; i < b.length; i++) if (GLYPHS[i] === '#') b[i] = 1;
  for (const o of occupants) b[at(o.c, o.r)] = 1;
  return b;
}

export interface Flow {
  blocked: Uint8Array;
  dist: Float64Array;
  next: Int16Array;
}

const NEIGHBOURS: [number, number, number][] = [
  [0, -1, 1], [1, 0, 1], [-1, 0, 1], [0, 1, 1],
  [1, -1, Math.SQRT2], [-1, -1, Math.SQRT2], [1, 1, Math.SQRT2], [-1, 1, Math.SQRT2],
];

/** Distances to the exit from everywhere (Dijkstra; diagonals may not cut corners). */
export function flowField(blocked: Uint8Array): Flow {
  const n = COLS * ROWS;
  const dist = new Float64Array(n).fill(Infinity);
  const next = new Int16Array(n).fill(-1);
  const open = new Set<number>();
  for (const e of EXITS) {
    dist[e] = 0;
    open.add(e);
  }
  while (open.size) {
    let cur = -1;
    for (const i of open) if (cur < 0 || dist[i]! < dist[cur]! || (dist[i] === dist[cur] && i < cur)) cur = i;
    open.delete(cur);
    const c = cur % COLS;
    const r = (cur - c) / COLS;
    for (const [dc, dr, cost] of NEIGHBOURS) {
      const nc = c + dc;
      const nr = r + dr;
      if (!inside(nc, nr) || blocked[at(nc, nr)]) continue;
      if (dc && dr && (blocked[at(nc, r)] || blocked[at(c, nr)])) continue;
      const d = dist[cur]! + cost;
      if (d < dist[at(nc, nr)]! - 1e-9) {
        dist[at(nc, nr)] = d;
        next[at(nc, nr)] = cur;
        open.add(at(nc, nr));
      }
    }
  }
  return { blocked, dist, next };
}

/** Can a body of half-width `pad` walk this straight line? */
function walkable(blocked: Uint8Array, x0: number, y0: number, x1: number, y1: number, pad: number): boolean {
  const steps = Math.ceil(Math.hypot(x1 - x0, y1 - y0) / 6);
  for (let i = 0; i <= steps; i++) {
    const x = x0 + ((x1 - x0) * i) / steps;
    const y = y0 + ((y1 - y0) * i) / steps;
    for (const sx of [-pad, pad]) {
      for (const sy of [-pad, pad]) {
        const c = cellOf(x + sx);
        const r = cellOf(y + sy);
        if (r < 0 || r >= ROWS) continue; // beyond the gates
        if (c < 0 || c >= COLS || blocked[at(c, r)]) return false;
      }
    }
  }
  return true;
}

/** Furthest point along the flow that can be reached in a straight line. */
export function waypoint(flow: Flow, x: number, y: number, lane: number, pad: number): { x: number; y: number } {
  const c = Math.min(COLS - 1, Math.max(0, cellOf(x)));
  const r = Math.min(ROWS - 1, Math.max(0, cellOf(y)));
  let cell = at(c, r);
  if (EXITS.includes(cell)) return { x, y: -CELL };
  const point = (i: number): { x: number; y: number } => ({ x: centre(i % COLS) + lane, y: centre(Math.floor(i / COLS)) });
  let best = point(flow.next[cell]! >= 0 ? flow.next[cell]! : cell);
  for (let k = 0; k < 9; k++) {
    cell = flow.next[cell]!;
    if (cell < 0) break;
    const p = point(cell);
    if (walkable(flow.blocked, x, y, p.x, p.y, pad)) best = p;
  }
  return best;
}

/** Distance along the ray to the first wall, in units of |d|. Buildings are low: only walls stop fire. */
export function rayWall(ox: number, oy: number, dx: number, dy: number, limit: number): number {
  let c = cellOf(ox);
  let r = cellOf(oy);
  const sc = Math.sign(dx);
  const sr = Math.sign(dy);
  const tdx = sc ? CELL / Math.abs(dx) : Infinity;
  const tdy = sr ? CELL / Math.abs(dy) : Infinity;
  let tx = sc ? ((sc > 0 ? c + 1 : c) * CELL - ox) / dx : Infinity;
  let ty = sr ? ((sr > 0 ? r + 1 : r) * CELL - oy) / dy : Infinity;
  for (;;) {
    let t: number;
    if (tx < ty) {
      t = tx;
      tx += tdx;
      c += sc;
    } else {
      t = ty;
      ty += tdy;
      r += sr;
    }
    if (t > limit || t === Infinity) return Infinity;
    if (r < 0 || r >= ROWS) return Infinity;
    if (isWall(c, r)) return t;
  }
}

export interface PlacementQuery {
  c: number;
  r: number;
  occupants: readonly Occupant[];
  /** The unit being moved, if any: its old cell counts as free. */
  moving?: number;
  walkers?: readonly { x: number; y: number; radius: number }[];
}

/** The one placement rule, shared by planning, live commands and imported runs. null = allowed. */
export function placementProblem(q: PlacementQuery): string | null {
  const { c, r } = q;
  if (!inside(c, r) || isWall(c, r)) return 'Wall';
  if (EXITS.includes(at(c, r)) || ENTRANCES.includes(at(c, r))) return 'Keep the gates clear';
  const others = q.occupants.filter((o) => o.id !== q.moving);
  if (others.some((o) => o.c === c && o.r === r)) return 'Occupied';
  const walkers = q.walkers ?? [];
  for (const w of walkers) {
    const nx = Math.max(c * CELL, Math.min(w.x, (c + 1) * CELL));
    const ny = Math.max(r * CELL, Math.min(w.y, (r + 1) * CELL));
    if (Math.hypot(w.x - nx, w.y - ny) < w.radius) return 'An enemy is there';
  }
  const flow = flowField(blockedBy([...others, { id: -1, kind: 'barricade', c, r }]));
  if (ENTRANCES.some((e) => flow.dist[e] === Infinity)) return 'Would seal the route';
  for (const w of walkers) {
    const cell = at(cellOf(w.x), Math.min(ROWS - 1, Math.max(0, cellOf(w.y))));
    if (flow.dist[cell] === Infinity) return 'Would trap an enemy';
  }
  return null;
}
