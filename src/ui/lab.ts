import { BASELINE, jointTails, sampleAssault, sampleBatch, type AssaultTuple } from '../random/conspirator';
import { normalCDF } from '../random/distributions';
import { el, n, set } from '../render/svg';
import { h, text, visible } from './dom';

export const BATCH = 5000;
const W = 284;
const POINTS = 700;

export interface LabHost {
  rho(): number;
  setRho(v: number): void;
  seed(): number;
  assault(): number;
  runAssault(rho: number): void;
}

interface Marginal {
  name: string;
  unit: string;
  bins: number;
  label(i: number): string;
  axis: [string, string];
  bin(t: AssaultTuple): number;
  expected(i: number): number;
}

const { recharge: R, speed: S, count: C } = BASELINE;
const phi = (x: number): number => normalCDF((x - R.mean) / R.sd);
const poisson = (k: number): number => {
  let p = Math.exp(-C.mean);
  for (let i = 1; i <= k; i++) p *= C.mean / i;
  return p;
};
const edge = (i: number): number => R.lo + ((R.hi - R.lo) * i) / 20;
const pace = (i: number): number => S.lo + ((S.hi - S.lo) * i) / 14;
const COUNTS = 12;

const MARGINALS: Marginal[] = [
  {
    name: 'Lance recharge', unit: 's', bins: 20, axis: ['1 s', '3 s'], label: (i) => `${edge(i).toFixed(1)}–${edge(i + 1).toFixed(1)} s`,
    bin: (t) => Math.min(19, Math.floor(((t.recharge - R.lo) / (R.hi - R.lo)) * 20)),
    expected: (i) => (phi(edge(i + 1)) - phi(edge(i))) / (phi(R.hi) - phi(R.lo)),
  },
  {
    name: 'March speed', unit: '', bins: 14, axis: [String(S.lo), String(S.hi)], label: (i) => `${pace(i).toFixed(0)}–${pace(i + 1).toFixed(0)} units/s`,
    bin: (t) => Math.min(13, Math.floor(((t.speed - S.lo) / (S.hi - S.lo)) * 14)),
    expected: () => 1 / 14,
  },
  {
    name: 'Carriers', unit: '', bins: COUNTS, axis: ['0', '11+'], label: (i) => (i === COUNTS - 1 ? '11 or more' : `${i} carriers`),
    bin: (t) => Math.min(COUNTS - 1, t.count),
    expected: (i) => (i === COUNTS - 1 ? 1 - Array.from({ length: COUNTS - 1 }, (_, k) => poisson(k)).reduce((a, b) => a + b, 0) : poisson(i)),
  },
];

const pct = (x: number, d = 1): string => `${(x * 100).toFixed(d)}%`;

