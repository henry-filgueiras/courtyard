import type { Page } from '@playwright/test';
import { app, expect, loadRun, press, tapCell, test } from './helpers';

const veil = '.trial-stage svg.board';
const touch = (): boolean => !!test.info().project.use.hasTouch;
const layout = (page: Page): Promise<{ kind: string; c: number; r: number }[]> =>
  page.evaluate(() => (window.courtyardDebug!.exportRun() as { recipe: { layout: { kind: string; c: number; r: number }[] } }).recipe.layout);
const well = async (page: Page): Promise<number[]> => (await layout(page)).filter((u) => u.kind === 'well').flatMap((u) => [u.c, u.r]);

/** Opens a study by the buttons a player would use. */
async function study(page: Page, n: 1 | 2 | 3): Promise<void> {
  await page.goto('./?preset=flank&encounter=challenge&seed=1&debug=1');
  await press(page, 'studies');
  if (n > 1) await press(page, `study-${n}`);
}

test('the first study is lost without a well and won with one', async ({ page }) => {
  await study(page, 1);
  await expect(page.locator('#layout')).toBeHidden();
  await expect(page.locator('.hint')).toContainText('A Drag Well slows its march.');
  await press(page, 'buy-well');
  await tapCell(page, 12, 7);
  if (touch()) {
    // The first tap shows how far it would reach. Nothing is bought yet.
    await expect(page.locator('.ghost-text')).toHaveText('Drag Well · 50');
    await expect(page.locator('.drag-field.near')).toBeVisible();
    expect(await layout(page)).toHaveLength(2);
    await press(page, 'confirm');
  }
  expect(await well(page)).toEqual([12, 7]);
  await loadRun(page, 7000);
  await press(page, 'play');
  const result = page.getByRole('dialog', { name: 'Result' });
  await expect(result).toContainText('Held without a breach', { timeout: 10_000 });
  await expect(result).toContainText('Drag Well 3 slowed 9 enemies.');
  await press(page, 'next-study');
  await expect(app(page)).toHaveAttribute('data-mode', 'plan');
  expect(await well(page)).toEqual([14, 8]);
});

test('a ghost moves the well, becomes the plan, and can be undone; every study keeps its own', async ({ page }) => {
  await study(page, 1);
  await press(page, 'buy-barricade');
  await tapCell(page, 14, 5);
  if (touch()) await press(page, 'confirm');
  await press(page, 'study-2');
  await press(page, 'panel-ghost');
  await tapCell(page, 14, 8, veil);
  await expect(page.locator('.trial-dock .say')).toContainText('Drag Well 3');
  await expect(page.locator('[data-action="trial-turn"]')).toBeHidden(); // a circle has no facing
  await tapCell(page, 12, 7, veil);
  await press(page, 'trial-run');
  await expect(page.locator('.whole')).toBeVisible({ timeout: 20_000 });
  await expect(page.locator('.whole tr')).toHaveText([/^Whole run/, 'ResultExit fellNo breach', 'Ended40.76 s49.08 s', 'Stopped311', 'Got through20']);
  await expect(page.locator('.board.spectral .drag-field')).toHaveCount(2); // its own, and the hidden one for placing
  const part = page.locator('[data-action="bookmark"]', { hasText: '· Drag' }).first();
  await expect(part).toContainText('Lance 2 is slowed by Drag Well 3 in the original and is not slowed in the ghost.');
  await part.click();
  await expect(page.locator('.trial-dock .say')).toContainText('Lance 2');

  await press(page, 'trial-adopt');
  expect(await well(page)).toEqual([12, 7]);
  await press(page, 'undo');
  expect(await well(page)).toEqual([14, 8]);
  await press(page, 'redo');
  expect(await well(page)).toEqual([12, 7]);

  // Another study, a reload, and the ordinary encounters: nobody's plan has moved.
  await press(page, 'study-1');
  expect(await layout(page)).toHaveLength(3);
  await page.goto('./?debug=1');
  await page.waitForFunction(() => window.courtyardDebug?.ready);
  expect(await layout(page)).toHaveLength(3);
  await press(page, 'study-2');
  expect(await well(page)).toEqual([12, 7]);
  await press(page, 'default-layout');
  expect(await well(page)).toEqual([14, 8]);
  await page.locator('header select').selectOption('challenge');
  await expect(page.locator('#layout')).toHaveValue('flank');
});

test('a slowed gun says so, in the same words and numbers the rules used', async ({ page }) => {
  await study(page, 2);
  await loadRun(page, 2740);
  await tapCell(page, 15, 9);
  await expect(page.locator('.owed.gun')).toBeVisible();
  await press(page, 'panel-inspect');
  const panel = page.locator('.panel-body');
  await expect(panel).toContainText('In Drag Well 3: its barrel turns 30 of 75° a second.');
  await expect(panel.locator('.swatch.dragged')).toBeVisible();
  const told = await page.evaluate(() => window.courtyardDebug!.explain(2)) as { value?: unknown };
  expect(JSON.stringify(told)).toContain('"sources":[3]');
  await press(page, 'close-panel');
  await tapCell(page, 14, 8);
  await expect(page.locator('.say').first()).toContainText('Lance 2');
});

test('a well on its way has no field, only an outline of where it will be', async ({ page }) => {
  await study(page, 2);
  await loadRun(page, 600);
  await tapCell(page, 14, 8);
  await expect(page.locator('[data-action="turn"]')).toBeHidden();
  await press(page, 'move');
  await tapCell(page, 11, 7);
  if (touch()) await press(page, 'confirm');
  await expect(page.locator('.say').first()).toContainText('In transit');
  await expect(page.locator('.layer-fields .drag-field')).toHaveClass(/ahead/);
  await press(page, 'step');
  const enemies = await page.evaluate(() => (window.courtyardDebug!.snapshot() as { frame?: unknown }));
  expect(JSON.stringify(enemies)).not.toContain('"sources":[3]');
});

test('study controls are finger-sized, on screen, and their words fit', async ({ page }) => {
  await study(page, 3);
  const size = page.viewportSize()!;
  await page.addStyleTag({ content: ":root { --type: Verdana, 'DejaVu Sans', sans-serif; }" });
  for (const state of ['plan', 'placing']) {
    if (state === 'placing') {
      await press(page, 'buy-well');
      if (touch()) await tapCell(page, 12, 8);
    }
    for (const b of await page.locator('header button, .strip button, footer button, select').all()) {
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
  }
});
