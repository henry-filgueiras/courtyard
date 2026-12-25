import { ENCOUNTERS, buildSetup, type EncounterId, type RunConfig } from '../scenarios';
import { CONFIG_HASH, SIM_VERSION, TICK_RATE, type BuildKind } from './config';
import { worldDigest } from './frame';
import { COLS, ROWS } from './grid';
import { createWorld, issue, step, type LayoutItem, type Probe, type StampedOrder, type World } from './world';

/** Everything needed to reproduce a run in this build: inputs, not outcomes, plus a fingerprint to check against. */
export interface Recipe extends RunConfig {
  format: 'courtyard-run';
  version: number;
  config: string;
  build: string;
  layout: LayoutItem[];
  orders: StampedOrder[];
  /** Tick at which the recipe was taken; 0 = a plan that has not been run. */
  tick: number;
  digest: string;
}

/** Room for a diagnostic bundle, which carries its recipe along with recent events. */
export const MAX_RECIPE_BYTES = 2_000_000;
export const MAX_ORDERS = 1000;
export const MAX_TICKS = 15 * 60 * TICK_RATE;
/**
 * The previous rules, as published. Version 4 added the Drag Well, the Field Studies and nothing else, so a run
 * recorded under these is still reproduced to the last bit, and its recipe is read as one of this version.
 */
export const STILL_PLAYED = { version: 3, config: '602bd620b09b' };

export function makeRecipe(run: RunConfig, layout: readonly LayoutItem[], world: World | null, build: string): Recipe {
  return {
    format: 'courtyard-run', version: SIM_VERSION, config: CONFIG_HASH, build,
    encounter: run.encounter, seed: run.seed, assault: run.assault, rho: run.rho,
    layout: layout.map((i) => ({ ...i })),
    orders: world ? world.log.map((o) => ({ ...o })) : [],
    tick: world?.tick ?? 0,
    digest: world ? worldDigest(world) : '',
  };
}

const KINDS: BuildKind[] = ['rattler', 'lance', 'barricade', 'well'];

/**
 * Validates untrusted text into a Recipe or throws an Error with a readable reason. Never evaluates anything.
 * Diagnostic bundles and comparisons are accepted for the recipe inside them. `from` is the version it was recorded under.
 */
export function parseRecipe(text: string): { recipe: Recipe; warning: string | null; from: number } {
  if (text.length > MAX_RECIPE_BYTES) throw new Error('That file is too large to be a run recipe.');
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    throw new Error('That is not valid JSON.');
  }
  let o = record(raw, 'recipe');
  if (o.format === 'courtyard-diagnostic') o = record(o.recipe, 'recipe in this bundle');
  else if (o.format === 'courtyard-comparison') o = record(record(o.original, 'comparison').recipe, 'recipe in this comparison');
  if (o.format !== 'courtyard-run') throw new Error('That JSON is not a Courtyard run recipe.');
  const old = o.version === STILL_PLAYED.version;
  if (o.version !== SIM_VERSION && !old) throw new Error(`This recipe is for simulation version ${String(o.version).slice(0, 20)}; this build runs version ${SIM_VERSION}.`);
  if (typeof o.encounter !== 'string' || !Object.hasOwn(ENCOUNTERS, o.encounter)) throw new Error('Unknown encounter.');
  const recipe: Recipe = {
    format: 'courtyard-run', version: SIM_VERSION,
    config: old && o.config === STILL_PLAYED.config ? CONFIG_HASH : short(o.config), build: short(o.build), digest: short(o.digest),
    encounter: o.encounter as EncounterId,
    seed: int(o.seed, 0, 0xffffffff, 'seed'),
    assault: int(o.assault, 0, 1e6, 'assault'),
    rho: num(o.rho, 0, 1, 'rho'),
    tick: int(o.tick, 0, MAX_TICKS, 'tick'),
    layout: parseLayout(o.layout),
    orders: list(o.orders, MAX_ORDERS, 'orders').map(parseOrder),
  };
  if (old && (ENCOUNTERS[recipe.encounter].study || [...recipe.layout, ...recipe.orders].some((x) => 'kind' in x && x.kind === 'well'))) throw new Error('Version 3 had no Drag Wells and no Field Studies, so this recipe contradicts itself.');
  recipe.orders.forEach((x, i) => {
    if (x.tick > recipe.tick || (i > 0 && x.tick < recipe.orders[i - 1]!.tick)) throw new Error('Orders are out of sequence.');
  });
  createWorld(buildSetup(recipe, recipe.layout)); // rejects overlapping, sealed or unaffordable layouts
  const warning = recipe.config === CONFIG_HASH ? null
    : `Tuning differs (recipe ${recipe.config || 'unknown'}, this build ${CONFIG_HASH}), so the outcome may differ.`;
  return { recipe, warning, from: old ? STILL_PLAYED.version : SIM_VERSION };
}

