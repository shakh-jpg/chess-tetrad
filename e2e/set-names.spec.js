// Book & set renaming on fake cloud: rename own book in library (persists after reload),
// rename assigned set in group «Задания» and student card, student sees the new title after sync,
// plus responsive/theme layout checks (375×812, 768×1024, 1440×900, light & dark).
import { test, expect } from '@playwright/test';
import fs from 'node:fs';
import path from 'node:path';
import { openApp, goSection, fakeCloud, consoleErrors } from './helpers.js';

const SHOTS = process.env.SET_NAMES_SHOTS || '';
const G = [{ id: 'a', name: 'Начинающие' }];
const M = [{ group_id: 'a', student_id: 's1' }, { group_id: 'a', student_id: 's2' }];

test('rename own book in library persists after reload; empty name rejected', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  const cerr = consoleErrors(page), errors = await openApp(page);

  const firstBook = page.locator('#books .book').first();
  await expect(firstBook.locator('[data-renbook]')).toBeVisible();
  await firstBook.locator('[data-renbook]').click();

  const modal = page.locator('.modal');
  await expect(modal.locator('h3')).toHaveText('Переименовать книгу');
  await modal.locator('.gr-title').fill('   ');
  await modal.locator('.gr-save').click();
  await expect(modal.locator('.gr-st')).toHaveText('Введите название книги.');

  await modal.locator('.gr-title').fill('Тактика для начинающих');
  await modal.locator('.gr-save').click();
  await expect(modal).toHaveCount(0);
  await expect(page.locator('#books .bk-name').first()).toHaveText('Тактика для начинающих');

  await page.reload();
  await expect(page.locator('#items .item').first()).toBeAttached();
  await expect(page.locator('#books .bk-name').first()).toHaveText('Тактика для начинающих');

  expect(errors).toEqual([]);
  expect(cerr).toEqual([]);
});

test('coach renames set in group «Задания» and student card; student sees new title after sync', async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 812 });
  const syncKey = 'st.test.setTitles';
  await fakeCloud(page, 'coach', { groups: G, members: M, syncKey });
  const cerr = consoleErrors(page), errors = await openApp(page);

  // 1. Rename set in Group → «Задания»
  await goSection(page, 'students');
  await page.evaluate(() => { location.hash = '#/students/g-a'; });
  const body = page.locator('#students-body');
  await expect(body.locator('[data-tab="sets"]')).toBeVisible();
  await body.locator('[data-tab="sets"]').click();

  const mateSet = body.locator('.gp-set[data-set="A"]');
  await expect(mateSet.locator('.gp-set-t')).toHaveText('Мат в 1 ход');
  await mateSet.locator('[data-renset="A"]').click();

  const modal = page.locator('.modal');
  await expect(modal.locator('h3')).toHaveText('Переименовать набор');
  await modal.locator('.gr-title').fill('Практикум: мат в 1 ход');
  await modal.locator('.gr-save').click();
  await expect(modal).toHaveCount(0);
  await expect(mateSet.locator('.gp-set-t')).toHaveText('Практикум: мат в 1 ход');

  // Verify renameSet was called in fake cloud
  const log1 = await page.evaluate(() => window.__cloudLog.filter((x) => x[0] === 'renameSet'));
  expect(log1).toEqual([['renameSet', 'A', 'Практикум: мат в 1 ход']]);

  // 2. Open student card: sees updated title, and rename again from student card
  await page.evaluate(() => { location.hash = '#/students/s1/sets'; });
  const cardSet = body.locator('.sp-set[data-set="A"]');
  await expect(cardSet.locator('.cv-set-t')).toContainText('Практикум: мат в 1 ход');
  await cardSet.locator('[data-renset="A"]').click();
  await expect(modal.locator('h3')).toHaveText('Переименовать набор');
  await modal.locator('.gr-title').fill('Финальное название набора');
  await modal.locator('.gr-save').click();
  await expect(modal).toHaveCount(0);
  await expect(cardSet.locator('.cv-set-t')).toContainText('Финальное название набора');

  // Group «Задания» also shows the latest title
  await page.evaluate(() => { location.hash = '#/students/g-a'; });
  await body.locator('[data-tab="sets"]').click();
  await expect(body.locator('.gp-set[data-set="A"] .gp-set-t')).toHaveText('Финальное название набора');

  // 3. Student opens the app and syncs: sees the new title in «Задания» and «Тетрадь», and has NO ✎ on coach set
  const studentPage = await page.context().newPage();
  await studentPage.setViewportSize({ width: 375, height: 812 });
  await fakeCloud(studentPage, 'student', { syncKey });
  const scerr = consoleErrors(studentPage), serrors = await openApp(studentPage);

  await goSection(studentPage, 'tasks');
  await expect(studentPage.locator('#tasks-body')).toContainText('Финальное название набора');

  await goSection(studentPage, 'tetrad');
  const libTab = studentPage.locator('.tab[data-pane="lib"]');
  if (await libTab.isVisible()) await libTab.click();
  const remoteBook = studentPage.locator('#books .book', { hasText: 'Финальное название набора' });
  await expect(remoteBook).toBeVisible();
  await expect(remoteBook.locator('[data-renbook]')).toHaveCount(0);
  await expect(remoteBook.locator('[data-delbook]')).toHaveCount(0);

  await studentPage.close();
  expect(errors).toEqual([]);
  expect(cerr).toEqual([]);
  expect(serrors).toEqual([]);
  expect(scerr).toEqual([]);
});

