// Sections of the app (approved prototype): tabs on top on a computer, a bottom bar on a phone,
// addresses in the hash, the browser's «Назад», who sees what. Plus design-review fixes that are
// about moving around: dialogs close on a phone, focus stays in a dialog, «Вернуть» after deleting.
import { test, expect } from '@playwright/test';
import { openApp, goSection, tap, fakeCloud, openItem } from './helpers.js';

const PHONE = { viewport: { width: 375, height: 812 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true };
const visibleTabs = (page) => page.locator('.secnav-i:visible');

test('no account, computer: four tabs on top, addresses, browser «Назад» and «Вперёд»', async ({ page }) => {
  const errors = await openApp(page);
  await expect(visibleTabs(page)).toHaveText(['Тетрадь', 'Добавить', 'Играть', 'Профиль']);
  await expect(page.locator('#sec-tetrad')).toBeVisible();
  await expect(page.locator('.secnav-i[data-sec="tetrad"]')).toHaveAttribute('aria-current', 'page');
  const nav = await page.locator('#secnav').boundingBox();
  expect(nav.y).toBeLessThan(80); // on top
  await expect(page.locator('#role-chip')).toBeHidden();

  await goSection(page, 'add');
  await expect(page).toHaveURL(/#\/add$/);
  await expect(page.locator('#sec-tetrad')).toBeHidden();
  await expect(page.locator('#sec-add .add-card')).toHaveCount(4);
  await goSection(page, 'profile');
  await expect(page).toHaveURL(/#\/profile$/);
  await expect(page.locator('#pf-nocloud')).toContainText('Облако не подключено');
  await expect(page.locator('#btn-account')).toBeHidden();

  await page.goBack();
  await expect(page.locator('#sec-add')).toBeVisible();
  await expect(page.locator('.secnav-i[data-sec="add"]')).toHaveAttribute('aria-current', 'page');
  await page.goBack();
  await expect(page.locator('#sec-tetrad')).toBeVisible();
  await page.goForward();
  await expect(page.locator('#sec-add')).toBeVisible();

  // «Новая партия»: its own screen with a «Назад» in the header; «Назад» returns where we were
  await page.locator('#btn-newgame').click();
  await expect(page).toHaveURL(/#\/new$/);
  await expect(page.locator('#sec-title')).toHaveText('Новая партия');
  await expect(page.locator('#sec-back')).toBeVisible();
  await page.locator('#sec-back').click();
  await expect(page.locator('#sec-add')).toBeVisible();
  await expect(page.locator('#sec-back')).toBeHidden();
  expect(errors).toEqual([]);
});

test('old links and foreign addresses open the default section; «Ученики» without an account explains the cloud', async ({ page }) => {
  const errors = await openApp(page, './#junk');
  await expect(page.locator('#sec-tetrad')).toBeVisible();
  await page.goto('./#/tasks'); // a student's section, no account: the default one, the address is fixed
  await expect(page.locator('#sec-tetrad')).toBeVisible();
  await expect(page).toHaveURL(/#\/tetrad$/);
  await page.goto('./#/students');
  await expect(page.locator('#sec-students')).toBeVisible();
  await expect(page.locator('#students-body')).toContainText('облако не подключено');
  await expect(page.locator('#btn-live')).toBeHidden();
  // a page opened by a link: the header «Назад» goes to the parent section
  await page.goto('./#/new');
  await expect(page.locator('#sec-new')).toBeVisible();
  await page.locator('#sec-back').click();
  await expect(page.locator('#sec-tetrad')).toBeVisible();
  expect(errors).toEqual([]);
});

test('phone: bottom bar with icons and labels, tap targets ≥44 px, fields 16 px, nothing sticks out', async ({ browser }) => {
  const ctx = await browser.newContext(PHONE);
  const page = await ctx.newPage();
  const errors = await openApp(page);
  const bar = await page.locator('#secnav').boundingBox();
  expect(bar.y + bar.height).toBeGreaterThan(800); // at the bottom
  for (const a of await visibleTabs(page).all()) {
    const b = await a.boundingBox();
    expect(b.height).toBeGreaterThanOrEqual(44);
    await expect(a.locator('svg')).toBeVisible();
  }
  for (const sec of ['add', 'profile', 'tetrad']) {
    await goSection(page, sec);
    await expect(page.locator('#sec-title')).toHaveText({ add: 'Добавить', profile: 'Профиль', tetrad: 'Тетрадь' }[sec]);
    const r = await page.evaluate((s) => {
      const root = document.querySelector('#sec-' + s), small = [];
      root.querySelectorAll('button, a.btn, .pf-row, .add-card, .tab').forEach((el) => {
        const b = el.getBoundingClientRect();
        if (b.width && b.height < 44) small.push(el.className + ':' + (el.textContent || '').trim().slice(0, 20) + ' ' + Math.round(b.height));
      });
      return { scroll: document.documentElement.scrollWidth - 375, small };
    }, sec);
    expect(r).toEqual({ scroll: 0, small: [] });
  }
  // «Новая партия» on a phone: from the library pane, fields are 16 px (no zoom in iOS Safari)
  await page.locator('.tab[data-pane="lib"]').click();
  await page.locator('.lib-head [data-act="newgame"]').click();
  await expect(page.locator('#sec-new')).toBeVisible();
  for (const id of ['#rh-white', '#rh-black', '#rh-event', '#rh-date']) {
    expect(parseFloat(await page.locator(id).evaluate((el) => getComputedStyle(el).fontSize))).toBeGreaterThanOrEqual(16);
  }
  await page.goBack();
  await expect(page.locator('#sec-tetrad')).toBeVisible();
  expect(errors).toEqual([]);
  await ctx.close();
});

test('phone: «Загрузить книгу» closes by «×» and by «Закрыть»; Tab stays in the dialog; focus comes back (design review P0/P1)', async ({ browser }) => {
  const ctx = await browser.newContext(PHONE);
  const page = await ctx.newPage();
  const errors = await openApp(page);
  await tap(page, '#btn-import');
  const modal = page.locator('.modal');
  await expect(modal).toBeVisible();
  await expect(modal).toHaveAttribute('aria-labelledby', /modal-h-/);
  await expect(modal.locator('.modal-x')).toBeVisible();
  const x = await modal.locator('.modal-x').boundingBox();
  expect(Math.min(x.width, x.height)).toBeGreaterThanOrEqual(44);
  await modal.locator('.modal-x').tap();
  await expect(modal).toHaveCount(0);

  await page.locator('#btn-import').tap();
  await expect(modal).toBeVisible();
  await expect(modal.locator('.modal-act [data-close]')).toHaveText('Закрыть');
  await modal.locator('.modal-act [data-close]').tap();
  await expect(modal).toHaveCount(0);

  // keyboard: focus goes into the dialog and Tab never leaves it; Esc closes and focus returns
  await page.locator('#btn-import').focus();
  await page.keyboard.press('Enter');
  await expect(modal).toBeVisible();
  for (let i = 0; i < 12; i++) {
    await page.keyboard.press('Tab');
    expect(await page.evaluate(() => !!document.activeElement.closest('.modal'))).toBe(true);
  }
  await page.keyboard.press('Shift+Tab');
  expect(await page.evaluate(() => !!document.activeElement.closest('.modal'))).toBe(true);
  // the file input (inside «Перетащите файл…») can be focused from the keyboard (it is not display:none)
  expect(await page.locator('#imp-file').evaluate((el) => el.tabIndex >= 0 && getComputedStyle(el).display !== 'none' && !el.hidden)).toBe(true);
  await page.locator('#imp-file').focus();
  await expect(page.locator('#imp-file')).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(modal).toHaveCount(0);
  await expect(page.locator('#btn-import')).toBeFocused();
  expect(errors).toEqual([]);
  await ctx.close();
});

test('deleting a record: «Вернуть» in the toast brings it back', async ({ page }) => {
  const errors = await openApp(page);
  await openItem(page, 'Задача 3');
  const row = page.locator('#items .item', { hasText: 'Задача 3' });
  await row.locator('[data-delitem]').click();
  await expect(row).toHaveCount(0);
  await expect(page.locator('#toast')).toContainText('Удалено: «Задача 3');
  await page.locator('#toast .toast-act').click();
  await expect(row).toHaveCount(1);
  await page.waitForTimeout(600);
  await page.reload();
  await expect(page.locator('#items .item', { hasText: 'Задача 3' })).toHaveCount(1);
  expect(errors).toEqual([]);
});

test('student: four sections, «Задания» first, no coach tools even by address', async ({ page }) => {
  await fakeCloud(page, 'student');
  const errors = await openApp(page);
  await expect(visibleTabs(page)).toHaveText(['Задания', 'Тетрадь', 'Играть', 'Профиль']);
  await expect(page.locator('#sec-tasks')).toBeVisible();
  await expect(page.locator('#tasks-body')).toContainText('Наборы от тренера');
  await expect(page.locator('#sec-add')).toBeHidden();
  for (const h of ['#/add', '#/students', '#/students/s1']) {
    await page.evaluate((x) => { location.hash = x; }, h);
    await expect(page.locator('#sec-tasks')).toBeVisible();
    await expect(page).toHaveURL(/#\/tasks$/);
  }
  await goSection(page, 'profile');
  await expect(page.locator('#pf-tiles .cv-tile')).toHaveCount(2);
  await expect(page.locator('#btn-account')).toBeVisible();
  // the lesson bar would be over any section: it lives outside the sections
  expect(await page.evaluate(() => !document.querySelector('#livebar').closest('.sec'))).toBe(true);
  expect(errors).toEqual([]);
});

test('student on a phone: «Повторить N задач» opens the board; the set has no «×»', async ({ browser }) => {
  const ctx = await browser.newContext(PHONE);
  const page = await ctx.newPage();
  await fakeCloud(page, 'student');
  const errors = await openApp(page);
  await expect(page.locator('#sec-tasks')).toBeVisible();
  // a failed attempt makes the puzzle due: «Пропустить»
  await page.locator('.task-set', { hasText: 'Мат в 1 ход' }).click();
  await expect(page.locator('#sec-tetrad')).toBeVisible();
  await expect(page.locator('#pane-board')).toBeVisible();
  await page.locator('[data-act="skip"]').click();
  await goSection(page, 'tasks');
  const hero = page.locator('#tk-repeat');
  await expect(hero).toContainText('Повторить 1 задачу');
  const hb = await hero.boundingBox();
  expect(hb.height).toBeGreaterThanOrEqual(44);
  await hero.click();
  await expect(page.locator('#sec-tetrad')).toBeVisible();
  await expect(page.locator('#itemtitle')).toHaveText('Задача 1');
  await expect(page.locator('#banner')).toContainText('Белые начинают');
  await expect(page.locator('#items .item')).toHaveCount(1);
  await expect(page.locator('#items [data-delitem]')).toHaveCount(0);
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(375);
  expect(errors).toEqual([]);
  await ctx.close();
});

test('coach, computer: four tabs; a student card by address; the list stays beside it', async ({ page }) => {
  await fakeCloud(page, 'coach');
  const errors = await openApp(page);
  await expect(visibleTabs(page)).toHaveText(['Тетрадь', 'Добавить', 'Играть', 'Ученики', 'Темы', 'Профиль']);
  await page.evaluate(() => { location.hash = '#/students/s2'; });
  await expect(page.locator('#students-body .cv-head h4')).toHaveText('Алия');
  await expect(page.locator('.acc-row[data-sid="s2"]')).toHaveAttribute('aria-current', 'true');
  await expect(page.locator('#students-body .st-listcol')).toBeVisible(); // wide screen: list and card side by side
  await expect(page.locator('.secnav-i[data-sec="students"]')).toHaveAttribute('aria-current', 'page');
  await page.evaluate(() => { location.hash = '#/students/nobody'; }); // an unknown student: the list
  await expect(page).toHaveURL(/#\/students$/);
  await expect(page.locator('#sec-tasks')).toBeHidden();
  await page.evaluate(() => { location.hash = '#/tasks'; }); // not for a coach
  await expect(page.locator('#sec-tetrad')).toBeVisible();
  expect(errors).toEqual([]);
});
