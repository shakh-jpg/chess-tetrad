// Online lesson in two browser contexts (coach and student) + the "hidden solution" rule.
// The real Supabase Realtime is not used here (no cloud in tests): the app gets a test backend
// (window.__tetradLiveTest) whose message bus is relayed between the two browsers by this test.
// The relay drops messages on the coach's channel that do not come from the coach, like the
// Realtime policies do. What is tested: the app's whole lesson logic and UI over that bus.
import { test, expect } from '@playwright/test';
import { openApp, move, openItem, goSection, tap, closeModal } from './helpers.js';

const LESSON = '11111111-2222-4333-8444-555555555555';

async function livePage(browser, cfg, relay) {
  const context = await browser.newContext();
  const page = await context.newPage();
  await context.exposeBinding('__relayPost', (_src, msg) => relay(page, msg));
  await page.addInitScript((c) => {
    const subs = [];
    window.__relayDeliver = (m) => subs.slice().forEach((cb) => cb(m));
    window.__tetradLiveTest = Object.assign(c, {
      bus: {
        post: (m) => { window.__relayPost(m); },
        subscribe: (cb) => { subs.push(cb); return () => { const i = subs.indexOf(cb); if (i >= 0) subs.splice(i, 1); }; }
      }
    });
  }, cfg);
  return { context, page };
}

function makeRelay() {
  const pages = [];
  const log = [];
  const relay = async (from, msg) => {
    if (msg.ch === 'c' && msg.role !== 'c') return; // only the coach may send on the coach's channel
    if (msg.evt) log.push(msg.ch + ':' + msg.evt);
    for (const p of pages) if (p !== from) await p.evaluate((m) => window.__relayDeliver(m), msg).catch(() => {});
  };
  return { pages, log, relay };
}

const movesOf = (page) => page.locator('#moves .mv').allInnerTexts();

