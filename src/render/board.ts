import { uniform } from '../random/identity';
import { CELL, CONFIG, isWeapon, type BuildKind } from '../sim/config';
import type { EnemyView, Frame, UnitView } from '../sim/frame';
import { wrap } from '../sim/geometry';
import { COLS, HEIGHT, ROWS, WIDTH, blockedBy, cellOf, centre, flowField, isWall, waypoint } from '../sim/grid';
import type { SimEvent } from '../sim/world';
import { holds } from './hands';
import { slowed } from '../sim/observe';
import { enemy, field, machine, owed, palm, type EnemyNode, type MachineNode } from './machines';
import { Pool, arc, degrees, el, n, set, show } from './svg';

export interface Ghost {
  kind: BuildKind;
  c: number;
  r: number;
  facing: number;
  problem: string | null;
  label: string;
  /** Unit being relocated, if this is a move. */
  from: number | null;
}

export interface Scene {
  /** Discrete facts (markers, events, charge-full) come from `at`; poses ease toward `next`. */
  at: Frame;
  next: Frame;
  alpha: number;
  /** Events of recent ticks up to and including at.tick. */
  recent: SimEvent[];
  selected: number | null;
  ghost: Ghost | null;
  inspect: boolean;
  route: boolean;
  calm: boolean;
}

interface UnitNode extends MachineNode {
  kind: BuildKind;
  pad: SVGElement;
  tether: SVGElement;
  ring: SVGElement;
  guide: SVGElement;
  /** Wells only. */
  field: SVGElement | null;
}

const MARGIN = 14;
export const EFFECT_TICKS = 80;
const lerp = (a: number, b: number, t: number): number => a + (b - a) * t;
const lerpAngle = (a: number, b: number, t: number): number => a + wrap(b - a) * t;

/** Draws frames. Holds no gameplay state; every effect is a function of (event, displayed time). */
export class Board {
  readonly svg: SVGSVGElement;
  private readonly units = new Map<number, UnitNode>();
  private readonly foes = new Map<number, EnemyNode>();
  private readonly layer: Record<'route' | 'fields' | 'pads' | 'guides' | 'units' | 'foes' | 'fx' | 'marks' | 'ghost', SVGGElement>;
  private readonly beams: Pool<SVGGElement>;
  private readonly sparks: Pool<SVGPathElement>;
  private readonly rounds: Pool<SVGPathElement>;
  private readonly palms: Pool<SVGGElement>;
  private readonly holdLines: Pool<SVGPathElement>;
  private readonly stops: Pool<SVGPathElement>;
  private readonly threads: Pool<SVGPathElement>;
  private readonly debts: Pool<SVGPathElement>;
  private readonly ghostField: SVGElement;
  private readonly routePath: SVGPathElement;
  private readonly rangeRing: SVGCircleElement;
  private readonly bracket: SVGPathElement;
  private readonly halo: SVGPathElement;
  private readonly pips: SVGGElement;
  private readonly ghostNodes = new Map<BuildKind, MachineNode>();
  private readonly ghostCell: SVGPathElement;
  private readonly ghostText: SVGTextElement;
  private routeKey = '';

