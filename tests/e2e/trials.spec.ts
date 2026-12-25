import { readFileSync } from 'node:fs';
import type { Page } from '@playwright/test';
import { app, drag, expect, loadRun, press, tapCell, test } from './helpers';

const veil = '.trial-stage svg.board';
const dock = (page: Page) => page.locator('.trial-dock .say');

async function compareEast(page: Page): Promise<void> {
  await press(page, 'panel-ghost');
  await tapCell(page, 6, 7, veil);
  await expect(dock(page)).toContainText('Lance 3');
  await tapCell(page, 21, 4, veil);
  await press(page, 'trial-run');
  await expect(page.locator('.whole')).toBeVisible({ timeout: 20_000 });
}

test('one Lance moved east turns the lesson around', async ({ page }) => {
  await page.goto('./?preset=sameside&encounter=challenge&seed=1');
  await compareEast(page);
  await expect(page.locator('.trials .change')).toHaveText('Lance 3 starts at column 21, row 4 instead of column 6, row 7.');
  // Whole runs, and then only the time that both of them lasted.
  await expect(page.locator('.whole tr')).toHaveText([/^Whole run/, 'ResultExit fellHeld', 'Ended35.36 s90.66 s', 'Stopped226', 'Got through31']);
  await expect(page.locator('.common tr')).toHaveText([/^The same 35.36 s/, 'Stopped25', 'Got through30', 'Shots386259', 'Damage190720', 'by Lances190710']);
  await expect(page.locator('[data-action="bookmark"]')).toHaveCount(5);

  // The first shot that differs: held by armor in one, firing in the other, on the same tick.
  await page.locator('[data-action="bookmark"]', { hasText: '· Shot' }).click();
  await expect(dock(page)).toContainText('Original: Ready. Holding because armor blocks the shot. Ghost: Firing.');
  await expect(page.locator('.board.spectral .machine')).not.toHaveCount(0);
  const tick = Number(await page.locator('.trial-stage').getAttribute('data-tick'));

  // One clock drives both. A finished run rests on its last frame while the other plays on.
  await press(page, 'trial-step');
  await expect(page.locator('.trial-stage')).toHaveAttribute('data-tick', String(tick + 1));
  await press(page, 'view-ghost');
  await expect(page.locator('.board.spectral')).toBeHidden();
  await expect(page.locator('.tag')).toHaveText('Ghost');
  await drag(page, '#trial-scrub', 8000);
  await expect(page.locator('.trial-stage .layer-foes > g')).not.toHaveCount(0);
  await press(page, 'view-original');
  await expect(page.locator('.tag')).toHaveText('Original ended at 35.36 s');
  await press(page, 'trial-play');
  await expect(page.locator('.trial-stage')).not.toHaveAttribute('data-tick', '8000');
  await press(page, 'trial-play');

  const [file] = await Promise.all([page.waitForEvent('download'), press(page, 'export-comparison')]);
  const c = JSON.parse(readFileSync(await file.path(), 'utf8'));
  expect(c).toMatchObject({ format: 'courtyard-comparison', compatible: true, change: { item: 3 }, original: { summary: { outcome: 'lost' } }, ghost: { summary: { outcome: 'won' } } });
  await expect(page.locator('#export-comparison-text')).toHaveValue(/courtyard-comparison/);
  await press(page, 'trial-again');
  await press(page, 'trial-turn'); // one change at a time: turning puts it back in its old cell
  await press(page, 'trial-run');
  await expect(page.locator('.trials .change')).toHaveText('Lance 3 starts facing southeast instead of east.', { timeout: 20_000 });
  await expect(page.locator('#export-comparison-text')).toBeHidden(); // the old document is gone

  // Nothing happened to the plan, here or after a reload.
  await press(page, 'close-panel');
  await expect(page.locator('#layout')).toHaveValue('sameside');
  await expect(app(page)).toHaveAttribute('data-mode', 'plan');
});