test('online lesson: coach leads, student follows, moves when allowed, lesson saved on both sides', async ({ browser }) => {
  test.setTimeout(120000); // two browsers and a whole lesson: about a minute in WebKit on a busy computer
  const R = makeRelay();
  const coach = await livePage(browser, { role: 'coach', profile: { display_name: 'Тренер' }, students: [{ id: 's1', nick: 'Петя', bound_at: '2026-11-18T10:00:00Z' }, { id: 's2', nick: 'Маша', bound_at: null }] }, R.relay);
  const student = await livePage(browser, { role: 'student', profile: { nick: 'Петя', student_id: 's1' } }, R.relay);
  R.pages.push(coach.page, student.page);
  const cErr = await openApp(coach.page), sErr = await openApp(student.page);
  const C = coach.page, St = student.page;

  // sections follow the role: the coach has «Ученики», the student «Задания» and no coach tools
  await expect(C.locator('.secnav-i:visible')).toHaveText(['Тетрадь', 'Добавить', 'Играть', 'Ученики', 'Темы', 'Профиль']);
  await expect(St.locator('.secnav-i:visible')).toHaveText(['Задания', 'Тетрадь', 'Играть', 'Профиль']);
  await expect(St.locator('#sec-tasks')).toBeVisible();

  // the coach opens a book game and starts the lesson for Petya («Ученики → Начать онлайн-урок»)
  await openItem(C, 'Легаль');
  await expect(St.locator('#btn-live')).toBeHidden();
  await tap(C, '#btn-live');
  await expect(C.locator('.modal .lv-pick input[data-s="s1"]')).toBeChecked();
  await expect(C.locator('.modal .lv-pick input[data-s="s2"]')).not.toBeChecked(); // has not signed in yet
  await C.locator('#lv-go').click();
  await expect(C.locator('#livebar')).toContainText('Урок идёт');
  await expect(C.locator('#livebar')).toContainText('Ученики ещё не подключились');
  await expect(C.locator('#sec-tetrad')).toBeVisible(); // the lesson is led on the board
  expect(await C.evaluate(() => window.__tetradLiveTest.invited)).toEqual(['s1']);

  // the student sees the invitation over any section and joins: the board opens
  await St.evaluate((id) => { window.__tetradLiveTest.offer = { lesson_id: id, coach_name: 'Тренер' }; return window.__tetradLiveTest.poll(); }, LESSON);
  await expect(St.locator('#livebar')).toContainText('Тренер начал урок');
  await expect(St.locator('#livebar')).toBeVisible();
  await St.locator('[data-live="join"]').click();
  await expect(St.locator('#livebar')).toContainText('Идёт урок · Тренер');
  await expect(St.locator('#sec-tetrad')).toBeVisible();
  await expect(C.locator('#livebar')).toContainText('В уроке: Петя');
  await expect(C.locator('[data-live="hide"]')).toHaveText('Решение: скрыто'); // the book game opens hidden
  await C.locator('[data-live="hide"]').click();
  await expect(St.locator('#livebar')).not.toContainText('Решение скрыто');
  await expect(St.locator('#itemtitle')).toContainText('Легаль');
  expect(await movesOf(St)).toEqual(await movesOf(C));
  // the book's comment stays on the coach's screen only
  await expect(C.locator('#moves')).toContainText('Чёрные не заметили');
  await expect(St.locator('#moves')).not.toContainText('Чёрные не заметили');

  // the coach navigates; the student follows
  await C.locator('[data-nav="first"]').click();
  await expect(St.locator('#moves .mv.cur')).toHaveCount(0);
  await C.locator('[data-nav="next"]').click();
  await C.locator('[data-nav="next"]').click();
  await expect(St.locator('#moves .mv.cur')).toHaveText(/e5/);

  // the coach plays a new move (a variation); it appears on the student's board
  await move(C, 'f1', 'c4');
  await expect(St.locator('#moves .var .mv', { hasText: 'c4' })).toBeVisible();
  await expect(St.locator('#moves .mv.cur')).toHaveText(/c4/);
  expect(R.log).toContain('c:mv'); // one small message, not the whole tree

  // by default only the coach moves; the engine is off for the student
  await move(St, 'g8', 'f6');
  await expect(St.locator('#toast')).toContainText('ходит только тренер');
  await expect(C.locator('#moves .mv', { hasText: 'f6' })).toHaveCount(0);
  // no «Включить» while the coach forbids the engine; no comment editing (live-student.spec.js)
  await expect(St.locator('#engine-toggle')).toBeHidden();
  await expect(St.locator('#engine-toggle')).toBeDisabled();
  await expect(St.locator('#engine')).toContainText('Тренер выключил движок');
  expect(await St.evaluate(() => window.__app.S.engineOn)).toBe(false);
  await expect(St.locator('#cmtext')).toBeHidden();
  await expect(St.locator('#cmtext')).toBeDisabled();

  // the coach lets students move: the student's move goes through the coach to everyone
  await C.locator('[data-live="unlock"]').click();
  await expect(St.locator('#livebar')).toContainText('Можно ходить вместе с тренером');
  await move(St, 'g8', 'f6');
  await expect(C.locator('#moves .mv', { hasText: 'f6' })).toBeVisible();
  await expect(St.locator('#moves .mv', { hasText: 'f6' })).toBeVisible();
  // an illegal attempt changes nothing
  const before = await movesOf(C);
  await move(St, 'a1', 'a5');
  expect(await movesOf(C)).toEqual(before);

  // engine allowed; board flipped by the coach
  await C.locator('[data-live="eng"]').click();
  await expect(St.locator('#livebar')).not.toContainText('Движок выключен');
  await C.locator('[data-act="flip"]').first().click();
  await expect.poll(() => St.evaluate(() => window.__app.S.flipped)).toBe(true);

  // the coach draws an arrow (drawing mode): the student sees it; the student cannot draw
  await C.locator('#btn-draw').click();
  const box = await C.locator('#board svg').boundingBox();
  const at = (sq) => { const f = 'abcdefgh'.indexOf(sq[0]), r = +sq[1]; return [box.x + (7 - f + 0.5) * box.width / 8, box.y + (r - 1 + 0.5) * box.height / 8]; }; // flipped board
  await C.mouse.move(...at('d1')); await C.mouse.down(); await C.mouse.move(...at('h5'), { steps: 4 }); await C.mouse.up();
  await expect(C.locator('#board svg .arrow.draw')).toHaveCount(1);
  await expect(St.locator('#board svg .arrow.draw')).toHaveCount(1);
  await C.locator('#btn-draw').click();

  // the coach records a new game during the lesson: the student's board switches to it
  await C.locator('#btn-newgame').click();
  await C.locator('#rh-white').fill('Тренер');
  await C.locator('#rh-black').fill('Петя');
  await C.locator('#rh-start').click();
  await expect(St.locator('#itemtitle')).toContainText('Тренер — Петя');
  await move(C, 'd2', 'd4'); // a new record opens unflipped (as in loadItem)
  await expect(St.locator('#moves .mv')).toHaveText([/d4/]);

  // end: the student's copy goes to «Уроки» (both records), the coach's book game too
  await C.locator('[data-live="end"]').click();
  await expect(St.locator('#toast')).toContainText('Тренер закончил урок');
  await expect(St.locator('#livebar')).toBeHidden();
  await expect(St.locator('#books .book', { hasText: 'Уроки' })).toBeVisible();
  const sBook = await St.evaluate(() => window.__app.S.books.find((b) => b.name === 'Уроки').items.map((i) => ({ title: i.title, text: i.text, source: i.source, ev: i.headers.Event })));
  expect(sBook.length).toBe(2);
  expect(sBook[0].text).toContain('Bc4');
  expect(sBook[0].text).toContain('Nf6');
  expect(sBook[0].text).not.toContain('Чёрные не заметили');
  expect(sBook[1].text).toBe('1. d4');
  expect(sBook[0].source).toBe('live');
  expect(sBook[0].ev).toContain('Петя');
  // the student keeps analysing the saved copy
  await expect(St.locator('#itemtitle')).toContainText('урок');
  const cBook = await C.evaluate(() => window.__app.S.books.find((b) => b.name === 'Уроки').items.map((i) => i.text));
  expect(cBook.length).toBe(1); // the recorded game stays in «Мои партии»
  expect(cBook[0]).toContain('Чёрные не заметили'); // the coach's own copy keeps the book text
  expect(await C.evaluate(() => window.__tetradLiveTest.ended)).toBe(true);

  expect(cErr).toEqual([]);
  expect(sErr).toEqual([]);
  await coach.context.close(); await student.context.close();
});

