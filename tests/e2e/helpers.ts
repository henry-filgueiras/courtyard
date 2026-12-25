import { expect, test as base, type Locator, type Page } from '@playwright/test';

export { expect };
export const app = (page: Page): Locator => page.locator('#app');
export const press = (page: Page, action: string): Promise<void> => page.locator(`[data-action="${action}"]`).click();

/** Fails any test during which the page threw or a request failed. */
export const test = base.extend<{ quiet: void }>({
  quiet: [async ({ page }, use) => {
    const problems: string[] = [];
    page.on('pageerror', (e) => problems.push(e.message));
    page.on('response', (r) => r.status() >= 400 && problems.push(`${r.status()} ${r.url()}`));
    await use();
    expect(problems).toEqual([]);
  }, { auto: true }],
});

/** Tap a board cell through the real on-screen transform, by finger where the device has one. */
export async function tapCell(page: Page, c: number, r: number, board = 'svg.board'): Promise<void> {
  const p = await page.locator(board).first().evaluate((svg, [x, y]) => {
    const q = new DOMPoint(x, y).matrixTransform((svg as unknown as SVGSVGElement).getScreenCTM()!);
    return { x: q.x, y: q.y };
  }, [c * 40 + 20, r * 40 + 20] as const);
  if (test.info().project.use.hasTouch) await page.touchscreen.tap(p.x, p.y);
  else await page.mouse.click(p.x, p.y);
}

export async function drag(page: Page, slider: string, value: number): Promise<void> {
  await page.locator(slider).evaluate((node, v) => {
    (node as HTMLInputElement).value = String(v);
    node.dispatchEvent(new Event('input'));
  }, value);
}

/** Loads a run into the page by its recipe, stopped at a tick of our choosing. Needs ?debug=1. */
export async function loadRun(page: Page, tick: number, orders: object[] = []): Promise<void> {
  const { recipe } = await page.evaluate(() => window.courtyardDebug!.exportRun()) as { recipe: object };
  await press(page, 'panel-run');
  await page.locator('#recipe').fill(JSON.stringify({ ...recipe, tick, orders }));
  await press(page, 'load-text');
  await expect(app(page)).toHaveAttribute('data-tick', String(tick));
  await press(page, 'close-panel');
}