test('the exact view leaves nothing out, and the readable one is still the default', async ({ page }) => {
  await page.goto('./?preset=sameside&encounter=challenge&seed=1');
  await compareEast(page);
  await expect(page.locator('[data-action="part-lasting"]')).toHaveAttribute('aria-pressed', 'true');
  await expect(page.locator('.this-tick')).toBeHidden();
  await press(page, 'part-exact');
  await expect(page.locator('[data-action="bookmark"]')).toHaveCount(0);
  await page.locator('[data-action="divergence"]', { hasText: '· Shot' }).click();
  const [head, state] = [page.locator('.tick-head strong'), page.locator('.exact tr', { hasText: 'State' })];
  await expect(head).toHaveText('Tick 1011 · Lance 3');
  await expect(head).toBeInViewport();
  await expect(state).toHaveText('StateBlockedFires');
  await expect(page.locator('.timeline .reading')).toHaveText('8.43 s: original blocked; ghost fires');

  // One tick on it is charging again. The buttons stop wherever what differs about it changes.
  await press(page, 'part-next');
  await expect(head).toHaveText('Tick 1012 · Lance 3');
  await expect(state).toHaveText('StateBlockedCharging');
  await press(page, 'part-prev');
  await expect(head).toHaveText('Tick 1011 · Lance 3');
  await press(page, 'part-all');
  await expect(head).toHaveText('Tick 1011');
  await expect(page.locator('.exact .who')).toHaveText(['Lance 3', 'Carrier no. 1']);
  await drag(page, '#trial-scrub', 5000);
  await expect(page.locator('.this-tick')).toContainText('The original ended at tick 4243, so there is nothing to compare here.');
  await expect(page.locator('[data-action="part-next"]')).toBeDisabled();
  await press(page, 'part-lasting');
  await expect(page.locator('[data-action="bookmark"]')).toHaveCount(5);
});

test('the ghost becomes the plan, plays out as it did, and can be undone', async ({ page }) => {
  await page.goto('./?preset=sameside&encounter=challenge&seed=1&debug=1');
  await compareEast(page);
  const { comparison } = await page.evaluate(() => window.courtyardDebug!.comparison()) as { comparison: { ghost: { recipe: { layout: object[]; tick: number; digest: string } } } };
  await press(page, 'trial-adopt');
  await expect(page.locator('.trial-stage')).toHaveCount(0);
  await expect(app(page)).toHaveAttribute('data-mode', 'plan');
  await expect(page.locator('#layout')).toHaveValue('custom');
  await expect(page.locator('.say')).toContainText('now your plan. Undo goes back.');
  const plan = (): Promise<{ layout: object[]; orders: object[] }> => page.evaluate(() => (window.courtyardDebug!.exportRun() as { recipe: { layout: object[]; orders: object[] } }).recipe);
  expect(await plan()).toMatchObject({ layout: comparison.ghost.recipe.layout, orders: [], tick: 0 });

  await press(page, 'undo');
  await expect(page.locator('#layout')).toHaveValue('sameside');
  await press(page, 'redo');
  await expect(page.locator('#layout')).toHaveValue('custom');
  await page.goto('./?debug=1'); // it is saved like any other plan
  await page.waitForFunction(() => window.courtyardDebug?.ready);
  expect((await plan()).layout).toEqual(comparison.ghost.recipe.layout);

  // Played as a run of its own it is the ghost, to the last bit of its final state.
  await loadRun(page, comparison.ghost.recipe.tick);
  const end = await page.evaluate(() => window.courtyardDebug!.snapshot('live')) as { digest: string; clock: { outcome: string } };
  expect(end).toMatchObject({ digest: comparison.ghost.recipe.digest, clock: { outcome: 'won' } });
});

test('adopting from a run says what becomes of its orders, and leaves them behind', async ({ page }) => {
  await page.goto('./?preset=sameside&encounter=challenge&seed=1&debug=1');
  // The second order wants the cell where the ghost starts its Lance.
  await loadRun(page, 1500, [{ type: 'place', kind: 'barricade', c: 14, r: 9, facing: 0, tick: 500 }, { type: 'place', kind: 'barricade', c: 21, r: 4, facing: 0, tick: 900 }]);
  await expect(page.locator('.layer-units > g')).toHaveCount(6);
  await compareEast(page);
  await expect(page.locator('#adopt-note')).toContainText('This leaves your run. Its 2 orders are not part of a plan: the ghost repeated 1 of them here, but a new run will not.');
  await press(page, 'trial-adopt');
  await expect(page.locator('.say')).toContainText('Your 2 orders were left behind. Undo goes back.');
  await expect(page.locator('.layer-units > g')).toHaveCount(4);
  await expect(app(page)).toHaveAttribute('data-tick', '0');
  await press(page, 'undo');
  await expect(page.locator('#layout')).toHaveValue('sameside');
  await expect(page.locator('.layer-units > g')).toHaveCount(4);
  await expect(page.locator('.say')).not.toContainText('left behind');
});

