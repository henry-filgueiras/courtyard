import { TICK_RATE } from '../sim/config';
import { commonEnd, differencesAt, divergences, type Difference, type Divergence, type DivergenceKind } from '../sim/divergence';
import { nameOf } from '../sim/roster';
import type { Trial } from '../sim/trial';
import { button, h, text, visible } from './dom';

/**
 * "Where they part": the lasting differences first, since those are the ones worth reading. The exact view
 * leaves nothing out, and compares the two runs on whichever tick is on screen.
 */

const KINDS: Record<DivergenceKind, string> = { target: 'Target', gate: 'Gate', focus: 'Shield', drag: 'Drag', shot: 'Shot', impact: 'Impact', fate: 'Fate' };
const WHAT: Record<Difference['what'], string> = {
  present: 'Is', cell: 'Column, row', state: 'State', target: 'Target', charge: 'Charge, ticks', barrel: 'Barrel', position: 'At', health: 'Health', focus: 'Worried by', plate: 'Plate', drag: 'Slowed by',
};
const MAX_ROWS = 24;
const seconds = (tick: number): string => (tick / TICK_RATE).toFixed(2);
const sentence = (s: string): string => s[0]!.toUpperCase() + s.slice(1);

export interface PartingHost {
  /** Go to a tick, and follow a machine or enemy there. */
  visit(tick: number, subject: string): void;
  seek(tick: number): void;
  unfollow(): void;
  changed(): void;
}

export function createParting(host: PartingHost) {
  let trial: Trial | null = null;
  let exact = false;
  let every: Divergence[] = [];
  let shown = '';
  let tick = 0;
  let followed: string | null = null;

  const modes = ([[false, 'Lasting', 'part-lasting'], [true, 'Exact tick', 'part-exact']] as const).map(([v, label, action]) => ({ v, b: button(label, action, () => {
    exact = v;
    list();
    host.changed();
  }, 'button seg') }));
  const lead = h('p', { class: 'fine' });
  const rows = h('div', { class: 'shots' });
  const heading = h('strong');
  const everything = button('All', 'part-all', () => host.unfollow(), 'button quiet', 'Compare everything on this tick');
  const step = {
    back: button('◂', 'part-prev', () => stepTo(-1), 'button icon', 'Earlier difference'),
    on: button('▸', 'part-next', () => stepTo(1), 'button icon', 'Later difference'),
  };
  const remark = h('p', { class: 'fine' });
  const table = h('table', { class: 'versus exact' });
  const tickView = h('div', { class: 'this-tick' }, h('div', { class: 'tick-head' }, heading, everything, step.back, step.on), remark, table);
  const root = h('div', {}, h('div', { class: 'part-head' }, h('h3', {}, 'Where they part'), h('div', { class: 'segs', role: 'group', 'aria-label': 'Which differences' }, ...modes.map((m) => m.b))), tickView, lead, rows);

  function list(): void {
    const { bookmarks, exact: first } = trial!.comparison;
    for (const m of modes) m.b.setAttribute('aria-pressed', String(m.v === exact));
    visible(tickView, exact);
    const none = 'No lasting difference in any target, shield, shot, impact or fate.';
    text(lead, exact
      ? first.length ? 'The first tick of each kind on which the runs disagree at all, however briefly. Timing noise is included.' : 'The runs never disagree, on any tick that both of them played.'
      : bookmarks.length ? 'The first lasting difference of each kind. It shows where the runs differ, not that it decided the result.' : none);
    rows.replaceChildren(...(exact
      ? first.map((d) => entry('divergence', `Tick ${d.tick} · ${KINDS[d.kind]}${d.lasted === null ? '' : ` · for ${d.lasted} ${d.lasted === 1 ? 'tick' : 'ticks'}`}`, d.text, d.tick, d.subject))
      : bookmarks.map((b) => entry('bookmark', `${seconds(b.tick)} s · ${KINDS[b.kind]}`, b.text, b.tick, b.subject))));
    shown = '';
  }

  function entry(action: string, head: string, body: string, at: number, subject: string): HTMLElement {
    const row = button('', action, () => {
      host.visit(at, subject);
      if (exact) tickView.scrollIntoView({ block: 'nearest' });
    }, 'button log bookmark');
    row.append(h('strong', {}, head), h('span', {}, body));
    return row;
  }

  /** The nearest tick, before or after this one, on which some disagreement begins, takes another form, or ends. */
  function neighbor(way: 1 | -1): number | null {
    let best: number | null = null;
    for (const d of every) {
      if (followed && d.subject !== followed) continue;
      for (const t of d.stops) if ((t - tick) * way > 0 && (best === null || (best - t) * way > 0)) best = t;
    }
    return best;
  }
  function stepTo(way: 1 | -1): void {
    const t = neighbor(way);
    if (t !== null) host.seek(t);
  }

  function paint(at: number, playing: boolean, subject: string | null): void {
    if (!trial || !exact) return;
    const key = `${at}|${playing}|${subject}`;
    if (key === shown || (playing && shown.includes('|true|'))) return;
    [shown, tick, followed] = [key, at, subject];
    const { original, ghost } = trial;
    const name = subject && sentence(nameOf(original.roster.kinds.has(subject) ? original.roster : ghost.roster, subject));
    const last = commonEnd(original, ghost);
    text(heading, playing ? 'On each tick' : `Tick ${at}${name ? ` · ${name}` : ''}`);
    visible(everything, !!subject && !playing);
    step.back.disabled = playing || neighbor(-1) === null;
    step.on.disabled = playing || neighbor(1) === null;
    const found = playing || at > last ? [] : differencesAt(original, ghost, at).filter((d) => !subject || d.subject === subject);
    text(remark, playing ? 'Pause to compare one tick.'
      : at > last ? `The ${original.end < ghost.end ? 'original' : 'ghost'} ended at tick ${last}, so there is nothing to compare here.`
      : !found.length ? 'No difference at all on this tick.'
      : found.length > MAX_ROWS ? `The first ${MAX_ROWS} of ${found.length} differences. Tap a machine or an enemy to see only its own.` : '');
    visible(remark, !!remark.textContent);
    visible(table, !!found.length);
    let group = '';
    table.replaceChildren(h('tr', {}, h('td', {}), h('th', { scope: 'col' }, 'Original'), h('th', { scope: 'col', class: 'ghostly' }, 'Ghost')), ...found.slice(0, MAX_ROWS).flatMap((d) => {
      const row = h('tr', {}, h('th', { scope: 'row' }, WHAT[d.what]), h('td', {}, sentence(d.original)), h('td', {}, sentence(d.ghost)));
      if (d.subject === group || subject) return [row];
      group = d.subject;
      return [h('tr', { class: 'who' }, h('th', { scope: 'rowgroup', colspan: 3 }, sentence(nameOf(original.roster.kinds.has(d.subject) ? original.roster : ghost.roster, d.subject)))), row];
    }));
  }

  return {
    root, paint,
    show(next: Trial): void {
      trial = next;
      every = divergences(next.original, next.ghost);
      list();
    },
    /** What there is to say about exactly this tick, in the view that is open. */
    remarkOn(at: number): { title: string; text: string } | null {
      const { bookmarks, exact: first } = trial!.comparison;
      const found = (exact ? first : bookmarks).find((b) => b.tick === at);
      return found ? { title: `${KINDS[found.kind]} differs`, text: found.text } : null;
    },
  };
}
