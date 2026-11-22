// Screenshots on demand: npm run screenshots
//   README pictures go to docs/img/; SHOTS_OUT=<folder> writes them (and the sections set) elsewhere.
// The «sections» set: every section of the app, phone 375×812 and computer 1280×800, light and dark,
// for no account / coach / student (fake cloud, invented data).
import { test, expect } from '@playwright/test';
import { openApp, openItem, goSection, fakeCloud } from './helpers.js';

const OUT = (process.env.SHOTS_OUT || 'docs/img').replace(/\/?$/, '/');
const PHONE = { viewport: { width: 375, height: 812 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true };

test('desktop: game with variations and the engine', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await openApp(page);
  await openItem(page, 'Андерсен');
  await page.locator('#moves .mv', { hasText: 'xf4' }).first().click();
  await page.locator('#engine-toggle').click();
  await expect(page.locator('.eng-line')).toHaveCount(3, { timeout: 30000 });
  await page.waitForTimeout(1500);
  await page.screenshot({ path: OUT + 'desktop.png' });
});

test('phone: puzzle', async ({ browser }) => {
  const ctx = await browser.newContext({ ...PHONE, colorScheme: 'dark' });
  const page = await ctx.newPage();
  await openApp(page);
  await openItem(page, 'Задача 2');
  await expect(page.locator('#banner')).toContainText('Белые начинают');
  await page.screenshot({ path: OUT + 'phone-puzzle.png' });
  await ctx.close();
});

test('phone: recording a game (controls at hand)', async ({ browser }) => {
  const ctx = await browser.newContext({ ...PHONE, colorScheme: 'dark' });
  const page = await ctx.newPage();
  await openApp(page);
  await page.locator('.tab[data-pane="lib"]').click();
  await page.locator('.lib-head [data-act="newgame"]').click();
  await page.locator('#rh-white').fill('Иванов');
  await page.locator('#rh-black').fill('Петров');
  await page.locator('#rh-start').click();
  const bar = page.locator('#recbar');
  await expect(bar).toBeVisible();
  const box = await bar.boundingBox();
  const nav = await page.locator('#secnav').boundingBox();
  // the recording buttons are on screen without scrolling, in the lower half (thumb zone), above the section bar
  expect(box.y + box.height).toBeLessThanOrEqual(nav.y + 1);
  expect(box.y).toBeGreaterThan(812 / 2);
  for (const b of await bar.locator('.btn').all()) expect((await b.boundingBox()).height).toBeGreaterThanOrEqual(44);
  await page.screenshot({ path: OUT + 'phone-record.png' });
  await ctx.close();
});

// ---------------------------------------------------------------- the sections set
const SIZES = [['phone', PHONE], ['desktop', { viewport: { width: 1280, height: 800 } }]];
const ROLES = {
  local: ['tetrad', 'add', 'profile', 'new', 'students'],
  coach: ['students', 'students/s1', 'profile'],
  student: ['tasks', 'tetrad', 'new', 'profile']
};
for (const [size, opts] of SIZES) {
  for (const scheme of ['light', 'dark']) {
    for (const role of Object.keys(ROLES)) {
      test(`sections: ${role}, ${size}, ${scheme}`, async ({ browser }) => {
        test.skip(!process.env.SHOTS_OUT, 'only with SHOTS_OUT (report screenshots)');
        const ctx = await browser.newContext({ ...opts, colorScheme: scheme });
        const page = await ctx.newPage();
        if (role !== 'local') await fakeCloud(page, role);
        const errors = await openApp(page);
        if (role !== 'local') await expect(page.locator('#role-chip')).toHaveText(role === 'coach' ? 'Тренер' : 'Ученик');
        for (const r of ROLES[role]) {
          const [sec, id] = r.split('/');
          if (id) await page.locator(`.acc-row[data-sid="${id}"]`).click();
          else if (sec === 'new') { if (!(await page.locator('#sec-tetrad').isVisible())) await goSection(page, 'tetrad'); await page.evaluate(() => { location.hash = '#/new'; }); }
          else await goSection(page, sec);
          if (sec === 'students' && role === 'coach') await expect(page.locator('#students-body .st-wrap')).toBeVisible();
          await page.waitForTimeout(300);
          await page.screenshot({ path: `${OUT}${size}-${scheme}-${role}-${r.replace('/', '-')}.png` });
        }
        expect(errors).toEqual([]);
        await ctx.close();
      });
    }
  }
}
