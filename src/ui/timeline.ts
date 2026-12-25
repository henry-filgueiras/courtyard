import { el, set } from '../render/svg';
import { TICK_RATE } from '../sim/config';
import { waitingWords } from '../sim/divergence';
import type { Frame } from '../sim/frame';
import { closedGates, gateLanes, slowed, type Span } from '../sim/observe';
import { h, text, visible } from './dom';

/**
 * One Lance's firing conditions over time, from the gate recorded in each frame. It fires on the first tick
 * that all of them hold, so a shot stands exactly where every bar is present. With two runs, each condition
 * has a bar for either, one above the other.
 */

export interface Series {
  name: string;
  frames: readonly Frame[];
  unit: number | null;
}

export interface TimelineView {
  title: string;
  series: Series[];
  from: number;
  to: number;
  /** The tick on screen. */
  cursor: number;
}

const ROWS = ['Charged', 'Clear', 'Lined up', 'Fired'];
const PITCH = 17;
const W = 1000;
/** Bars narrower than about a pixel would vanish. */
const HAIR = 5;
/** A shot takes one tick, and still has to be easy to find. */
const SHOT = 12;
const seconds = (tick: number): string => (tick / TICK_RATE).toFixed(2);

export function createTimeline(seek: (tick: number) => void) {
  const height = ROWS.length * PITCH;
  const svg = el('svg', { viewBox: `0 0 ${W} ${height}`, preserveAspectRatio: 'none', role: 'img', class: 'lanes-plot' });
  el('path', { class: 'rows', d: ROWS.map((_, i) => `M0 ${(i + 1) * PITCH - 0.5}H${W}`).join('') }, svg);
  const layers = ['', 'ghostly'].map((name) => ({
    shots: el('path', { class: `shots ${name}` }, svg), bars: el('path', { class: `bars ${name}` }, svg), fired: el('path', { class: `fired ${name}` }, svg), armor: el('path', { class: 'armor' }, svg), dragged: el('path', { class: 'dragged' }, svg),
  }));
  const hover = el('path', { class: 'at hover' }, svg);
  const now = el('path', { class: 'at' }, svg);
  const title = h('strong');
  const legend = h('span', { class: 'keys-row' });
  const [start, readout, end] = [h('span'), h('span', { class: 'reading' }), h('span')];
  const root = h('div', { class: 'timeline' },
    h('div', { class: 'timeline-head' }, title, legend),
    h('div', { class: 'timeline-body' }, h('div', { class: 'timeline-rows', 'aria-hidden': 'true' }, ...ROWS.map((r) => h('span', {}, r))), svg, h('div', { class: 'ends' }, start, end)),
    readout);

  let view: TimelineView | null = null;
  let hovered: number | null = null;
  let drawn = '';

  const x = (tick: number): number => ((tick - view!.from) / (view!.to + 1 - view!.from)) * W;
  const at = (e: PointerEvent): number => {
    const box = svg.getBoundingClientRect();
    const f = Math.min(1, Math.max(0, (e.clientX - box.left) / box.width));
    return Math.min(view!.to, view!.from + Math.floor(f * (view!.to + 1 - view!.from)));
  };
  svg.addEventListener('pointerdown', (e) => {
    if (e.button !== 0) return;
    svg.setPointerCapture(e.pointerId);
    seek(at(e));
  });
  svg.addEventListener('pointermove', (e) => {
    if (svg.hasPointerCapture(e.pointerId)) return seek(at(e));
    if (e.pointerType !== 'mouse') return;
    hovered = at(e);
    read();
  });
  svg.addEventListener('pointerleave', () => {
    hovered = null;
    read();
  });

  /** What each run's Lance was waiting for on the tick under the pointer, or else the one on screen. */
  function read(): void {
    if (!view) return;
    const tick = Math.min(view.to, Math.max(view.from, hovered ?? view.cursor));
    const tell = (s: Series): string => {
      const first = s.frames[0]?.tick ?? 0;
      if (tick > first + s.frames.length - 1) return 'run over';
      const u = s.frames[tick - first]?.units.find((v) => v.id === s.unit);
      return u ? waitingWords(closedGates(u.gate).join('+') || 'none').replace('turning', slowed(u.motion) ? 'turning slowly' : 'turning') : 'not built';
    };
    text(readout, `${seconds(tick)} s: ${view.series.map((s) => (view!.series.length > 1 ? `${s.name.toLowerCase()} ${tell(s)}` : tell(s))).join('; ')}`);
    set(hover, { d: hovered === null ? '' : `M${x(hovered + 0.5).toFixed(1)} 0V${height}` });
    set(now, { d: view.cursor < view.from || view.cursor > view.to ? '' : `M${x(view.cursor + 0.5).toFixed(1)} 0V${height}` });
  }

  function draw(next: TimelineView): void {
    view = next;
    const { series, from, to } = next;
    text(title, next.title);
    const key = JSON.stringify([from, to, series.map((s) => [s.name, s.unit, s.frames[0]?.tick])]);
    if (key !== drawn) {
      drawn = key;
      const pair = series.length > 1;
      const thick = pair ? 5 : 8;
      const said: string[] = [];
      const each = layers.map((_, i) => gateLanes(series[i]?.frames ?? [], series[i]?.unit ?? null, from, to));
      const drag = each.some((l) => l.dragged.length);
      legend.replaceChildren(...(pair ? series.map((s, i) => h('span', { class: `swatch ${i ? 'ghostly' : ''}` }, s.name)) : []),
        h('span', { class: 'swatch armor' }, 'Armor in the way'), ...(drag ? [h('span', { class: 'swatch dragged' }, 'Slowed by a well')] : []));
      layers.forEach((layer, i) => {
        const s = series[i];
        const lanes = each[i]!;
        const top = (row: number): number => row * PITCH + (pair ? 2 + i * (thick + 2) : 4);
        const bar = (row: number, y: number, tall: number, least = HAIR) => ([a, b]: Span): string => `M${x(a).toFixed(1)} ${top(row) + y}h${Math.max(least, x(b) - x(a)).toFixed(1)}v${tall}H${x(a).toFixed(1)}z`;
        set(layer.bars, { d: [...lanes.charged.map(bar(0, 0, thick)), ...lanes.clear.map(bar(1, 0, thick)), ...lanes.aligned.map(bar(2, 0, thick))].join('') });
        set(layer.fired, { d: lanes.fired.map((t) => bar(3, 0, thick, SHOT)([t, t + 1])).join('') });
        set(layer.armor, { d: lanes.armor.map(bar(1, thick / 2 - 0.75, 1.5)).join('') });
        set(layer.dragged, { d: lanes.dragged.map(bar(2, thick / 2 - 0.75, 1.5)).join('') });
        // A faint rule through every row shows that nothing else was still missing.
        set(layer.shots, { d: lanes.fired.map((t) => `M${x(t + 0.5).toFixed(1)} 0V${height}`).join('') });
        if (s) said.push(`${pair ? `${s.name}: ` : ''}${lanes.fired.length} ${lanes.fired.length === 1 ? 'shot' : 'shots'}, charged ${share(lanes.charged)}, clear ${share(lanes.clear)}, behind armor ${share(lanes.armor)}, lined up ${share(lanes.aligned)}${lanes.dragged.length ? `, turning slowly ${share(lanes.dragged)}` : ''}`);
      });
      set(svg, { 'aria-label': `${next.title} from ${seconds(from)} to ${seconds(to)} s. ${said.join('. ')}.` });
      text(start, `${seconds(from)} s`);
      text(end, `${seconds(to)} s`);
    }
    read();
  }
  const share = (spans: Span[]): string => `${Math.round((spans.reduce((n, [a, b]) => n + b - a, 0) / (view!.to + 1 - view!.from)) * 100)}%`;

  return {
    root, draw,
    show: (on: boolean): void => visible(root, on),
  };
}