test('responsive layout and screenshots (375×812, 768×1024, 1440×900, light & dark)', async ({ page }) => {
  await fakeCloud(page, 'coach', { groups: G, members: M });
  const cerr = consoleErrors(page), errors = await openApp(page);
  await page.evaluate(() => { localStorage.setItem('st.coachTips', '{"hidden":true}'); });
  if (SHOTS) fs.mkdirSync(SHOTS, { recursive: true });

  const sizes = [
    ['375x812', { width: 375, height: 812 }],
    ['768x1024', { width: 768, height: 1024 }],
    ['1440x900', { width: 1440, height: 900 }]
  ];

  for (const [label, size] of sizes) {
    await page.setViewportSize(size);
    for (const theme of ['light', 'dark']) {
      await page.evaluate((t) => { document.documentElement.setAttribute('data-theme', t); }, theme);
      const shot = async (name) => {
        if (!SHOTS) return;
        await page.waitForTimeout(100);
        await page.screenshot({ path: path.join(SHOTS, `${label}-${name}-${theme}.png`) });
      };

      // Library view + rename book button
      await goSection(page, 'tetrad');
      const libTab = page.locator('.tab[data-pane="lib"]');
      if (await libTab.isVisible()) await libTab.click();
      await expect(page.locator('#books [data-renbook]').first()).toBeVisible();
      await shot('library');

      // Group «Задания» view
      await goSection(page, 'students');
      await page.evaluate(() => { location.hash = '#/students/g-a'; });
      const body = page.locator('#students-body');
      await body.locator('[data-tab="sets"]').click();
      await expect(body.locator('.gp-set[data-set="A"] [data-renset="A"]')).toBeVisible();
      expect(await page.locator('#sec-students').evaluate((s) => s.scrollWidth - s.clientWidth)).toBeLessThanOrEqual(0);
      if (size.width <= 375) {
        const box = await body.locator('.gp-set[data-set="A"] [data-renset="A"]').boundingBox();
        expect(box.width).toBeGreaterThanOrEqual(43.5);
        expect(box.height).toBeGreaterThanOrEqual(43.5);
      }
      await shot('group-sets');

      // Student card «По наборам» + rename set modal
      await page.evaluate(() => { location.hash = '#/students/s1/sets'; });
      await expect(body.locator('.sp-set[data-set="A"] [data-renset="A"]')).toBeVisible();
      expect(await page.locator('#sec-students').evaluate((s) => s.scrollWidth - s.clientWidth)).toBeLessThanOrEqual(0);
      await shot('student-card');

      await body.locator('.sp-set[data-set="A"] [data-renset="A"]').click();
      const modal = page.locator('.modal');
      await expect(modal.locator('h3')).toHaveText('Переименовать набор');
      expect(await modal.evaluate((m) => m.scrollWidth - m.clientWidth)).toBeLessThanOrEqual(0);
      await shot('rename-modal');
      await page.keyboard.press('Escape');
      await expect(modal).toHaveCount(0);
    }
  }

  expect(errors).toEqual([]);
  expect(cerr).toEqual([]);
});
