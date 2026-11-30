// Four updates end to end: premove in «Играть» (and none in puzzle solving), the takeback request
// (coach answers in the lesson; nobody to ask: the engine agrees within the limit), the position
// preview while choosing tasks to assign. (The book page panel is in scan.spec.js.) Data are invented.
import { test, expect } from '@playwright/test';
import { openApp, goSection, fakeCloud, openItem, tap, move, clickSquare } from './helpers.js';
import { playMove, playSquare } from './play-helpers.js';

const LESSON = '11111111-2222-4333-8444-555555555555';
const SHOTS = process.env.SHOTS || '';
const shot = (page, name) => (SHOTS ? page.screenshot({ path: SHOTS + '/' + name }) : Promise.resolve());

async function startEngineGame(page, o) {
  await page.addInitScript((t) => { window.__tetradPlayTest = t; }, o.test);
  const errors = await openApp(page);
  await goSection(page, 'play');
  await page.locator('[data-level="3"]').click();
  await page.locator('#pl-tc').selectOption('none');
  if (o.tb) await page.locator('#pl-tb').selectOption(o.tb);
  await page.locator('#pl-engine-go').click();
  await expect(page.locator('#gm-wrap svg')).toBeVisible();
  return errors;
}

test('premove: made while the engine thinks, played when its turn ends; illegal one is dropped; a click takes it back', async ({ page }) => {
  const errors = await startEngineGame(page, { test: { botMoves: ['e7e5', 'b8c6', 'g8f6'], botDelay: 1200 } });
  await playMove(page, 'e2', 'e4');
  await expect(page.locator('#gm-status')).toContainText('Движок думает');
  // premove g1-f3 (the knight cannot move now: it is the engine's turn)
  await playMove(page, 'g1', 'f3');
  await expect(page.locator('#gm-wrap .hl-pre')).toHaveCount(2);
  await expect(page.locator('#gm-status')).toContainText('Премув g1–f3');
  await shot(page, 'premove-set.png');
  // the engine answers, the premove is played by itself, then the engine thinks again
  await expect(page.locator('#gm-moves .gm-mv')).toHaveText(['e4', 'e5', '♘f3']);
  await expect(page.locator('#gm-wrap .hl-pre')).toHaveCount(0);

  // a premove taken back by a click on the board: nothing is played
  await playMove(page, 'd2', 'd4');
  await expect(page.locator('#gm-wrap .hl-pre')).toHaveCount(2);
  const a = await playSquare(page, 'a3');
  await page.mouse.click(a.x, a.y);
  await expect(page.locator('#gm-wrap .hl-pre')).toHaveCount(0);
  await expect(page.locator('#gm-moves .gm-mv')).toHaveText(['e4', 'e5', '♘f3', '♘c6']);
  await expect(page.locator('#gm-status')).toContainText('Ваш ход');

  // right click takes it back too
  await playMove(page, 'f1', 'c4'); // a real move: the engine is thinking again
  await playMove(page, 'd2', 'd3'); // a premove
  await expect(page.locator('#gm-wrap .hl-pre')).toHaveCount(2);
  const b = await playSquare(page, 'h5');
  await page.mouse.click(b.x, b.y, { button: 'right' });
  await expect(page.locator('#gm-wrap .hl-pre')).toHaveCount(0);
  expect(errors).toEqual([]);
});

test('premove: a premove that is illegal when the turn comes is dropped', async ({ page }) => {
  const errors = await startEngineGame(page, { test: { botMoves: ['e7e5'], botDelay: 1000 } });
  await playMove(page, 'e2', 'e4');
  await playMove(page, 'e4', 'e5'); // a pawn push, but the engine is going to play ...e5
  await expect(page.locator('#gm-wrap .hl-pre')).toHaveCount(2);
  await expect(page.locator('#gm-moves .gm-mv')).toHaveText(['e4', 'e5']);
  await expect(page.locator('#gm-wrap .hl-pre')).toHaveCount(0);
  await expect(page.locator('#gm-status')).toContainText('Ваш ход');
  expect(errors).toEqual([]);
});

