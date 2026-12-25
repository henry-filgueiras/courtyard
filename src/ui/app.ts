import { sampleAssault } from '../random/conspirator';
import { Board, EFFECT_TICKS, pick, type Ghost } from '../render/board';
import { machine } from '../render/machines';
import { el } from '../render/svg';
import { ENCOUNTERS, PRESETS, STUDIES, buildSetup, spent, type EncounterId, type RunConfig, type StudyId } from '../scenarios';
import { CONFIG, CONFIG_HASH, SIM_VERSION, TICK_RATE, isWeapon, type BuildKind } from '../sim/config';
import { dragAt } from '../sim/field';
import { capture, type EnemyView, type Frame, type UnitView } from '../sim/frame';
import { centre, placementProblem } from '../sim/grid';
import { gateStates, slowed } from '../sim/observe';
import { MAX_RECIPE_BYTES, makeRecipe, parseRecipe, runRecipe, type Recipe } from '../sim/recipe';
import { Recorder } from '../sim/recorder';
import { Tally } from '../sim/summary';
import { activeFields, createWorld, fieldOf, issue, orderProblem, step, type LayoutItem, type Order, type SimEvent, type World } from '../sim/world';
import { createDiagnostics } from './diagnostics';
import { button, h, text, visible } from './dom';
import { copy, download, exportBox } from './export';
import { createLab } from './lab';
import { load, save } from './storage';
import { createTimeline } from './timeline';
import { createTrials } from './trials';
import { NAMES, called, dragReport, explain, healthOf, listed } from './words';

declare const __BUILD__: string;

const KEEP = 20 * TICK_RATE;
type PanelId = 'inspect' | 'ghost' | 'lab' | 'help' | 'run';
type Tool = { kind: BuildKind; facing: number; from: number | null };
type Plan = { layout: LayoutItem[]; undo: LayoutItem[][]; redo: LayoutItem[][] };

const sameLayout = (a: readonly LayoutItem[], b: readonly LayoutItem[]): boolean => JSON.stringify(a) === JSON.stringify(b);
const seconds = (tick: number): string => (tick / TICK_RATE).toFixed(2);

