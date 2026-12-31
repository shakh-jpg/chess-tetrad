// The first day of a coach and a student (QA round AG-6): the board after a book is loaded, a record
// that stays open while another book is chosen, «Аккаунт» on a phone. Fake cloud (helpers.js).
import { test, expect } from '@playwright/test';
import { openApp, goSection, tap, move, fakeCloud } from './helpers.js';

const PHONE = { width: 390, height: 844 }, LAPTOP = { width: 1440, height: 900 };
const FEN = '6k1/5ppp/8/8/8/8/5PPP/3R2K1 w - - 0 1';
const PGN = ['Первая', 'Вторая'].map((t) => `[Event "${t}"]\n[White "${t}"]\n[Black "?"]\n[SetUp "1"]\n[FEN "${FEN}"]\n[Result "*"]\n\n1. Rd8# *\n`).join('\n');
const open = (page) => page.evaluate(() => { const S = window.__app.S, i = S.item; return { book: S.book.name, at: S.book.items.indexOf(i) }; });
const load = async (page) => {
  await tap(page, '#btn-import');
  await page.locator('#imp-file').setInputFiles({ name: 'Занятие 1.pgn', mimeType: 'text/plain', buffer: Buffer.from(PGN) });
  await page.locator('#rv-add').click();
  await expect(page.locator('.modal')).toHaveCount(0);
};

for (const [name, size] of [['phone', PHONE], ['laptop', LAPTOP]]) {
  test(`a loaded book: its first record is on the board, the list stays in view (${name})`, async ({ page }) => {
    await page.setViewportSize(size);
    const errors = await openApp(page);
    await load(page);
    expect(await open(page)).toEqual({ book: 'Занятие 1', at: 0 });
    await expect(page.locator('#items')).toBeVisible();
    await expect(page.locator('#itemsub')).toContainText('Занятие 1');
    await expect(page.locator('#itemtitle')).not.toContainText('Бессмертная');
    expect(errors).toEqual([]);
  });
}

test('a book loaded during the lesson does not change the board of the lesson', async ({ page }) => {
  await fakeCloud(page, 'coach');
  await page.addInitScript(() => { window.__tetradLiveTest = { role: 'coach', profile: { display_name: 'Тренер' }, students: [{ id: 's1', nick: 'Тимур', bound_at: '2026-11-18T10:00:00Z' }], bus: { post: () => {}, subscribe: () => () => {} } }; });
  const errors = await openApp(page);
  const title = await page.locator('#itemtitle').textContent();
  await tap(page, '#btn-live');
  await page.locator('.modal [data-s]').first().check();
  await page.locator('#lv-go').click();
  await expect(page.locator('#livebar')).toBeVisible();
  await load(page);
  await expect(page.locator('#itemtitle')).toHaveText(title);
  await expect(page.locator('#itemsub')).not.toContainText('Занятие 1');
  expect(errors).toEqual([]);
});

test('another book chosen in the list: the open record keeps its name, its moves are saved in its own book', async ({ page }) => {
  await page.setViewportSize(LAPTOP);
  const errors = await openApp(page);
  await load(page);
  const id = await page.evaluate(() => window.__app.S.book.id);
  await page.locator('#banner [data-act="analyse"]').click();
  await page.locator('#books [data-book]').first().click(); // «Пример»
  await expect(page.locator('#itemsub')).toContainText('Занятие 1');
  await move(page, 'd1', 'd7');
  await expect(page.locator('#moves')).toContainText('d7');
  // written to the device in the record's own book: seen after the app is opened again
  await expect.poll(() => page.evaluate((b) => new Promise((ok) => {
    indexedDB.databases().then((dbs) => Promise.all(dbs.map((d) => new Promise((done) => {
      const r = indexedDB.open(d.name);
      r.onsuccess = () => {
        const db = r.result, names = [...db.objectStoreNames]; let left = names.length; const out = [];
        if (!left) { db.close(); done(out); }
        names.forEach((n) => { const q = db.transaction(n).objectStore(n).getAll(); q.onsuccess = () => { out.push(...q.result); if (!--left) { db.close(); done(out); } }; });
      };
    })))).then((all) => { const k = all.flat().find((x) => x && x.id === b); ok(k ? k.items[0].text : ''); });
  }), id)).toContain('Rd7');
  expect(errors).toEqual([]);
});