test('puzzle solving has no premove: while the reply is on its way the board does not react', async ({ page }) => {
  const errors = await openApp(page);
  await page.evaluate(() => {
    const A = window.__app, it = { id: 'pz1', type: 'puzzle', title: 'Задача с ответом', startFen: 'k7/8/2K5/8/8/8/8/7R w - - 0 1', text: '1. Rh7 Kb8 2. Rh8+ Ka7', plies: 4, result: '', err: null, warn: 0 };
    const book = A.S.books[0]; book.items.push(it); A.loadItem(book, it);
  });
  await expect(page.locator('#banner')).toContainText('Белые начинают');
  await move(page, 'h1', 'h7');
  await expect(page.locator('#banner')).toContainText('Верно');
  // the reply (650 ms) is on its way: a click on the own piece selects nothing, nothing is highlighted as a premove
  await clickSquare(page, 'h7');
  await clickSquare(page, 'h8');
  expect(await page.evaluate(() => ({ sel: window.__app.S.sel, pre: window.__app.S.pre || null }))).toEqual({ sel: null, pre: null });
  await expect(page.locator('#board .hl-pre, #board .hl-sel')).toHaveCount(0);
  await page.waitForTimeout(900);
  // the reply was made, and the clicks before it did not become a move
  expect(await page.evaluate(() => window.__app.S.cur.san)).toBe('Kb8');
  expect(errors).toEqual([]);
});

test('takeback without an account (plays for himself): no request, only the limit of the game', async ({ page }) => {
  const errors = await startEngineGame(page, { test: { botMoves: ['e7e5', 'b8c6', 'g8f6'] }, tb: '1' });
  const btn = page.locator('#gm-takeback');
  await expect(btn).toBeVisible();
  await expect(btn).toBeDisabled(); // nothing to take back yet
  await expect(btn).toContainText('Вернуть ход');
  await expect(btn).toContainText('осталось 1');
  await playMove(page, 'e2', 'e4');
  await expect(page.locator('#gm-moves .gm-mv')).toHaveText(['e4', 'e5']);
  await expect(btn).toBeEnabled();
  await shot(page, 'takeback-button.png');
  await btn.click();
  await expect(page.locator('#gm-moves .gm-mv')).toHaveCount(0); // the move and the engine's answer are gone
  await expect(page.locator('#gm-status')).toContainText('Ваш ход');
  await expect(btn).toBeDisabled(); // the limit (1) is used
  await expect(btn).toContainText('осталось 0');
  await page.locator('#gm-takeback').scrollIntoViewIfNeeded();
  await playMove(page, 'd2', 'd4');
  await expect(page.locator('#gm-moves .gm-mv')).toHaveText(['d4', '♘c6']); // the script goes on (its first move was used)
  expect(errors).toEqual([]);
});

// ---- the lesson: the student asks, the coach answers ----
function makeRelay() {
  const pages = [];
  const relay = async (from, msg) => {
    if (msg.ch === 'c' && msg.role !== 'c') return;
    for (const p of pages) if (p !== from) await p.evaluate((m) => window.__relayDeliver(m), msg).catch(() => {});
  };
  return { pages, relay };
}
const opened = [];
test.afterEach(async () => { while (opened.length) await opened.pop().close().catch(() => {}); });
async function livePage(browser, R, cfg, init) {
  const context = await browser.newContext();
  opened.push(context);
  const page = await context.newPage();
  await context.exposeBinding('__relayPost', (_s, msg) => R.relay(page, msg));
  await page.addInitScript((c) => {
    const subs = [];
    window.__relayDeliver = (m) => subs.slice().forEach((cb) => cb(m));
    window.__tetradLiveTest = Object.assign(c, { bus: { post: (m) => { window.__relayPost(m); }, subscribe: (cb) => { subs.push(cb); return () => subs.splice(subs.indexOf(cb), 1); } } });
  }, cfg);
  if (init) await page.addInitScript(init);
  R.pages.push(page);
  return page;
}
const COACH = { role: 'coach', profile: { display_name: 'Тренер' }, students: [{ id: 's1', nick: 'Петя', bound_at: 'x' }] };
const STUDENT = { role: 'student', profile: { nick: 'Петя', student_id: 's1' } };