export function parseLayout(value: unknown): LayoutItem[] {
  return list(value, 200, 'layout').map((v) => {
    const i = record(v, 'layout item');
    return { kind: kind(i.kind), ...cell(i), facing: int(i.facing, 0, 7, 'facing') };
  });
}

function parseOrder(v: unknown): StampedOrder {
  const o = record(v, 'order');
  const tick = int(o.tick, 0, MAX_TICKS, 'order tick');
  if (o.type === 'move') return { type: 'move', tick, id: int(o.id, 1, 1e7, 'unit id'), ...cell(o) };
  if (o.type === 'place') return { type: 'place', tick, kind: kind(o.kind), ...cell(o), facing: int(o.facing, 0, 7, 'facing') };
  throw new Error('Unknown order type.');
}

const short = (v: unknown): string => (typeof v === 'string' ? v.slice(0, 64) : '');
const cell = (o: Record<string, unknown>): { c: number; r: number } => ({ c: int(o.c, 0, COLS - 1, 'column'), r: int(o.r, 0, ROWS - 1, 'row') });

function record(v: unknown, what: string): Record<string, unknown> {
  if (typeof v !== 'object' || v === null || Array.isArray(v)) throw new Error(`Malformed ${what}.`);
  return v as Record<string, unknown>;
}
function list(v: unknown, max: number, what: string): unknown[] {
  if (!Array.isArray(v) || v.length > max) throw new Error(`Malformed or oversized ${what}.`);
  return v;
}
function num(v: unknown, lo: number, hi: number, what: string): number {
  if (typeof v !== 'number' || !Number.isFinite(v) || v < lo || v > hi) throw new Error(`Invalid ${what}.`);
  return v;
}
function int(v: unknown, lo: number, hi: number, what: string): number {
  if (!Number.isInteger(num(v, lo, hi, what))) throw new Error(`Invalid ${what}.`);
  return v as number;
}
function kind(v: unknown): BuildKind {
  if (!KINDS.includes(v as BuildKind)) throw new Error('Unknown building.');
  return v as BuildKind;
}

/** Applies the orders stamped with the world's current tick. Returns how many orders are consumed so far. */
export function applyOrders(w: World, orders: readonly StampedOrder[], from: number): number {
  let i = from;
  for (; i < orders.length && orders[i]!.tick === w.tick; i++) {
    const problem = issue(w, orders[i]!);
    if (problem) throw new Error(`Order ${i + 1} was refused: ${problem}`);
  }
  return i;
}

/** Runs a recipe headlessly to its recorded tick. */
export function runRecipe(recipe: Recipe, onTick: (w: World) => void = () => {}, probe?: Probe): { world: World; exact: boolean } {
  const world = createWorld(buildSetup(recipe, recipe.layout));
  let next = applyOrders(world, recipe.orders, 0);
  onTick(world);
  while (world.tick < recipe.tick && world.outcome === 'running') {
    step(world, probe);
    next = applyOrders(world, recipe.orders, next);
    onTick(world);
  }
  return { world, exact: recipe.digest !== '' && worldDigest(world) === recipe.digest };
}
