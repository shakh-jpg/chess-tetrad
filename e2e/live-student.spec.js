// Online lesson: what the STUDENT can press. During the lesson the student's screen has no controls
// that change the shared board, the move tree or the library (the coach leads); the coach keeps all
// of them; after leaving the lesson the student gets them back.
// Same setup as live.spec.js: two browser contexts and a test message bus relayed by this test.
// Screenshots go to ../reports/lesson_shots/student-ui-<tag>-*.png (SHOT_TAG=before|after, default after).
import { test, expect } from '@playwright/test';
import { openApp, openItem, tap } from './helpers.js';

const LESSON = '11111111-2222-4333-8444-555555555555';
const TAG = process.env.SHOT_TAG || 'after';
const SHOTS = '../reports/lesson_shots/student-ui-' + TAG + '-';
const sfx = (t) => (t.info().project.name === 'webkit' ? '-webkit' : '');

// every browser context of a test is closed after it (open pages keep polling and slow down
// the next tests, WebKit most of all), also when the test fails
const opened = [];
test.afterEach(async () => { while (opened.length) await opened.pop().close().catch(() => {}); });

function makeRelay() {
  const pages = [];
  const relay = async (from, msg) => {
    if (msg.ch === 'c' && msg.role !== 'c') return; // only the coach may send on the coach's channel
    for (const p of pages) if (p !== from) await p.evaluate((m) => window.__relayDeliver(m), msg).catch(() => {});
  };
  return { pages, relay };
}
async function livePage(browser, R, cfg, ctxOpts) {
  const context = await browser.newContext(ctxOpts || {});
  opened.push(context);
  const page = await context.newPage();
  await context.exposeBinding('__relayPost', (_s, msg) => R.relay(page, msg));
  await page.addInitScript((c) => {
    const subs = [];
    window.__relayDeliver = (m) => subs.slice().forEach((cb) => cb(m));
    window.__tetradLiveTest = Object.assign(c, { bus: { post: (m) => { window.__relayPost(m); }, subscribe: (cb) => { subs.push(cb); return () => subs.splice(subs.indexOf(cb), 1); } } });
  }, cfg);
  R.pages.push(page);
  return { context, page };
}
const COACH = { role: 'coach', profile: { display_name: 'Тренер' }, students: [{ id: 's1', nick: 'Петя', bound_at: 'x' }] };
const STUDENT = { role: 'student', profile: { nick: 'Петя', student_id: 's1' } };

async function join(St) {
  await St.evaluate((id) => { window.__tetradLiveTest.offer = { lesson_id: id, coach_name: 'Тренер' }; return window.__tetradLiveTest.poll(); }, LESSON);
  await St.locator('[data-live="join"]').click();
  await expect.poll(() => St.evaluate(() => window.__app.S.item && window.__app.S.item.id)).toBe('live');
}

// controls that change the board / the tree / the library (single elements)
const EDIT_ONE = ['[data-act="promote"]', '#movetools [data-act="delmove"]', '#nagrow', '#cmtext', '#btn-draw', '[data-act="cleardraw"]'];
// library buttons (rendered per book / item)
const EDIT_LIB = ['#books [data-delbook]', '#items [data-edit]', '#items [data-delitem]'];

async function noEditing(St) {
  for (const s of EDIT_ONE) await expect.soft(St.locator(s), s).toBeHidden();
  for (const s of EDIT_LIB) await expect.soft(St.locator(s), s).toHaveCount(0);
  await expect.soft(St.locator('#btn-newgame'), '#btn-newgame').toBeHidden();
  await expect.soft(St.locator('.lib-head [data-act="newgame"]')).toBeHidden();
}
async function editingThere(P, label) {
  // the library of the sample book: books with «×», items with ✎ and «×»
  for (const s of EDIT_LIB) expect.soft(await P.locator(s).count(), label + ' ' + s).toBeGreaterThan(0);
  await expect.soft(P.locator('#btn-draw')).toBeVisible();
  await expect.soft(P.locator('[data-act="cleardraw"]')).toBeVisible();
  await expect.soft(P.locator('#engine-toggle')).toBeVisible();
  await expect.soft(P.locator('#btn-newgame')).toBeVisible();
  // a move is selected: comment and NAG editing, «Сделать основным», «Удалить ход»
  await expect.soft(P.locator('#nagrow')).toBeVisible();
  await expect.soft(P.locator('#cmtext')).toBeEditable();
  await expect.soft(P.locator('[data-act="promote"]')).toBeVisible();
  await expect.soft(P.locator('#movetools [data-act="delmove"]')).toBeVisible();
}