export function createLab(host: LabHost): { root: HTMLElement; refresh(): void } {
  const slider = h('input', { type: 'range', min: 0, max: 1, step: 0.05, id: 'rho', 'aria-label': 'Conspiracy strength' });
  const strength = h('output', { for: 'rho' });
  const tuple = h('table', { class: 'tuple' });
  const charts = h('div', { class: 'charts' });
  const readout = h('p', { class: 'readout', role: 'status' }, 'Tap a bar to read it.');
  const tails = h('div', { class: 'tails' });
  const table = h('div', { class: 'scroll' });
  const ribbon = h('div', { class: 'ribbon' });
  let baseline: { seed: number; batch: AssaultTuple[] } | null = null;
  let timer = 0;

  slider.addEventListener('input', () => {
    host.setRho(Number(slider.value));
    text(strength, name(host.rho()));
    clearTimeout(timer);
    timer = window.setTimeout(refresh, 60);
  });

  const root = h('div', { class: 'lab' },
    h('p', {}, 'Each assault draws three ordinary numbers. The Conspirator never changes how likely any one of them is. It only changes whether they lean the same way on the same day.'),
    h('div', { class: 'field' }, h('label', { for: 'rho' }, 'Conspiracy strength (ρ)'), strength, slider),
    h('p', { class: 'fine' }, 'Applies when the next assault starts, never in the middle of one.'),
    h('div', { class: 'row' },
      h('button', { class: 'button', 'data-action': 'run-independent', onclick: () => host.runAssault(0) }, 'Run independent'),
      h('button', { class: 'button primary', 'data-action': 'run-conspiring', onclick: () => host.runAssault(host.rho()) }, 'Run conspiring')),
    tuple,
    h('h3', {}, 'The next twelve assaults'),
    h('p', { class: 'fine' }, 'Bars show percentiles: recharge, speed, count. Same underlying luck in both rows.'),
    ribbon,
    h('h3', {}, `${BATCH.toLocaleString('en')} assaults, one variable at a time`),
    h('div', { class: 'legend' }, h('span', { class: 'key a' }, 'Independent'), h('span', { class: 'key b' }, 'Conspirator'), h('span', { class: 'key c' }, 'Declared')),
    charts, readout,
    h('h3', {}, 'How often the extremes coincide'), tails,
    h('details', {}, h('summary', {}, 'All values as a table'), table),
  );

  function name(rho: number): string {
    return rho === 0 ? '0 · independent' : rho === 1 ? '1 · one shared percentile' : rho.toFixed(2);
  }

  function refresh(): void {
    const [rho, seed, k] = [host.rho(), host.seed(), host.assault()];
    slider.value = String(rho);
    text(strength, name(rho));
    if (baseline?.seed !== seed) baseline = { seed, batch: sampleBatch(seed, BATCH, 0) };
    const a = baseline.batch;
    const b = sampleBatch(seed, BATCH, rho);

    const [ta, tb] = [sampleAssault(seed, k, 0), sampleAssault(seed, k, rho)];
    const row = (label: string, t: AssaultTuple, cls: string): HTMLElement =>
      h('tr', {}, h('th', { scope: 'row', class: `key ${cls}` }, label), h('td', {}, `${t.recharge.toFixed(2)} s`), h('td', {}, t.speed.toFixed(0)), h('td', {}, String(t.count)));
    tuple.replaceChildren(
      h('caption', {}, `Assault ${k + 1}`),
      h('tr', {}, h('td', {}), ...['Recharge', 'Speed', 'Carriers'].map((x) => h('th', { scope: 'col' }, x))),
      row('Independent', ta, 'a'), row('Conspirator', tb, 'b'));

    ribbon.replaceChildren(ribbonRow(seed, k, 0, 'a'), ribbonRow(seed, k, rho, 'b'));
    charts.replaceChildren(...MARGINALS.map((m) => histogram(m, a, b)), scatter(a, 'Independent', 'a'), scatter(b, 'Conspirator', 'b'));
    drawTails(a, b);
    table.replaceChildren(...MARGINALS.map((m) => {
      const [ca, cb] = [tally(m, a), tally(m, b)];
      return h('table', {}, h('caption', {}, m.name),
        h('tr', {}, ...['Range', 'Indep.', 'Consp.', 'Declared'].map((x) => h('th', { scope: 'col' }, x))),
        ...ca.map((v, i) => h('tr', {}, h('th', { scope: 'row' }, m.label(i)), h('td', {}, pct(v)), h('td', {}, pct(cb[i]!)), h('td', {}, pct(m.expected(i))))));
    }));
    visible(readout, true);
  }

  function ribbonRow(seed: number, from: number, rho: number, cls: string): SVGSVGElement {
    const svg = el('svg', { viewBox: `0 0 ${W} 38`, class: `chart ${cls}`, role: 'img', 'aria-label': `${cls === 'a' ? 'Independent' : 'Conspirator'} percentiles for the next twelve assaults` });
    el('path', { class: 'axis', d: `M0 35.5H${W}` }, svg);
    for (let i = 0; i < 12; i++) {
      sampleAssault(seed, from + i, rho).u.forEach((u, j) => {
        const height = Math.max(1.5, u * 32);
        el('rect', { class: 'bar', x: n(i * 24 + j * 6.5 + 1), width: 5, y: n(35 - height), height: n(height), rx: 1 }, svg);
      });
    }
    return svg;
  }

  function tally(m: Marginal, batch: AssaultTuple[]): number[] {
    const out = new Array<number>(m.bins).fill(0);
    for (const t of batch) out[m.bin(t)]! += 1 / batch.length;
    return out;
  }

  /** Independent = filled bars, Conspirator = step line, declared = tick marks: identity never rests on colour alone. */
  function histogram(m: Marginal, a: AssaultTuple[], b: AssaultTuple[]): HTMLElement {
    const [ca, cb] = [tally(m, a), tally(m, b)];
    const top = Math.max(...ca, ...cb, ...ca.map((_, i) => m.expected(i))) * 1.08;
    const w = W / m.bins;
    const y = (v: number): number => n(62 - (58 * v) / top);
    const svg = el('svg', { viewBox: `0 0 ${W} 64`, class: 'chart', role: 'img', 'aria-label': `${m.name}: the two distributions match` });
    let line = `M0 62`;
    ca.forEach((v, i) => {
      el('rect', { class: 'bar a', x: n(i * w + 1), width: n(w - 2), y: y(v), height: n(62 - y(v)), rx: 1.5 }, svg);
      line += `V${y(cb[i]!)}H${n((i + 1) * w)}`;
    });
    el('path', { class: 'step b', d: `${line}V62` }, svg);
    ca.forEach((v, i) => {
      el('path', { class: 'declared', d: `M${n(i * w + w * 0.25)} ${y(m.expected(i))}h${n(w * 0.5)}` }, svg);
      const hit = el('rect', { class: 'hit', x: n(i * w), y: 0, width: n(w), height: 64 }, svg);
      const read = (): void => {
        text(readout, `${m.label(i)}: independent ${pct(v)}, conspirator ${pct(cb[i]!)}, declared ${pct(m.expected(i))}`);
        for (const o of charts.querySelectorAll('.hit.on')) o.classList.remove('on');
        hit.classList.add('on');
      };
      hit.addEventListener('pointerenter', read);
      hit.addEventListener('pointerdown', read);
    });
    el('path', { class: 'axis', d: `M0 62.5H${W}` }, svg);
    return h('figure', {}, h('figcaption', {}, m.name), svg, h('div', { class: 'ends' }, h('span', {}, m.axis[0]), h('span', {}, m.axis[1])));
  }

  function scatter(batch: AssaultTuple[], label: string, cls: string): HTMLElement {
    const svg = el('svg', { viewBox: '0 0 136 136', class: `chart scatter ${cls}`, role: 'img', 'aria-label': `${label}: recharge against speed` });
    const x = (v: number): number => n(4 + (128 * (v - R.lo)) / (R.hi - R.lo));
    const y = (v: number): number => n(132 - (128 * (v - S.lo)) / (S.hi - S.lo));
    el('rect', { class: 'corner', x: x(2.384), y: 4, width: n(132 - x(2.384)), height: n(y(S.lo + 0.9 * (S.hi - S.lo)) - 4) }, svg);
    let d = '';
    for (const t of batch.slice(0, POINTS)) d += `M${x(t.recharge)} ${y(t.speed)}h0`;
    set(el('path', { class: 'dots' }, svg), { d });
    el('path', { class: 'axis', d: 'M4 4V132H132' }, svg);
    return h('figure', { class: 'half' }, h('figcaption', {}, label), svg, h('div', { class: 'ends' }, h('span', {}, 'recharge →'), h('span', {}, 'speed ↑')));
  }

  function drawTails(a: AssaultTuple[], b: AssaultTuple[]): void {
    const [x, y] = [jointTails(a), jointTails(b)];
    const max = Math.max(x.pair, y.pair, 0.02);
    const bar = (label: string, v: number, cls: string): HTMLElement =>
      h('div', { class: 'tail' }, h('span', {}, label), h('span', { class: `track ${cls}`, style: `--f:${n(v / max)}` }), h('strong', {}, pct(v, 2)));
    tails.replaceChildren(
      h('p', { class: 'fine' }, 'Slow recharge and fast march, each in its worst tenth (shaded corner above). Independent chance would be 1%.'),
      bar('Independent', x.pair, 'a'), bar('Conspirator', y.pair, 'b'),
      h('p', { class: 'fine' }, 'All of that and seven or more carriers.'),
      bar('Independent', x.triple, 'a'), bar('Conspirator', y.triple, 'b'));
  }

  return { root, refresh };
}
