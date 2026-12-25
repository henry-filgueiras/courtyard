import { readFileSync } from 'node:fs';
import { parseArgs } from 'node:util';
import { buildId } from '../../build-id';
import { ENCOUNTERS, PRESETS, STUDIES, buildSetup, type EncounterId, type RunConfig } from '../scenarios';
import { CONFIG, CONFIG_HASH, SIM_VERSION, TICK_RATE, type BuildKind } from '../sim/config';
import { capture, worldDigest } from '../sim/frame';
import { checkTick, type Violation } from '../sim/invariants';
import { explainEntity, toText } from '../sim/observe';
import { MAX_TICKS, applyOrders, makeRecipe, parseRecipe, type Recipe } from '../sim/recipe';
import { Recorder, checkQuery, type Recorded } from '../sim/recorder';
import { Tally } from '../sim/summary';
import { HORIZON, runTrialNow, type Change, type Comparison } from '../sim/trial';
import { createWorld, step, type LayoutItem } from '../sim/world';

const HELP = `Usage: npm run -s probe -- <source> [options]      (-s keeps npm's own banner out of stdout)

<source>  a file holding a run recipe, diagnostic bundle or comparison; "-" for stdin;
          or a preset: ${PRESETS.map((p) => p.id).join(', ')};
          or a Field Study, with the plan it opens with: ${STUDIES.join(', ')}

Preset runs
  --encounter <id>      ${Object.keys(ENCOUNTERS).join(', ')} (default challenge)
  --seed <n> --assault <n> --rho <0..1>
  --add <kind:col,row>  one more machine in the starting plan, for example well:12,7; repeatable

How far
  --ticks <n|end>       stop after tick n, or play on until the assault ends
                        (default: the recorded tick; the end for presets and plans)

What to report, besides the summary
  --events <types|all>  events, for example shot,impact,kill
  --entity <ids>        only events that mention these ids
  --shots <labels>      only these shots, for example 3#1
  --from <tick> --to <tick> --limit <n>
  --explain <id@tick>   the evidence behind one decision; repeatable; @tick defaults to the last tick
  --invariants          check every tick; exit code 2 if anything is wrong

Ghost Trials: replay with one machine starting differently
  --move <item:col,row> or --turn <item:facing>
  A comparison file is replayed and checked against its own claims.

Output
  --compact             one line of JSON
JSON goes to stdout and nothing else does. Notes and errors go to stderr. Exit codes: 0 fine, 1 bad input, 2 a check failed.
`;

const MAX_VIOLATIONS = 100;
const ROUNDING = 'State digests differ. Browser engines round some arithmetic differently, so a digest only matches within one engine; compare the behavior instead.';
const note = (text: string): void => void process.stderr.write(`${text}\n`);

export function main(argv: string[]): number {
  try {
    return run(argv);
  } catch (error) {
    note(`probe: ${error instanceof Error ? error.message : String(error)}`);
    return 1;
  }
}

