// Online lesson: the puzzle counter («Решено: 7 из 9 · с первой попытки: 5»).
// Two (or three) browser contexts over the relayed test bus, as in live.spec.js. The student's phone
// (375x812) also has the fake cloud, so the attempt for a puzzle of the student's set is checked too.
import { test, expect } from '@playwright/test';
import { openApp, move, tap, fakeCloud } from './helpers.js';

const LESSON = '11111111-2222-4333-8444-555555555555';
const P2 = 'r5k1/5ppp/8/8/8/8/3R1PPP/3R2K1 w - - 0 1'; // 1. Rd8+ Rxd8 2. Rxd8#
const PHONE = { viewport: { width: 375, height: 812 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true };

function makeRelay() {
  const pages = [];
  const coachWire = []; // everything on the coach's channel (every student in the lesson reads it)
  const relay = async (from, msg) => {
    if (msg.ch === 'c' && msg.role !== 'c') return; // only the coach may send on the coach's channel
    if (msg.ch === 'c' && msg.evt) coachWire.push(msg.evt + ' ' + JSON.stringify(msg.payload));
    for (const p of pages) if (p !== from) await p.evaluate((m) => window.__relayDeliver(m), msg).catch(() => {});
  };
  return { pages, relay, coachWire };
}
async function livePage(browser, R, cfg, ctxOpts, cloud) {
  const context = await browser.newContext(ctxOpts || {});
  const page = await context.newPage();
  await context.exposeBinding('__relayPost', (_s, msg) => R.relay(page, msg));
  if (cloud) await fakeCloud(page, cloud);
  await page.addInitScript((c) => {
    const subs = [];
    window.__relayDeliver = (m) => subs.slice().forEach((cb) => cb(m));
    window.__tetradLiveTest = Object.assign(c, { bus: { post: (m) => { window.__relayPost(m); }, subscribe: (cb) => { subs.push(cb); return () => subs.splice(subs.indexOf(cb), 1); } } });
  }, cfg);
  R.pages.push(page);
  return { context, page };
}
// two puzzles; the second has the same position as «Задача 1» of the student's set in the fake cloud
async function addCoachSet(page) {
  await page.evaluate((fen) => {
    const S = window.__app.S;
    const book = { id: 'set-L', name: 'Набор на урок', created: Date.now(), items: [
      { id: 'L1', type: 'puzzle', title: 'Урок 1. Мат в два', startFen: fen, text: '1. Rd8+ Rxd8 2. Rxd8# 1-0', plies: 3, result: '1-0' },
      { id: 'L2', type: 'puzzle', title: 'Урок 2. Мат в один', startFen: '6k1/5ppp/8/8/8/8/5PPP/3R2K1 w - - 0 1', text: '1. Rd8# 1-0', plies: 1, result: '1-0' }
    ] };
    S.books.push(book); S.book = book;
    window.__app.loadItem(book, book.items[0]);
  }, P2);
}
async function join(St) {
  await St.evaluate((id) => { window.__tetradLiveTest.offer = { lesson_id: id, coach_name: 'Тренер' }; return window.__tetradLiveTest.poll(); }, LESSON);
  await St.locator('[data-live="join"]').click();
  await expect(St.locator('#livebar')).toContainText('Идёт урок');
}
const lessonItems = (page) => page.evaluate(() => {
  const b = window.__app.S.books.find((x) => x.name === 'Уроки');
  return b ? b.items.map((i) => ({ title: i.title, section: i.section || '', note: i.note || '' })) : [];
});

test('lesson counter: coach on a computer, student on a phone 375; saved in «Уроки» and as an attempt', async ({ browser }) => {
  test.setTimeout(150000);
  const R = makeRelay();
  const coach = await livePage(browser, R, { role: 'coach', profile: { display_name: 'Тренер' }, students: [{ id: 's1', nick: 'Тимур', bound_at: 'x' }] });
  const student = await livePage(browser, R, { role: 'student', profile: { nick: 'Тимур', student_id: 's1' } }, PHONE, 'student');
  const C = coach.page, St = student.page;
  const cErr = await openApp(C), sErr = await openApp(St);
  // the student's set from the cloud is on the phone (its «Задача 1» = the lesson's second puzzle)
  await expect.poll(() => St.evaluate(() => window.__app.S.books.some((b) => b.id === 'set-A'))).toBe(true);

  await addCoachSet(C);
  await tap(C, '#btn-live');
  await C.locator('#lv-go').click();
  await join(St);
  await expect(C.locator('#livebar')).toContainText('В уроке: Тимур');
  await expect(C.locator('#livebar .lv-score')).toHaveCount(0); // nothing counted yet
  await C.locator('[data-live="unlock"]').click();
  await expect(St.locator('#livebar')).toContainText('Можно ходить вместе с тренером');

  // puzzle 1: a wrong move, then the solution by the student -> solved, not first try
  await C.locator('#banner [data-act="resetsolve"]').click();
  await expect(St.locator('#banner')).toContainText('Задачу ведёт тренер');
  await move(St, 'h2', 'h3');
  await expect(C.locator('#banner')).toContainText('Ошибок: 1');
  await expect(St.locator('#banner')).toContainText('Ошибок: 1');
  await move(St, 'd2', 'd8');
  await expect.poll(() => C.evaluate(() => window.__app.S.cur.san)).toBe('Rxd8');
  await expect.poll(() => St.evaluate(() => window.__app.S.cur.san)).toBe('Rxd8');
  await move(St, 'd1', 'd8');
  await expect(C.locator('#banner')).toContainText('Задача решена');
  await expect(C.locator('#livebar .lv-score')).toHaveText('Решено: 1 из 1 · с первой попытки: 0');
  await expect(St.locator('#livebar .lv-score')).toHaveText('Решено: 1 из 1 · с первой попытки: 0');
  // «Ещё раз» and solving it again does not count twice
  await C.locator('#banner [data-act="resetsolve"]').click();
  await move(C, 'd2', 'd8');
  await expect.poll(() => C.evaluate(() => window.__app.S.cur.san)).toBe('Rxd8');
  await move(C, 'd1', 'd8');
  await expect(C.locator('#banner')).toContainText('Задача решена');
  await expect(C.locator('#livebar .lv-score')).toHaveText('Решено: 1 из 1 · с первой попытки: 0');

  // puzzle 2 (the next one opens for solving): the student finds it at once
  await C.locator('#banner [data-act="nextpuzzle"]').click();
  await expect(St.locator('#itemtitle')).toContainText('Урок 2');
  await expect(St.locator('#banner')).toContainText('Белые начинают');
  await move(St, 'd1', 'd8');
  await expect(C.locator('#livebar .lv-score')).toHaveText('Решено: 2 из 2 · с первой попытки: 1');
  await expect(St.locator('#livebar .lv-score')).toHaveText('Решено: 2 из 2 · с первой попытки: 1');

  // puzzle 3 (puzzle 1 again): the coach shows the solution -> counted, not solved
  await C.locator('#banner [data-act="nextpuzzle"]').click();
  await expect(St.locator('#itemtitle')).toContainText('Урок 1');
  await expect(C.locator('#banner [data-act="solution"]')).toBeVisible();
  await C.locator('#banner [data-act="solution"]').click();
  await expect(C.locator('#livebar .lv-score')).toHaveText('Решено: 2 из 3 · с первой попытки: 1');
  await expect(St.locator('#livebar .lv-score')).toHaveText('Решено: 2 из 3 · с первой попытки: 1');
  // only one student: no per-student list
  await expect(C.locator('#livebar .lv-kids')).toHaveCount(0);
  // the phone: the counter fits, nothing sticks out
  expect(await St.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(375);
  await C.screenshot({ path: 'test-results/lesson-counter-coach.png' });
  await St.screenshot({ path: 'test-results/lesson-counter-student-phone.png' });

  // puzzle 4 (puzzle 2 again): solving started, the coach ends the lesson -> «not solved», for both
  await C.locator('#banner [data-act="nextpuzzle"]').click();
  await expect(St.locator('#itemtitle')).toContainText('Урок 2');
  await expect(C.locator('#livebar .lv-score')).toHaveText('Решено: 2 из 3 · с первой попытки: 1');
  await C.locator('[data-live="end"]').click();
  await expect(St.locator('#livebar')).not.toContainText('Идёт урок');

  // «Уроки»: the lesson's section with the numbers, each puzzle a line about its result
  const cItems = await lessonItems(C);
  expect(cItems.length).toBe(4);
  for (const it of cItems) expect(it.section).toMatch(/^Урок \d\d\.\d\d\.\d{4} · решено 2 из 4, с первой попытки 1$/);
  expect(cItems.map((i) => i.note)).toEqual([
    'На уроке: решена (ошибок 1) · Тимур',
    'На уроке: решена с первой попытки · Тимур',
    'На уроке: решение показано',
    'На уроке: не решена'
  ]);
  const sItems = await lessonItems(St);
  expect(sItems.length).toBe(4);
  for (const it of sItems) expect(it.section).toMatch(/· решено 2 из 4, с первой попытки 1$/);
  expect(sItems.map((i) => i.note)).toEqual(['На уроке: решена', 'На уроке: решена с первой попытки', '', '']);
  // the library shows it: the lesson's header in «Уроки»
  await expect.poll(() => St.evaluate(() => window.__app.S.book && window.__app.S.book.name)).toBe('Уроки');

  // the student's statistics: puzzle 2 is «Задача 1» of the student's set -> one attempt (clean);
  // puzzle 1 is in no set -> nothing; the spaced repetition of the set is untouched
  await expect.poll(() => St.evaluate(() => (window.__cloudLog || []).filter((x) => x[0] === 'attempts').flatMap((x) => x[1]).map((r) => [r.item_id, r.result, r.mistakes, r.hints])), { timeout: 10000 }).toEqual([['a0', 'clean', 0, 0]]);
  expect(await St.evaluate(() => (window.__cloudLog || []).filter((x) => x[0] === 'progress').length)).toBe(0);
  expect(await St.evaluate(() => window.__app.S.books.find((b) => b.id === 'set-A').items[0].stat || null)).toBeNull();

  expect(cErr).toEqual([]); expect(sErr).toEqual([]);
  await coach.context.close(); await student.context.close();
});

test('lesson counter: two students — each counted by own moves, each sees only own numbers', async ({ browser }) => {
  test.setTimeout(150000);
  const R = makeRelay();
  const coach = await livePage(browser, R, { role: 'coach', profile: { display_name: 'Тренер' }, students: [{ id: 's1', nick: 'Петя', bound_at: 'x' }, { id: 's2', nick: 'Маша', bound_at: 'x' }] });
  const petya = await livePage(browser, R, { role: 'student', profile: { nick: 'Петя', student_id: 's1' } });
  const masha = await livePage(browser, R, { role: 'student', profile: { nick: 'Маша', student_id: 's2' } }, PHONE);
  const C = coach.page, A = petya.page, B = masha.page;
  const errs = [await openApp(C), await openApp(A), await openApp(B)];
  await addCoachSet(C);
  await C.evaluate(() => { const S = window.__app.S, b = S.books.find((x) => x.id === 'set-L'); window.__app.loadItem(b, b.items[1]); }); // «Урок 2. Мат в один»
  await tap(C, '#btn-live');
  await C.locator('#lv-go').click();
  await join(A); await join(B);
  await expect(C.locator('#livebar')).toContainText(/В уроке: (Петя, Маша|Маша, Петя)/);
  await C.locator('[data-live="unlock"]').click();
  await expect(B.locator('#livebar')).toContainText('Можно ходить вместе с тренером');
  await C.locator('#banner [data-act="resetsolve"]').click();
  await expect(B.locator('#banner')).toContainText('Задачу ведёт тренер');

  // Маша is wrong, Петя finds the mate
  await move(B, 'h2', 'h3');
  await expect(C.locator('#banner')).toContainText('Ошибок: 1');
  await expect(A.locator('#banner')).toContainText('Ошибок: 1'); // the board update has reached Петя
  await move(A, 'd1', 'd8');
  await expect(C.locator('#banner')).toContainText('Задача решена');
  await expect(C.locator('#livebar .lv-score')).toHaveText('Решено: 1 из 1 · с первой попытки: 0');
  await expect(C.locator('#livebar [data-score-kid="Петя"]')).toHaveText('Петя 1 из 1, сразу 1');
  await expect(C.locator('#livebar [data-score-kid="Маша"]')).toHaveText('Маша 0 из 1');
  await expect(A.locator('#livebar .lv-score')).toHaveText('Решено: 1 из 1 · с первой попытки: 1');
  await expect(B.locator('#livebar .lv-score')).toHaveText('Решено: 0 из 1 · с первой попытки: 0');
  await expect(A.locator('#livebar .lv-kids')).toHaveCount(0); // a student never sees the others
  await expect(B.locator('#livebar')).not.toContainText('Петя');
  expect(await B.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(375);
  await C.screenshot({ path: 'test-results/lesson-counter-group-coach.png' });
  await B.screenshot({ path: 'test-results/lesson-counter-group-student-phone.png' });

  // privacy: the coach's channel carries no student's numbers, no names and no keys of students
  expect(R.coachWire.some((w) => w.startsWith('av '))).toBe(true);
  expect(R.coachWire.some((w) => w.startsWith('pz '))).toBe(true);
  expect(R.coachWire.some((w) => w.startsWith('sc '))).toBe(false);
  for (const w of R.coachWire) for (const bad of ['Петя', 'Маша']) expect(w).not.toContain(bad);
  const keys = await Promise.all([A, B].map((p) => p.evaluate(() => Object.keys(localStorage).filter((k) => k.startsWith('st.lesson')))));
  expect(keys[1]).toContain('st.lesson.me'); // Маша's own counter lives on her device only

  // the coach reloads nothing, but Маша reconnects (leaves and joins again): her numbers come back from her device
  await B.locator('[data-live="leave"]').click();
  await join(B);
  await expect(B.locator('#livebar .lv-score')).toHaveText('Решено: 0 из 1 · с первой попытки: 0');

  await C.locator('[data-live="end"]').click();
  const items = await lessonItems(C);
  expect(items[0].section).toMatch(/решено 1 из 1, с первой попытки 0 · (Петя 1 \(сразу 1\), Маша 0|Маша 0, Петя 1 \(сразу 1\))$/);
  expect(items[0].note).toBe('На уроке: решена (ошибок 1) · Петя');
  for (const e of errs) expect(e).toEqual([]);
  await coach.context.close(); await petya.context.close(); await masha.context.close();
});