  constructor(host: Element) {
    this.svg = el('svg', {
      viewBox: `${MARGIN} ${MARGIN} ${WIDTH - 2 * MARGIN} ${HEIGHT - 2 * MARGIN}`,
      preserveAspectRatio: 'xMidYMid meet', role: 'img', 'aria-label': 'Courtyard seen from above', class: 'board',
    }, host);
    this.architecture();
    const g = (name: string): SVGGElement => el('g', { class: `layer-${name}` }, this.svg);
    this.pips = g('pips');
    this.layer = { route: g('route'), fields: g('fields'), pads: g('pads'), guides: g('guides'), units: g('units'), foes: g('foes'), fx: g('fx'), marks: g('marks'), ghost: g('ghost') };
    this.routePath = el('path', { class: 'route' }, this.layer.route);
    this.rangeRing = el('circle', { class: 'range' }, this.layer.pads);
    this.halo = el('path', { class: 'halo', d: 'M-20 -12V-20H-12M12 -20H20V-12M20 12V20H12M-12 20H-20V12' }, this.layer.pads);
    this.bracket = el('path', { class: 'bracket', d: 'M-30 -20V-30H-20M20 -30H30V-20M30 20V30H20M-20 30H-30V20' }, this.layer.marks);
    this.beams = new Pool(() => {
      const b = el('g', {}, this.layer.fx);
      el('path', { class: 'beam-halo' }, b);
      el('path', { class: 'beam-core' }, b);
      return b;
    }, 12);
    this.sparks = new Pool(() => el('path', { class: 'spark' }, this.layer.fx), 60);
    this.rounds = new Pool(() => el('path', { class: 'round-shot' }, this.layer.fx), 160);
    this.holdLines = new Pool(() => el('path', { class: 'hold-line' }, this.layer.guides), 24);
    this.stops = new Pool(() => el('path', { class: 'hold-stop' }, this.layer.marks), 24);
    this.palms = new Pool(() => palm(this.layer.marks), 24);
    this.threads = new Pool(() => el('path', { class: 'thread' }, this.layer.guides), 60);
    this.debts = new Pool(() => el('path', { class: 'owed' }, this.layer.guides), 80);
    this.ghostField = field(CONFIG.well.radius, this.layer.ghost);
    this.ghostCell = el('path', { class: 'ghost-cell' }, this.layer.ghost);
    this.ghostText = el('text', { class: 'ghost-text', 'text-anchor': 'middle' }, this.layer.ghost);
  }

  /** Client pixels to board units, through the transform actually on screen. */
  toBoard(clientX: number, clientY: number): { x: number; y: number } {
    const m = this.svg.getScreenCTM();
    if (!m) return { x: -1, y: -1 };
    const p = new DOMPoint(clientX, clientY).matrixTransform(m.inverse());
    return { x: p.x, y: p.y };
  }

  draw(s: Scene): void {
    const now = s.at.tick + s.alpha;
    this.drawRoute(s);
    this.drawUnits(s, now);
    this.drawFoes(s);
    this.drawEffects(s, now);
    this.drawMarks(s);
    this.drawGhost(s);
    this.drawIntegrity(s.at);
  }

  private architecture(): void {
    let grid = '';
    for (let c = 1; c < COLS; c++) grid += `M${c * CELL} ${CELL}V${HEIGHT - CELL}`;
    for (let r = 1; r < ROWS; r++) grid += `M${CELL} ${r * CELL}H${WIDTH - CELL}`;
    el('path', { class: 'grid', d: grid }, this.svg);
    let cross = '';
    for (let c = 4; c < COLS; c += 4) for (let r = 4; r < ROWS; r += 4) if (!isWall(c, r)) cross += `M${c * CELL - 3} ${r * CELL}h6M${c * CELL} ${r * CELL - 3}v6`;
    el('path', { class: 'cross', d: cross }, this.svg);
    let fill = '';
    let edge = '';
    for (let r = 0; r < ROWS; r++) {
      for (let c = 0; c < COLS; c++) {
        if (!isWall(c, r)) continue;
        const [x, y] = [c * CELL, r * CELL];
        fill += `M${x} ${y}h${CELL}v${CELL}h${-CELL}z`;
        if (r > 0 && !isWall(c, r - 1)) edge += `M${x} ${y}h${CELL}`;
        if (r < ROWS - 1 && !isWall(c, r + 1)) edge += `M${x} ${y + CELL}h${CELL}`;
        if (c > 0 && !isWall(c - 1, r)) edge += `M${x} ${y}v${CELL}`;
        if (c < COLS - 1 && !isWall(c + 1, r)) edge += `M${x + CELL} ${y}v${CELL}`;
      }
    }
    el('path', { class: 'wall', d: fill }, this.svg);
    el('path', { class: 'wall-edge', d: edge }, this.svg);
    const chevrons = (y: number): string => [0, 1].map((i) => `M468 ${y + i * 9}l12 -7l12 7`).join('');
    el('path', { class: 'gate-out', d: chevrons(50) }, this.svg);
    el('path', { class: 'gate-in', d: chevrons(HEIGHT - 48) }, this.svg);
  }