function run(argv: string[]): number {
  const text = { type: 'string' } as const;
  const { values: o, positionals } = parseArgs({
    args: argv, allowPositionals: true,
    options: {
      encounter: text, seed: text, assault: text, rho: text, ticks: text, events: text, entity: text, shots: text, from: text, to: text, limit: text,
      explain: { type: 'string', multiple: true }, invariants: { type: 'boolean' }, move: text, turn: text, add: { type: 'string', multiple: true }, compact: { type: 'boolean' }, help: { type: 'boolean', short: 'h' },
    },
  });
  if (o.help || positionals.length !== 1) {
    note(HELP);
    return o.help ? 0 : 1;
  }
  const print = (value: object): void => void process.stdout.write(`${o.compact ? JSON.stringify(value) : toText(value)}\n`);
  const build = buildId();
  const source = open(positionals[0]!, o);
  const { recipe, warning } = source;
  if (warning) note(`probe: ${warning}`);
  const end = o.ticks === 'end' ? MAX_TICKS : o.ticks === undefined ? null : whole(o.ticks, 'ticks');
  if (end !== null && end > MAX_TICKS) throw new Error(`--ticks may be at most ${MAX_TICKS}.`);

  const change = source.claimed ? changeOf(source.claimed) : parseChange(o.move, o.turn);
  if (change) {
    const unused = (['events', 'explain', 'invariants'] as const).filter((k) => o[k]);
    if (unused.length) throw new Error(`--${unused[0]} describes one run. Extract a side's recipe from the comparison and probe that.`);
    const horizon = end ?? source.claimed?.horizon ?? HORIZON;
    const { comparison } = runTrialNow(recipe, change, { build, horizon, frames: false });
    if (!source.claimed) {
      print(comparison);
      return comparison.reproduced === false ? 2 : 0;
    }
    const differs = disagreements(source.claimed, comparison);
    // An export from an iPad is replayed here by another engine. The last bits may differ while every event agrees.
    const behavior = differs.filter((d) => !d.endsWith('.digest'));
    if (differs.length && !behavior.length) note(`probe: ${ROUNDING}`);
    print({ ...comparison, verified: { matches: !behavior.length, exact: !differs.length, differs, recordedBy: source.claimed.build } });
    return behavior.length ? 2 : 0;
  }

  const stop = end ?? (recipe.tick || MAX_TICKS);
  const wanted = (o.explain ?? []).map(parseExplain);
  const recorder = new Recorder(null, Infinity);
  const tally = new Tally();
  const explanations: object[] = [];
  const violations: Violation[] = [];
  let violated = 0;

  const world = createWorld(buildSetup(recipe, recipe.layout));
  let next = applyOrders(world, recipe.orders, 0);
  let reproduced: boolean | null = null;
  const look = (): void => {
    recorder.observe(world);
    tally.observe(world);
    if (recipe.digest && world.tick === recipe.tick) reproduced = worldDigest(world) === recipe.digest;
    if (o.invariants && world.tick) {
      const found = checkTick(world);
      violated += found.length;
      violations.push(...found.slice(0, MAX_VIOLATIONS - violations.length));
    }
  };
  const explain = (id: number): void => {
    const told = explainEntity(capture(world), recorder, id);
    explanations.push(told ?? { entity: null, id, tick: world.tick, note: 'No machine or enemy had this id at this tick.' });
  };
  look();
  while (world.outcome === 'running' && world.tick < stop) {
    // Detail is only collected on ticks that will be explained; an open request may turn out to be any tick.
    recorder.watch = wanted.some((x) => x.tick === null || x.tick === world.tick + 1) ? 'all' : null;
    step(world, recorder);
    next = applyOrders(world, recipe.orders, next);
    look();
    for (const x of wanted) if (x.tick === world.tick) explain(x.id);
  }
  for (const x of wanted) {
    if (x.tick === null) explain(x.id);
    else if (x.tick > world.tick || x.tick < 1) note(`probe: tick ${x.tick} was not reached; the run covers 1 to ${world.tick}.`);
  }

  if (reproduced === false) note(`probe: ${ROUNDING}`);
  const recording = source.events && compareEvents(source.events.filter((e) => e.tick <= world.tick), recorder.matching({}));

  const query = o.events || o.entity || o.shots ? checkQuery({
    types: !o.events || o.events === 'all' ? undefined : o.events.split(','),
    entityIds: o.entity?.split(',').map((x) => whole(x, 'entity')), shots: o.shots?.split(','),
    fromTick: o.from && whole(o.from, 'from'), toTick: o.to && whole(o.to, 'to'), limit: o.limit && whole(o.limit, 'limit'),
  }) : null;
  if (!query && (o.from || o.to || o.limit)) throw new Error('--from, --to and --limit select events; add --events all.');
  print({
    format: 'courtyard-probe', version: 1, build, simulation: SIM_VERSION, config: CONFIG_HASH, tickRate: TICK_RATE,
    source: source.kind,
    run: { encounter: recipe.encounter, seed: recipe.seed, assault: recipe.assault, rho: recipe.rho, layout: recipe.layout, orders: recipe.orders, recordedTick: recipe.tick, recordedBy: recipe.build },
    warning, reproduced, ...(recording ? { recording } : {}), digest: worldDigest(world),
    stopped: { tick: world.tick, because: world.outcome !== 'running' ? 'outcome' : end === null ? 'recorded-tick' : 'tick-limit' },
    summary: tally.summary(world),
    ...(explanations.length ? { explanations } : {}),
    ...(query ? { events: recorder.query(query) } : {}),
    ...(o.invariants ? { invariants: { ticks: world.tick, violations: violated, listed: violations, truncated: violated > violations.length } } : {}),
  });
  return violated || recording?.agrees === false ? 2 : 0;
}

interface Source {
  kind: { from: 'preset' | 'file'; name: string; format: string };
  recipe: Recipe;
  warning: string | null;
  /** When the source is a comparison, everything it says happened. */
  claimed: Comparison | null;
  /** When the source is a diagnostic bundle, the events it saw. */
  events: Recorded[] | null;
}

/** Who did what to whom, and when: everything about an event except its coordinates and amounts. */
const FACTS = ['seq', 'tick', 'type', 'shot', 'unit', 'source', 'enemy', 'target', 'from', 'to', 'pass', 'reason', 'blocker', 'part', 'action', 'outcome'];

/** Did the replay go the way the bundle says it went, whatever the last bits of its arithmetic did? */
function compareEvents(told: Recorded[], replayed: Recorded[]): { events: number; agrees: boolean; firstDifference: object | null } {
  const facts = (e: Recorded | undefined): string => JSON.stringify(e, FACTS);
  const bySeq = new Map(replayed.map((e) => [e.seq, e]));
  const wrong = told.find((e) => facts(e) !== facts(bySeq.get(e.seq)));
  return { events: told.length, agrees: !wrong, firstDifference: wrong ? { recorded: wrong, replayed: bySeq.get(wrong.seq) ?? null } : null };
}

