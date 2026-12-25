import { readFileSync } from 'node:fs';
import type { Page } from '@playwright/test';
import { drag, expect, press, tapCell, test } from './helpers';

/* The page's answers are plain JSON; tests read them the way another program would. */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Json = any;
const ask = (page: Page, code: string): Promise<Json> => page.evaluate(`window.courtyardDebug.${code}`);
const ready = async (page: Page, query = ''): Promise<void> => {
  await page.goto(`./?preset=flank&encounter=challenge&seed=1&debug=1${query}`);
  await page.waitForFunction(() => window.courtyardDebug?.ready);
};
/** Runs until the first Lance shot and stops there. */
async function toFirstShot(page: Page): Promise<void> {
  await press(page, 'play');
  await press(page, 'speed-2');
  await expect(page.locator('.marks path[d*="M"]')).toHaveCount(1, { timeout: 15_000 });
  await press(page, 'play');
}

test('the interface is absent unless asked for', async ({ page }) => {
  await page.goto('./?preset=flank');
  await expect(page.locator('[data-action="play"]')).toBeVisible();
  expect(await page.evaluate(() => 'courtyardDebug' in window)).toBe(false);
});

test('it answers questions about the present and the past, and keeps them apart', async ({ page }) => {
  await ready(page);
  expect(await ask(page, 'about()')).toMatchObject({ ok: true, api: 1, simulation: 2, tickRate: 120, detail: 'every machine', clock: { mode: 'plan', liveTick: 0 } });
  await toFirstShot(page);
  const shot = (await ask(page, "events({ types: ['shot'], entityIds: [3, 4] })")).events[0];
  const live = await ask(page, 'snapshot()');
  expect(live).toMatchObject({ view: 'displayed', historical: false, clock: { mode: 'live', playing: false } });
  expect(live.digest).toMatch(/^[0-9a-f]{12}$/);

  // The gun says it is firing; one tick earlier it says what it was waiting for.
  await drag(page, '#scrub', shot.tick - 1);
  const past = await ask(page, 'snapshot()');
  expect(past).toMatchObject({ historical: true, digest: null, clock: { mode: 'replay', displayedTick: shot.tick - 1, liveTick: live.clock.liveTick } });
  expect(await ask(page, "snapshot('live')")).toMatchObject({ historical: false, digest: live.digest, frame: { tick: live.clock.liveTick } });
  const before = (await ask(page, `explain(${shot.source})`)).explanation;
  expect(before.gates.charged).toBe(true);
  expect(before.waitingOn.length).toBeGreaterThan(0);
  const { explanation } = await ask(page, `explain(${shot.source}, { tick: ${shot.tick} })`);
  expect(explanation).toMatchObject({ reason: 'firing', waitingOn: [], fired: true, decision: { status: 'recorded', final: { delivered: shot.expected } } });
  const chosen = explanation.decision.selections[0];
  expect(chosen.candidates.find((c: Json) => c.enemy === chosen.chosen).terms).toMatchObject({ exposed: expect.any(Number), keep: expect.any(Number) });

  // From the trigger to the result.
  const chain = (await ask(page, `events({ shots: ['${shot.shot}'] })`)).events.map((e: Json) => e.type);
  expect(chain.slice(0, 2)).toEqual(['shot', 'impact']);
});

test('asking changes nothing, copies are copies, and bad questions get answers', async ({ page }) => {
  await ready(page);
  await toFirstShot(page);
  const result = await page.evaluate(() => {
    const d = window.courtyardDebug!;
    const digest = (): unknown => (d.snapshot('live') as { digest: string }).digest;
    const first = digest();
    const spoiled = d.snapshot() as { frame: { units: { x: number }[] } };
    spoiled.frame.units[0]!.x = 1e9;
    for (let i = 0; i < 50; i++) [d.explain(3), d.events({ limit: 2000 }), d.exportRun()].map((x) => JSON.stringify(x));
    return { first, last: digest(), x: (d.snapshot() as typeof spoiled).frame.units[0]!.x, frozen: Object.isFrozen(d) };
  });
  expect(result.last).toBe(result.first);
  expect(result.x).not.toBe(1e9);
  expect(result.frozen).toBe(true);
  expect(await ask(page, 'explain(999999)')).toMatchObject({ ok: false, error: expect.stringContaining('Machines: 1, 2, 3, 4') });
  expect(await ask(page, 'explain(3, { tick: 999999 })')).toMatchObject({ ok: false, error: expect.stringContaining('not in memory') });
  expect(await ask(page, 'events({ type: "shot" })')).toMatchObject({ ok: false, error: expect.stringContaining('Unknown event filter') });
  expect(await ask(page, 'events({ limit: 3 })')).toMatchObject({ truncated: true, nextSeq: expect.any(Number) });
});

test('a run recorded with debugging on is reproduced exactly with debugging off', async ({ page }) => {
  await ready(page);
  await toFirstShot(page);
  const { recipe } = await ask(page, 'exportRun()');
  await page.goto('./?preset=empty');
  await press(page, 'panel-run');
  await page.locator('#recipe').fill(JSON.stringify(recipe));
  await press(page, 'load-text');
  await expect(page.locator('.panel-body .readout').first()).toContainText('Reproduced exactly');
});

test('the diagnostic bundle downloads, stays selectable, and can be loaded back', async ({ page }) => {
  await page.goto('./?preset=flank&encounter=challenge&seed=1');
  await press(page, 'play');
  await tapCell(page, 17, 6); // detail is recorded from the moment a machine is selected
  await expect(page.locator('.say').first()).toContainText('Lance');
  await page.waitForTimeout(500);
  await press(page, 'play');
  await press(page, 'panel-inspect');
  const [file] = await Promise.all([page.waitForEvent('download'), press(page, 'inspect-export')]);
  const body = readFileSync(await file.path(), 'utf8');
  const area = page.locator('#export-bundle-text');
  await expect(area).toBeInViewport();
  await expect(area).toHaveValue(body);
  const b = JSON.parse(body);
  expect(b).toMatchObject({ format: 'courtyard-diagnostic', detail: 'selected machine', recipe: { format: 'courtyard-run' }, selected: { id: 4, decision: { status: 'recorded' } } });
  expect(b.view.tick).toBe(b.clock.displayedTick);
  expect(b.events.items.length).toBeGreaterThan(0);

  // Another machine was not being watched, and the bundle says so and how to find out.
  await tapCell(page, 19, 3);
  await press(page, 'export-bundle-copy');
  const other = JSON.parse(await area.inputValue());
  expect(other.selected).toMatchObject({ id: 3, decision: { status: 'unavailable', why: 'not-watched' } });
  expect(other.limitations.join(' ')).toContain(`--explain 3@${other.view.tick}`);

  await page.locator('#recipe').fill(body);
  await press(page, 'load-text');
  await expect(page.locator('.panel-body .readout').first()).toContainText('Reproduced exactly');
});