  private drawIntegrity(f: Frame): void {
    const count = f.integrity === null ? 0 : f.integrity + f.leaks;
    while (this.pips.childElementCount < count) el('rect', { width: 14, height: 5, rx: 1.5, y: 22 }, this.pips);
    [...this.pips.children].forEach((p, i) => {
      show(p as SVGElement, i < count);
      set(p, { x: n(480 - count * 9 + i * 18 + 2), class: i < (f.integrity ?? 0) ? 'pip' : 'pip lost' });
    });
  }

  private drawRoute(s: Scene): void {
    show(this.routePath, s.route);
    if (!s.route) return;
    const others = s.at.units.filter((u) => u.id !== s.ghost?.from).map((u) => ({ id: u.id, kind: u.kind, c: u.c, r: u.r }));
    if (s.ghost && !s.ghost.problem) others.push({ id: -1, kind: s.ghost.kind, c: s.ghost.c, r: s.ghost.r });
    const key = others.map((o) => `${o.c},${o.r}`).join(' ');
    if (key === this.routeKey) return;
    this.routeKey = key;
    const flow = flowField(blockedBy(others));
    let p = { x: WIDTH / 2, y: HEIGHT };
    let d = `M${p.x} ${p.y}`;
    for (let i = 0; i < 60 && p.y > 0; i++) {
      // Walk in short strides, as the enemies do, so the preview bends where they bend.
      const w = waypoint(flow, p.x, p.y, 0, CONFIG.enemies.carrier.radius);
      const len = Math.hypot(w.x - p.x, w.y - p.y);
      const k = len > CELL ? CELL / len : 1;
      p = { x: p.x + (w.x - p.x) * k, y: p.y + (w.y - p.y) * k };
      d += `L${n(p.x)} ${n(p.y)}`;
      if (len === 0) break;
    }
    set(this.routePath, { d });
  }

  private unitNode(u: UnitView): UnitNode {
    let node = this.units.get(u.id);
    if (node && node.kind !== u.kind) {
      this.dropUnit(u.id, node);
      node = undefined;
    }
    if (!node) {
      node = {
        ...machine(u.kind, this.layer.units), kind: u.kind,
        pad: el('path', { class: 'pad', d: 'M-17 -17H17V17H-17Z' }, this.layer.pads),
        tether: el('path', { class: 'tether' }, this.layer.pads),
        ring: el('path', { class: 'progress' }, this.layer.marks),
        guide: el('path', { class: 'guide' }, this.layer.guides),
        field: u.kind === 'well' ? field(CONFIG.well.radius, this.layer.fields) : null,
      };
      this.units.set(u.id, node);
    }
    return node;
  }

  private dropUnit(id: number, node: UnitNode): void {
    for (const e of [node.root, node.pad, node.tether, node.ring, node.guide, node.field]) e?.remove();
    this.units.delete(id);
  }