function open(name: string, o: { encounter?: string; seed?: string; assault?: string; rho?: string; add?: string[] }): Source {
  const study = STUDIES.find((id) => id === name);
  if (study && o.encounter) throw new Error('A Field Study is its own encounter; leave out --encounter.');
  const preset = study ? { layout: ENCOUNTERS[study].study!.start } : PRESETS.find((p) => p.id === name);
  if (preset) {
    const encounter = (study ?? o.encounter ?? 'challenge') as EncounterId;
    if (!Object.hasOwn(ENCOUNTERS, encounter)) throw new Error(`Unknown encounter "${encounter}".`);
    const rho = Number(o.rho ?? 0);
    if (!(rho >= 0 && rho <= 1)) throw new Error('--rho runs from 0 to 1.');
    const run: RunConfig = { encounter, seed: whole(o.seed ?? '1', 'seed'), assault: whole(o.assault ?? '0', 'assault'), rho };
    const layout = [...preset.layout, ...(o.add ?? []).map(parseAddition)];
    createWorld(buildSetup(run, layout)); // says what is wrong with an addition before anything is played
    return { kind: { from: 'preset', name, format: 'preset' }, recipe: makeRecipe(run, layout, null, buildId()), warning: null, claimed: null, events: null };
  }
  if (o.encounter || o.seed || o.assault || o.rho || o.add) throw new Error('--encounter, --seed, --assault, --rho and --add apply to presets and studies; a file already fixes them.');
  let body: string;
  try {
    body = readFileSync(name === '-' ? 0 : name, 'utf8');
  } catch {
    throw new Error(`"${name}" is neither a preset nor a readable file.`);
  }
  const { from, ...parsed } = parseRecipe(body);
  if (from !== SIM_VERSION) note(`probe: recorded under simulation version ${from}, which version ${SIM_VERSION} still plays the same.`);
  const raw = JSON.parse(body) as { format: string; events?: { items?: unknown } };
  const items = raw.format === 'courtyard-diagnostic' ? raw.events?.items : null;
  return {
    kind: { from: 'file', name, format: raw.format }, ...parsed,
    claimed: raw.format === 'courtyard-comparison' ? (raw as unknown as Comparison) : null, events: Array.isArray(items) ? (items as Recorded[]) : null,
  };
}

function changeOf(c: Comparison): Change {
  if (!c.change?.from || !c.change.to || !Number.isInteger(c.change.item)) throw new Error('This comparison does not say what was changed.');
  const { item, from, to } = c.change;
  return { item, to: from.facing === to.facing ? { c: to.c, r: to.r } : { facing: to.facing } };
}

/** Does everything that was claimed still hold? What this version reports besides is not a contradiction. */
function holds(claim: unknown, fact: unknown): boolean {
  if (typeof claim !== 'object' || claim === null || typeof fact !== 'object' || fact === null) return claim === fact;
  if (Array.isArray(claim) && claim.length !== (fact as unknown[]).length) return false;
  return Object.entries(claim).every(([k, v]) => holds(v, (fact as Record<string, unknown>)[k]));
}

/** Which of a comparison's claims did not come out the same this time. */
function disagreements(was: Comparison, now: Comparison): string[] {
  const parts: [string, (c: Comparison) => unknown][] = [
    ['original.digest', (c) => c.original.recipe.digest], ['ghost.digest', (c) => c.ghost.recipe.digest],
    ['original.summary', (c) => c.original.summary], ['ghost.summary', (c) => c.ghost.summary],
    ['common', (c) => c.common], ['bookmarks', (c) => c.bookmarks], ['exact', (c) => c.exact], ['fates', (c) => c.fates], ['correspondence', (c) => c.correspondence],
  ];
  return parts.filter(([, get]) => !holds(get(was), get(now))).map(([name]) => name);
}

function parseChange(move?: string, turn?: string): Change | null {
  if (move && turn) throw new Error('A Ghost Trial changes one thing: use --move or --turn, not both.');
  const m = move && /^(\d+):(\d+),(\d+)$/.exec(move);
  if (m) return { item: Number(m[1]), to: { c: Number(m[2]), r: Number(m[3]) } };
  const t = turn && /^(\d+):(\d+)$/.exec(turn);
  if (t) return { item: Number(t[1]), to: { facing: Number(t[2]) } };
  if (move || turn) throw new Error(move ? '--move looks like 3:21,4 (item 3 to column 21, row 4).' : '--turn looks like 3:6 (item 3 to facing 6).');
  return null;
}

function parseAddition(value: string): LayoutItem {
  const m = /^(\w+):(\d+),(\d+)$/.exec(value);
  if (!m || !Object.hasOwn(CONFIG.prices, m[1]!)) throw new Error(`--add looks like well:12,7. Machines: ${Object.keys(CONFIG.prices).join(', ')}.`);
  return { kind: m[1] as BuildKind, c: Number(m[2]), r: Number(m[3]), facing: 6 };
}

function parseExplain(value: string): { id: number; tick: number | null } {
  const [id, tick] = value.split('@');
  return { id: whole(id!, 'explain'), tick: tick === undefined ? null : whole(tick, 'explain') };
}

function whole(value: string, name: string): number {
  const v = Number(value);
  if (value.trim() === '' || !Number.isInteger(v) || v < 0 || v > 0xffffffff) throw new Error(`--${name} needs a whole number, not "${value}".`);
  return v;
}