test('takeback of a student with no coach on line is refused: the button is off and says why', async ({ browser }) => {
  const R = makeRelay();
  const St = await livePage(browser, R, STUDENT, () => { window.__tetradPlayTest = { botMoves: ['e7e5'] }; });
  const errors = await openApp(St);
  await goSection(St, 'play');
  await St.locator('#pl-engine-go').click();
  await expect(St.locator('#gm-wrap svg')).toBeVisible();
  await playMove(St, 'e2', 'e4');
  await expect(St.locator('#gm-moves .gm-mv')).toHaveText(['e4', 'e5']);
  const btn = St.locator('#gm-takeback');
  await expect(btn).toBeVisible();
  await expect(btn).toContainText('Попросить вернуть ход');
  await expect(btn).toBeDisabled();
  await expect(btn).toHaveAttribute('title', /Тренера нет на связи/);
  // the engine does not agree by itself: nothing changes
  await btn.evaluate((b) => b.click());
  await expect(St.locator('#gm-moves .gm-mv')).toHaveText(['e4', 'e5']);
  expect(errors).toEqual([]);
});

test('takeback in the lesson: the coach gets «Принять» / «Отклонить», the student waits and sees the answer', async ({ browser }) => {
  test.setTimeout(120000);
  const R = makeRelay();
  const C = await livePage(browser, R, COACH);
  const St = await livePage(browser, R, STUDENT, () => { window.__tetradPlayTest = { botMoves: ['e7e5', 'b8c6', 'g8f6', 'f8c5'] }; });
  const cErr = await openApp(C), sErr = await openApp(St);
  await openItem(C, 'Легаль');
  await tap(C, '#btn-live');
  await C.locator('#lv-go').click();
  await St.evaluate((id) => { window.__tetradLiveTest.offer = { lesson_id: id, coach_name: 'Тренер' }; return window.__tetradLiveTest.poll(); }, LESSON);
  await St.locator('[data-live="join"]').click();
  await expect.poll(() => St.evaluate(() => window.__app.S.item && window.__app.S.item.id)).toBe('live');
  await expect(C.locator('#livebar')).toContainText('В уроке: Петя');

  // the student plays against the engine in «Играть»
  await goSection(St, 'play');
  await St.locator('#pl-engine-go').click();
  await expect(St.locator('#gm-wrap svg')).toBeVisible();
  await expect(St.locator('#pl-tb')).toHaveCount(0); // a student does not choose the limit
  await playMove(St, 'e2', 'e4');
  await expect(St.locator('#gm-moves .gm-mv')).toHaveText(['e4', 'e5']);

  // one open question per student: a second request of the same student replaces the window
  await St.evaluate(() => {
    const b = window.__tetradLiveTest.bus;
    ['g1', 'g2'].forEach((g) => b.post({ ch: 's', evt: 'tbq', payload: { k: 'zz', g, ply: 2, n: 'Гость' }, from: 'zz', role: 's' }));
  });
  await expect(C.locator('.modal h3', { hasText: 'Просьба вернуть ход' })).toHaveCount(1);
  await C.locator('#tb-no').click();
  await expect(C.locator('.modal')).toHaveCount(0);

  // asked: the button is off, the moves wait, the coach sees the question
  await St.locator('#gm-takeback').click();
  await expect(St.locator('#gm-takeback')).toBeDisabled();
  await expect(St.locator('#gm-takeback')).toContainText('Запрос отправлен');
  await expect(St.locator('#gm-status')).toContainText('Ждём ответа');
  await expect(C.locator('.modal')).toContainText('Петя');
  await expect(C.locator('.modal')).toContainText('просит вернуть');
  await shot(C, 'takeback-coach-modal.png');
  await shot(St, 'takeback-student-waiting.png');
  // a move cannot be made while waiting
  await playMove(St, 'g1', 'f3');
  await expect(St.locator('#gm-moves .gm-mv')).toHaveText(['e4', 'e5']);

  // declined: nothing changes, the student is told
  await C.locator('#tb-no').click();
  await expect(St.locator('#gm-status')).toContainText('отклонил');
  await expect(St.locator('#gm-moves .gm-mv')).toHaveText(['e4', 'e5']);
  await expect(St.locator('#gm-takeback')).toBeDisabled(); // a pause after «no»
  await expect(St.locator('#gm-takeback')).toBeEnabled({ timeout: 15000 });
  await expect(C.locator('.modal')).toHaveCount(0);

  // asked again, accepted: the move and the answer are taken back
  await St.locator('#gm-takeback').click();
  await expect(C.locator('#tb-yes')).toBeVisible();
  await C.locator('#tb-yes').click();
  await expect(St.locator('#gm-moves .gm-mv')).toHaveCount(0);
  await expect(St.locator('#gm-status')).toContainText('Ваш ход');
  expect(cErr).toEqual([]); expect(sErr).toEqual([]);
});

