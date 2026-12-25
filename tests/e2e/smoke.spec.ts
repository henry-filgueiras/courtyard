import { expect, test, type Locator, type Page } from '@playwright/test';

const app = (page: Page): Locator => page.locator('#app');
const press = (page: Page, action: string): Promise<void> => page.locator(`[data-action="${action}"]`).click();
const tick = async (page: Page): Promise<number> => Number(await app(page).getAttribute('data-tick'));

/** The timeline marks every Lance shot; unlike the beam itself, a mark stays put. */
const shotMark = (page: Page): Locator => page.locator('.marks path[d*="M"]');

/** Tap a board cell through the real on-screen transform, by finger where the device has one. */
async function tapCell(page: Page, c: number, r: number): Promise<void> {
  const p = await page.locator('svg.board').evaluate((svg: SVGSVGElement, [x, y]) => {
    const q = new DOMPoint(x, y).matrixTransform(svg.getScreenCTM()!);
    return { x: q.x, y: q.y };
  }, [c * 40 + 20, r * 40 + 20] as const);
  if (test.info().project.use.hasTouch) await page.touchscreen.tap(p.x, p.y);
  else await page.mouse.click(p.x, p.y);
}

test.beforeEach(async ({ page }) => {
  const problems: string[] = [];
  page.on('pageerror', (e) => problems.push(e.message));
  page.on('response', (r) => r.status() >= 400 && problems.push(`${r.status()} ${r.url()}`));
  (page as Page & { problems?: string[] }).problems = problems;
  await page.goto('./?preset=flank&encounter=challenge&seed=1');
});
test.afterEach(({ page }) => expect((page as Page & { problems?: string[] }).problems).toEqual([]));

test('start, hold, fire, pause, step, scrub, reset, reload', async ({ page }) => {
  await expect(page.locator('.unit, .layer-units > g')).toHaveCount(4);
  await press(page, 'play');
  await press(page, 'speed-2');
  // A charged Lance waits behind armour, showing the palm, and then fires.
  await expect(page.locator('.palm:visible').first()).toBeVisible({ timeout: 15_000 });
  await expect(shotMark(page)).toHaveCount(1, { timeout: 15_000 });
  await press(page, 'play');
  await expect(app(page)).toHaveAttribute('data-playing', 'false');
  const paused = await tick(page);
  await page.waitForTimeout(250);
  expect(await tick(page)).toBe(paused);
  await press(page, 'step');
  expect(await tick(page)).toBe(paused + 1);
  await press(page, 'tick-back');
  await press(page, 'tick-back');
  expect(await tick(page)).toBe(paused - 1);
  await press(page, 'now');
  expect(await tick(page)).toBe(paused + 1);
  await press(page, 'reset');
  await expect(app(page)).toHaveAttribute('data-mode', 'plan');
  await page.reload();
  await expect(page.locator('[data-action="play"]')).toHaveText('Start');
});

test('the palm leaves on the same tick the Lance fires', async ({ page }) => {
  await press(page, 'play');
  await press(page, 'speed-2');
  await expect(shotMark(page)).toHaveCount(1, { timeout: 15_000 });
  await press(page, 'panel-inspect');
  await press(page, 'play');
  await page.locator('[data-action="goto-shot"]').last().click();
  const unit = await page.locator('.panel-body h3').first().textContent();
  const id = unit!.replace('Lance ', '');
  const mine = page.locator(`.palm[data-unit="${id}"]:visible`);
  await expect(page.locator('.say')).toContainText('Firing');
  await expect(mine).toHaveCount(0);
  await expect(page.locator('.gate .no')).toHaveCount(0);
  await press(page, 'tick-back');
  await expect(page.locator('.gate .no')).not.toHaveCount(0);
  await expect(page.locator('.say')).not.toContainText('Firing');
});