  private drawUnits(s: Scene, now: number): void {
    const { at, next, alpha } = s;
    this.debts.begin();
    for (const u of at.units) {
      const node = this.unitNode(u);
      const v = next.units.find((x) => x.id === u.id) ?? u;
      const x = lerp(u.x, v.x, alpha);
      const y = lerp(u.y, v.y, alpha);
      const barrel = lerpAngle(u.barrel, v.barrel, alpha);
      const age = now - u.lastShot;
      const kick = u.kind === 'lance' ? 26 : 6;
      const recoil = s.calm || age >= kick ? 0 : (1 - age / kick) ** 2;
      set(node.root, { transform: `translate(${n(x)} ${n(y)})`, class: `machine ${u.kind}${u.transit ? ' offline' : ''}${s.ghost?.from === u.id ? ' lifted' : ''}` });
      // Charge never eases past a tick boundary: a drain or a "full" appears with its own tick.
      node.pose({ barrel, charge: v.charge >= 1 || v.charge < u.charge ? u.charge : lerp(u.charge, v.charge, alpha), shots: u.shots, recoil });

      const t = u.transit;
      show(node.pad as SVGElement, !!t);
      show(node.ring as SVGElement, !!t);
      show(node.tether as SVGElement, t?.kind === 'moving');
      if (t) {
        const [cx, cy] = [centre(u.c), centre(u.r)];
        set(node.pad, { transform: `translate(${cx} ${cy})` });
        set(node.tether, { d: `M${n(x)} ${n(y)}L${cx} ${cy}` });
        const f = Math.min(0.9999, Math.max(0.001, (now - t.start) / (t.end - t.start)));
        set(node.ring, { transform: `translate(${n(x)} ${n(y)})`, d: arc(25, -Math.PI / 2, -Math.PI / 2 + f * Math.PI * 2) });
      }

      if (node.field) {
        // In force where it stands. A well on its way has none, only an outline where it will be.
        const look = t || s.ghost?.from === u.id ? ' ahead' : s.selected === u.id ? ' near' : s.route ? ' plan' : '';
        set(node.field, { transform: `translate(${centre(u.c)} ${centre(u.r)})`, class: `drag-field${look}` });
      }
      this.debt(u, 31, barrel, x, y, 'gun');

      const target = at.enemies.find((e) => e.id === u.gate.target);
      // A ready gun that armor holds back has a hold line instead, along the shot that was traced.
      const held = u.gate.charged && !!u.gate.block;
      const guided = !!target && !u.gate.fired && !held && (u.kind === 'lance' || s.selected === u.id);
      show(node.guide as SVGElement, guided);
      if (guided) {
        const end = u.gate.aligned && u.gate.block ? u.gate.block : target;
        const len = Math.max(0, Math.hypot(end.x - x, end.y - y) - (u.gate.block ? 0 : 14));
        set(node.guide, {
          d: `M${n(x + Math.cos(barrel) * 36)} ${n(y + Math.sin(barrel) * 36)}L${n(x + Math.cos(barrel) * len)} ${n(y + Math.sin(barrel) * len)}`,
          class: u.gate.aligned ? 'guide locked' : 'guide',
        });
      }
    }
    for (const [id, node] of this.units) if (!at.units.some((u) => u.id === id)) this.dropUnit(id, node);
  }

  /** Shown only for what a well is slowing, so an arc always means drag. Its length is the recorded angle. */
  private debt(body: UnitView | EnemyView, radius: number, from: number, x: number, y: number, kind: string): void {
    if (!slowed(body.motion) || Math.abs(body.motion.owed) < 0.06) return;
    const arc = this.debts.next();
    if (arc) set(arc, { d: owed(radius, from, body.motion.owed), transform: `translate(${n(x)} ${n(y)})`, class: `owed ${kind}` });
  }

  private drawFoes(s: Scene): void {
    const { at, next, alpha } = s;
    this.threads.begin();
    for (const e of at.enemies) {
      let node = this.foes.get(e.id);
      if (!node) this.foes.set(e.id, (node = enemy(e.kind, this.layer.foes)));
      const v = next.enemies.find((x) => x.id === e.id) ?? e;
      const x = lerp(e.x, v.x, alpha);
      const y = lerp(e.y, v.y, alpha);
      set(node.root, { transform: `translate(${n(x)} ${n(y)})` });
      set(node.body, { transform: `rotate(${degrees(lerpAngle(e.heading, v.heading, alpha))})` });
      set(node.core, { transform: `scale(${n(Math.max(0, e.health / e.maxHealth) * 0.82)})` });
      if (node.plate) {
        const shield = lerpAngle(e.shield, v.shield, alpha);
        set(node.plate, { transform: `rotate(${degrees(shield)})` });
        this.debt(e, 29, shield, x, y, 'plate');
        show(node.sector!, s.inspect || s.selected === e.id);
        const turning = Math.abs(wrap(e.desired - e.shield)) > 0.05;
        show(node.caret!, e.focus !== null && turning);
        set(node.caret!, { transform: `rotate(${degrees(e.desired)})` });
        const source = at.units.find((u) => u.id === e.focus);
        if (source && (s.inspect || s.selected === e.id || s.selected === source.id)) {
          const t = this.threads.next();
          if (t) set(t, { d: `M${n(x)} ${n(y)}L${n(source.x)} ${n(source.y)}`, 'stroke-width': n(0.6 + Math.min(2.4, e.threat / 25)) });
        }
      }
    }
    this.threads.end();
    this.debts.end();
    for (const [id, node] of this.foes) {
      if (at.enemies.some((e) => e.id === id)) continue;
      node.root.remove();
      this.foes.delete(id);
    }
  }

  private spark(d: string, opacity: number, kind: string): void {
    const p = this.sparks.next();
    if (p) set(p, { d, opacity: n(opacity), class: `spark ${kind}` });
  }