// ---- the preview of a position while choosing tasks ----
test('assign: a mini board with who moves appears on hover / tap on the eye', async ({ page }) => {
  await fakeCloud(page, 'coach');
  const errors = await openApp(page);
  await goSection(page, 'students');
  await expect(page.locator('#students-body .st-wrap')).toBeVisible();
  await page.locator('#students-body .acc-row[data-sid="s1"]').first().click().catch(() => {});
  const assign = page.locator('#cv-assign');
  if (!(await assign.count())) await page.locator('#students-body [data-sid="s1"] .acc-name, #students-body [data-sid="s1"]').first().click();
  await expect(assign).toBeVisible();
  await assign.click();
  const rows = page.locator('.pv-row');
  await expect(rows.first()).toBeVisible();
  // mouse: hover over a row
  await rows.nth(1).hover();
  const pop = page.locator('#pv-pop');
  await expect(pop).toBeVisible();
  await expect(pop.locator('svg.bd')).toHaveCount(1);
  expect(await pop.locator('svg use.pc').count()).toBeGreaterThan(2);
  await expect(pop).toContainText('Ходят');
  await expect(pop).toContainText('№ 2');
  await shot(page, 'preview-hover.png');
  await page.mouse.move(5, 5);
  await expect(pop).toBeHidden();
  // the eye: a tap shows it, a second tap hides it, the box is not ticked by it
  const eye = page.locator('.pv-eye').nth(2);
  await eye.click();
  await expect(pop).toBeVisible();
  await expect(pop).toContainText('№ 3');
  await expect(page.locator('#as-count')).toContainText('Выбрано: 0');
  await page.mouse.move(5, 5);
  await expect(pop).toBeHidden();
  // Escape closes it too
  await page.locator('#as-title').focus();
  await eye.focus();
  await expect(pop).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(pop).toBeHidden();
  expect(errors).toEqual([]);
});

test('assign on a phone: long press shows the preview and does not tick the box', async ({ browser }) => {
  const context = await browser.newContext({ viewport: { width: 375, height: 812 }, hasTouch: true, isMobile: true });
  opened.push(context);
  const page = await context.newPage();
  await fakeCloud(page, 'coach');
  const errors = await openApp(page);
  await goSection(page, 'students');
  await expect(page.locator('#students-body .st-wrap')).toBeVisible();
  await page.locator('#students-body [data-sid="s1"]').first().click();
  await page.locator('#cv-assign').click();
  const row = page.locator('.pv-row').nth(1);
  await row.scrollIntoViewIfNeeded();
  const box = await row.boundingBox();
  const cdp = await context.newCDPSession(page);
  const pt = { x: box.x + 60, y: box.y + box.height / 2, id: 1 };
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [pt] });
  await page.waitForTimeout(800);
  await expect(page.locator('#pv-pop')).toBeVisible();
  await shot(page, 'preview-phone.png');
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
  await page.waitForTimeout(200);
  await expect(page.locator('#as-count')).toContainText('Выбрано: 0'); // the long press did not tick
  // a tap elsewhere closes it
  await page.locator('#as-title').tap();
  await expect(page.locator('#pv-pop')).toBeHidden();
  expect(errors).toEqual([]);
});