export function startApp(host: HTMLElement): void {
  /* ---------- state ---------- */
  const query = new URLSearchParams(location.search);
  const saved = load();
  const seedParam = Number(query.get('seed'));
  const encounterParam = query.get('encounter') ?? '';
  const presetParam = PRESETS.find((p) => p.id === query.get('preset'));
  const debug = query.get('debug') === '1';

  const run: RunConfig = {
    encounter: Object.hasOwn(ENCOUNTERS, encounterParam) ? (encounterParam as EncounterId) : saved.encounter,
    seed: query.has('seed') && Number.isInteger(seedParam) && seedParam >= 0 && seedParam <= 0xffffffff ? seedParam : 1,
    assault: 0,
    rho: saved.rho,
  };
  /** Every Field Study keeps a plan of its own, with its own undo. All other encounters share one. */
  const slot = (id: EncounterId): string => (ENCOUNTERS[id].study ? id : 'yard');
  const fresh = (layout: LayoutItem[]): Plan => ({ layout: [...layout], undo: [], redo: [] });
  const shelf = new Map<string, Plan>([
    ['yard', fresh(presetParam?.layout ?? saved.layout ?? PRESETS[0]!.layout)],
    ...STUDIES.map((id): [string, Plan] => [id, fresh(saved.studies[id] ?? ENCOUNTERS[id].study!.start)]),
  ]);
  let { layout, undo, redo } = shelf.get(slot(run.encounter))!;
  let rho = saved.rho;
  let tips = saved.tips;

  let world: World;
  let mode: 'plan' | 'battle' = 'plan';
  let frames: Frame[] = [];
  let recorder = new Recorder();
  let tally = new Tally();
  /** The recipe this run was loaded from, if it was recorded under other tuning. */
  let foreign: Recipe | null = null;
  /** Displayed time in ticks. Live play is simply the cursor pushing the head of the recording forward. */
  let cursor = 0;
  let playing = false;
  let asleep = false;
  let speed = 1;
  let selected: number | null = null;
  let tool: Tool | null = null;
  let ghost: Ghost | null = null;
  let panel: PanelId | null = null;
  let dismissed = false;
  let notice = '';
  let dirty = true;
  const motion = matchMedia('(prefers-reduced-motion: reduce)');

  const head = (): Frame => frames.at(-1)!;
  const frameAt = (tick: number): Frame => frames[Math.min(frames.length - 1, Math.max(0, tick - frames[0]!.tick))]!;
  const shown = (): Frame => frameAt(Math.floor(cursor + 1e-9));
  const live = (): boolean => head().tick - cursor < 1;

  /* ---------- skeleton ---------- */
  const encounterSelect = h('select', { 'aria-label': 'Encounter', id: 'encounter' },
    ...Object.values(ENCOUNTERS).filter((e) => !e.study).map((e) => h('option', { value: e.id }, e.name)),
    h('optgroup', { label: 'Field Studies' }, ...STUDIES.map((id) => h('option', { value: id }, ENCOUNTERS[id].name))));
  const status = { integrity: h('strong'), left: h('strong'), budget: h('strong') };
  const integrityBox = h('span', { class: 'stat' }, 'Breaches left ', status.integrity);
  const panelButtons = (['inspect', 'ghost', 'lab', 'help', 'run'] as PanelId[]).map((id) =>
    button({ inspect: 'Inspect', ghost: 'Ghost', lab: 'Lab', help: 'Help', run: 'Run' }[id], `panel-${id}`, () => openPanel(panel === id ? null : id), 'button quiet'));
  const stats = h('div', { class: 'stats' }, integrityBox, h('span', { class: 'stat' }, 'Enemies ', status.left), h('span', { class: 'stat' }, 'Budget ', status.budget));
  const header = h('header', {},
    h('h1', {}, 'Courtyard'), encounterSelect, stats,
    h('nav', { 'aria-label': 'Panels' }, ...panelButtons));

  const stage = h('main', { class: 'stage' });
  const board = new Board(stage);
  const banner = h('div', { class: 'banner', role: 'dialog', 'aria-label': 'Result' });
  const resume = h('div', { class: 'banner', hidden: true }, h('h2', {}, 'Paused while you were away'), h('p', {}, 'Nothing moved without you.'),
    button('Resume', 'resume', () => setPlaying(true), 'button primary'));
  stage.append(banner, resume);

  const layoutSelect = h('select', { 'aria-label': 'Layout', id: 'layout' });
  const undoButton = button('Undo', 'undo', () => travel(undo, redo), 'button quiet');
  const redoButton = button('Redo', 'redo', () => travel(redo, undo), 'button quiet');
  const hint = h('p', { class: 'hint' });
  const studyTabs = STUDIES.map((id, i) => ({ id, b: button(String(i + 1), id, () => go(id), 'button seg', `Field Study ${ENCOUNTERS[id].name}`) }));
  const studyNav = h('div', { class: 'segs', role: 'group', 'aria-label': 'Field Studies' }, ...studyTabs.map((s) => s.b));
  const restore = button('Default', 'default-layout', () => edit([...(ENCOUNTERS[run.encounter].study?.start ?? PRESETS[0]!.layout)]), 'button quiet', 'Restore the opening layout');
  const studies = button('Field Studies', 'studies', () => go(STUDIES[0]!), 'button');
  const planStrip = h('div', { class: 'strip' }, layoutSelect, studyNav, undoButton, redoButton, restore, studies, hint);

  const scrub = h('input', { type: 'range', step: 1, 'aria-label': 'Recent combat', id: 'scrub' });
  const marks = el('svg', { viewBox: '0 0 1000 10', preserveAspectRatio: 'none', class: 'marks', 'aria-hidden': 'true' });
  const markPath = el('path', {}, marks);
  const clock = h('output', { class: 'clock' });
  const back = button('◂', 'tick-back', () => seek(Math.floor(cursor) - 1), 'button quiet icon', 'Back one tick');
  const nowButton = button('Now', 'now', () => seek(head().tick), 'button quiet', 'Jump to the latest moment');
  const battleStrip = h('div', { class: 'strip' }, back, h('div', { class: 'track-box' }, marks, scrub), clock, nowButton);

  const palette = (Object.keys(NAMES) as BuildKind[]).map((kind) => {
    const icon = el('svg', { viewBox: '-26 -22 62 44', class: 'icon', 'aria-hidden': 'true' });
    machine(kind, icon).pose({ barrel: 0, charge: 1, shots: 0, recoil: 0 });
    const b = button('', `buy-${kind}`, () => arm(tool?.kind === kind && tool.from === null ? null : { kind, facing: 2, from: null }), 'buy', `${NAMES[kind]}, ${CONFIG.prices[kind]}`);
    b.append(icon, h('span', {}, NAMES[kind]), h('b', {}, String(CONFIG.prices[kind])));
    return { kind, b };
  });
  const contextTitle = h('strong');
  const contextText = h('span');
  const act = {
    confirm: button('Place', 'confirm', () => commit(), 'button primary'),
    move: button('Move', 'move', () => beginMove(), 'button'),
    turn: button('Turn', 'turn', () => turn(), 'button'),
    remove: button('Remove', 'remove', () => remove(), 'button'),
    cancel: button('Cancel', 'cancel', () => cancel(), 'button'),
  };
  const context = h('div', { class: 'context' }, h('div', { class: 'say', role: 'status' }, contextTitle, contextText), ...Object.values(act));
  const play = button('Start', 'play', () => toggle(), 'button primary main');
  const stepButton = button('Step', 'step', () => stepOnce(), 'button', 'Advance one tick');
  const speeds = ([[0.25, '¼×'], [1, '1×'], [2, '2×']] as const).map(([v, label]) => ({ v, b: button(label, `speed-${v}`, () => { speed = v; refresh(); }, 'button seg') }));
  const resetButton = button('Reset', 'reset', () => toPlan(), 'button');
  const dock = h('footer', {}, h('div', { class: 'palette' }, ...palette.map((p) => p.b)), context,
    h('div', { class: 'transport' }, resetButton, h('div', { class: 'segs', role: 'group', 'aria-label': 'Speed' }, ...speeds.map((s) => s.b)), stepButton, play));

  const panelBody = h('div', { class: 'panel-body' });
  const panelTitle = h('h2');
  const aside = h('aside', { hidden: true }, h('div', { class: 'panel-head' }, panelTitle, button('Close', 'close-panel', () => openPanel(null), 'button quiet')), panelBody);
  const trials = createTrials(stage, host, {
    build: __BUILD__, calm: () => motion.matches, base: () => currentRecipe(), changed: () => { dirty = true; }, adopt,
  });
  host.append(header, h('div', { class: 'middle' }, stage, aside), planStrip, battleStrip, dock);

  /* ---------- planning ---------- */
  const persist = (): void => {
    shelf.set(slot(run.encounter), { layout, undo, redo });
    save({ layout: shelf.get('yard')!.layout, studies: Object.fromEntries(STUDIES.map((id) => [id, shelf.get(id)!.layout])), encounter: run.encounter, rho, tips });
  };

  /** Changes the encounter, and with it the plan on the table. */
  function enter(id: EncounterId): void {
    shelf.set(slot(run.encounter), { layout, undo, redo });
    run.encounter = id;
    ({ layout, undo, redo } = shelf.get(slot(id))!);
  }

  function go(id: EncounterId): void {
    if (panel === 'ghost') openPanel(null);
    enter(id);
    run.assault = 0;
    run.rho = rho;
    toPlan();
    persist();
  }

  function toPlan(): void {
    mode = 'plan';
    playing = asleep = dismissed = false;
    if (run.encounter === 'assault') run.rho = rho;
    selected = tool = ghost = null;
    notice = '';
    rebuild();
  }

  function rebuild(): void {
    // A smaller purse may not cover the current plan; keep what fits, and keep the rest in undo.
    if (spent(layout) > ENCOUNTERS[run.encounter].budget) {
      undo.push(layout);
      layout = [...layout];
      while (spent(layout) > ENCOUNTERS[run.encounter].budget) layout.pop();
      notice = 'Trimmed to fit this budget. Undo restores it in the sandbox.';
    }
    world = createWorld(buildSetup(run, layout));
    recorder = new Recorder();
    recorder.observe(world);
    tally = new Tally();
    tally.observe(world);
    foreign = null;
    frames = [capture(world)];
    cursor = 0;
    refresh();
  }

  function edit(next: LayoutItem[]): void {
    if (mode !== 'plan' || sameLayout(next, layout)) return;
    undo.push(layout);
    if (undo.length > 100) undo.shift();
    redo = [];
    layout = next;
    notice = '';
    persist();
    rebuild();
  }

  /** Starts a fresh plan from another arrangement, facing the same assault. The old plan goes to undo. */
  function adopt(next: LayoutItem[], said: string): void {
    const strength = run.rho;
    openPanel(null);
    toPlan();
    run.rho = strength;
    edit(next);
    notice = said;
    refresh();
  }

  function travel(from: LayoutItem[][], to: LayoutItem[][]): void {
    if (mode !== 'plan' || !from.length) return;
    if (spent(from.at(-1)!) > ENCOUNTERS[run.encounter].budget) {
      notice = 'That plan costs more than this encounter allows.';
      return refresh();
    }
    to.push(layout);
    layout = from.pop()!;
    selected = null;
    arm(null);
    persist();
    rebuild();
  }

  /* ---------- building and moving: one path for touch, mouse and keyboard ---------- */
  function arm(next: Tool | null): void {
    if (next && mode === 'battle' && !toLive()) return;
    tool = next;
    ghost = null;
    notice = '';
    if (next?.from === null) selected = null;
    refresh();
  }

  function orderFor(t: Tool, c: number, r: number): Order {
    return t.from === null ? { type: 'place', kind: t.kind, c, r, facing: t.facing } : { type: 'move', id: t.from, c, r };
  }

  function problemAt(t: Tool, c: number, r: number): string | null {
    if (mode === 'battle') return orderProblem(world, orderFor(t, c, r));
    if (t.from === null && spent(layout) + CONFIG.prices[t.kind] > ENCOUNTERS[run.encounter].budget) return 'Not enough budget';
    const occupants = layout.map((i, k) => ({ id: k + 1, kind: i.kind, c: i.c, r: i.r }));
    return placementProblem({ c, r, occupants, ...(t.from === null ? {} : { moving: t.from }) });
  }

  function aim(c: number, r: number): void {
    if (!tool) return;
    const label = tool.from !== null ? `Move ${NAMES[tool.kind]} here` : `${NAMES[tool.kind]} · ${CONFIG.prices[tool.kind]}`;
    ghost = { kind: tool.kind, c, r, facing: tool.facing, from: tool.from, problem: problemAt(tool, c, r), label };
    refresh();
  }

  /** Who would share a field, asked of the same calculation that will slow them. Worth knowing before it is paid for. */
  function sharing({ kind, c, r, from }: Ghost): string {
    const others = head().units.filter((u) => u.id !== from);
    const [x, y] = [centre(c), centre(r)];
    if (kind === 'well') {
      const field = [fieldOf(CONFIG, { id: 0, x, y })];
      const caught = others.filter((u) => isWeapon(u.kind) && dragAt(field, u.x, u.y).sources.length);
      return caught.length ? `${listed(caught.map(called))} would turn slowly too. ` : '';
    }
    const { sources } = dragAt(activeFields(CONFIG, others), x, y);
    return isWeapon(kind) && sources.length ? `Inside Drag Well ${listed(sources.map(String))}, so it would turn slowly. ` : '';
  }

  function commit(): void {
    if (!tool || !ghost) return;
    const { c, r } = ghost;
    ghost.problem = problemAt(tool, c, r);
    if (ghost.problem) return refresh();
    const t = tool;
    if (mode === 'plan') {
      if (t.from === null) edit([...layout, { kind: t.kind, c, r, facing: t.facing }]);
      else edit(layout.map((i, k) => (k + 1 === t.from ? { ...i, c, r } : i)));
    } else {
      issue(world, orderFor(t, c, r));
      recorder.observe(world);
      tally.observe(world);
      // The order happened between ticks: the current frame is re-taken, not a new one added.
      frames[frames.length - 1] = capture(world);
    }
    const again = t.from === null && CONFIG.prices[t.kind] <= world.budget;
    arm(again ? t : null);
    if (t.from !== null) selected = t.from;
    refresh();
  }

  function beginMove(): void {
    const u = head().units.find((x) => x.id === selected);
    if (!u || u.transit) return;
    arm({ kind: u.kind, facing: Math.round((u.barrel / Math.PI) * 4 + 8) % 8, from: u.id });
  }

  function turn(): void {
    if (tool?.from === null) {
      tool.facing = (tool.facing + 1) % 8;
      if (ghost) aim(ghost.c, ghost.r);
    } else if (mode === 'plan' && selected !== null) {
      edit(layout.map((i, k) => (k + 1 === selected ? { ...i, facing: (i.facing + 1) % 8 } : i)));
    }
  }

  function remove(): void {
    if (mode !== 'plan' || selected === null) return;
    const id = selected;
    selected = null;
    edit(layout.filter((_, k) => k + 1 !== id));
  }

  function cancel(): void {
    if (tool) return arm(null);
    selected = null;
    refresh();
  }

  /* ---------- time ---------- */
  function setPlaying(on: boolean): void {
    asleep = false;
    if (on && mode === 'plan') {
      mode = 'battle';
      selected = null;
      arm(null);
      tips = false;
      persist();
    }
    if (!on && live()) cursor = head().tick;
    playing = on && !(world.outcome !== 'running' && cursor >= head().tick);
    refresh();
    paint();
  }

  function toggle(): void {
    if (mode === 'battle' && world.outcome !== 'running' && cursor >= head().tick) seek(frames[0]!.tick);
    setPlaying(!playing);
  }

  function advanceWorld(): void {
    // Weighing every candidate is only recorded for whatever is being looked at, unless debugging asks for all.
    recorder.watch = debug ? 'all' : selected;
    step(world, recorder);
    recorder.observe(world);
    tally.observe(world);
    frames.push(capture(world));
    if (frames.length > KEEP * 1.25) frames.splice(0, frames.length - KEEP);
  }

  function stepOnce(): void {
    if (mode === 'plan') setPlaying(true);
    if (playing) setPlaying(false);
    cursor = Math.floor(cursor + 1e-9);
    if (cursor >= head().tick && world.outcome === 'running') advanceWorld();
    cursor = Math.min(head().tick, cursor + 1);
    refresh();
    paint();
  }

  function seek(tick: number): void {
    if (mode !== 'battle') return;
    playing = false;
    if (tick < head().tick) arm(null);
    cursor = Math.min(head().tick, Math.max(frames[0]!.tick, tick));
    refresh();
    paint();
  }

  /** Orders are only meaningful in the present. */
  function toLive(): boolean {
    if (world.outcome !== 'running') return false;
    if (!live()) cursor = head().tick;
    return true;
  }

  function sleep(): void {
    trials.pause();
    if (!playing) return;
    setPlaying(false);
    asleep = true;
    refresh();
  }
  document.addEventListener('visibilitychange', () => document.hidden && sleep());
  addEventListener('pagehide', sleep);

  let last = 0;
  function loop(time: number): void {
    const dt = Math.min(0.1, (time - last) / 1000); // never repay a long gap
    last = time;
    trials.tick(dt);
    if (playing) {
      cursor += dt * speed * TICK_RATE;
      while (head().tick < cursor && world.outcome === 'running') advanceWorld();
      if (cursor >= head().tick) {
        cursor = head().tick;
        if (world.outcome !== 'running') {
          playing = false;
          refresh();
        }
      }
      cursor = Math.max(cursor, frames[0]!.tick);
      dirty = true;
    }
    if (dirty) paint();
    requestAnimationFrame(loop);
  }

  /* ---------- painting ---------- */
  let paints = 0;
  function paint(): void {
    dirty = false;
    paints++;
    const at = shown();
    const alpha = Math.max(0, cursor - at.tick);
    const next = alpha > 1e-6 ? frameAt(at.tick + 1) : at;
    const recent: SimEvent[] = [];
    for (let t = Math.max(frames[0]!.tick, at.tick - EFFECT_TICKS); t <= at.tick; t++) recent.push(...frameAt(t).events);
    if (selected !== null && !at.units.some((u) => u.id === selected) && !at.enemies.some((e) => e.id === selected)) selected = null;
    board.draw({
      at, next, alpha: next === at ? 0 : alpha, recent, selected, ghost, calm: motion.matches,
      inspect: panel === 'inspect', route: mode === 'plan' || panel === 'inspect' || !!ghost,
    });

    text(status.integrity, at.integrity === null ? '∞' : String(Math.max(0, at.integrity)));
    text(status.left, String(at.remaining));
    text(status.budget, String(at.budget));
    paintContext(at);
    if (mode === 'battle') {
      scrub.min = String(frames[0]!.tick);
      scrub.max = String(Math.max(head().tick, frames[0]!.tick + 1));
      scrub.value = String(at.tick);
      text(clock, `${seconds(at.tick)} s`);
      if (!playing || paints % 12 === 0) paintMarks();
    }
    if (panel === 'inspect') paintInspector(at);
    host.dataset.tick = String(at.tick);
  }

  function paintMarks(): void {
    const [from, span] = [frames[0]!.tick, Math.max(1, head().tick - frames[0]!.tick)];
    let d = '';
    for (const f of frames) if (f.events.some((e) => e.type === 'shot' && e.weapon === 'lance')) d += `M${(((f.tick - from) / span) * 1000).toFixed(1)} 0v10`;
    if (markPath.getAttribute('d') !== d) markPath.setAttribute('d', d);
  }

  function paintContext(at: Frame): void {
    const u = at.units.find((x) => x.id === selected);
    const e = at.enemies.find((x) => x.id === selected);
    let title = ENCOUNTERS[run.encounter].name;
    let line = ENCOUNTERS[run.encounter].blurb;
    if (tool) {
      title = tool.from === null ? `${NAMES[tool.kind]} · ${CONFIG.prices[tool.kind]}` : `Move ${NAMES[tool.kind]}`;
      line = ghost ? ghost.problem ?? sharing(ghost) + (mode === 'battle' ? 'Takes time to arrive. Confirm?' : 'Tap again or confirm.') : 'Tap a cell.';
    } else if (u) [title, line] = [NAMES[u.kind], explain(u, mode === 'plan', at)];
    else if (e) [title, line] = [e.kind === 'carrier' ? 'Shield carrier' : 'Runner', healthOf(e)];
    else if (mode === 'battle' && !live()) [title, line] = ['Replay', `${((head().tick - at.tick) / TICK_RATE).toFixed(1)} s before the latest moment.`];
    else if (mode === 'battle' && run.encounter === 'assault') {
      const t = sampleAssault(run.seed, run.assault, run.rho);
      title = `Assault ${run.assault + 1} · ρ ${run.rho.toFixed(2)}`;
      line = `Recharge ${t.recharge.toFixed(2)} s, speed ${t.speed.toFixed(0)}, carriers ${t.count}.`;
    }
    text(contextTitle, title);
    text(contextText, notice || line);
  }

  /** Slow-changing interface: called on state changes, not every frame. */
  function refresh(): void {
    dirty = true;
    const plan = mode === 'plan';
    const trialOpen = panel === 'ghost';
    host.dataset.mode = mode;
    host.dataset.playing = String(playing);
    host.dataset.outcome = world.outcome;
    host.dataset.live = String(live());
    encounterSelect.value = run.encounter;
    visible(integrityBox, ENCOUNTERS[run.encounter].integrity !== null);
    visible(planStrip, plan && !trialOpen);
    visible(battleStrip, !plan && !trialOpen);
    visible(dock, !trialOpen);
    stats.style.visibility = trialOpen ? 'hidden' : ''; // these numbers are about the run underneath
    visible(resume, asleep);
    undoButton.disabled = !undo.length;
    redoButton.disabled = !redo.length;
    const { study } = ENCOUNTERS[run.encounter];
    visible(layoutSelect, !study);
    visible(studies, !study);
    visible(studyNav, !!study);
    for (const s of studyTabs) s.b.setAttribute('aria-pressed', String(s.id === run.encounter));
    text(restore, study ? 'Start over' : 'Default');
    const preset = PRESETS.find((p) => sameLayout(p.layout, layout));
    layoutSelect.replaceChildren(...PRESETS.map((p) => h('option', { value: p.id }, p.name)), ...(preset ? [] : [h('option', { value: 'custom' }, 'Your plan')]));
    layoutSelect.value = preset?.id ?? 'custom';
    text(hint, study ? study.note : tips ? 'Arrange the machines, press Start, then tap any machine to see why it acts.' : preset?.note ?? 'Saved on this device.');

    for (const p of palette) {
      p.b.disabled = CONFIG.prices[p.kind] > world.budget || world.outcome !== 'running';
      p.b.setAttribute('aria-pressed', String(tool?.kind === p.kind && tool.from === null));
    }
    const unit = head().units.find((u) => u.id === selected);
    visible(act.confirm, !!ghost && !ghost.problem);
    text(act.confirm, tool?.from === null ? 'Place' : 'Move here');
    visible(act.move, !tool && !!unit && !unit.transit && live() && world.outcome === 'running');
    visible(act.turn, tool ? tool.from === null && isWeapon(tool.kind) : plan && !!unit && isWeapon(unit.kind));
    visible(act.remove, !tool && plan && !!unit);
    visible(act.cancel, !!tool);

    const over = world.outcome !== 'running';
    text(play, plan ? 'Start' : playing ? 'Pause' : over ? 'Replay' : 'Resume');
    resetButton.disabled = plan;
    back.disabled = cursor <= frames[0]!.tick;
    nowButton.disabled = live();
    for (const s of speeds) s.b.setAttribute('aria-pressed', String(s.v === speed));
    panelButtons.forEach((b) => b.setAttribute('aria-expanded', String(b.dataset.action === `panel-${panel}`)));
    paintBanner(over);
  }

  function paintBanner(over: boolean): void {
    const on = over && !dismissed && !playing && live();
    visible(banner, on);
    if (!on) return void banner.replaceChildren();
    if (banner.childElementCount) return;
    const won = world.outcome === 'won';
    const empty = !world.setup.spawns.length;
    const title = empty ? 'Nobody came' : !won ? 'The exit fell' : world.leaks ? 'The courtyard held' : 'Held without a breach';
    const line = empty ? 'Zero carriers is a real draw. The Conspirator does not hide it.'
      : `${world.kills} stopped, ${world.leaks} through, ${seconds(world.tick)} seconds.${won || run.encounter === 'assault' ? '' : ' Scrub back and look at which way the plates were facing.'}`;
    const drag = dragReport(tally.summary(world));
    const following = STUDIES[STUDIES.indexOf(run.encounter as StudyId) + 1];
    const onward = ENCOUNTERS[run.encounter].study && following ? following : null;
    banner.append(h('h2', {}, title), h('p', {}, line), ...(drag ? [h('p', { class: 'drag-report' }, drag)] : []), h('div', { class: 'row' },
      button('Look back', 'look-back', () => { dismissed = true; refresh(); }),
      ...(world.setup.layout.length ? [button('What if…', 'what-if', () => openPanel('ghost'))] : []),
      run.encounter === 'assault'
        ? button('Next assault', 'next-assault', () => { run.assault++; const keep = run.rho; toPlan(); run.rho = keep; rebuild(); setPlaying(true); }, 'button primary')
        : button('Rearrange', 'rearrange', () => toPlan(), onward && won ? 'button' : 'button primary'),
      ...(onward ? [button('Next study', 'next-study', () => go(onward), won ? 'button primary' : 'button')] : [])));
  }

  /* ---------- panels ---------- */
  const lab = createLab({
    rho: () => rho,
    setRho(v) { rho = v; if (mode === 'plan') run.rho = v; persist(); },
    seed: () => run.seed,
    assault: () => run.assault,
    runAssault(strengthOfRun) {
      enter('assault');
      toPlan();
      run.rho = strengthOfRun;
      rebuild();
      if (innerWidth < innerHeight) openPanel(null);
      setPlaying(true);
      lab.refresh();
    },
  });

  const gateRows = ['Deployed', 'Charged', 'Target in reach', 'Shot not blocked', 'Lined up'].map((label) => {
    const mark = h('b');
    return { label, mark, row: h('li', {}, mark, label) };
  });
  const gateList = h('ul', { class: 'gate' }, ...gateRows.map((g) => g.row));
  const inspectTitle = h('h3');
  const inspectText = h('p');
  const facts = h('p', { class: 'fine' });
  const shotLog = h('div', { class: 'shots' });
  const timeline = createTimeline((tick) => seek(tick));
  const inspector = h('div', {}, inspectTitle, inspectText, gateList, timeline.root, facts, h('h3', {}, 'Recent Lance shots'), h('p', { class: 'fine' }, 'Tap one to go to its exact tick.'), shotLog,
    h('div', { class: 'row again' }, button('Export diagnostic bundle', 'inspect-export', () => { openPanel('run'); bundle.run(); bundle.root.scrollIntoView({ block: 'center' }); })));
  let logKey = '';

  function paintInspector(at: Frame): void {
    const u = at.units.find((x) => x.id === selected);
    const e = at.enemies.find((x) => x.id === selected);
    text(inspectTitle, u ? `${NAMES[u.kind]} ${u.id}` : e ? `${e.kind === 'carrier' ? 'Shield carrier' : 'Runner'} ${e.id}` : 'Nothing selected');
    text(inspectText, u ? explain(u, mode === 'plan', at) : e ? describe(e) : 'Tap a machine or an enemy. Shaded wedges show what each plate covers; threads show who it is worried about.');
    visible(gateList, !!u && isWeapon(u.kind));
    if (u) {
      const values = Object.values(gateStates(u.gate));
      gateRows.forEach((row, i) => {
        text(row.mark, values[i] === null ? '·' : values[i] ? '✓' : '×');
        const cls = values[i] === null ? 'na' : values[i] ? 'yes' : 'no';
        if (row.row.className !== cls) row.row.className = cls;
      });
    }
    text(facts, u ? `Tick ${at.tick}. Shots fired: ${u.shots}.${u.gate.target ? ` Target: enemy ${u.gate.target}.` : ''}${isWeapon(u.kind) ? ' It fires on the first tick all five hold.' : ''}${pace(u)}` : `Tick ${at.tick}.${e ? pace(e) : ''}`);
    timeline.show(mode === 'battle' && u?.kind === 'lance');
    if (mode === 'battle' && u?.kind === 'lance') timeline.draw({ title: 'What it was waiting for', series: [{ name: `Lance ${u.id}`, frames, unit: u.id }], from: frames[0]!.tick, to: head().tick, cursor: at.tick });
    if (playing && paints % 12) return;
    const shots = frames.flatMap((f) => (f.tick > at.tick && !live() ? [] : f.events)).filter((x) => x.type === 'shot' && x.weapon === 'lance').slice(-12).reverse();
    const key = shots.map((s) => `${s.tick}:${s.type === 'shot' ? s.source : ''}`).join();
    if (key === logKey) return;
    logKey = key;
    shotLog.replaceChildren(...shots.map((s) => {
      if (s.type !== 'shot') return '';
      const dealt = frameAt(s.tick).events.reduce((sum, x) => sum + (x.type === 'impact' && x.source === s.source && x.weapon === 'lance' ? x.damage : 0), 0);
      return button(`${seconds(s.tick)} s · Lance ${s.source} → enemy ${s.target} · ${Math.round(dealt)} damage`, 'goto-shot', () => { selected = s.source; seek(s.tick); }, 'button log');
    }));
  }

  /** The speeds a body really had on this tick, beside the ones it is built for. Only when a well made them differ. */
  function pace(b: UnitView | EnemyView): string {
    const { move, turn, sources } = b.motion;
    if (!sources.length) return '';
    const turns = (what: string, full: number): string => `${what} ${Math.round((full * turn! * 180) / Math.PI)} of ${Math.round((full * 180) / Math.PI)}° a second`;
    const shield = 'health' in b ? CONFIG.enemies[b.kind].shield : null;
    const parts = [
      ...('health' in b && move !== null ? [`walks at ${(b.speed * move).toFixed(0)} of ${b.speed.toFixed(0)}`] : []),
      ...(shield && slowed(b.motion) ? [turns('its plate turns', shield.turn)] : []),
      ...(!('health' in b) && isWeapon(b.kind) && slowed(b.motion) ? [turns('its barrel turns', CONFIG.weapons[b.kind].traverse)] : []),
    ];
    return parts.length ? ` In Drag Well ${listed(sources.map(String))}: ${parts.join(', ')}.` : '';
  }

  function describe(e: EnemyView): string {
    const base = `${healthOf(e)} `;
    if (e.kind === 'runner') return `${base}No plate, just hurry.`;
    if (e.focus === null) return `${base}Unprovoked: the plate faces the way it walks.`;
    const u = head().units.find((x) => x.id === e.focus);
    return `${base}Most worried about ${u ? `${NAMES[u.kind]} ${u.id}` : 'an attacker'} (threat ${e.threat.toFixed(0)}), so the plate turns that way.`;
  }

  const help = h('div', {},
    h('h3', {}, 'What you are looking at'),
    h('p', {}, 'Enemies walk north to the exit. You place machines; they aim and fire by themselves.'),
    h('ul', {},
      h('li', {}, 'A Rattler fires constantly. Even blocked rounds worry a carrier, and its plate turns toward whoever worries it most.'),
      h('li', {}, 'A Lance stores one heavy shot. Five bars and a lit bore mean ready. It will not waste the shot on armor.'),
      h('li', {}, 'A coral palm means ready, but armor is in the way right now. It sits on the line of the Lance that is waiting, and clears itself.'),
      h('li', {}, 'Barricades reroute walkers. Fire passes over them.'),
      h('li', {}, 'A Drag Well slows everything that moves or turns inside its circle: marching, plates, rounds in flight, and your own barrels. Recharge, damage and beams keep their speed. Two circles are no slower than one. A ticked arc shows how far something slowed still has to turn.'),
      h('li', {}, 'Damage left over after a Lance kill carries on to whatever is behind.'),
      h('li', {}, 'Ghost asks what if: it replays your run with one machine starting somewhere else and shows both at once. If you like the ghost better, make it your plan.')),
    h('h3', {}, 'Field Studies'),
    h('p', {}, 'Three short encounters about the Drag Well, under the same rules as everything else. Open them in any order. Each keeps its own plan, and Start over brings back the one it opened with.'),
    h('h3', {}, 'Building'),
    h('p', {}, 'Tap a machine in the dock, tap a cell to preview, then tap again or press Place. Tap a placed machine to move or turn it, or drag it. During combat a move takes time, and the machine is offline until it lands.'),
    h('h3', {}, 'Keyboard'),
    h('dl', { class: 'keys' }, ...([['Space', 'start or pause'], ['. and ,', 'step forward or back'], ['1 2 3 4', 'pick a machine'], ['R', 'turn'], ['M', 'move selected'], ['Enter', 'confirm'], ['Esc', 'cancel'], ['Z / Shift Z', 'undo / redo'], ['I G L ?', 'panels']] as const).flatMap(([k, v]) => [h('dt', {}, k), h('dd', {}, v)])));

  const seedInput = h('input', { type: 'number', min: 0, max: 4294967295, step: 1, id: 'seed', inputmode: 'numeric' });
  seedInput.addEventListener('change', () => {
    const v = Number(seedInput.value);
    if (seedInput.value !== '' && Number.isInteger(v) && v >= 0 && v <= 0xffffffff) {
      run.seed = v;
      run.assault = 0;
      toPlan();
      report(`Seed ${v} set.`);
    } else report('Seeds are whole numbers from 0 to 4294967295.');
  });
  const recipeText = h('textarea', { rows: 7, spellcheck: false, 'aria-label': 'Run recipe', id: 'recipe', autocapitalize: 'off' });
  const runMessage = h('p', { class: 'readout', role: 'status' });
  const report = (m: string): void => text(runMessage, m);
  const file = h('input', { type: 'file', accept: 'application/json,.json', hidden: true, id: 'recipe-file' });
  file.addEventListener('change', async () => {
    const f = file.files?.[0];
    file.value = '';
    if (!f) return;
    if (f.size > MAX_RECIPE_BYTES) return report('That file is too large to be a run recipe.');
    try {
      loadRecipe(await f.text());
    } catch {
      report('That file could not be read.');
    }
  });
  const recipeNow = (): Recipe => makeRecipe(run, mode === 'battle' ? world.setup.layout : layout, mode === 'battle' ? world : null, __BUILD__);
  /** For comparisons: a run loaded from other tuning still says so, although it was rebuilt under this one. */
  function currentRecipe(): Recipe {
    return foreign ? { ...recipeNow(), version: foreign.version, config: foreign.config, build: foreign.build } : recipeNow();
  }
  const recipeJson = (): string => {
    if (mode === 'battle') setPlaying(false);
    return JSON.stringify(recipeNow(), null, 1);
  };
  const diagnostics = createDiagnostics({
    build: __BUILD__, debug, world: () => world, recorder: () => recorder, recipe: recipeNow, selected: () => selected, comparison: trials.comparison,
    frame: frameAt,
    clock: () => ({
      mode: mode === 'plan' ? 'plan' : shown().tick === head().tick ? 'live' : 'replay', playing, speed,
      liveTick: head().tick, displayedTick: shown().tick, outcome: world.outcome,
      history: { fromTick: frames[0]!.tick, toTick: head().tick }, trialOpen: panel === 'ghost',
    }),
  });
  const bundle = exportBox('export-bundle', 'Export diagnostic bundle', () => ({
    name: `courtyard-diagnostic-${run.encounter}-${run.seed}-${shown().tick}.json`, body: diagnostics.bundleText(),
    note: selected === null ? 'Nothing was selected, so it explains no single decision.' : '',
  }));
  const runPanel = h('div', {},
    h('p', {}, 'A recipe holds the seed, layout and every timed order. It rebuilds the run exactly in this version of the game.'),
    h('div', { class: 'field' }, h('label', { for: 'seed' }, 'Seed'), seedInput),
    h('div', { class: 'row' },
      button('Copy run details', 'copy', async () => {
        recipeText.value = recipeJson();
        report(await copy(recipeText));
      }, 'button primary'),
      button('Download', 'download', () => {
        recipeText.value = recipeJson();
        const saved = download(`courtyard-${run.encounter}-${run.seed}-${world.tick}.json`, recipeText.value);
        report(saved ? 'Saved as JSON.' : 'This browser would not save a file. Copy the text below.');
      }),
      button('Open file', 'open-file', () => file.click())),
    recipeText, file,
    h('div', { class: 'row' }, button('Load the text above', 'load-text', () => loadRecipe(recipeText.value))),
    runMessage,
    h('h3', {}, 'Something odd?'),
    h('p', { class: 'fine' }, `A diagnostic bundle holds this run's recipe, recent events, the moment on screen, and why the selected machine acted. ${debug ? 'Debugging is on: every machine\'s choices are being recorded.' : 'A machine\'s choices are recorded from the moment it is selected.'}`),
    bundle.root,
    h('p', { class: 'fine', id: 'build' }, `Build ${__BUILD__} · simulation ${SIM_VERSION} · tuning ${CONFIG_HASH}`));

  function loadRecipe(source: string): void {
    try {
      const { recipe, warning, from } = parseRecipe(source);
      const recorded: Frame[] = [];
      const tape = new Recorder(debug ? 'all' : null);
      const sums = new Tally();
      const result = runRecipe(recipe, (w) => {
        tape.observe(w);
        sums.observe(w);
        recorded.push(capture(w));
        if (recorded.length > KEEP * 1.25) recorded.splice(0, recorded.length - KEEP);
      }, tape);
      enter(recipe.encounter);
      Object.assign(run, { seed: recipe.seed, assault: recipe.assault, rho: recipe.rho });
      seedInput.value = String(run.seed);
      undo.push(layout);
      redo = [];
      layout = recipe.layout;
      toPlan();
      run.rho = recipe.rho;
      rebuild();
      if (recipe.tick > 0) {
        world = result.world;
        recorder = tape;
        tally = sums;
        if (warning) foreign = recipe;
        frames = recorded;
        cursor = head().tick;
        mode = 'battle';
        dismissed = world.outcome !== 'running'; // a finished run was loaded to be looked at
      }
      persist();
      refresh();
      const old = from === SIM_VERSION ? '' : ` Recorded under version ${from}, which plays the same.`;
      report(warning ?? (recipe.tick === 0 ? `Plan loaded.${old}` : result.exact ? `Reproduced exactly to ${seconds(world.tick)} seconds.${old}` : 'Loaded, but the final state differs from the recording. It may come from another browser engine.'));
    } catch (error) {
      report(error instanceof Error ? error.message : 'That recipe could not be loaded.');
    }
  }

  /** The Ghost Trials view lasts exactly as long as its panel is open. */
  function openPanel(id: PanelId | null): void {
    if (id === 'ghost' && panel !== 'ghost') {
      if (playing) setPlaying(false);
      arm(null);
      trials.open();
    } else if (id !== 'ghost' && panel === 'ghost') trials.close();
    panel = id;
    visible(aside, !!id);
    if (id) {
      text(panelTitle, { inspect: 'Inspect', ghost: 'Ghost Trials', lab: 'Probability lab', help: 'How it works', run: 'This run' }[id]);
      panelBody.replaceChildren({ inspect: inspector, ghost: trials.root, lab: lab.root, help, run: runPanel }[id]);
      panelBody.scrollTop = 0;
      if (id === 'lab') lab.refresh();
      if (id === 'run') seedInput.value = String(run.seed);
    }
    refresh();
    paint();
  }

  /* ---------- input ---------- */
  encounterSelect.addEventListener('change', () => {
    go(encounterSelect.value as EncounterId);
  });
  layoutSelect.addEventListener('change', () => {
    const p = PRESETS.find((x) => x.id === layoutSelect.value);
    selected = null;
    arm(null);
    if (p) edit([...p.layout]);
  });
  scrub.addEventListener('input', () => seek(Number(scrub.value)));

  let press: { id: number; x: number; y: number; before: string; unit: UnitView | null; dragging: boolean } | null = null;
  const cellKey = (c: number, r: number): string => `${c},${r}`;
  const ghostKey = (): string => (ghost ? cellKey(ghost.c, ghost.r) : '');
  const at = (e: PointerEvent): ReturnType<typeof pick> => {
    const p = board.toBoard(e.clientX, e.clientY);
    return pick(shown(), p.x, p.y);
  };

  board.svg.addEventListener('pointerdown', (e) => {
    if (press || e.button !== 0) return;
    board.svg.setPointerCapture(e.pointerId);
    const hit = at(e);
    press = { id: e.pointerId, x: e.clientX, y: e.clientY, before: ghostKey(), unit: tool ? null : hit.unit, dragging: false };
    if (tool) aim(hit.c, hit.r);
  });
  board.svg.addEventListener('pointermove', (e) => {
    if (!press) {
      if (e.pointerType !== 'mouse' || !tool) return;
      const hit = at(e);
      if (cellKey(hit.c, hit.r) !== ghostKey()) aim(hit.c, hit.r);
      return;
    }
    if (e.pointerId !== press.id) return;
    if (!press.dragging && press.unit && Math.hypot(e.clientX - press.x, e.clientY - press.y) > 12) {
      selected = press.unit.id;
      beginMove();
      press.dragging = !!tool;
      if (!tool) press.unit = null;
    }
    if (!tool) return;
    const hit = at(e);
    if (cellKey(hit.c, hit.r) !== ghostKey()) aim(hit.c, hit.r);
  });
  board.svg.addEventListener('pointerup', (e) => {
    if (e.pointerId !== press?.id) return;
    const p = press;
    press = null;
    const hit = at(e);
    if (tool) {
      if (p.dragging) {
        // Planning is freely undoable, so a visible valid drop lands. Combat always asks.
        if (mode === 'plan') return ghost?.problem === null ? commit() : arm(null);
        return;
      }
      if (p.before === cellKey(hit.c, hit.r) && ghostKey() === p.before) commit();
      return;
    }
    // Moving enemies get first claim on a tap in combat; machines otherwise.
    selected = hit.unit?.id ?? hit.foe?.id ?? null;
    notice = '';
    refresh();
  });
  board.svg.addEventListener('pointercancel', (e) => {
    if (e.pointerId !== press?.id) return;
    if (press.dragging) arm(null);
    else if (tool) {
      ghost = null;
      refresh();
    }
    press = null;
  });

  addEventListener('keydown', (e) => {
    const t = e.target as HTMLElement;
    if (e.metaKey || e.ctrlKey || e.altKey || t.closest('input, select, textarea')) return;
    const onButton = !!t.closest('button, summary');
    const kinds: BuildKind[] = ['rattler', 'lance', 'barricade', 'well'];
    const key = e.key.length === 1 ? e.key.toLowerCase() : e.key;
    if (panel === 'ghost' && !['g', 'i', 'l', '?', 'Escape'].includes(key)) {
      if (!(onButton && (key === ' ' || key === 'Enter')) && trials.key(key)) e.preventDefault();
      return;
    }
    const actions: Record<string, () => void> = {
      '.': stepOnce, ',': () => seek(Math.floor(cursor) - 1), r: turn, m: beginMove, Escape: () => (panel === 'ghost' ? openPanel(null) : cancel()),
      g: () => openPanel(panel === 'ghost' ? null : 'ghost'),
      z: () => (e.shiftKey ? travel(redo, undo) : travel(undo, redo)),
      i: () => openPanel(panel === 'inspect' ? null : 'inspect'), l: () => openPanel(panel === 'lab' ? null : 'lab'), '?': () => openPanel(panel === 'help' ? null : 'help'),
      ...(onButton ? {} : { ' ': toggle, Enter: commit }),
    };
    const pickKind = kinds[Number(key) - 1];
    const fn = pickKind ? (): void => { if (CONFIG.prices[pickKind] <= world.budget) arm({ kind: pickKind, facing: 2, from: null }); } : actions[key];
    if (!fn) return;
    e.preventDefault();
    fn();
  });

  toPlan();
  paint();
  if (debug) {
    window.courtyardDebug = diagnostics.api;
    dispatchEvent(new Event('courtyard-debug-ready'));
  }
  requestAnimationFrame((t) => {
    last = t;
    loop(t);
  });
}