test('online lesson: a student that reconnects gets the full board; leaving and joining again', async ({ browser }) => {
  const R = makeRelay();
  const coach = await livePage(browser, { role: 'coach', profile: { display_name: 'Тренер' }, students: [{ id: 's1', nick: 'Петя', bound_at: 'x' }] }, R.relay);
  const student = await livePage(browser, { role: 'student', profile: { nick: 'Петя', student_id: 's1' } }, R.relay);
  R.pages.push(coach.page, student.page);
  await openApp(coach.page); await openApp(student.page);
  const C = coach.page, St = student.page;
  await openItem(C, 'Андерсен');
  await tap(C, '#btn-live');
  await C.locator('#lv-go').click();
  await St.evaluate((id) => { window.__tetradLiveTest.offer = { lesson_id: id, coach_name: 'Тренер' }; return window.__tetradLiveTest.poll(); }, LESSON);
  await St.locator('[data-live="join"]').click();
  // the student's own first record is this game too, so the title alone does not prove the coach's board arrived
  await expect.poll(() => St.evaluate(() => window.__app.S.item && window.__app.S.item.id)).toBe('live');
  await expect(St.locator('#itemtitle')).toContainText('Андерсен');
  await C.locator('[data-live="hide"]').click(); // a game with moves ahead opens hidden; show it
  await expect(St.locator('#moves .mv').first()).toBeVisible();

  // the student leaves (saved to «Уроки», the copy opens), the coach goes on, the student joins again: full state arrives
  await St.locator('[data-live="leave"]').click();
  await expect(St.locator('#toast')).toContainText('Вы вышли из урока. Ходы сохранены в книгу «Уроки»');
  await expect(St.locator('#itemtitle')).toContainText('· урок');
  await expect(St.locator('#livebar')).toContainText('Присоединиться');
  await C.locator('[data-nav="first"]').click();
  await move(C, 'd2', 'd4');
  await St.locator('[data-live="join"]').click();
  await expect(St.locator('#moves .var .mv', { hasText: 'd4' })).toBeVisible();
  await expect(St.locator('#moves .mv.cur')).toHaveText(/d4/);

  // opening one's own record during the lesson leaves the lesson (the library still shows «Уроки»:
  // switching the book only changes the list, the student stays in the lesson)
  await St.locator('#books .book-main', { hasText: 'Пример' }).click();
  await expect(St.locator('#livebar')).toContainText('Идёт урок');
  await openItem(St, 'Задача 1');
  await expect(St.locator('#toast')).toContainText('вышли из урока');
  await expect(St.locator('#livebar')).toContainText('Присоединиться');
  await expect(St.locator('#itemtitle')).toContainText('Задача 1');
  // the second copy is the lesson's board (with the coach's 1. d4), not the record just opened
  const saved = await St.evaluate(() => window.__app.S.books.find((b) => b.name === 'Уроки').items.map((i) => ({ fen: i.startFen, text: i.text })));
  expect(saved.length).toBe(2);
  expect(saved[1].fen).toBe('rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1');
  expect(saved[1].text).toContain('(1. d4)');
  await coach.context.close(); await student.context.close();
});