  private drawEffects(s: Scene, now: number): void {
    this.rounds.begin();
    for (const p of s.at.projectiles) {
      const node = this.rounds.next();
      if (!node) break;
      const x = p.x + (p.vx * s.alpha) / 120;
      const y = p.y + (p.vy * s.alpha) / 120;
      set(node, { d: `M${n(x)} ${n(y)}l${n(-p.vx * 0.016)} ${n(-p.vy * 0.016)}` });
    }
    this.rounds.end();

    this.beams.begin();
    this.sparks.begin();
    for (const e of s.recent) {
      const age = now - e.tick;
      if (e.type === 'shot' && e.weapon === 'lance' && age < 36) {
        const b = this.beams.next();
        if (!b) continue;
        const f = 1 - age / 36;
        const d = `M${n(e.x0)} ${n(e.y0)}L${n(e.x1)} ${n(e.y1)}`;
        set(b.children[0]!, { d, 'stroke-width': n((s.calm ? 5 : 11) * f), opacity: n(0.4 * f) });
        set(b.children[1]!, { d, 'stroke-width': n(0.6 + 2.6 * f), opacity: n(f ** 0.6) });
      } else if (e.type === 'impact') {
        const heavy = e.weapon === 'lance';
        const life = heavy ? 40 : 12;
        if (age >= life) continue;
        const f = age / life;
        if (e.part === 'shield') {
          const foe = s.at.enemies.find((x) => x.id === e.enemy);
          if (!foe) continue;
          const a = Math.atan2(e.y - foe.y, e.x - foe.x);
          const w = heavy ? 0.45 : 0.16;
          const p = this.sparks.next();
          if (p) set(p, { d: arc(24 + f * 4, a - w, a + w), opacity: n(1 - f), class: 'spark plate-hit', transform: `translate(${n(foe.x)} ${n(foe.y)})` });
          continue;
        }
        const reach = heavy ? 26 : 9;
        let d = '';
        for (let i = 0; i < (heavy ? 7 : 3); i++) {
          const a = uniform('decor', e.tick, e.enemy, i) * Math.PI * 2;
          const [r0, r1] = [reach * f * 0.7 + 2, reach * Math.sqrt(f) + 3];
          d += `M${n(e.x + Math.cos(a) * r0)} ${n(e.y + Math.sin(a) * r0)}L${n(e.x + Math.cos(a) * r1)} ${n(e.y + Math.sin(a) * r1)}`;
        }
        this.spark(d, 1 - f, heavy ? 'heavy' : 'light');
      } else if (e.type === 'kill' && age < 70) {
        const f = age / 70;
        let d = '';
        for (let i = 0; i < 7; i++) {
          const a = ((i + uniform('decor', 'kill', e.enemy, i)) / 7) * Math.PI * 2;
          const r = 8 + (s.calm ? 8 : 30) * (1 - (1 - f) ** 2);
          const turn = a + 1.2 + f * 2;
          const [x, y] = [e.x + Math.cos(a) * r, e.y + Math.sin(a) * r];
          d += `M${n(x)} ${n(y)}l${n(Math.cos(turn) * 6)} ${n(Math.sin(turn) * 6)}`;
        }
        this.spark(d, 1 - f, 'debris');
      } else if (e.type === 'wall' && age < 10) {
        this.spark(`M${n(e.x - 2)} ${n(e.y)}h4M${n(e.x)} ${n(e.y - 2)}v4`, 1 - age / 10, 'light');
      } else if (e.type === 'leak' && age < 70) {
        const f = age / 70;
        this.spark(`M${n(480 - 40 * f)} ${n(44 + 10 * f)}H${n(480 + 40 * f)}`, 1 - f, 'heavy');
      } else if (e.type === 'deployed' && age < 30) {
        const u = s.at.units.find((x) => x.id === e.unit);
        if (u) this.spark(`M${u.x - 20} ${u.y + 20}h40M${u.x - 20} ${u.y - 20}h40`, 1 - age / 30, 'friendly');
      }
    }
    this.sparks.end();
    this.beams.end();
    // Only plate hits use a transform; clear leftovers on reused nodes.
    for (const p of this.layer.fx.querySelectorAll('.spark:not(.plate-hit)[transform]')) p.removeAttribute('transform');
  }