test('lesson: the student has no editing controls, the coach has them all, they come back after leaving', async ({ browser }) => {
  test.setTimeout(180000);
  const R = makeRelay();
  const C = (await livePage(browser, R, COACH)).page;
  const St = (await livePage(browser, R, STUDENT)).page;
  const cErr = await openApp(C), sErr = await openApp(St);
  await openItem(C, 'Легаль');
  await tap(C, '#btn-live');
  await C.locator('#lv-go').click();
  await expect(C.locator('#sec-tetrad')).toBeVisible();
  await join(St);
  await expect(C.locator('#livebar')).toContainText('В уроке: Петя');
  await C.locator('[data-live="hide"]').click(); // «Решение: показано»
  await expect(St.locator('#livebar')).not.toContainText('Решение скрыто');

  // the coach marks 2...e5 with «?!» and a comment; the student sees both as plain text
  await C.locator('[data-nav="first"]').click();
  await C.locator('[data-nav="next"]').click();
  await C.locator('[data-nav="next"]').click();
  await expect(St.locator('#moves .mv.cur')).toHaveText(/e5/);
  await C.locator('[data-nag="?!"]').click();
  await C.locator('#cmtext').fill('Смотри на поле f7');
  await expect(St.locator('#moves .cm')).toContainText('Смотри на поле f7');
  await expect(St.locator('#moves .mv.cur .nag')).toHaveText('?!');
  await expect.soft(St.locator('#cmread')).toContainText('Смотри на поле f7');

  await St.screenshot({ path: SHOTS + 'student' + sfx(test) + '.png' });
  await C.screenshot({ path: SHOTS + 'coach' + sfx(test) + '.png' });

  // the student: nothing that changes the board, the tree or the library
  await noEditing(St);
  await expect.soft(St.locator('#engine-toggle'), 'engine: forbidden by the coach').toBeHidden();
  await expect.soft(St.locator('#engine')).toContainText('Тренер выключил движок');
  await expect.soft(St.locator('#due-strip [data-act="repeat"]')).toHaveCount(0);
  await expect.soft(St.locator('#lib-lesson')).toBeVisible();
  // personal view and copying stay
  await expect(St.locator('[data-act="flip"]')).toBeVisible();
  await expect(St.locator('[data-act="copyfen"]')).toBeVisible();
  await expect(St.locator('#notation')).toBeVisible();

  // the hidden controls do nothing even when clicked from a script (disabled or not in the page)
  const before = await St.evaluate(() => ({ text: window.__app.S.item.text, nag: window.__app.S.cur.nag, comment: window.__app.S.cur.comment, books: window.__app.S.books.length }));
  await St.evaluate(() => {
    ['[data-act="promote"]', '#movetools [data-act="delmove"]', '[data-nag="!!"]', '#btn-draw', '[data-act="cleardraw"]'].forEach((s) => { const el = document.querySelector(s); if (el) el.click(); });
    const ta = document.querySelector('#cmtext');
    if (ta) { ta.value = 'чужой текст'; ta.dispatchEvent(new Event('input', { bubbles: true })); }
  });
  await St.waitForTimeout(600);
  const after = await St.evaluate(() => ({ text: window.__app.S.item.text, nag: window.__app.S.cur.nag, comment: window.__app.S.cur.comment, books: window.__app.S.books.length, drawMode: !!window.__app.S.drawMode }));
  expect(after).toEqual({ ...before, drawMode: false });
  await expect(C.locator('#moves')).not.toContainText('чужой текст');

  // the right mouse button still explains who draws (and draws nothing)
  const box = await St.locator('#board svg').boundingBox();
  await St.mouse.click(box.x + box.width / 2, box.y + box.height / 2, { button: 'right' });
  await expect(St.locator('#toast')).toContainText('рисует только тренер');

  // the coach keeps everything
  await editingThere(C, 'coach');

  // the engine: «Включить» appears only when the coach allows it
  await C.locator('[data-live="eng"]').click();
  await expect(St.locator('#engine-toggle')).toBeVisible();
  await St.locator('#engine-toggle').click();
  expect(await St.evaluate(() => window.__app.S.engineOn)).toBe(true);
  await expect(St.locator('#engine [data-addpv]')).toHaveCount(0); // engine lines are not added to the coach's game
  await C.locator('[data-live="eng"]').click();
  await expect(St.locator('#engine-toggle')).toBeHidden();
  expect(await St.evaluate(() => window.__app.S.engineOn)).toBe(false);

  // «+ Новая партия» by address during the lesson: an explanation, the lesson goes on
  await St.evaluate(() => { location.hash = '#/new'; });
  await expect(St.locator('#newgame-body')).toContainText('Идёт урок');
  await St.locator('#newgame-body [data-act="tolesson"]').click();
  await expect(St.locator('#sec-tetrad')).toBeVisible();
  expect(await St.evaluate(() => window.__app.S.item.id)).toBe('live');

  // the student leaves: everything comes back (on the saved copy of the lesson)
  await St.locator('[data-live="leave"]').click();
  await expect(St.locator('[data-live="join"]')).toBeVisible(); // the lesson goes on: «Присоединиться» again
  await expect(St.locator('[data-live="leave"]')).toHaveCount(0);
  await St.locator('#moves .mv').first().click();
  await editingThere(St, 'student after the lesson');
  await expect(St.locator('#lib-lesson')).toBeHidden();
  await St.screenshot({ path: SHOTS + 'student-left' + sfx(test) + '.png' });

  expect(cErr).toEqual([]); expect(sErr).toEqual([]);
});