test('tap to preview, tap to place, undo, move, survive a reload', async ({ page }) => {
  const budget = page.locator('.stat', { hasText: 'Budget' }).locator('strong');
  await expect(budget).toHaveText('40');
  await press(page, 'buy-barricade');
  await tapCell(page, 12, 4);
  await expect(page.locator('.ghost-text')).toHaveText('Wall');
  await expect(budget).toHaveText('40');
  await press(page, 'cancel');
  await press(page, 'buy-barricade');
  await tapCell(page, 14, 9);
  if (test.info().project.use.hasTouch) {
    await expect(budget).toHaveText('40'); // a first tap only previews
    await expect(page.locator('.ghost-text')).toHaveText('Barricade · 10');
    await tapCell(page, 14, 9);
  }
  await expect(budget).toHaveText('30');
  await press(page, 'cancel');
  await press(page, 'undo');
  await expect(budget).toHaveText('40');
  await press(page, 'redo');
  await tapCell(page, 17, 6);
  await expect(page.locator('.say')).toContainText('Lance');
  await press(page, 'move');
  await tapCell(page, 20, 9);
  if (await page.locator('[data-action="confirm"]').isVisible()) await press(page, 'confirm');
  await expect(page.locator('#layout')).toHaveValue('custom');
  await page.goto('./');
  await expect(page.locator('#layout')).toHaveValue('custom');
  await expect(budget).toHaveText('30');
  await press(page, 'default-layout');
  await expect(page.locator('#layout')).toHaveValue('flank');
});

test('combat relocation is confirmed, takes time and can be planned while paused', async ({ page }) => {
  await press(page, 'play');
  await page.waitForTimeout(300);
  await press(page, 'play');
  await tapCell(page, 17, 6);
  await press(page, 'move');
  await tapCell(page, 20, 9);
  if (test.info().project.use.hasTouch) await press(page, 'confirm');
  await expect(page.locator('.say')).toContainText('In transit');
  await expect(page.locator('.pad:visible')).toHaveCount(1);
  await expect(page.locator('.machine.offline')).toHaveCount(1);
});

test('the lab runs both personalities and a recipe round-trips exactly', async ({ page }) => {
  await press(page, 'panel-lab');
  await expect(page.locator('.charts figure')).toHaveCount(5);
  await press(page, 'run-conspiring');
  await expect(page.locator('.say')).toContainText('Assault 1 · ρ 0.85');
  await page.waitForTimeout(400);
  if (!(await page.locator('[data-action="copy"]').isVisible())) await press(page, 'panel-run');
  await press(page, 'copy');
  const recipe = await page.locator('#recipe').inputValue();
  expect(JSON.parse(recipe)).toMatchObject({ format: 'courtyard-run', encounter: 'assault', rho: 0.85 });
  await press(page, 'reset');
  await page.locator('#recipe').fill(recipe);
  await press(page, 'load-text');
  await expect(page.locator('.panel-body .readout')).toContainText('Reproduced exactly');
  await page.locator('#recipe').fill('{"format":"courtyard-run","version":1}');
  await press(page, 'load-text');
  await expect(page.locator('.panel-body .readout')).toContainText('simulation version 1');
});

test('hiding the page pauses without a time debt', async ({ page }) => {
  await press(page, 'play');
  await page.waitForTimeout(200);
  await page.evaluate(() => {
    Object.defineProperty(document, 'hidden', { value: true, configurable: true });
    document.dispatchEvent(new Event('visibilitychange'));
  });
  const before = await tick(page);
  await page.waitForTimeout(400);
  expect(await tick(page)).toBeLessThanOrEqual(before + 1);
  await press(page, 'resume');
  await expect(app(page)).toHaveAttribute('data-playing', 'true');
});

test('essential controls are finger-sized and on screen', async ({ page }) => {
  const size = page.viewportSize()!;
  // Fonts differ between devices, so the layout has to survive a wider one than it prefers.
  await page.addStyleTag({ content: ":root { --type: Verdana, 'DejaVu Sans', sans-serif; }" });
  for (const state of ['plan', 'battle']) {
    if (state === 'battle') await press(page, 'play');
    for (const b of await page.locator('header button, .strip button, footer button, select').all()) {
      if (!(await b.isVisible())) continue;
      const box = (await b.boundingBox())!;
      const label = `${state}: ${await b.getAttribute('data-action')}`;
      expect(Math.round(box.height), label).toBeGreaterThanOrEqual(44);
      expect(Math.round(box.width), label).toBeGreaterThanOrEqual(44);
      expect(box.x, label).toBeGreaterThanOrEqual(0);
      expect(box.x + box.width, label).toBeLessThanOrEqual(size.width + 0.5);
      expect(box.y + box.height, label).toBeLessThanOrEqual(size.height + 0.5);
    }
  }
});