  private drawMarks(s: Scene): void {
    for (const pool of [this.palms, this.holdLines, this.stops]) pool.begin();
    for (const h of holds(s.at)) {
      const [line, stop, hand] = [this.holdLines.next(), this.stops.next(), this.palms.next()];
      if (!line || !stop || !hand) break;
      const own = h.unit === s.selected ? ' own' : '';
      const [dx, dy] = [Math.cos(h.angle), Math.sin(h.angle)];
      set(line, { d: `M${n(h.from.x)} ${n(h.from.y)}L${n(h.block.x)} ${n(h.block.y)}`, class: `hold-line${own}`, 'data-unit': h.unit });
      set(stop, {
        d: `M${n(h.block.x - dx * 9)} ${n(h.block.y - dy * 9)}L${n(h.block.x)} ${n(h.block.y)}M${n(h.block.x - dy * 6)} ${n(h.block.y + dx * 6)}L${n(h.block.x + dy * 6)} ${n(h.block.y - dx * 6)}`,
        'data-unit': h.unit,
      });
      set(hand, { transform: `translate(${n(h.hand.x)} ${n(h.hand.y)})`, 'data-unit': h.unit });
    }
    for (const pool of [this.palms, this.holdLines, this.stops]) pool.end();

    const u = s.at.units.find((x) => x.id === s.selected);
    const e = s.at.enemies.find((x) => x.id === (u ? u.gate.target : s.selected));
    show(this.bracket, !!e);
    if (e) set(this.bracket, { transform: `translate(${n(e.x)} ${n(e.y)})` });
    show(this.halo, !!u);
    if (u) set(this.halo, { transform: `translate(${n(u.x)} ${n(u.y)})` });
    const focus = s.ghost ? { kind: s.ghost.kind, x: centre(s.ghost.c), y: centre(s.ghost.r) } : u;
    const gun = !!focus && isWeapon(focus.kind);
    show(this.rangeRing, gun);
    if (gun && isWeapon(focus.kind)) set(this.rangeRing, { cx: n(focus.x), cy: n(focus.y), r: CONFIG.weapons[focus.kind].range });
  }

  private drawGhost(s: Scene): void {
    const g = s.ghost;
    show(this.layer.ghost, !!g);
    if (!g) return;
    let node = this.ghostNodes.get(g.kind);
    if (!node) this.ghostNodes.set(g.kind, (node = machine(g.kind, this.layer.ghost)));
    for (const [k, v] of this.ghostNodes) show(v.root, k === g.kind);
    const [x, y] = [centre(g.c), centre(g.r)];
    set(node.root, { transform: `translate(${x} ${y})`, class: `machine ghost ${g.kind}` });
    node.pose({ barrel: (g.facing * Math.PI) / 4, charge: 0, shots: 0, recoil: 0 });
    show(this.ghostField, g.kind === 'well');
    set(this.ghostField, { transform: `translate(${x} ${y})`, class: 'drag-field near' });
    set(this.layer.ghost, { class: g.problem ? 'layer-ghost bad' : 'layer-ghost' });
    set(this.ghostCell, { d: `M${x - 20} ${y - 20}h40v40h-40z${g.problem ? `M${x - 20} ${y - 20}l40 40M${x + 20} ${y - 20}l-40 40` : ''}` });
    const text = g.problem ?? g.label;
    if (this.ghostText.textContent !== text) this.ghostText.textContent = text;
    set(this.ghostText, { x: Math.min(WIDTH - 110, Math.max(110, x)), y: y < 90 ? y + 44 : y - 30 });
  }
}

export function pick(frame: Frame, x: number, y: number): { unit: UnitView | null; foe: EnemyView | null; c: number; r: number } {
  const [c, r] = [cellOf(x), cellOf(y)];
  const unit = frame.units.find((u) => Math.abs(u.x - x) <= 21 && Math.abs(u.y - y) <= 21) ?? null;
  let foe: EnemyView | null = null;
  let best = 30;
  for (const e of frame.enemies) {
    const d = Math.hypot(e.x - x, e.y - y);
    if (d < best) [best, foe] = [d, e];
  }
  return { unit, foe, c, r };
}