test('lesson on a phone 375x812: the student\'s Доска / Ходы / Библиотека have no editing controls', async ({ browser }) => {
  test.setTimeout(180000);
  const R = makeRelay();
  const phone = { viewport: { width: 375, height: 812 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true };
  const C = (await livePage(browser, R, COACH)).page;
  const St = (await livePage(browser, R, STUDENT, phone)).page;
  const cErr = await openApp(C), sErr = await openApp(St);
  await openItem(C, 'Легаль');
  await tap(C, '#btn-live');
  await C.locator('#lv-go').click();
  await join(St);
  await C.locator('[data-live="hide"]').click();
  await C.locator('[data-nav="first"]').click();
  await C.locator('[data-nav="next"]').click();
  await C.locator('#cmtext').fill('Белые развивают фигуры');
  await expect(St.locator('#moves .cm')).toContainText('Белые развивают фигуры');

  for (const pane of ['board', 'notes', 'lib']) {
    await St.locator('.tab[data-pane="' + pane + '"]').click();
    await expect(St.locator('#layout')).toHaveAttribute('data-pane', pane);
    await St.screenshot({ path: SHOTS + 'phone-' + pane + sfx(test) + '.png' });
    await noEditing(St);
    expect(await St.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(375);
  }
  await St.locator('.tab[data-pane="notes"]').click();
  await expect.soft(St.locator('#cmread')).toContainText('Белые развивают фигуры');
  await expect.soft(St.locator('#engine-toggle')).toBeHidden();
  await expect(St.locator('[data-act="copyfen"]')).toBeVisible();
  await St.locator('.tab[data-pane="board"]').click();
  await expect(St.locator('[data-act="flip"]')).toBeVisible();

  // after leaving: the phone's library has «+ Новая партия», ✎ and «×» again
  await St.locator('[data-live="leave"]').click();
  await expect(St.locator('[data-live="join"]')).toBeVisible();
  await St.locator('.tab[data-pane="lib"]').click();
  await expect(St.locator('.lib-head [data-act="newgame"]')).toBeVisible();
  expect(await St.locator('#items [data-edit]').count()).toBeGreaterThan(0);
  expect(await St.locator('#items [data-delitem]').count()).toBeGreaterThan(0);
  expect(cErr).toEqual([]); expect(sErr).toEqual([]);
});