test('a run in progress is exactly where it was, and the comparison is kept', async ({ page }) => {
  await page.goto('./?preset=sameside&encounter=challenge&seed=1&debug=1');
  await press(page, 'play');
  await page.waitForTimeout(600);
  await press(page, 'play');
  const state = (): Promise<unknown> => page.evaluate(() => {
    const { digest, clock } = window.courtyardDebug!.snapshot() as { digest: string; clock: { displayedTick: number } };
    return [digest, clock.displayedTick];
  });
  const before = await state();
  await compareEast(page);
  const told = await page.evaluate(() => window.courtyardDebug!.comparison()) as { clock: object; comparison: object };
  expect(told).toMatchObject({ clock: { trialOpen: true }, comparison: { compatible: true, reproduced: true } });
  await press(page, 'close-panel');
  expect(await state()).toEqual(before);
  await press(page, 'panel-ghost');
  await expect(page.locator('.whole')).toBeVisible();
  await press(page, 'panel-help');
  await expect(page.locator('.trial-stage')).toHaveCount(0);
  await press(page, 'step');
  await expect(app(page)).toHaveAttribute('data-mode', 'battle');
});

test('the choice obeys the rules, and is one change', async ({ page }) => {
  await page.goto('./?preset=flank&encounter=challenge&seed=1');
  await press(page, 'panel-ghost');
  await tapCell(page, 19, 3, veil);
  await tapCell(page, 12, 4, veil);
  await expect(dock(page)).toContainText('Wall');
  await expect(page.locator('[data-action="trial-run"]')).toBeDisabled();
  await tapCell(page, 17, 4, veil);
  await expect(page.locator('[data-action="trial-run"]')).toBeEnabled();
  await press(page, 'trial-turn');
  await expect(dock(page)).toContainText('starts facing northwest instead of west');
  await tapCell(page, 8, 8, veil); // choosing another machine starts over
  await expect(page.locator('[data-action="trial-run"]')).toBeHidden();
});

test('a recording made under other tuning is called incompatible', async ({ page }) => {
  await page.goto('./?preset=flank&encounter=challenge&seed=1&debug=1');
  await press(page, 'play');
  await page.waitForTimeout(400);
  await press(page, 'play');
  const { recipe } = await page.evaluate(() => window.courtyardDebug!.exportRun()) as { recipe: object };
  await press(page, 'panel-run');
  await page.locator('#recipe').fill(JSON.stringify({ ...recipe, config: 'older-tuning' }));
  await press(page, 'load-text');
  await press(page, 'panel-ghost');
  await tapCell(page, 19, 3, veil);
  await press(page, 'trial-turn');
  await press(page, 'trial-run');
  await expect(page.locator('.warn')).toContainText('Not comparable with the recording', { timeout: 20_000 });
  expect(await page.evaluate(() => window.courtyardDebug!.comparison())).toMatchObject({ comparison: { compatible: false, reproduced: null } });
});

test('comparison controls are finger-sized and on screen', async ({ page }) => {
  await page.goto('./?preset=sameside&encounter=challenge&seed=1');
  const size = page.viewportSize()!;
  await page.addStyleTag({ content: ":root { --type: Verdana, 'DejaVu Sans', sans-serif; }" });
  const check = async (state: string): Promise<void> => {
    for (const b of await page.locator('header button, .strip button, footer button, .part-head button, .tick-head button').all()) {
      if (!(await b.isVisible())) continue;
      await b.scrollIntoViewIfNeeded();
      const box = (await b.boundingBox())!;
      const label = `${state}: ${await b.getAttribute('data-action')}`;
      expect(Math.round(box.height), label).toBeGreaterThanOrEqual(44);
      expect(Math.round(box.width), label).toBeGreaterThanOrEqual(44);
      expect(box.x, label).toBeGreaterThanOrEqual(0);
      expect(box.x + box.width, label).toBeLessThanOrEqual(size.width + 0.5);
      expect(box.y + box.height, label).toBeLessThanOrEqual(size.height + 0.5);
      expect(await b.evaluate((e) => e.scrollWidth <= e.clientWidth), `${label} text fits`).toBe(true);
    }
  };
  await compareEast(page);
  await check('compare');
  await press(page, 'part-exact');
  await page.locator('[data-action="divergence"]').first().click();
  await check('exact');
  await press(page, 'trial-again');
  await tapCell(page, 21, 4, veil);
  await check('choose');
});
