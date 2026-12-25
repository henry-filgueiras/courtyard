import { readFileSync } from 'node:fs';
import type { Page } from '@playwright/test';
import { app, drag, expect, press, tapCell, test } from './helpers';

const veil = '.trial-stage svg.board';
const dock = (page: Page) => page.locator('.trial-dock .say');

async function compareEast(page: Page): Promise<void> {
  await press(page, 'panel-ghost');
  await tapCell(page, 6, 7, veil);
  await expect(dock(page)).toContainText('Lance 3');
  await tapCell(page, 21, 4, veil);
  await press(page, 'trial-run');
  await expect(page.locator('.versus')).toBeVisible({ timeout: 20_000 });
}

test('one Lance moved east turns the lesson around', async ({ page }) => {
  await page.goto('./?preset=sameside&encounter=challenge&seed=1');
  await compareEast(page);
  await expect(page.locator('.trials .change')).toHaveText('Lance 3 starts at column 21, row 4 instead of column 6, row 7.');
  const rows = page.locator('.versus tr');
  await expect(rows.nth(1)).toHaveText('ResultExit fellHeld');
  await expect(rows.nth(2)).toHaveText('Stopped226');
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
  await drag(page, '#trial-scrub', 8000);
  await expect(page.locator('.trial-stage .layer-foes > g')).not.toHaveCount(0);
  await press(page, 'view-original');
  await expect(page.locator('.tag')).toHaveText('Original');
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
  await expect(page.locator('.versus')).toBeVisible();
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
    for (const b of await page.locator('header button, .strip button, footer button').all()) {
      if (!(await b.isVisible())) continue;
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
  await press(page, 'trial-again');
  await tapCell(page, 21, 4, veil);
  await check('choose');
});