test('a coach\'s set stays locked and its result goes to the coach while another book is chosen', async ({ page }) => {
  await page.setViewportSize(LAPTOP);
  await fakeCloud(page, 'student');
  const errors = await openApp(page);
  await goSection(page, 'tasks');
  await page.locator('.task-set').first().click();
  const ban = page.locator('#banner');
  await expect(ban.locator('[data-act="skip"]')).toBeVisible();
  await page.locator('#books [data-book]', { hasText: 'Пример' }).first().click();
  await expect(ban.locator('[data-act="skip"]')).toBeVisible();
  await expect(ban.locator('[data-act="solution"]')).toHaveCount(0);
  await expect(ban.locator('[data-act="analyse"]')).toHaveCount(0);
  await tap(page, '#btn-data');
  await expect(page.locator('#dt-pgn-cur')).toBeDisabled();
  await page.locator('.modal .modal-x').click();
  await goSection(page, 'tetrad');
  await move(page, 'd1', 'd8');
  await expect(ban).toContainText('Задача решена');
  await expect.poll(() => page.evaluate(() => window.__cloudLog.some((x) => x[0] === 'attempts'))).toBe(true);
  expect(errors).toEqual([]);
});

test('an invited coach on a phone: «Я тренер» first, the e-mail field without scrolling; without an invitation «Я ученик» first', async ({ page }) => {
  await page.setViewportSize(PHONE);
  await fakeCloud(page, 'none', { signedOut: true });
  await page.addInitScript(() => { window.__tetradCloudTest.api.session = async () => null; });
  const errors = await openApp(page, './#coach-invite=AbCdEfGhIjKlMnOpQrStUvWxYz012345');
  await expect(page.locator('#acc-invited')).toBeVisible();
  await expect(page.locator('.acc-grid h4')).toHaveText(['Я тренер', 'Я ученик']);
  await expect(page.locator('#acc-email')).toBeInViewport({ ratio: 1 });
  await page.locator('#acc-tab-pass').click();
  await expect(page.locator('#acc-login')).toBeVisible();
  expect(errors).toEqual([]);
});

test('a student after the code: login and password, the message clear of the buttons, «Открыть «Задания»»', async ({ page }) => {
  await page.setViewportSize(PHONE);
  await fakeCloud(page, 'student', { signedOut: true });
  await page.addInitScript(() => {
    const a = window.__tetradCloudTest.api, who = a.whoami; let joined = false;
    a.whoami = async () => (joined ? who() : { role: 'none' });
    a.session = async () => (joined ? { user: { id: 'u', is_anonymous: true } } : null);
    a.studentJoin = async () => { joined = true; return { ok: true, nick: 'Тимур' }; };
    a.setStudentLogin = async (login) => ({ ok: true, login });
  });
  const errors = await openApp(page);
  await tap(page, '#btn-account');
  await expect(page.locator('.acc-grid h4')).toHaveText(['Я ученик', 'Я тренер']);
  await page.locator('#acc-code').fill('ABCD-EFGH-JKMN');
  await page.locator('#acc-join').click();
  await page.locator('#acc-new-login').fill('timur2017');
  const toast = page.locator('#toast');
  await expect(toast).toHaveClass(/show/);
  await expect.poll(() => page.evaluate(() => { // after the message slid in
    const t = document.querySelector('#toast').getBoundingClientRect();
    return [...document.querySelectorAll('.modal button')].filter((b) => { const r = b.getBoundingClientRect(); return r.width && r.left < t.right && r.right > t.left && r.top < t.bottom && r.bottom > t.top; }).length;
  })).toBe(0);
  await page.locator('#acc-new-pass').fill('chess1234');
  await page.locator('#acc-new-pass2').fill('chess1234');
  await page.locator('#acc-save-login').click();
  await page.locator('.modal a', { hasText: 'Открыть «Задания»' }).click();
  await expect(page.locator('.modal')).toHaveCount(0);
  await expect(page.locator('#sec-tasks .task-set')).toHaveCount(1);
  expect(errors).toEqual([]);
});