test('online lesson: before the cloud update the coach sees a clear message', async ({ browser }) => {
  const R = makeRelay();
  const coach = await livePage(browser, { role: 'coach', missing: true, profile: {}, students: [{ id: 's1', nick: 'Петя', bound_at: 'x' }] }, R.relay);
  const errors = await openApp(coach.page);
  await tap(coach.page, '#btn-live');
  await coach.page.locator('#lv-go').click();
  await expect(coach.page.locator('#lv-st')).toContainText('Онлайн-урок ещё не включён в облаке');
  expect(errors).toEqual([]);
  await coach.context.close();
});

test('no cloud: no lesson button', async ({ page }) => {
  const errors = await openApp(page);
  await expect(page.locator('#btn-live')).toBeHidden();
  await expect(page.locator('#livebar')).toBeHidden();
  expect(errors).toEqual([]);
});

// ---------------------------------------------------------------- rule B
async function addRemoteBook(page, allow) {
  await page.evaluate((allowSolution) => {
    const S = window.__app.S;
    const fen = '6k1/5ppp/8/8/8/8/5PPP/3R2K1 w - - 0 1';
    const book = { id: 'set-T' + allowSolution, name: allowSolution ? 'Набор с решением' : 'Набор тренера', created: Date.now(),
      remote: { setId: 'T', source: 'Пример', allowSolution },
      items: [
        { id: 'r1', type: 'puzzle', title: 'Т1', startFen: fen, text: '1. Rd8#', plies: 1, result: '' },
        { id: 'r2', type: 'puzzle', title: 'Т2', startFen: fen, text: '1. Rd8#', plies: 1, result: '' }
      ] };
    S.books.push(book);
    S.book = book;
    window.__app.loadItem(book, book.items[0]);
  }, allow);
}

test('coach\'s set: no solution, no free analysis, no engine before solving; "Skip" counts as not solved', async ({ page }) => {
  const errors = await openApp(page);
  await addRemoteBook(page, false);
  const ban = page.locator('#banner');
  await expect(ban).toContainText('Белые начинают');
  await expect(ban.locator('[data-act="skip"]')).toBeVisible();
  await expect(ban.locator('[data-act="solution"]')).toHaveCount(0);
  await expect(ban.locator('[data-act="analyse"]')).toHaveCount(0);
  await expect(page.locator('#items [data-edit]')).toHaveCount(0);
  await page.locator('#engine-toggle').click();
  await expect(page.locator('#toast')).toContainText('Движок откроется, когда задача будет решена');
  // PGN export of the set is closed
  await tap(page, '#btn-data');
  await expect(page.locator('#dt-pgn-cur')).toBeDisabled();
  await closeModal(page);
  await goSection(page, 'tetrad');

  // skip: not solved, next puzzle
  await page.locator('[data-act="skip"]').click();
  await expect(page.locator('#itemtitle')).toHaveText('Т2');
  expect(await page.evaluate(() => window.__app.S.book.items[0].stat.res)).toBe('fail');

  // solved: analysis and engine open
  await move(page, 'd1', 'd8');
  await expect(ban).toContainText('Задача решена');
  await expect(ban.locator('[data-act="analyse"]')).toBeVisible();
  await page.locator('#engine-toggle').click();
  expect(await page.evaluate(() => window.__app.S.engineOn)).toBe(true);
  expect(errors).toEqual([]);
});

test('coach\'s set with "allow the solution": the usual buttons', async ({ page }) => {
  const errors = await openApp(page);
  await addRemoteBook(page, true);
  const ban = page.locator('#banner');
  await expect(ban.locator('[data-act="solution"]')).toBeVisible();
  await expect(ban.locator('[data-act="analyse"]')).toBeVisible();
  await expect(ban.locator('[data-act="skip"]')).toHaveCount(0);
  expect(errors).toEqual([]);
});

