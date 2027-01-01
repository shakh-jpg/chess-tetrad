// Screenshots of «Играть» on demand (project 'screenshots'): npx playwright test --project=screenshots play-screenshots
// Out: ../reports/play_shots/ (or PLAY_SHOTS_OUT). 1280×800, 375×812, 360×780; light and dark. Data are invented.
import { test, expect } from '@playwright/test';
import { openApp, goSection, fakeCloud } from './helpers.js';
import { pickMode, playWorld, playMove, poll } from './play-helpers.js';

const OUT = (process.env.PLAY_SHOTS_OUT || '../reports/play_shots').replace(/\/?$/, '/');
const SIZES = [
  { name: '1280', viewport: { width: 1280, height: 800 } },
  { name: '375', viewport: { width: 375, height: 812 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true },
  { name: '360', viewport: { width: 360, height: 780 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true }
];
const THEMES = ['light', 'dark'];

for (const size of SIZES) {
  for (const theme of THEMES) {
    test(`engine: home and game, ${size.name} ${theme}`, async ({ browser }) => {
      const { name, ...opts } = size;
      const ctx = await browser.newContext({ ...opts, colorScheme: theme });
      const page = await ctx.newPage();
      await fakeCloud(page, 'coach');
      await page.addInitScript(() => { window.__tetradPlayTest = { botMoves: ['e7e5', 'b8c6'] }; });
      await openApp(page);
      await goSection(page, 'play');
      await page.screenshot({ path: `${OUT}home-coach-${name}-${theme}.png`, fullPage: true });
      await pickMode(page, 'engine');
      await page.screenshot({ path: `${OUT}home-set-${name}-${theme}.png` });
      await page.locator('[data-level="4"]').click();
      await page.locator('#pl-tc').selectOption('10+5');
      await page.locator('#pl-engine-go').click();
      await playMove(page, 'e2', 'e4');
      await expect(page.locator('#gm-moves .gm-mv')).toHaveCount(2);
      await playMove(page, 'g1', 'f3');
      await expect(page.locator('#gm-moves .gm-mv')).toHaveCount(4);
      await page.screenshot({ path: `${OUT}engine-game-${name}-${theme}.png` });
      await ctx.close();
    });
  }
}

test('hall: setup, the coach\'s boards, a student\'s game (1280 and 375, light and dark)', async ({ browser }) => {
  test.setTimeout(300000);
  const W = await playWorld();
  try {
    const C = await W.open(browser, 'coach');
    const A = await W.open(browser, 'a', { phone: true });
    const c = C.page;
    await goSection(c, 'play');
    for (const m of ['challenge', 'teams', 'hall-colour']) { await pickMode(c, m); await c.mouse.move(5, 5); await c.screenshot({ path: `${OUT}home-${m}-1280-light.png` }); }
    await goSection(A.page, 'play'); await A.page.screenshot({ path: `${OUT}home-student-375-light.png`, fullPage: true });
    await pickMode(A.page, 'teams'); await A.page.screenshot({ path: `${OUT}home-student-teams-375-light.png` });
    await goSection(A.page, 'tetrad');
    await pickMode(c, 'hall');
    await c.locator('#pl-hall-new').click();
    await c.locator(`[data-hs-s="${W.sid.d}"]`).uncheck();
    await c.locator('[data-hs="pair"]').click();
    await c.locator('[data-byemode="engine"]').click();
    await c.locator('#hs-tc').selectOption('5+3');
    await c.locator('#hs-title').fill('Среда, 1 тур');
    await c.screenshot({ path: `${OUT}hall-setup-1280-light.png`, fullPage: true });
    await c.locator('[data-hs="start"]').click();
    await expect(c.locator('.hall-card')).toHaveCount(1);
    await poll(A.page);
    await A.page.locator('[data-pb="open"]').click();
    await playMove(A.page, 'e2', 'e4');
    await expect(c.locator('.hall-card')).toContainText('ходов: 1');
    for (const theme of ['light', 'dark']) {
      for (const p of [c, A.page]) await p.evaluate((t) => document.documentElement.setAttribute('data-theme', t), theme);
      await c.screenshot({ path: `${OUT}hall-coach-1280-${theme}.png` });
      await A.page.screenshot({ path: `${OUT}hall-student-375-${theme}.png` });
    }
    await c.setViewportSize({ width: 375, height: 812 });
    await c.screenshot({ path: `${OUT}hall-coach-375-dark.png`, fullPage: true });
  } finally { await W.close(); }
});
