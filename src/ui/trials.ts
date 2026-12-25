import { Board, EFFECT_TICKS, pick, type Ghost, type Scene } from '../render/board';
import { Pool, el, n, set, show } from '../render/svg';
import { ENCOUNTERS, buildSetup } from '../scenarios';
import { TICK_RATE, isWeapon } from '../sim/config';
import { capture, type EnemyView, type Frame, type UnitView } from '../sim/frame';
import { wrap } from '../sim/geometry';
import { detach, toText } from '../sim/observe';
import type { Recipe } from '../sim/recipe';
import { nameOf } from '../sim/roster';
import { changeProblem, describeChange, runTrial, type Change, type Comparison, type Side, type Trial } from '../sim/trial';
import { createWorld, type LayoutItem, type SimEvent } from '../sim/world';
import { button, h, text, visible } from './dom';
import { exportBox } from './export';
import { createParting } from './parting';
import { createTimeline } from './timeline';
import { NAMES, explain, healthOf } from './words';

/**
 * Ghost Trials: choose one different starting position, replay both runs from the first tick, and look at
 * them together. This view keeps its own boards and clock. The player's run underneath is only ever read.
 */

export interface TrialsHost {
  build: string;
  /** The run or plan on screen, as a recipe. */
  base(): Recipe;
  calm(): boolean;
  /** Something outside this view may need to redraw. */
  changed(): void;
  /** Leave this view and make a starting arrangement the player's plan. */
  adopt(layout: LayoutItem[], said: string): void;
}

type View = 'original' | 'both' | 'ghost';
type Stage = 'choose' | 'running' | 'compare';
const VIEWS: [View, string][] = [['original', 'Original'], ['both', 'Both'], ['ghost', 'Ghost']];
/** The timeline shows this much of both runs, around the moment on screen. */
const WINDOW = 20 * TICK_RATE;
const seconds = (tick: number): string => (tick / TICK_RATE).toFixed(2);

