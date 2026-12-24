// «Темы» (prototype): the coach's curriculum by levels. Coach only, stored on this device.
// The coach's role comes from the lesson's test hook (window.__tetradLiveTest with a dummy bus),
// as in live.spec.js; the assignment test uses the fake cloud (helpers.js).
import { test, expect } from '@playwright/test';
import fs from 'node:fs';
import path from 'node:path';
import { openApp, fakeCloud } from './helpers.js';

const PHONE = { viewport: { width: 375, height: 812 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true };
const SHOTS = process.env.TOPICS_SHOTS || '';

async function asRole(page, role) {
  await page.addInitScript((r) => { window.__tetradLiveTest = { role: r, profile: r === 'coach' ? { display_name: 'Тренер' } : { nick: 'Петя' }, bus: { post: () => {}, subscribe: () => () => {} } }; }, role);
}
// a coach's book with sections (the «sets» of the notebook)
async function addBook(page) {
  await page.evaluate(() => {
    const S = window.__app.S, F = '6k1/5ppp/8/8/8/8/5PPP/3R2K1 w - - 0 1';
    const items = [1, 2, 3].map((i) => ({ id: 'v' + i, type: 'puzzle', title: 'Вилка конём ' + i, startFen: F, text: '1. Rd8# 1-0', plies: 1, result: '1-0', section: 'Двойной удар' }))
      .concat([{ id: 'w1', type: 'puzzle', title: 'Связка 1', startFen: F, text: '1. Rd8# 1-0', plies: 1, result: '1-0', section: 'Связка' }]);
    const b = { id: 'bk-tactics', name: 'Тактика для начинающих', created: Date.now(), items };
    S.books.push(b);
    window.__app.loadItem(S.book, S.book.items[0]);
  });
}
const goTopics = async (page) => { await page.locator('.secnav-i[data-sec="topics"]').click(); await expect(page.locator('#sec-topics .tp')).toBeVisible(); };
const row = (page, title) => page.locator('#topics-body .tp-row', { has: page.locator('.tp-t', { hasText: title }) });

test('«Темы» is not in the production build: ?as=coach does nothing; students and devices without an account do not see it', async ({ browser }) => {
  // the dev-only switch is removed from dist/ by the build (import.meta.env.DEV is false)
  const dir = path.resolve('dist/assets');
  const js = fs.readdirSync(dir).filter((f) => f.endsWith('.js')).map((f) => fs.readFileSync(path.join(dir, f), 'utf8')).join('\n');
  expect(js).not.toContain('as=coach');
  expect(js).not.toContain('Тренер (прототип)');

  const ctx = await browser.newContext();
  const page = await ctx.newPage();
  const errors = await openApp(page, './?as=coach');
  await expect(page.locator('.secnav-i[data-sec="topics"]')).toBeHidden();
  await expect(page.locator('#role-chip')).toBeHidden();
  await page.evaluate(() => { location.hash = '#/topics'; });
  await expect(page.locator('#sec-tetrad')).toBeVisible(); // not allowed: back to «Тетрадь»
  expect(errors).toEqual([]);
  await ctx.close();

  const sctx = await browser.newContext();
  const sp = await sctx.newPage();
  await asRole(sp, 'student');
  await openApp(sp, './#/topics');
  await expect(sp.locator('#sec-topics')).toBeHidden();
  await sp.evaluate(() => { location.hash = '#/topics'; });
  await expect(sp.locator('#sec-tetrad, #sec-tasks').first()).toBeAttached();
  await expect(sp.locator('#sec-topics')).toBeHidden();
  expect(await sp.evaluate(() => location.hash)).not.toBe('#/topics');
  await expect(sp.locator('.secnav-i[data-sec="topics"]')).toBeHidden();
  await sctx.close();
});

test('coach: levels, a topic with linked puzzles, a set and a book; edit, reorder, delete with undo, template back; kept after reload', async ({ page }) => {
  await asRole(page, 'coach');
  const errors = await openApp(page);
  await expect(page.locator('.secnav-i:visible')).toHaveText(['Тетрадь', 'Добавить', 'Играть', 'Ученики', 'Темы', 'Профиль']);
  await addBook(page);
  await goTopics(page);

  // the template: 4 levels, sections, topics with a one-line note
  await expect(page.locator('.tp-levels .btn')).toHaveCount(4);
  await expect(page.locator('.tp-levels .btn.on')).toContainText('Новичок');
  await expect(page.locator('.tp-sec h3').first()).toContainText('Тактика');
  await page.locator('.tp-levels [data-level="cms"]').click();
  await expect(row(page, 'Крепость')).toBeVisible();
  await page.locator('.tp-levels [data-level="novice"]').click();

  // a topic: link two puzzles from the notebook (search + tick), a set (book section) and a book
  await row(page, 'Двойной удар (вилка)').locator('.tp-open').click();
  await expect(page.locator('.tp-card .tp-title')).toHaveText('Двойной удар (вилка)');
  await expect(page.locator('.tp-card [data-tp="assign"]')).toBeDisabled();
  await page.locator('.tp-card [data-tp="pickitems"]').click();
  await page.locator('#tp-q').fill('мат в один');
  await expect(page.locator('#tp-pick .pv-row')).toHaveCount(2);
  await page.locator('#tp-pick input[type="checkbox"]').first().check();
  await page.locator('#tp-pick input[type="checkbox"]').nth(1).check();
  await page.locator('#tp-addsel').click();
  await expect(page.locator('.tp-card .tp-link')).toHaveCount(2);
  await page.locator('.tp-card [data-tp="picksets"]').click();
  await page.locator('.modal label', { hasText: 'Двойной удар' }).locator('input').check();
  await page.locator('#tp-addsets').click();
  await expect(page.locator('.tp-card .tp-link', { hasText: 'Двойной удар' })).toContainText('3 записи');
  await page.locator('.tp-card [data-tp="pickbooks"]').click();
  await page.locator('.modal label', { hasText: 'Тактика для начинающих' }).locator('input').check();
  await page.locator('#tp-addbooks').click();
  await expect(page.locator('.tp-card .tp-link')).toHaveCount(4);
  await expect(row(page, 'Двойной удар (вилка)').locator('.tp-badge')).toHaveText('4');
  await expect(page.locator('.tp-card [data-tp="assign"]')).toBeEnabled();
  // links are references: no copies were made in the library
  expect(await page.evaluate(() => window.__app.S.books.map((b) => b.items.length))).toEqual([5, 4]);
  // without the cloud «Назначить ученику» explains what is needed
  await page.locator('.tp-card [data-tp="assign"]').click();
  await expect(page.locator('#toast')).toContainText('после входа тренера в облако');
  if (SHOTS) await page.screenshot({ path: SHOTS + '/desktop-topic.png' });

  // a linked puzzle opens on the board
  await page.locator('.tp-card [data-tp="openitem"]').first().click();
  await expect(page.locator('#sec-tetrad')).toBeVisible();
  await expect(page.locator('#itemtitle')).toContainText('Задача 1');
  await goTopics(page);
  await expect(page.locator('.tp-card .tp-title')).toHaveText('Двойной удар (вилка)'); // the topic stays open

  // edit the list: add, rename, move up, delete (confirmation, then «Вернуть»)
  await page.locator('[data-tp="edit"]').click();
  await page.locator('.tp-sec[data-sec="tactics"] [data-tp="add"]').click();
  await page.locator('#tp-title').fill('Мат двумя слонами');
  await page.locator('#tp-note').fill('Проба');
  await page.locator('#tp-save').click();
  await expect(row(page, 'Мат двумя слонами')).toBeVisible();
  const titles = () => page.locator('.tp-sec[data-sec="tactics"] .tp-t').allInnerTexts();
  const last = (await titles()).length;
  await row(page, 'Мат двумя слонами').locator('[data-tp="up"]').click();
  expect((await titles())[last - 2]).toContain('Мат двумя слонами');
  await row(page, 'Мат двумя слонами').locator('[data-tp="rename"]').click();
  await page.locator('#tp-title').fill('Мат двумя слонами в угол');
  await page.locator('#tp-save').click();
  await expect(row(page, 'Мат двумя слонами в угол')).toBeVisible();
  await row(page, 'Мат двумя слонами в угол').locator('[data-tp="del"]').click();
  await expect(page.locator('.modal')).toContainText('Удалить тему?');
  await page.locator('.modal [data-close]').last().click(); // «Отмена»
  await expect(row(page, 'Мат двумя слонами в угол')).toBeVisible();
  await row(page, 'Мат двумя слонами в угол').locator('[data-tp="del"]').click();
  await page.locator('#tp-yes').click();
  await expect(row(page, 'Мат двумя слонами в угол')).toHaveCount(0);
  await page.locator('#toast .toast-act').click(); // «Вернуть»
  await expect(row(page, 'Мат двумя слонами в угол')).toBeVisible();
  if (SHOTS) await page.screenshot({ path: SHOTS + '/desktop-edit.png' });

  // kept on this device (IndexedDB) after a reload
  await page.reload();
  await expect(page.locator('#items .item').first()).toBeAttached();
  await goTopics(page);
  await expect(row(page, 'Мат двумя слонами в угол')).toBeVisible();
  await expect(row(page, 'Двойной удар (вилка)').locator('.tp-badge')).toHaveText('4'); // the test book was not saved: its two links show as deleted
  await row(page, 'Двойной удар (вилка)').locator('.tp-open').click();
  await expect(page.locator('.tp-card .tp-link.gone')).toHaveCount(2);

  // «Вернуть шаблон»: own topic gone, links of template topics kept
  await page.locator('[data-tp="edit"]').click();
  await page.locator('[data-tp="reset"]').click();
  await page.locator('#tp-yes').click();
  await expect(row(page, 'Мат двумя слонами в угол')).toHaveCount(0);
  await expect(row(page, 'Двойной удар (вилка)').locator('.tp-badge')).toHaveText('4');
  expect(errors).toEqual([]);
});

test('phone 375: six tabs fit; the list, one topic in its place, back to the list', async ({ browser }) => {
  const ctx = await browser.newContext(PHONE);
  const page = await ctx.newPage();
  await asRole(page, 'coach');
  const errors = await openApp(page);
  const tabs = page.locator('.secnav-i:visible');
  await expect(tabs).toHaveCount(6);
  for (let i = 0; i < 6; i++) {
    const b = await tabs.nth(i).boundingBox();
    expect(b.width).toBeGreaterThanOrEqual(56);       // a finger-sized target
    expect(b.x + b.width).toBeLessThanOrEqual(375.5);
    // the label is not cut
    expect(await tabs.nth(i).locator('span').evaluate((s) => s.scrollWidth <= s.clientWidth + 1)).toBe(true);
  }
  await goTopics(page);
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(375);
  if (SHOTS) await page.screenshot({ path: SHOTS + '/phone-list.png' });
  await expect(page.locator('.tp-detail')).toBeHidden();
  await row(page, 'Мат ферзём').locator('.tp-open').click();
  await expect(page.locator('.tp-list')).toBeHidden();
  await expect(page.locator('.tp-card .tp-title')).toHaveText('Мат ферзём');
  await page.locator('.tp-card [data-tp="pickitems"]').click();
  await page.locator('#tp-pick input[type="checkbox"]').first().check();
  await page.locator('#tp-addsel').click();
  await expect(page.locator('.tp-card .tp-link')).toHaveCount(1);
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(375);
  if (SHOTS) await page.screenshot({ path: SHOTS + '/phone-topic.png' });
  await page.locator('.tp-card [data-tp="back"]').click();
  await expect(page.locator('.tp-list')).toBeVisible();
  await page.locator('[data-tp="edit"]').click();
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(375);
  if (SHOTS) await page.screenshot({ path: SHOTS + '/phone-edit.png' });
  expect(errors).toEqual([]);
  await ctx.close();
});

test('coach with the cloud: «Назначить ученику» from a topic uses the usual set assignment (title = topic, source = book)', async ({ page }) => {
  await fakeCloud(page, 'coach');
  const errors = await openApp(page);
  await page.evaluate(() => {
    const a = window.__tetradCloudTest.api, log = window.__cloudLog, orig = a.assignSet;
    a.assignSet = async (coachId, set, sids, plan) => {
      log.push(['assign', set.title, set.source, set.rows.length, set.rows.map((r) => r.kind), sids, set.topic]);
      return orig(coachId, set, sids, plan);
    };
  });
  await expect(page.locator('.secnav-i[data-sec="topics"]')).toBeVisible();
  await goTopics(page);
  await row(page, 'Мат на последней горизонтали').locator('.tp-open').click();
  await page.locator('.tp-card [data-tp="pickitems"]').click();
  await page.locator('#tp-q').fill('мат в один');
  await page.locator('#tp-pick input[type="checkbox"]').first().check();
  await page.locator('#tp-pick input[type="checkbox"]').nth(1).check();
  await page.locator('#tp-addsel').click();
  await page.locator('.tp-card [data-tp="assign"]').click();
  const dlg = page.locator('.modal', { has: page.locator('#tp-assign') });
  await expect(dlg.locator('#as-title')).toHaveValue('Мат на последней горизонтали');
  await expect(dlg.locator('.acc-pick .pv-row')).toHaveCount(2);
  await dlg.locator('#as-all').click();
  await dlg.locator('input[data-s="s1"]').check();
  await dlg.locator('#as-go').click();
  await expect(page.locator('#toast')).toContainText('Назначено: 2 записи');
  await expect(dlg).toHaveCount(0);
  const log = await page.evaluate(() => window.__cloudLog.filter((x) => x[0] === 'assign'));
  expect(log).toEqual([['assign', 'Мат на последней горизонтали', 'Пример (можно удалить)', 2, ['puzzle', 'puzzle'], ['s1'], 'Мат на последней горизонтали']]);
  // Repeating the same assignment from «Темы» for the same student does not create a second set (SCRUM-38)
  await page.locator('.tp-card [data-tp="assign"]').click();
  await dlg.locator('#as-all').click();
  await dlg.locator('input[data-s="s1"]').check();
  await dlg.locator('#as-go').click();
  await expect(page.locator('#toast')).toContainText('Этот набор уже есть у всех отмеченных');
  await expect(dlg).toHaveCount(0);
  const overview = await page.evaluate(() => window.__tetradCloudTest.api.coachOverview());
  expect(overview.sets.filter((s) => s.title === 'Мат на последней горизонтали')).toHaveLength(1);
  expect(errors).toEqual([]);
});
