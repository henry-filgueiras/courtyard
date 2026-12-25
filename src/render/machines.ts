import { CONFIG, type BuildKind, type EnemyKind } from '../sim/config';
import { arc, degrees, el, n, polar, set, show } from './svg';

const SEGMENTS = 5;

/** Moving parts of a friendly machine. All poses are functions of simulation quantities. */
export interface MachineNode {
  root: SVGGElement;
  pose(p: { barrel: number; charge: number; shots: number; recoil: number }): void;
}

export function machine(kind: BuildKind, parent?: Element): MachineNode {
  const root = el('g', { class: `machine ${kind}` }, parent);
  if (kind === 'barricade') {
    el('path', { class: 'plinth', d: 'M-13 -17H13L17 -13V13L13 17H-13L-17 13V-13Z' }, root);
    el('path', { class: 'hatch', d: 'M-11 5L5 -11M-11 11L11 -11M-5 11L11 -5' }, root);
    return { root, pose: () => {} };
  }
  if (kind === 'well') {
    // An eddy-current brake seen from above: four shoes closing on a disc. Nothing on it moves, because nothing it does has a beat.
    el('circle', { class: 'plinth', r: 17.5 }, root);
    for (let i = 0; i < 4; i++) el('path', { class: 'shoe', d: 'M-8.5 -13.5A16 16 0 0 1 8.5 -13.5L3.6 -7.2H-3.6Z', transform: `rotate(${i * 90})` }, root);
    el('circle', { class: 'hub', r: 3.6 }, root);
    return { root, pose: () => {} };
  }
  el('path', { class: 'plinth', d: 'M-8 -18H8L18 -8V8L8 18H-8L-18 8V-8Z' }, root);
  const turret = el('g', {}, root);
  const slide = el('g', {}, turret);
  if (kind === 'lance') {
    el('path', { class: 'rail', d: 'M2 -5H33M2 5H33' }, slide);
    const core = el('path', { class: 'ready', d: 'M6 0H31' }, slide);
    const packets = [0, 1, 2].map(() => el('circle', { class: 'packet', r: 1.7, cy: 0 }, slide));
    el('rect', { class: 'housing', x: -22, y: -10, width: 27, height: 20, rx: 2.5 }, slide);
    const bars = Array.from({ length: SEGMENTS }, (_, i) => el('rect', { class: 'charge', x: -19 + i * 4.6, width: 3.3 }, slide));
    return {
      root,
      pose({ barrel, charge, recoil }) {
        set(turret, { transform: `rotate(${degrees(barrel)})` });
        set(slide, { transform: `translate(${n(-7 * recoil)} 0)` });
        const full = charge >= 1;
        show(core, full);
        bars.forEach((b, i) => {
          const h = n(14 * Math.min(1, Math.max(0, charge * SEGMENTS - i)));
          set(b, { height: h, y: -h / 2, class: full ? 'charge full' : 'charge' });
        });
        // Packets ride the bore into the breech; their position is the charge itself, not a clock.
        packets.forEach((p, i) => {
          show(p, !full);
          set(p, { cx: n(31 - 25 * ((charge * 6 + i / 3) % 1)) });
        });
      },
    };
  }
  el('path', { class: 'rail', d: 'M4 -4.5H23M4 4.5H23' }, slide);
  const drum = el('g', {}, turret);
  el('circle', { class: 'housing', r: 11 }, drum);
  const belt = el('g', {}, drum);
  for (let i = 0; i < 6; i++) {
    el('circle', { class: 'round', r: 2.1, cx: n(7 * Math.cos((i * Math.PI) / 3)), cy: n(7 * Math.sin((i * Math.PI) / 3)) }, belt);
  }
  return {
    root,
    pose({ barrel, charge, shots, recoil }) {
      set(turret, { transform: `rotate(${degrees(barrel)})` });
      set(slide, { transform: `translate(${n(-3 * recoil)} 0)` });
      // One chamber per round: the drum advances only while a real round is being fed.
      set(belt, { transform: `rotate(${n((shots + charge) * 60)})` });
    },
  };
}

export interface EnemyNode {
  root: SVGGElement;
  body: SVGGElement;
  core: SVGElement;
  plate: SVGGElement | null;
  sector: SVGElement | null;
  caret: SVGElement | null;
}

export function enemy(kind: EnemyKind, parent: Element): EnemyNode {
  const root = el('g', { class: `enemy ${kind}` }, parent);
  const shield = CONFIG.enemies[kind].shield;
  let sector: SVGElement | null = null;
  let plate: SVGGElement | null = null;
  let caret: SVGElement | null = null;
  if (shield) {
    const { radius: r, halfWidth: h } = shield;
    plate = el('g', {}, root);
    sector = el('path', { class: 'sector', d: `${arc(r, -h, h)}L0 0Z` }, plate);
    el('path', { class: 'plate', d: arc(r, -h, h) }, plate);
    caret = el('path', { class: 'caret', d: 'M27 -4L33 0L27 4' }, root);
  }
  const body = el('g', {}, root);
  const hull = kind === 'carrier' ? 'M11 0L5.5 9.5H-5.5L-11 0L-5.5 -9.5H5.5Z' : 'M10 0L-7 7L-3 0L-7 -7Z';
  el('path', { class: 'moat', d: hull }, body); // keeps overlapping bodies distinct
  el('path', { class: 'hull', d: hull }, body);
  const core = el('path', { class: 'core', d: hull }, body);
  return { root, body, core, plate, sector, caret };
}

/** The edge of a field, ticked inward as a map draws the rim of a hollow: everything inside is in it. */
export function field(radius: number, parent: Element): SVGGElement {
  const g = el('g', { class: 'drag-field' }, parent);
  el('circle', { class: 'field-ground', r: radius }, g);
  el('circle', { class: 'field-edge', r: radius }, g);
  let d = '';
  for (let i = 0; i < 48; i++) d += `M${polar(radius, (i * Math.PI) / 24)}L${polar(radius - (i % 4 ? 5 : 10), (i * Math.PI) / 24)}`;
  el('path', { class: 'field-ticks', d }, g);
  return g;
}

/** The turn a slowed body still owes, from where it points to where it is trying to point, in the same ticks. */
export function owed(radius: number, from: number, by: number): string {
  const [a0, a1] = by < 0 ? [from + by, from] : [from, from + by];
  let d = arc(radius, a0, a1);
  for (let a = a0 + 0.12; a < a1; a += 0.16) d += `M${polar(radius, a)}L${polar(radius - 4, a)}`;
  return d;
}

/** Upright open palm: "held, for now". */
export function palm(parent: Element): SVGGElement {
  const g = el('g', { class: 'palm' }, parent);
  const d = 'M-5.4 -1V-9.5M-1.8 -2V-12.5M1.8 -2V-12M5.4 -1V-9M-6 3.5L-9.6 -1.6';
  const pad = 'M-7 -2H7V3.5C7 8 4 10.5 0 10.5C-4 10.5 -7 7 -7 3.5Z';
  el('path', { class: 'palm-edge', d: d + pad }, g);
  el('path', { class: 'palm-fingers', d }, g);
  el('path', { class: 'palm-pad', d: pad }, g);
  return g;
}