test('phone 375x812: the lesson panel fits, buttons are reachable', async ({ browser }) => {
  const R = makeRelay();
  const phone = { viewport: { width: 375, height: 812 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true, colorScheme: 'dark' };
  const mk = async (cfg) => {
    const context = await browser.newContext(phone);
    const page = await context.newPage();
    await context.exposeBinding('__relayPost', (_s, msg) => R.relay(page, msg));
    await page.addInitScript((c) => {
      const subs = [];
      window.__relayDeliver = (m) => subs.slice().forEach((cb) => cb(m));
      window.__tetradLiveTest = Object.assign(c, { bus: { post: (m) => { window.__relayPost(m); }, subscribe: (cb) => { subs.push(cb); return () => subs.splice(subs.indexOf(cb), 1); } } });
    }, cfg);
    return { context, page };
  };
  const coach = await mk({ role: 'coach', profile: { display_name: 'Тренер' }, students: [{ id: 's1', nick: 'Петя', bound_at: 'x' }] });
  const student = await mk({ role: 'student', profile: { nick: 'Петя', student_id: 's1' } });
  R.pages.push(coach.page, student.page);
  const C = coach.page, St = student.page;
  const cErr = await openApp(C), sErr = await openApp(St);
  await tap(C, '#btn-live'); // bottom bar → «Ученики» → «Начать онлайн-урок»
  await C.locator('#lv-go').click();
  await St.evaluate((id) => { window.__tetradLiveTest.offer = { lesson_id: id, coach_name: 'Тренер' }; return window.__tetradLiveTest.poll(); }, LESSON);
  await St.locator('[data-live="join"]').click();
  await expect(C.locator('#livebar')).toContainText('В уроке: Петя');
  await expect(St.locator('#livebar')).toContainText('Сейчас ходит только тренер');
  await C.screenshot({ path: 'test-results/phone-lesson-coach.png' });
  await St.screenshot({ path: 'test-results/phone-lesson-student.png' });
  for (const p of [C, St]) {
    // nothing sticks out to the side; every lesson button is at least 44 px high and on screen
    expect(await p.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(375);
    for (const b of await p.locator('#livebar button').all()) {
      const bb = await b.boundingBox();
      expect(bb.height).toBeGreaterThanOrEqual(44);
      expect(bb.x).toBeGreaterThanOrEqual(0);
      expect(bb.x + bb.width).toBeLessThanOrEqual(375);
    }
  }
  await C.screenshot({ path: 'test-results/phone-lesson-coach.png' });
  await St.screenshot({ path: 'test-results/phone-lesson-student.png' });
  expect(cErr).toEqual([]); expect(sErr).toEqual([]);
  await coach.context.close(); await student.context.close();
});

test('online lesson: the solution of a puzzle is hidden for everyone until the coach shows it', async ({ browser }) => {
  const R = makeRelay();
  const coach = await livePage(browser, { role: 'coach', profile: { display_name: 'Тренер' }, students: [{ id: 's1', nick: 'Петя', bound_at: 'x' }] }, R.relay);
  const student = await livePage(browser, { role: 'student', profile: { nick: 'Петя', student_id: 's1' } }, R.relay);
  R.pages.push(coach.page, student.page);
  const cErr = await openApp(coach.page), sErr = await openApp(student.page);
  const C = coach.page, St = student.page;
  await tap(C, '#btn-live');
  await C.locator('#lv-go').click();
  await St.evaluate((id) => { window.__tetradLiveTest.offer = { lesson_id: id, coach_name: 'Тренер' }; return window.__tetradLiveTest.poll(); }, LESSON);
  await St.locator('[data-live="join"]').click();
  await expect(C.locator('#livebar')).toContainText('В уроке: Петя');

  // the coach opens a puzzle from the library: hidden by default, on both screens
  R.log.length = 0;
  await openItem(C, 'Задача 3');
  await expect(St.locator('#itemtitle')).toContainText('Задача 3');
  await expect(C.locator('[data-live="hide"]')).toHaveText('Решение: скрыто');
  await expect(St.locator('#livebar')).toContainText('Решение скрыто');
  await expect(St.locator('#moves .mv')).toHaveCount(0);
  await expect(C.locator('#moves .mv')).toHaveCount(0);
  // the student's "forward" does not reveal anything (the solution is not on the student's device)
  await St.keyboard.press('End'); // the nav buttons are disabled while only the coach moves; the key does nothing either
  await expect(St.locator('#moves .mv')).toHaveCount(0);
  expect(await St.evaluate(() => window.__app.S.root.kids.length)).toBe(0);
  // "Показать мне": only on the coach's screen
  await C.locator('[data-live="peek"]').click();
  await expect(C.locator('#moves .mv')).toHaveCount(1);
  await expect(St.locator('#moves .mv')).toHaveCount(0);
  await C.locator('[data-live="peek"]').click();
  await expect(C.locator('#moves .mv')).toHaveCount(0);

  // "показано": everyone sees the solution; "скрыто" again: hidden again
  await C.locator('[data-live="hide"]').click();
  await expect(C.locator('[data-live="hide"]')).toHaveText('Решение: показано');
  await expect(St.locator('#moves .mv')).toHaveCount(1);
  await expect(C.locator('#moves .mv')).toHaveCount(1);
  await C.locator('[data-live="hide"]').click();
  await expect(St.locator('#moves .mv')).toHaveCount(0);
  await expect(C.locator('#moves .mv')).toHaveCount(0);
  expect(R.log).toContain('c:view');

  // the coach plays the solution move on the board: now it is a move of the lesson, visible to all
  await move(C, 'g5', 'f7');
  await expect(St.locator('#moves .mv')).toHaveCount(1);
  await expect(St.locator('#moves .mv.cur')).toHaveText(/f7/);

  // end: the coach keeps the full record, the student what was shown
  await C.locator('[data-live="end"]').click();
  await expect(St.locator('#toast')).toContainText('Тренер закончил урок');
  const sBook = await St.evaluate(() => window.__app.S.books.find((b) => b.name === 'Уроки').items.map((i) => i.text));
  expect(sBook.at(-1)).toBe('1. Nf7#');
  expect(cErr).toEqual([]); expect(sErr).toEqual([]);
  await coach.context.close(); await student.context.close();
});

// ---------------------------------------------------------------- the coach leads puzzle solving
// Bug from the coach (2026-11-22): after «Решать» on both sides the boards differed, and a student
// who solved the puzzle went on to the next one while the coach stayed on it. Now the solving mode
// comes from the coach; the student has no puzzle buttons during the lesson.
const P2 = 'r5k1/5ppp/8/8/8/8/3R1PPP/3R2K1 w - - 0 1'; // 1. Rd8+ Rxd8 2. Rxd8#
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
const PUZZLE_ACTS = '#banner [data-act="resetsolve"], #banner [data-act="hint"], #banner [data-act="solution"], #banner [data-act="analyse"], #banner [data-act="nextpuzzle"], #banner [data-act="skip"]';
const boardOf = (page) => page.evaluate(() => { const S = window.__app.S; return { fen: S.cur.fen, mode: S.mode, done: !!(S.solve && S.solve.done), title: S.item && S.item.title }; });
// what the student's own progress looks like (spaced repetition): it must not change in a lesson
const statsOf = (page) => page.evaluate(() => JSON.stringify(window.__app.S.books.filter((b) => b.name !== 'Уроки').map((b) => b.items.map((i) => [i.id, i.stat || null, !!i.solved]))));

async function puzzleLesson(browser, R, ctxOpts) {
  const mk = async (cfg) => {
    const context = await browser.newContext(ctxOpts || {});
    const page = await context.newPage();
    await context.exposeBinding('__relayPost', (_s, msg) => R.relay(page, msg));
    await page.addInitScript((c) => {
      const subs = [];
      window.__relayDeliver = (m) => subs.slice().forEach((cb) => cb(m));
      window.__tetradLiveTest = Object.assign(c, { bus: { post: (m) => { window.__relayPost(m); }, subscribe: (cb) => { subs.push(cb); return () => subs.splice(subs.indexOf(cb), 1); } } });
    }, cfg);
    return { context, page };
  };
  const coach = await mk({ role: 'coach', profile: { display_name: 'Тренер' }, students: [{ id: 's1', nick: 'Петя', bound_at: 'x' }] });
  const student = await mk({ role: 'student', profile: { nick: 'Петя', student_id: 's1' } });
  R.pages.push(coach.page, student.page);
  return { coach, student };
}

test('online lesson: puzzle solving is led by the coach; the student follows and has no puzzle buttons', async ({ browser }) => {
  test.setTimeout(150000); // a long two-browser scenario: ~20 s in Edge, ~55 s in WebKit (the default limit is 60 s)
  const R = makeRelay();
  const { coach, student } = await puzzleLesson(browser, R);
  const C = coach.page, St = student.page;
  const cErr = await openApp(C), sErr = await openApp(St);

  // the coach opens a set of puzzles (outside the lesson it opens for solving) and starts the lesson
  await addCoachSet(C);
  await expect(C.locator('#banner [data-act="hint"]')).toBeVisible();
  // the student had an own puzzle open (solving mode with its buttons) before joining
  await openItem(St, 'Задача 1');
  await expect(St.locator('#banner [data-act="hint"]')).toBeVisible();
  const statsBefore = await statsOf(St);
  await tap(C, '#btn-live');
  await C.locator('#lv-go').click();
  await St.evaluate((id) => { window.__tetradLiveTest.offer = { lesson_id: id, coach_name: 'Тренер' }; return window.__tetradLiveTest.poll(); }, LESSON);
  await St.locator('[data-live="join"]').click();
  await expect(C.locator('#livebar')).toContainText('В уроке: Петя');
  await expect(St.locator('#itemtitle')).toContainText('Урок 1');

  // the lesson starts in free analysis on both sides; the student has no puzzle buttons at all
  await expect(C.locator('#banner [data-act="resetsolve"]')).toBeVisible();
  await expect(St.locator('#banner')).toContainText('Решать её начнёт тренер');
  await expect(St.locator(PUZZLE_ACTS)).toHaveCount(0);
  await expect(St.locator('#banner button')).toHaveCount(0);
  expect(await boardOf(St)).toEqual(await boardOf(C));

  // «Тренер и ученики»; the coach presses «Решать»: the student's board goes into solving too
  await C.locator('[data-live="unlock"]').click();
  await expect(St.locator('#livebar')).toContainText('Можно ходить вместе с тренером');
  await C.locator('#banner [data-act="resetsolve"]').click();
  await expect(St.locator('#banner')).toContainText('Белые начинают');
  await expect(St.locator('#banner')).toContainText('Задачу ведёт тренер');
  await expect(St.locator('#banner button')).toHaveCount(0);
  await expect.poll(() => boardOf(St)).toEqual(await boardOf(C));
  expect((await boardOf(St)).mode).toBe('solve');

  // a hint from the coach appears on the student's board
  await C.locator('#banner [data-act="hint"]').click();
  await expect(St.locator('#board svg .hl-hint')).toHaveCount(1);
  await C.locator('#banner [data-act="hint"]').click();
  await expect(St.locator('#board svg .arrow.hint')).toHaveCount(1);
  expect(await St.evaluate(() => window.__app.S.hint)).toEqual({ from: 'd2', to: 'd8' });

  // the student tries a wrong move: the coach's app counts it for everyone
  await move(St, 'h2', 'h3');
  await expect(C.locator('#banner')).toContainText('Ошибок: 1');
  await expect(St.locator('#banner')).toContainText('Ошибок: 1');
  await C.screenshot({ path: 'test-results/lesson-coach-solving.png' });
  await St.screenshot({ path: 'test-results/lesson-student-solving.png' });

  // the right move: the coach's board plays it and the reply; the student's board follows
  await move(St, 'd2', 'd8');
  await expect.poll(() => C.evaluate(() => window.__app.S.cur.san)).toBe('Rxd8');
  await expect.poll(() => boardOf(St)).toEqual(await boardOf(C));
  await move(St, 'd1', 'd8');
  await expect(C.locator('#banner')).toContainText('Задача решена');
  await expect(St.locator('#banner')).toContainText('Следующую задачу откроет тренер');
  await expect(St.locator('#banner button')).toHaveCount(0);
  // the student's board does not go on by itself
  await St.waitForTimeout(1500);
  const solved = await boardOf(C);
  expect(await boardOf(St)).toEqual(solved);
  expect(solved).toMatchObject({ mode: 'solve', done: true, title: 'Урок 1. Мат в два' });
  expect(await St.evaluate(() => window.__app.S.item.id)).toBe('live');
  // a click on a (hidden) puzzle action changes nothing on the student's side
  await St.evaluate(() => { const b = document.createElement('button'); b.setAttribute('data-act', 'nextpuzzle'); document.getElementById('banner').appendChild(b); b.click(); b.remove(); });
  expect(await boardOf(St)).toEqual(solved);
  // keys move inside the record only («Тренер и ученики»: through the coach, both boards together), never to another record
  for (const k of ['ArrowLeft', 'Home', 'ArrowRight', 'End']) await St.keyboard.press(k);
  await expect.poll(async () => JSON.stringify(await boardOf(St)) === JSON.stringify(await boardOf(C))).toBe(true);
  // (where exactly they stop depends on timing: with the solution hidden a request made on an older
  // version of the board is refused by the coach; the boards agree in any case)
  expect(await boardOf(St)).toMatchObject({ mode: 'solve', done: true, title: solved.title });
  expect(await St.evaluate(() => window.__app.S.item.id)).toBe('live');
  await expect(St.locator('#livebar')).toContainText('Идёт урок');
  await C.screenshot({ path: 'test-results/lesson-coach-solved.png' });
  await St.screenshot({ path: 'test-results/lesson-student-solved.png' });

  // «Ещё раз» by the coach: both boards back to the start, solving again
  await C.locator('#banner [data-act="resetsolve"]').click();
  await expect(St.locator('#banner')).toContainText('Белые начинают');
  await expect.poll(() => boardOf(St)).toEqual({ fen: P2, mode: 'solve', done: false, title: 'Урок 1. Мат в два' });
  expect(await boardOf(C)).toEqual(await boardOf(St));
  await expect(St.locator('#moves .mv')).toHaveCount(0);

  // the coach solves it alone and presses «Следующая задача»: the same puzzle and position on both
  await move(C, 'd2', 'd8');
  await expect.poll(() => C.evaluate(() => window.__app.S.cur.san)).toBe('Rxd8');
  await move(C, 'd1', 'd8');
  await expect(St.locator('#banner')).toContainText('Задача решена');
  await C.locator('#banner [data-act="nextpuzzle"]').click();
  await expect(St.locator('#itemtitle')).toContainText('Урок 2');
  await expect(St.locator('#banner')).toContainText('Белые начинают');
  await expect.poll(() => boardOf(St)).toEqual(await boardOf(C));
  expect((await boardOf(C)).mode).toBe('solve');

  // the lesson did not touch anyone's spaced repetition
  expect(await C.evaluate(() => window.__app.S.books.find((b) => b.id === 'set-L').items.map((i) => i.stat || null))).toEqual([null, null]);
  expect(await statsOf(St)).toBe(statsBefore);

  // the coach shows the solution to everyone (the copy saved for the student gets it), then the
  // student leaves: the buttons are back (the saved copy opens for solving, as outside the lesson)
  await C.locator('[data-live="hide"]').click();
  await expect(St.locator('#livebar')).not.toContainText('Решение скрыто');
  await St.locator('[data-live="leave"]').click();
  await expect(St.locator('#livebar')).toContainText('Присоединиться');
  await expect(St.locator('#banner [data-act="hint"]')).toBeVisible();
  await expect(St.locator('#banner [data-act="solution"]')).toBeVisible();
  expect(await St.evaluate(() => window.__app.S.solve && window.__app.S.solve.live)).toBeFalsy();
  expect(cErr).toEqual([]); expect(sErr).toEqual([]);
  await coach.context.close(); await student.context.close();
});

test('phone 375x812: puzzle lesson — the student sees the coach\'s solving, without puzzle buttons', async ({ browser }) => {
  const R = makeRelay();
  const phone = { viewport: { width: 375, height: 812 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true, colorScheme: 'dark' };
  const { coach, student } = await puzzleLesson(browser, R, phone);
  const C = coach.page, St = student.page;
  const cErr = await openApp(C), sErr = await openApp(St);
  await addCoachSet(C);
  await tap(C, '#btn-live');
  await C.locator('#lv-go').click();
  await St.evaluate((id) => { window.__tetradLiveTest.offer = { lesson_id: id, coach_name: 'Тренер' }; return window.__tetradLiveTest.poll(); }, LESSON);
  await St.locator('[data-live="join"]').click();
  await expect(C.locator('#livebar')).toContainText('В уроке: Петя');
  await expect(St.locator('#itemtitle')).toContainText('Урок 1');
  await C.locator('#banner [data-act="resetsolve"]').click();
  await expect(St.locator('#banner')).toContainText('Задачу ведёт тренер');
  await C.locator('#banner [data-act="hint"]').click();
  await expect(St.locator('#board svg .hl-hint')).toHaveCount(1);
  await expect(St.locator(PUZZLE_ACTS)).toHaveCount(0);
  await expect(St.locator('#banner')).toBeVisible();
  expect(await St.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(375);
  expect(await C.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(375);
  expect(await boardOf(St)).toEqual(await boardOf(C));
  await C.screenshot({ path: 'test-results/lesson-phone-coach.png' });
  await St.screenshot({ path: 'test-results/lesson-phone-student.png' });
  expect(cErr).toEqual([]); expect(sErr).toEqual([]);
  await coach.context.close(); await student.context.close();
});