export function createTrials(stageHost: HTMLElement, page: HTMLElement, host: TrialsHost) {
  let open = false;
  let stage: Stage = 'choose';
  let base: Recipe | null = null;
  let start: Frame | null = null;
  let item: number | null = null;
  let to: Change['to'] | null = null;
  let work: ReturnType<typeof runTrial> | null = null;
  let trial: Trial | null = null;
  let apart: SimEvent[][] = [];
  let failure = '';
  let cursor = 0;
  let playing = false;
  let speed = 1;
  let view: View = 'both';
  /** Role of the machine or enemy being followed on both sides. */
  let followed: string | null = null;
  /** The Lance on the timeline: the last one followed, or at first the one that was changed. */
  let traced: string | null = null;
  let dirty = true;

  /* ---------- boards ---------- */
  const veil = h('div', { class: 'trial-stage' });
  const solid = new Board(veil);
  const spectral = new Board(veil);
  spectral.svg.classList.add('spectral');
  spectral.svg.setAttribute('aria-hidden', 'true');
  const ties = el('g', { class: 'layer-ties' }, spectral.svg);
  const tethers = new Pool(() => el('path', { class: 'tie' }, ties), 60);
  const absences = new Pool(() => el('path', { class: 'absent', d: 'M-15 -15L-9 -9M15 -15L9 -9M-15 15L-9 9M15 15L9 9' }, ties), 60);
  const tag = h('div', { class: 'tag' });
  veil.append(tag);

  /* ---------- controls ---------- */
  const lanes = el('svg', { viewBox: '0 0 1000 24', preserveAspectRatio: 'none', class: 'lanes', 'aria-hidden': 'true' });
  const lane = { spans: el('path', { class: 'lane-spans' }, lanes), original: el('path', { class: 'lane-original' }, lanes), ghost: el('path', { class: 'lane-ghost' }, lanes), marks: el('path', { class: 'lane-marks' }, lanes) };
  const scrub = h('input', { type: 'range', step: 1, min: 0, 'aria-label': 'Both runs', id: 'trial-scrub' });
  scrub.addEventListener('input', () => seek(Number(scrub.value)));
  const clock = h('output', { class: 'clock' });
  const strip = h('div', { class: 'strip' },
    button('◂', 'trial-back', () => seek(Math.floor(cursor) - 1), 'button quiet icon', 'Back one tick'), h('div', { class: 'track-box' }, lanes, scrub), clock);
  const views = VIEWS.map(([v, label]) => ({ v, b: button(label, `view-${v}`, () => { view = v; refresh(); }, 'button seg') }));
  const title = h('strong');
  const line = h('span');
  const play = button('Play', 'trial-play', () => toggle(), 'button primary main');
  const speeds = ([[0.25, '¼×'], [1, '1×'], [2, '2×']] as const).map(([v, label]) => ({ v, b: button(label, `trial-speed-${v}`, () => { speed = v; refresh(); }, 'button seg') }));
  const act = {
    turn: button('Turn', 'trial-turn', () => turn()),
    clear: button('Clear', 'trial-clear', () => { to = null; refresh(); }),
    run: button('Run both', 'trial-run', () => begin(), 'button primary'),
  };
  const viewing = [
    h('div', { class: 'segs', role: 'group', 'aria-label': 'Which run' }, ...views.map((x) => x.b)),
    h('div', { class: 'transport' }, h('div', { class: 'segs', role: 'group', 'aria-label': 'Speed' }, ...speeds.map((s) => s.b)),
      button('Step', 'trial-step', () => seek(Math.floor(cursor) + 1), 'button', 'Forward one tick'), play),
  ];
  const dock = h('footer', { class: 'trial-dock' }, viewing[0]!, h('div', { class: 'context' }, h('div', { class: 'say', role: 'status' }, title, line), ...Object.values(act)), viewing[1]!);
  const root = h('div', { class: 'trials' });

  const saved = exportBox('export-comparison', 'Export comparison', () => {
    const c = trial!.comparison;
    return { name: `courtyard-ghost-${c.original.recipe.encounter}-${c.original.recipe.seed}-item${c.change.item}.json`, body: toText(detach(c)), note: 'It holds both recipes and this summary.' };
  });

  const timeline = createTimeline((tick) => seek(tick));
  const parting = createParting({
    visit(tick, subject) { follow(subject); seek(tick); }, seek: (tick) => seek(tick), unfollow() { follow(null); refresh(); }, changed: () => refresh(),
  });
  function follow(subject: string | null): void {
    followed = subject;
    if (subject && trial && (trial.original.roster.kinds.get(subject) ?? trial.ghost.roster.kinds.get(subject)) === 'lance') traced = subject;
  }

  /* ---------- choosing the one change ---------- */
  const change = (): Change | null => (item !== null && to ? { item, to } : null);
  const problem = (): string | null => (change() ? changeProblem(base!, base!.layout, change()!) : null);

  function choose(): void {
    stage = 'choose';
    work = null;
    failure = '';
    playing = false;
    start = capture(createWorld(buildSetup(base!, base!.layout)));
    refresh();
  }

  function turn(): void {
    const from = item === null ? null : base!.layout[item - 1]!;
    if (!from || !isWeapon(from.kind)) return;
    const facing = ((to && 'facing' in to ? to.facing : from.facing) + 1) % 8;
    to = facing === from.facing ? null : { facing };
    refresh();
  }

  function tapped(e: MouseEvent): void {
    const p = solid.toBoard(e.clientX, e.clientY);
    if (stage === 'choose') {
      const hit = pick(start!, p.x, p.y);
      if (hit.unit) [item, to] = hit.unit.id === item ? [item, null] : [hit.unit.id, null];
      else if (item !== null) to = { c: hit.c, r: hit.r };
      return refresh();
    }
    if (stage !== 'compare') return;
    let found: string | null = null;
    for (const side of view === 'ghost' ? [trial!.ghost] : view === 'original' ? [trial!.original] : [trial!.original, trial!.ghost]) {
      const hit = pick(frameOf(side, cursor), p.x, p.y);
      found ??= side.roster.key((hit.unit ?? hit.foe)?.id ?? null);
    }
    follow(found);
    refresh();
  }
  solid.svg.addEventListener('click', tapped);

  function begin(): void {
    const c = change();
    if (!c || problem()) return;
    trial = null;
    stage = 'running';
    work = runTrial(base!, c, { build: host.build });
    refresh();
  }

  /** Works in short slices, so the page never freezes while two whole runs are rebuilt. */
  function advanceWork(): void {
    const until = performance.now() + 12;
    try {
      while (work && performance.now() < until) {
        const r = work.next();
        if (r.done) return finish(r.value);
        text(line, `${r.value.side === 'original' ? 'Replaying the original' : 'Playing the ghost'}: ${Math.floor(r.value.tick / TICK_RATE)} s`);
      }
    } catch (error) {
      choose();
      failure = error instanceof Error ? error.message : 'That comparison could not be made.';
      refresh();
    }
  }

  function finish(result: Trial): void {
    trial = result;
    work = null;
    stage = 'compare';
    view = 'both';
    followed = null;
    const lances = [...result.original.roster.kinds].flatMap(([key, kind]) => (kind === 'lance' ? [key] : []));
    traced = lances.find((key) => key === `start-${result.comparison.change.item}`) ?? lances[0] ?? null;
    apart = onlyInGhost(result);
    parting.show(result);
    saved.clear();
    cursor = result.comparison.bookmarks[0]?.tick ?? 0;
    drawLanes();
    refresh();
  }

  /* ---------- time: one cursor for both runs ---------- */
  const end = (): number => (trial ? Math.max(trial.original.end, trial.ghost.end) : 0);
  /** A run that is over keeps showing its last moment. */
  const frameOf = (side: Side, t: number): Frame => side.frames[Math.min(side.end, Math.max(0, Math.floor(t + 1e-9)))]!;

  function seek(tick: number): void {
    if (stage !== 'compare') return;
    playing = false;
    cursor = Math.min(end(), Math.max(0, tick));
    refresh();
  }
  function toggle(): void {
    if (stage !== 'compare') return;
    if (!playing && cursor >= end()) cursor = 0;
    playing = !playing;
    if (!playing) cursor = Math.floor(cursor + 1e-9);
    refresh();
  }

  function tick(dt: number): void {
    if (!open) return;
    if (work) advanceWork();
    if (playing) {
      cursor = Math.min(end(), cursor + dt * speed * TICK_RATE);
      dirty = true;
      if (cursor >= end()) {
        playing = false;
        refresh();
      }
    }
    if (dirty) paint();
  }

  /* ---------- drawing ---------- */
  function sceneOf(side: Side, over: Partial<Scene> = {}): Scene {
    const at = frameOf(side, cursor);
    const alpha = Math.max(0, cursor - Math.floor(cursor + 1e-9));
    const next = alpha > 1e-6 ? frameOf(side, cursor + 1) : at;
    const recent: SimEvent[] = [];
    if (cursor <= side.end) for (let t = Math.max(0, at.tick - EFFECT_TICKS); t <= at.tick; t++) recent.push(...side.frames[t]!.events);
    return { at, next, alpha: next === at ? 0 : alpha, recent, selected: side.roster.id(followed), ghost: null, inspect: false, route: false, calm: host.calm(), ...over };
  }

  function paint(): void {
    dirty = false;
    veil.dataset.tick = String(Math.floor(cursor + 1e-9));
    if (stage !== 'compare') {
      show(spectral.svg, false);
      const from = item === null ? null : base!.layout[item - 1]!;
      const goes = from && to ? { ...from, ...to } : null;
      const ghost: Ghost | null = goes && { kind: goes.kind, c: goes.c, r: goes.r, facing: goes.facing, from: item, problem: problem(), label: 'Starts here instead' };
      solid.draw({ at: start!, next: start!, alpha: 0, recent: [], selected: item, ghost, inspect: false, route: true, calm: host.calm() });
      return;
    }
    const { original, ghost } = trial!;
    solid.draw(sceneOf(view === 'ghost' ? ghost : original));
    show(spectral.svg, view === 'both');
    if (view === 'both') drawApart(original, ghost);
    scrub.value = String(Math.floor(cursor + 1e-9));
    const tick = Math.floor(cursor + 1e-9);
    text(clock, `${seconds(tick)} s`);
    // A run that is over rests on its last frame, and the picture should not pass for the present.
    const over = [original, ghost].find((side) => tick > side.end);
    const rests = over && (view === 'both' || (view === 'ghost') === (over === ghost));
    text(tag, rests ? `${over === ghost ? 'Ghost' : 'Original'} ended at ${seconds(over.end)} s${view === 'both' ? `, the ${over === ghost ? 'original' : 'ghost'} plays on` : ''}` : TAGS[view]);
    say();
    parting.paint(tick, playing, followed);
    timeline.show(!!traced);
    if (traced) {
      const from = Math.max(0, Math.min(tick - WINDOW / 2, end() - WINDOW));
      const series = ([['Original', original], ['Ghost', ghost]] as const).map(([name, side]) => ({ name, frames: side.frames, unit: side.roster.id(traced) }));
      timeline.draw({ title: nameOf(original.roster.kinds.has(traced) ? original.roster : ghost.roster, traced), series, from, to: Math.min(end(), from + WINDOW), cursor: tick });
    }
  }

  /** The overlay shows the ghost only where it differs, so one glance finds what has changed. */
  function drawApart(original: Side, ghost: Side): void {
    const [a, b] = [frameOf(original, cursor), frameOf(ghost, cursor)];
    const twin = <T extends { id: number }>(list: T[], id: number): T | undefined => {
      const want = original.roster.id(ghost.roster.key(id));
      return list.find((x) => x.id === want);
    };
    const far = (p: { x: number; y: number }, q: { x: number; y: number }): number => Math.hypot(p.x - q.x, p.y - q.y);
    const turned = (x: number, y: number): boolean => Math.abs(wrap(x - y)) > 0.06;
    const unitApart = (u: UnitView): boolean => { const o = twin(a.units, u.id); return !o || far(o, u) > 2 || turned(o.barrel, u.barrel); };
    const enemyApart = (e: EnemyView): boolean => { const o = twin(a.enemies, e.id); return !o || far(o, e) > 3 || turned(o.shield, e.shield); };
    const rounds = new Map(a.projectiles.map((p) => [shotKey(original, p.shot), p]));
    const at: Frame = {
      ...b, units: b.units.filter(unitApart), enemies: b.enemies.filter(enemyApart),
      projectiles: b.projectiles.filter((p) => { const o = rounds.get(shotKey(ghost, p.shot)); return !o || far(o, p) > 6; }),
    };
    const recent: SimEvent[] = [];
    if (cursor <= ghost.end) for (let t = Math.max(0, b.tick - EFFECT_TICKS); t <= b.tick; t++) recent.push(...(apart[t] ?? []));
    spectral.draw(sceneOf(ghost, { at, recent }));

    // Threads join each displaced pair. Corner cuts mark a body that is already gone on the ghost's side.
    tethers.begin();
    absences.begin();
    for (const g of [...at.units, ...at.enemies]) {
      const o = twin<{ id: number; x: number; y: number }>('barrel' in g ? a.units : a.enemies, g.id);
      if (!o || far(o, g) < 12) continue;
      const tie = tethers.next();
      if (tie) set(tie, { d: `M${n(o.x)} ${n(o.y)}L${n(g.x)} ${n(g.y)}` });
    }
    for (const o of a.enemies) {
      const id = ghost.roster.id(original.roster.key(o.id));
      if (id !== null && b.enemies.some((e) => e.id === id)) continue;
      const mark = absences.next();
      if (mark) set(mark, { transform: `translate(${n(o.x)} ${n(o.y)})` });
    }
    tethers.end();
    absences.end();
  }

  function drawLanes(): void {
    const x = (t: number): string => ((t / Math.max(1, end())) * 1000).toFixed(1);
    const shots = (side: Side, y: string): string => side.events.map((e) => (e.type === 'shot' && e.weapon === 'lance' ? `M${x(e.tick)} ${y}` : '')).join('');
    // Each run's own length, so that one which stopped early looks shorter.
    set(lane.spans, { d: `M0 4.5H${x(trial!.original.end)}M0 19.5H${x(trial!.ghost.end)}` });
    set(lane.original, { d: shots(trial!.original, '1v8') });
    set(lane.ghost, { d: shots(trial!.ghost, '15v8') });
    set(lane.marks, { d: trial!.comparison.bookmarks.map((b) => `M${x(b.tick)} 0v24`).join('') });
    scrub.max = String(end());
  }

  /* ---------- words ---------- */
  function say(): void {
    const { original, ghost } = trial!;
    if (followed) {
      const tell = (side: Side): string => {
        if (cursor > side.end) return 'This run is over.';
        const f = frameOf(side, cursor);
        const id = side.roster.id(followed);
        const u = f.units.find((x) => x.id === id);
        const e = f.enemies.find((x) => x.id === id);
        return u ? explain(u, false, f) : e ? healthOf(e) : 'Not on the field.';
      };
      text(title, sentence(nameOf(original.roster.kinds.has(followed) ? original.roster : ghost.roster, followed)));
      return text(line, `Original: ${tell(original)} Ghost: ${tell(ghost)}`);
    }
    const near = parting.remarkOn(Math.floor(cursor + 1e-9));
    text(title, near?.title ?? 'Two versions, one clock');
    text(line, near ? near.text : 'Tap a machine or an enemy to follow it in both.');
  }

  function refresh(): void {
    dirty = true;
    veil.dataset.state = stage;
    const comparing = stage === 'compare';
    visible(strip, comparing);
    for (const part of viewing) visible(part, comparing);
    const from = item === null || !base ? null : base.layout[item - 1] ?? null;
    visible(act.turn, stage === 'choose' && !!from && isWeapon(from.kind));
    visible(act.clear, stage === 'choose' && !!to);
    visible(act.run, stage === 'choose' && !!to);
    act.run.disabled = !!problem();
    if (stage === 'choose') {
      text(title, from ? `${NAMES[from.kind]} ${item}` : 'Change one thing');
      text(line, failure || (from ? to ? problem() ?? `${describeChange(change()!, from)}.` : `Tap a new starting cell${isWeapon(from.kind) ? ', or press Turn.' : '.'}` : base!.layout.length ? 'Tap the machine that should have started differently.' : 'This plan has no machines yet. Close this and place some first.'));
    } else if (stage === 'running') {
      text(title, 'Rebuilding both runs');
    }
    text(play, playing ? 'Pause' : 'Play');
    for (const x of views) x.b.setAttribute('aria-pressed', String(x.v === view));
    for (const x of speeds) x.b.setAttribute('aria-pressed', String(x.v === speed));
    tag.className = `tag ${comparing ? view : 'original'}`;
    if (!comparing) text(tag, 'Starting arrangement');
    const key = stage === 'compare' ? trial : `${stage}`;
    if (key !== shownPanel) {
      shownPanel = key;
      root.replaceChildren(...(comparing ? results(trial!.comparison) : invitation()));
    }
    host.changed();
    if (open) paint();
  }
  let shownPanel: unknown = null;

  function invitation(): HTMLElement[] {
    const { encounter, seed, orders, tick: ran } = base!;
    return [
      h('p', {}, 'What if one machine had started somewhere else? Pick one, give it a new cell or a new facing, and both versions are played from the first tick against the same enemies and the same seed.'),
      h('p', { class: 'fine' }, 'This is a different starting arrangement, not a move made during combat. Your run and your saved plan stay as they are.'),
      h('p', { class: 'fine' }, `Original: ${ENCOUNTERS[encounter].name}, seed ${seed}, ${ran ? `your run to ${seconds(ran)} s with ${orders.length} ${orders.length === 1 ? 'order' : 'orders'}` : 'your current plan'}. Both versions then play on by themselves until the assault ends, for up to two minutes.`),
    ];
  }

  function results(c: Comparison): HTMLElement[] {
    const { original: { summary: a }, ghost: { summary: b, refusedOrders }, common } = c;
    const result = (s: typeof a): string => (s.outcome === 'won' ? s.leaks ? 'Held' : 'No breach' : s.outcome === 'lost' ? 'Exit fell' : 'Unfinished');
    const row = (label: string, x: string | number, y: string | number): HTMLElement =>
      h('tr', { class: x === y ? 'same' : 'differs' }, h('th', { scope: 'row' }, label), h('td', {}, String(x)), h('td', {}, String(y)));
    const count = (label: string, of: (t: Comparison['common']['original']) => number): HTMLElement => row(label, Math.round(of(common.original)), Math.round(of(common.ghost)));
    const band = (title: string, note: string): HTMLElement => h('tr', { class: 'band' }, h('th', { scope: 'rowgroup', colspan: 3 }, title, h('small', {}, note)));
    const span = `${seconds(common.tick)} s`;
    const out: HTMLElement[] = [h('p', { class: 'change' }, `${c.change.text}.`)];
    if (!c.compatible) out.push(h('p', { class: 'warn', role: 'alert' }, 'Not comparable with the recording. ', ...c.problems.map((p) => `${p} `), 'Both versions below were computed by this build, so the original here is not the run that was recorded.'));
    else for (const p of c.problems) out.push(h('p', { class: 'warn', role: 'alert' }, p));
    out.push(
      h('table', { class: 'versus' }, h('tr', {}, h('td', {}), h('th', { scope: 'col' }, 'Original'), h('th', { scope: 'col', class: 'ghostly' }, 'Ghost')),
        h('tbody', { class: 'whole' },
          band('Whole run', common.endedFirst ? 'Each to its own end, so the longer one had more time to add up.' : `Both ended at ${span}.`),
          row('Result', result(a), result(b)), row('Ended', `${seconds(a.tick)} s`, `${seconds(b.tick)} s`), row('Stopped', a.kills, b.kills), row('Got through', a.leaks, b.leaks)),
        h('tbody', { class: 'common' },
          band(common.endedFirst ? `The same ${span}` : 'Along the way', common.endedFirst ? `Up to where the ${common.endedFirst} ended.` : 'The same stretch of time for both.'),
          ...(common.endedFirst ? [count('Stopped', (t) => t.kills), count('Got through', (t) => t.leaks)] : []),
          count('Shots', (t) => t.shots), count('Damage', (t) => t.damage), count('by Lances', (t) => t.lanceDamage))),
      h('div', { class: 'row' }, button('Use this arrangement', 'trial-adopt', () => adopt(), 'button primary'), button('Change something else', 'trial-again', () => choose())),
      h('p', { class: 'fine', id: 'adopt-note' }, adoption().before),
      timeline.root, parting.root);
    if (c.fates.length) {
      const ends = c.fates.filter((f) => !f.later);
      const later = c.fates.length - ends.length;
      out.push(h('h3', {}, 'Different ends'), h('ul', {}, ...ends.slice(0, 8).map((f) =>
        h('li', {}, `${f.kind === 'carrier' ? 'Carrier' : 'Runner'} no. ${f.enemy.split('-')[1]}: ${FATES[f.original.fate]}, ghost ${FATES[f.ghost.fate]}.`)),
      ...(ends.length > 8 ? [h('li', {}, `And ${ends.length - 8} more, listed in the export.`)] : []),
      ...(later ? [h('li', { class: 'fine' }, `${later} still standing when the ${common.endedFirst ?? 'shorter run'} ended. Only the longer run saw what became of ${later === 1 ? 'it' : 'them'}.`)] : [])));
    }
    if (refusedOrders.length) out.push(h('p', { class: 'warn' }, `The ghost could not follow ${refusedOrders.length} of your later orders: ${refusedOrders.slice(0, 3).map((r) => `order ${r.order}, ${r.problem.toLowerCase()}`).join('; ')}.`));
    out.push(h('h3', {}, 'Keep it'), saved.root);
    return out;
  }

  /* ---------- keeping the ghost's arrangement ---------- */
  /**
   * A plan is where machines start. Orders belong to a run, so adopting takes the ghost's first tick and leaves
   * them behind, and says so before and after.
   */
  function adoption(): { before: string; after: string } {
    const { orders: { length: n }, tick: ran } = base!;
    const repeated = n - trial!.comparison.ghost.refusedOrders.length;
    const one = n === 1;
    const here = repeated === n ? `the ghost repeated ${one ? 'it' : 'them'} here` : repeated ? `the ghost repeated ${repeated} of them here` : `the ghost could not repeat ${one ? 'it' : 'them'}`;
    return {
      before: `Makes the ghost's start your plan, against the same enemies.${ran ? ' This leaves your run.' : ''}${n ? ` Its ${one ? 'one order is' : `${n} orders are`} not part of a plan: ${here}, ${repeated ? 'but' : 'and'} a new run will not. Export first to keep ${one ? 'it' : 'them'}.` : ''} Undo brings the old plan back.`,
      after: `${n ? `Ghost's start adopted. Your ${one ? 'one order was' : `${n} orders were`} left behind.` : 'The ghost\'s start is now your plan.'} Undo goes back.`,
    };
  }
  function adopt(): void {
    if (stage === 'compare') host.adopt(trial!.comparison.ghost.recipe.layout.map((i) => ({ ...i })), adoption().after);
  }

  /* ---------- opening and closing ---------- */
  const inputs = (r: Recipe): string => JSON.stringify([r.encounter, r.seed, r.assault, r.rho, r.config, r.layout, r.orders]);

  return {
    root,
    comparison: (): Comparison | null => trial?.comparison ?? null,
    /** Shows the view. A finished comparison is kept for as long as it is about the same run. */
    open(): void {
      open = true;
      const now = host.base();
      const same = base && inputs(base) === inputs(now);
      if (!same) [trial, item, to] = [null, null, null];
      if (!same || !trial) base = now;
      stageHost.append(veil);
      page.append(strip, dock);
      shownPanel = null;
      if (trial && stage === 'compare') refresh();
      else choose();
    },
    close(): void {
      open = playing = false;
      if (work) stage = 'choose';
      work = null;
      for (const e of [veil, strip, dock]) e.remove(); // outside this view the page holds one battlefield
    },
    pause(): void {
      if (playing) toggle();
    },
    tick,
    /** Returns true when the key meant something here. */
    key(key: string): boolean {
      const fn = { ' ': toggle, '.': () => seek(Math.floor(cursor) + 1), ',': () => seek(Math.floor(cursor) - 1), r: () => stage === 'choose' && turn(), Enter: () => stage === 'choose' && begin() }[key];
      fn?.();
      return !!fn;
    },
  };
}

const TAGS: Record<View, string> = { original: 'Original', both: 'Original, with the ghost where it differs', ghost: 'Ghost' };
const FATES = { killed: 'stopped', leaked: 'got through', standing: 'still standing at the end' };
const sentence = (s: string): string => s[0]!.toUpperCase() + s.slice(1);

/** A shot by its role: the same machine's nth round, whatever its id happens to be. */
const shotKey = (side: Side, shot: string): string => {
  const [unit, nth] = shot.split('#');
  return `${side.roster.key(Number(unit))}#${nth}`;
};

/** The ghost's events by tick, without those the original has at the same tick and place. */
function onlyInGhost({ original, ghost }: Trial): SimEvent[][] {
  const sign = (side: Side, e: SimEvent): string => {
    const where = 'x0' in e ? [e.x0, e.y0, e.x1, e.y1] : 'x' in e ? [e.x, e.y] : [];
    return [e.type, e.tick, 'shot' in e ? shotKey(side, e.shot) : '', 'part' in e ? e.part : '', ...where.map(Math.round)].join('|');
  };
  const known = new Set(original.events.map((e) => sign(original, e)));
  const out: SimEvent[][] = [];
  for (const e of ghost.events) if (!known.has(sign(ghost, e))) (out[e.tick] ??= []).push(e);
  return out;
}
