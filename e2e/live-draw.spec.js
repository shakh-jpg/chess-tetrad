// Online lesson: the coach's arrows and marked squares appear on the students' boards.
// Same setup as live.spec.js: two (three) browser contexts and a test message bus relayed by this
// test (no cloud). Drawing is done with the right mouse button and with «Рисовать» + left button.
import { test, expect } from '@playwright/test';
import { openApp, openItem, tap, move } from './helpers.js';

const LESSON = '11111111-2222-4333-8444-555555555555';

function makeRelay() {
  const pages = [];
  const log = [];
  const relay = async (from, msg) => {
    if (msg.ch === 'c' && msg.role !== 'c') return; // only the coach may send on the coach's channel
    if (msg.evt) log.push({ ch: msg.ch, evt: msg.evt, payload: msg.payload });
    for (const p of pages) if (p !== from) await p.evaluate((m) => window.__relayDeliver(m), msg).catch(() => {});
  };
  return { pages, log, relay };
}
async function livePage(browser, R, cfg, ctxOpts) {
  const context = await browser.newContext(ctxOpts || {});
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
const COACH = { role: 'coach', profile: { display_name: 'Тренер' }, students: [{ id: 's1', nick: 'Петя', bound_at: 'x' }, { id: 's2', nick: 'Маша', bound_at: 'x' }] };
const student = (id, nick) => ({ role: 'student', profile: { nick, student_id: id } });

async function join(St) {
  await St.evaluate((id) => { window.__tetradLiveTest.offer = { lesson_id: id, coach_name: 'Тренер' }; return window.__tetradLiveTest.poll(); }, LESSON);
  await St.locator('[data-live="join"]').click();
  await expect.poll(() => St.evaluate(() => window.__app.S.item && window.__app.S.item.id)).toBe('live');
}
// centre of a square on the main board (respects the board side)
async function squareAt(page, sq) {
  const box = await page.locator('#board svg').boundingBox();
  const flipped = await page.evaluate(() => window.__app.S.flipped);
  const f = 'abcdefgh'.indexOf(sq[0]), r = +sq[1];
  const col = flipped ? 7 - f : f, row = flipped ? r - 1 : 8 - r;
  return [box.x + (col + 0.5) * box.width / 8, box.y + (row + 0.5) * box.height / 8];
}
// a stroke with the right mouse button (from === to: a mark)
async function rightStroke(page, from, to) {
  await page.mouse.move(...await squareAt(page, from));
  await page.mouse.down({ button: 'right' });
  await page.mouse.move(...await squareAt(page, to), { steps: 4 });
  await page.mouse.up({ button: 'right' });
}
// a stroke in the «Рисовать» mode (left button)
async function penStroke(page, from, to) {
  const pen = page.locator('#btn-draw');
  if ((await pen.getAttribute('aria-pressed')) !== 'true') await pen.click();
  await page.mouse.move(...await squareAt(page, from));
  await page.mouse.down();
  await page.mouse.move(...await squareAt(page, to), { steps: 4 });
  await page.mouse.up();
  await pen.click();
}
// what is drawn on a board: the coach's drawing only (not engine or hint arrows)
const drawn = (page) => page.evaluate(() => {
  const S = window.__app.S, d = S.draw && S.draw.node === S.cur ? S.draw : null;
  return {
    arrows: document.querySelectorAll('#board svg .arrow.draw').length,
    marks: document.querySelectorAll('#board svg .mark').length,
    a: d ? d.arrows.map((x) => x.from + x.to).sort() : [],
    m: d ? d.marks.slice().sort() : []
  };
});
const sfx = (t) => (t.info().project.name === 'webkit' ? '-webkit' : '');
const same = async (C, St) => expect.poll(async () => JSON.stringify(await drawn(St))).toBe(JSON.stringify(await drawn(C)));

test('lesson: the coach\'s arrows and marks appear, disappear and follow the moves on the student\'s board; a late student gets them', async ({ browser }) => {
  test.setTimeout(240000); // three browsers: ~20 s in Edge, ~85 s in WebKit
  const R = makeRelay();
  const coach = await livePage(browser, R, COACH);
  const petya = await livePage(browser, R, student('s1', 'Петя'));
  const C = coach.page, St = petya.page;
  const cErr = await openApp(C), sErr = await openApp(St);
  await openItem(C, 'Легаль');
  await tap(C, '#btn-live');
  await C.locator('#lv-go').click();
  await join(St);
  await expect(C.locator('#livebar')).toContainText('В уроке: Петя');

  // an arrow (right button) and a mark («Рисовать»): on the student's board at once
  await rightStroke(C, 'e2', 'e4');
  await expect(St.locator('#board svg .arrow.draw')).toHaveCount(1);
  await penStroke(C, 'd5', 'd5');
  await expect(St.locator('#board svg .mark')).toHaveCount(1);
  expect(await drawn(St)).toEqual({ arrows: 1, marks: 1, a: ['e2e4'], m: ['d5'] });
  await rightStroke(C, 'g1', 'f3');
  await rightStroke(C, 'f7', 'f7');
  await expect(St.locator('#board svg .arrow.draw')).toHaveCount(2);
  await same(C, St);

  // the same stroke again removes the arrow; a right click on a marked square removes the mark
  await rightStroke(C, 'e2', 'e4');
  await rightStroke(C, 'f7', 'f7');
  await expect(St.locator('#board svg .arrow.draw')).toHaveCount(1);
  await expect(St.locator('#board svg .mark')).toHaveCount(1);
  expect(await drawn(St)).toEqual({ arrows: 1, marks: 1, a: ['g1f3'], m: ['d5'] });

  // the student cannot draw or erase the coach's drawing (it stays on both boards)
  await rightStroke(St, 'a2', 'a4');
  await expect(St.locator('#toast')).toContainText('рисует только тренер');
  // no «Рисовать» / «Стереть» for the student in the lesson (and «Стереть» does nothing if clicked)
  await expect(St.locator('#btn-draw')).toBeHidden();
  await expect(St.locator('[data-act="cleardraw"]')).toBeHidden();
  await St.evaluate(() => document.querySelector('[data-act="cleardraw"]').click());
  expect(await drawn(St)).toEqual({ arrows: 1, marks: 1, a: ['g1f3'], m: ['d5'] });
  await same(C, St);
  // nothing the student did went out as a drawing
  expect(R.log.filter((m) => m.ch === 's').some((m) => JSON.stringify(m.payload).includes('a2'))).toBe(false);

  // «Стереть» by the coach: empty on both boards
  await C.locator('[data-act="cleardraw"]').click();
  await expect(St.locator('#board svg .arrow.draw')).toHaveCount(0);
  await expect(St.locator('#board svg .mark')).toHaveCount(0);
  expect(await drawn(C)).toEqual({ arrows: 0, marks: 0, a: [], m: [] });

  // the drawing belongs to a move: the student's board shows it on that move only, like the coach's
  await C.locator('[data-live="hide"]').click(); // «Решение: показано»: the coach walks through the game
  await expect(St.locator('#livebar')).not.toContainText('Решение скрыто');
  await C.keyboard.press('ArrowRight');
  await expect(St.locator('#moves .mv.cur')).toHaveText(/e4/);
  await rightStroke(C, 'g8', 'f6');
  await rightStroke(C, 'e4', 'e4');
  await expect(St.locator('#board svg .arrow.draw')).toHaveCount(1);
  await C.keyboard.press('ArrowRight');
  await expect(St.locator('#moves .mv.cur')).toHaveText(/e5/);
  await expect(St.locator('#board svg .arrow.draw')).toHaveCount(0);
  await expect(St.locator('#board svg .mark')).toHaveCount(0);
  await C.keyboard.press('ArrowLeft');
  await expect(St.locator('#moves .mv.cur')).toHaveText(/e4/);
  await expect(St.locator('#board svg .arrow.draw')).toHaveCount(1);
  await expect(St.locator('#board svg .mark')).toHaveCount(1);
  await same(C, St);

  // a student who joins now gets the board with the drawing
  const masha = await livePage(browser, R, student('s2', 'Маша'));
  const M = masha.page;
  const mErr = await openApp(M);
  await join(M);
  await expect(M.locator('#moves .mv.cur')).toHaveText(/e4/);
  await expect(M.locator('#board svg .arrow.draw')).toHaveCount(1);
  await expect(M.locator('#board svg .mark')).toHaveCount(1);
  expect(await drawn(M)).toEqual(await drawn(C));
  await C.screenshot({ path: 'test-results/lesson-arrows-coach' + sfx(test) + '.png' });
  await M.screenshot({ path: 'test-results/lesson-arrows-student' + sfx(test) + '.png' });
  // a student who leaves and comes back too
  await St.locator('[data-live="leave"]').click();
  await expect(St.locator('#livebar')).toContainText('Присоединиться');
  await rightStroke(C, 'b8', 'c6');
  await expect(M.locator('#board svg .arrow.draw')).toHaveCount(2);
  await St.locator('[data-live="join"]').click();
  await expect(St.locator('#board svg .arrow.draw')).toHaveCount(2);
  await same(C, St);
  await same(C, M);

  expect(cErr).toEqual([]); expect(sErr).toEqual([]); expect(mErr).toEqual([]);
  await coach.context.close(); await petya.context.close(); await masha.context.close();
});

test('lesson, puzzle with «Решение: скрыто»: the coach\'s arrows are shown, the solution does not leak; not mixed with the hint', async ({ browser }) => {
  test.setTimeout(120000);
  const R = makeRelay();
  const coach = await livePage(browser, R, COACH);
  const petya = await livePage(browser, R, student('s1', 'Петя'));
  const C = coach.page, St = petya.page;
  const cErr = await openApp(C), sErr = await openApp(St);
  await tap(C, '#btn-live');
  await C.locator('#lv-go').click();
  await join(St);
  await expect(C.locator('#livebar')).toContainText('В уроке: Петя');
  await openItem(C, 'Задача 3');
  await expect(St.locator('#itemtitle')).toContainText('Задача 3');
  await expect(St.locator('#livebar')).toContainText('Решение скрыто');

  // the coach solves it with the students: «Решать», then a hint drawn by hand
  await C.locator('#banner [data-act="resetsolve"]').click();
  await expect.poll(() => St.evaluate(() => window.__app.S.mode)).toBe('solve');
  R.log.length = 0;
  await rightStroke(C, 'g5', 'f7');
  await rightStroke(C, 'f7', 'f7');
  await expect(St.locator('#board svg .arrow.draw')).toHaveCount(1);
  await expect(St.locator('#board svg .mark')).toHaveCount(1);
  await same(C, St);
  // the solution is still not on the student's device: only the current move and the drawing travelled
  expect(await St.evaluate(() => window.__app.S.root.kids.length)).toBe(0);
  await expect(St.locator('#moves .mv')).toHaveCount(0);
  const coachMsgs = R.log.filter((m) => m.ch === 'c');
  expect(coachMsgs.length).toBeGreaterThan(0);
  expect(coachMsgs.every((m) => m.evt === 'cur')).toBe(true);
  expect(JSON.stringify(coachMsgs)).not.toMatch(/Nf7|Qxf7|"mt"/);

  // the app's hint (a square, then an arrow) is a separate layer: the drawing stays as it is
  await C.locator('#banner [data-act="hint"]').click();
  await C.locator('#banner [data-act="hint"]').click();
  await expect(St.locator('#board svg .arrow.hint')).toHaveCount(1);
  expect(await drawn(St)).toMatchObject({ arrows: 1, marks: 1, a: ['g5f7'], m: ['f7'] });
  await C.screenshot({ path: 'test-results/lesson-arrows-puzzle-coach' + sfx(test) + '.png' });
  await St.screenshot({ path: 'test-results/lesson-arrows-puzzle-student' + sfx(test) + '.png' });

  // the coach plays the move: a new position, no drawing on it (on both boards)
  await move(C, 'g5', 'f7', await C.evaluate(() => window.__app.S.flipped));
  await expect(St.locator('#banner')).toContainText('Задача решена');
  await expect(St.locator('#board svg .arrow.draw')).toHaveCount(0);
  await expect(St.locator('#board svg .mark')).toHaveCount(0);
  expect(cErr).toEqual([]); expect(sErr).toEqual([]);
  await coach.context.close(); await petya.context.close();
});
