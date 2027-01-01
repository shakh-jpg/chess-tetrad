// «Играть» end to end: the engine (no account and as a student), the coach's challenge, the playing
// hall with four students (two pairs), the phone. Online games run against the real SQL on PGlite
// (e2e/play-helpers.js); the engine is the real bundled Stockfish, except where a fixed game is needed
// (a scripted engine plays the fool's mate). Data are invented.
import { test, expect } from '@playwright/test';
import { openApp, goSection, fakeCloud } from './helpers.js';
import { pickMode, playWorld, playMove, playMoves, poll, PHONE } from './play-helpers.js';

const visibleTabs = (page) => page.locator('.secnav-i:visible');

async function bookItems(page, name) {
  return page.evaluate((n) => { const b = window.__app.S.books.find((x) => x.name === n); return b ? b.items.map((i) => ({ title: i.title, text: i.text, result: i.result, source: i.source, level: i.engineLevel })) : null; }, name);
}

test('engine without an account: fool\'s mate against a scripted engine; no analysis during the game; the game is saved', async ({ page }) => {
  await page.addInitScript(() => { window.__tetradPlayTest = { botMoves: ['f2f3', 'g2g4'] }; });
  const errors = await openApp(page);
  await expect(visibleTabs(page)).toHaveText(['Тетрадь', 'Добавить', 'Играть', 'Профиль']);
  await goSection(page, 'play');
  await expect(page.locator('#sec-title')).toHaveText('Играть');
  await expect(page.locator('#pl-challenge')).toHaveCount(0); // coach tools only for a coach
  await page.locator('[data-level="3"]').click();
  await expect(page.locator('#pl-level-name')).toContainText('уровень 3');
  await page.locator('[data-color="b"]').click();
  await page.locator('#pl-tc').selectOption('none');
  await page.locator('#pl-engine-go').click();
  // the engine (white) opens; the board is turned for black
  await expect(page.locator('#gm-moves .gm-mv')).toHaveText(['f3']);
  await expect(page.locator('#gm-status')).toHaveText('Ваш ход.');
  await expect(page.locator('#gm-top')).toContainText('Движок');
  await expect(page.locator('#gm-top')).toContainText('уровень 3');
  // nothing of the analysis: no evaluation bar, no engine lines, no hints, no draw offer to an engine
  await expect(page.locator('#sec-play .evalbar, #sec-play .eng-line, #sec-play .arrow.eng')).toHaveCount(0);
  await expect(page.locator('#gm-offer-btn')).toBeHidden();
  // own arrows: right mouse button; they stay on this screen only
  const a = await page.locator('#gm-wrap svg').boundingBox();
  await page.mouse.move(a.x + a.width * 0.55, a.y + a.height * 0.85, { steps: 1 });
  await page.mouse.down({ button: 'right' });
  await page.mouse.move(a.x + a.width * 0.55, a.y + a.height * 0.6, { steps: 3 });
  await page.mouse.up({ button: 'right' });
  await expect(page.locator('#gm-wrap .arrow.draw')).toHaveCount(1);
  await page.locator('[data-gm="erase"]').click();
  await expect(page.locator('#gm-wrap .arrow.draw')).toHaveCount(0);
  // an illegal move changes nothing
  await playMove(page, 'e7', 'e4', true);
  await expect(page.locator('#gm-moves .gm-mv')).toHaveCount(1);

  // leaving the game asks first; the analysis engine of «Тетрадь» is off until the game ends
  await page.locator('.secnav-i[data-sec="tetrad"]').click();
  await expect(page.locator('.modal h3')).toHaveText('Идёт партия');
  await page.locator('#pl-leave').click();
  await expect(page.locator('#sec-tetrad')).toBeVisible();
  await expect(page.locator('#engine-toggle')).toBeHidden();
  await expect(page.locator('#engine')).toContainText('Идёт партия');
  await expect(page.locator('#playbar')).toContainText('Идёт партия с движком');
  await page.locator('[data-pb="game"]').click();
  await expect(page.locator('#gm-wrap svg')).toBeVisible();

  await playMove(page, 'e7', 'e5', true);
  await expect(page.locator('#gm-moves .gm-mv')).toHaveText(['f3', 'e5', 'g4']);
  await playMove(page, 'd8', 'h4', true);
  await expect(page.locator('#gm-status')).toHaveText('Вы выиграли: мат.');
  await expect(page.locator('#gm-over')).toContainText('Вы выиграли: мат.');
  await expect(page.locator('#toast')).toContainText('Сыгранные партии');
  expect(await bookItems(page, 'Сыгранные партии')).toEqual([{ title: expect.stringContaining('Движок, уровень 3'), text: '1. f3 e5 2. g4 Qh4#', result: '0-1', source: 'engine', level: 3 }]);
  // after the game the engine is back; the game opens in «Тетрадь» for analysis
  await page.locator('[data-gm="review"]').click();
  await expect(page.locator('#sec-tetrad')).toBeVisible();
  await expect(page.locator('#itemtitle')).toContainText('Движок, уровень 3');
  await expect(page.locator('#engine-toggle')).toBeVisible();
  expect(errors).toEqual([]);
});

test('engine as a student: real Stockfish replies, the game survives a reload, resign; the game goes to the coach', async ({ page }) => {
  await fakeCloud(page, 'student');
  const errors = await openApp(page);
  await expect(visibleTabs(page)).toHaveText(['Задания', 'Тетрадь', 'Играть', 'Профиль']);
  await goSection(page, 'play');
  await expect(page.locator('#pl-engine')).toContainText('Партия придёт тренеру');
  await page.locator('[data-level="1"]').click();
  await page.locator('[data-color="w"]').click();
  await page.locator('#pl-tc').selectOption('5+3');
  await page.locator('#pl-engine-go').click();
  await expect(page.locator('[data-clock="w"]')).toHaveText(/^[45]:\d\d$/);
  await expect(page.locator('[data-clock="w"]')).toHaveClass(/run/);
  await playMove(page, 'e2', 'e4');
  await expect(page.locator('#gm-moves .gm-mv')).toHaveCount(2, { timeout: 30000 }); // Stockfish answered
  await expect(page.locator('#gm-status')).toHaveText('Ваш ход.');
  await expect(page.locator('[data-clock="w"]')).toHaveClass(/run/);
  const before = await playMoves(page);

  // a reload: the same game, the clocks went on
  await page.reload();
  await goSection(page, 'play');
  await expect(page.locator('#gm-moves .gm-mv')).toHaveText(before);
  await expect(page.locator('#gm-status')).toHaveText('Ваш ход.');

  await page.locator('#gm-resign').click();
  await expect(page.locator('.modal h3')).toHaveText('Сдаться?');
  await page.locator('#gm-resign-yes').click();
  await expect(page.locator('#gm-status')).toHaveText('Вы проиграли: сдача.');
  await expect(page.locator('#toast')).toContainText('Тренер её увидит');
  // queued for the coach: student_games with source 'engine' and the level
  await expect.poll(async () => page.evaluate(() => (window.__cloudLog || []).filter((x) => x[0] === 'games').map((x) => x[1]).flat()), { timeout: 15000 })
    .toEqual([expect.objectContaining({ source: 'engine', engine_level: 1, result: '0-1', color: 'w', event: 'Игра с движком', movetext: expect.stringMatching(/^1\. e4 /) })]);
  expect(errors).toEqual([]);
});

test.describe('online', () => {
  let W;
  test.beforeEach(async () => { W = await playWorld(); });
  test.afterEach(async () => { await W.close(); });

  test('the coach challenges a student: the game over the server, draw offer declined, mate; saved on both sides and in the cloud', async ({ browser }) => {
    test.setTimeout(180000);
    const C = await W.open(browser, 'coach');
    const S = await W.open(browser, 'a');
    const c = C.page, s = S.page;
    await expect(visibleTabs(c)).toHaveText(['Тетрадь', 'Добавить', 'Играть', 'Ученики', 'Темы', 'Профиль']);
    await expect(visibleTabs(s)).toHaveText(['Задания', 'Тетрадь', 'Играть', 'Профиль']);

    // from the student's card: «Вызвать на партию» opens the form with this student
    await goSection(c, 'play');
    await pickMode(c, 'challenge');
    await expect(c.locator('#pl-student option')).toHaveCount(4);
    await c.locator('#pl-student').selectOption({ label: 'Тимур' });
    await c.locator('[data-scolor="b"]').click();
    await c.locator('#pl-stc').selectOption('5+3');
    await c.locator('#pl-challenge-go').click();
    await expect(c.locator('#toast')).toContainText('Вызов отправлен');
    await expect(c.locator('#pl-challenge')).toContainText('Тимур · 5+3 · ждём ответа');

    // the student is in «Задания»: the invitation is on top of any section
    await poll(s);
    await expect(s.locator('#playbar')).toContainText('Тренер вызывает вас на партию');
    await expect(s.locator('#playbar')).toContainText('вы чёрными · 5+3');
    await s.locator('[data-pb="accept"]').click();
    await expect(s.locator('#sec-play')).toBeVisible();
    await expect(s.locator('#gm-top')).toContainText('Тренер Тест');
    await expect(s.locator('#gm-bottom')).toContainText('Тимур');
    await poll(c);
    await expect(c.locator('#gm-bottom')).toContainText('Тренер Тест');
    await expect(c.locator('#gm-top')).toContainText('Тимур');
    await expect(c.locator('[data-clock="w"]')).toHaveClass(/run/);

    // the student cannot move white's pieces; the coach moves; it arrives over the channel
    await playMove(s, 'e2', 'e4', true);
    await expect(s.locator('#gm-moves .gm-mv')).toHaveCount(0);
    await playMove(c, 'f2', 'f3');
    await expect(s.locator('#gm-moves .gm-mv')).toHaveText(['f3']);
    await expect(s.locator('[data-clock="b"]')).toHaveClass(/run/);
    expect(W.log).toContain('mv');

    // the analysis engine is off for both, also in another tab of the student's app
    const tab2 = await S.context.newPage();
    await tab2.goto('./#/tetrad');
    await expect(tab2.locator('#engine')).toContainText('Идёт партия');
    await expect(tab2.locator('#engine-toggle')).toBeHidden();
    await tab2.close();

    // a draw offer, declined
    await s.locator('#gm-offer-btn').click();
    await expect(c.locator('#gm-offer')).toContainText('Соперник предлагает ничью');
    await expect(s.locator('#gm-offer')).toContainText('Вы предложили ничью');
    await c.locator('[data-gm="decline"]').click();
    await expect(s.locator('#gm-offer')).not.toContainText('Вы предложили ничью');

    await playMove(s, 'e7', 'e5', true);
    await expect(c.locator('#gm-moves .gm-mv')).toHaveText(['f3', 'e5']);
    await playMove(c, 'g2', 'g4');
    await expect(s.locator('#gm-moves .gm-mv')).toHaveText(['f3', 'e5', 'g4']);
    await playMove(s, 'd8', 'h4', true);
    await expect(s.locator('#gm-status')).toHaveText('Вы выиграли: мат.');
    await expect(c.locator('#gm-status')).toHaveText('Вы проиграли: мат.');
    // both keep the game; the student's copy is in the cloud for the coach («Партии ученика»)
    expect(await bookItems(s, 'Сыгранные партии')).toEqual([expect.objectContaining({ text: '1. f3 e5 2. g4 Qh4#', result: '0-1', source: 'coach' })]);
    expect(await bookItems(c, 'Сыгранные партии')).toEqual([expect.objectContaining({ text: '1. f3 e5 2. g4 Qh4#', result: '0-1', source: 'coach' })]);
    const rows = (await W.P.sql("select student_id, source, result, movetext, opponent from public.student_games")).rows;
    expect(rows).toEqual([{ student_id: W.sid.a, source: 'coach', result: '0-1', movetext: '1. f3 e5 2. g4 Qh4#', opponent: 'Тренер Тест' }]);
    // the analysis engine is back
    await goSection(s, 'tetrad');
    await expect(s.locator('#engine-toggle')).toBeVisible();
    expect(W.log.filter((x) => x.startsWith('denied'))).toEqual([]);
    expect(C.errors).toEqual([]);
    expect(S.errors).toEqual([]);
  });

  test('the playing hall: 4 students in 2 pairs — moves, draw by agreement, a reload, flag; a second hall with resignation; the coach watches and gets every game', async ({ browser }) => {
    test.setTimeout(400000); // five browsers, two halls
    const C = await W.open(browser, 'coach');
    const A = await W.open(browser, 'a', { phone: true });
    const B = await W.open(browser, 'b');
    const Cc = await W.open(browser, 'c');
    const D = await W.open(browser, 'd');
    const c = C.page;

    await goSection(c, 'play');
    await pickMode(c, 'hall'); await c.locator('#pl-hall-new').click();
    await expect(c.locator('[data-hs-s]')).toHaveCount(4);
    await c.locator('[data-hs="pair"]').click();
    await expect(c.locator('.hs-pair')).toHaveCount(2);
    await expect(c.locator('.hs-bye')).toHaveCount(0);
    // the coach changes the pairs: Алия to the first pair as black -> Аружан moves to her place
    await c.locator('[data-slot="0:b"]').selectOption({ label: 'Алия' });
    await expect(c.locator('[data-slot="1:b"]')).toHaveValue(W.sid.b);
    await c.locator('[data-slot="0:b"]').selectOption({ label: 'Аружан' });
    await expect(c.locator('[data-slot="1:b"]')).toHaveValue(W.sid.d);
    await c.locator('#hs-tc').selectOption('3+2');
    await c.locator('#hs-title').fill('Среда');
    await c.locator('[data-hs="start"]').click();
    await expect(c.locator('.hall-card')).toHaveCount(2);
    await expect(c.locator('.hall-head')).toContainText('Среда');
    await expect(c.locator('.hall-card').nth(0)).toContainText('Тимур');
    await expect(c.locator('.hall-card').nth(0)).toContainText('Аружан');

    // every student sees the own game and the opponent's nick (the phone too)
    for (const [P, opp] of [[A, 'Аружан'], [B, 'Тимур'], [Cc, 'Алия'], [D, 'Ерлан']]) {
      await poll(P.page);
      await expect(P.page.locator('#playbar')).toContainText('Игровой зал: ваша партия против ' + opp);
      await P.page.locator('[data-pb="open"]').click();
      await expect(P.page.locator('#gm-top')).toContainText(opp);
    }
    // nobody sees another pair's names
    await expect(A.page.locator('#sec-play')).not.toContainText('Ерлан');

    // pair 1: moves, then a draw by agreement
    await playMove(A.page, 'e2', 'e4');
    await expect(B.page.locator('#gm-moves .gm-mv')).toHaveText(['e4']);
    await playMove(B.page, 'e7', 'e5', true);
    await expect(A.page.locator('#gm-moves .gm-mv')).toHaveText(['e4', 'e5']);
    await A.page.locator('#gm-offer-btn').click();
    await expect(B.page.locator('#gm-offer')).toContainText('Соперник предлагает ничью');
    await B.page.locator('[data-gm="accept"]').click();
    await expect(A.page.locator('#gm-status')).toHaveText('Ничья по соглашению.');
    await expect(B.page.locator('#gm-status')).toHaveText('Ничья по соглашению.');

    // pair 2: a move, then black reloads the page: the game is restored from the server
    await playMove(Cc.page, 'd2', 'd4');
    await expect(D.page.locator('#gm-moves .gm-mv')).toHaveText(['d4']);
    await D.page.reload();
    await expect(D.page.locator('#app[data-role="student"]')).toBeAttached(); // signed in again
    await poll(D.page);
    // the page was on «Играть»: the running game opens by itself, as it was
    await expect(D.page.locator('#gm-moves .gm-mv')).toHaveText(['d4']);
    await expect(D.page.locator('#gm-top')).toContainText('Ерлан');
    await playMove(D.page, 'd7', 'd5', true);
    await expect(Cc.page.locator('#gm-moves .gm-mv')).toHaveText(['d4', 'd5']);
    // white thinks too long: 3+2 runs out on the server's clock; the app notices at zero and the server decides
    const g2 = (await W.P.sql("select id from public.play_games where white_sid = $1 and status = 'live'", [W.sid.c])).rows[0].id;
    await W.P.age(g2, 200000);
    await Cc.page.evaluate(() => window.dispatchEvent(new Event('online')));
    await expect(Cc.page.locator('#gm-status')).toHaveText('Вы проиграли: время вышло.');
    await expect(D.page.locator('#gm-status')).toHaveText('Вы выиграли: время вышло.');
    await expect(D.page.locator('[data-clock="w"]')).toHaveText('0:00.0');

    // the coach: both results on the hall screen, a game opened to watch only
    await poll(c);
    await expect(c.locator('#hall-sum')).toContainText('Закончено партий: 2 из 2');
    await expect(c.locator('.hall-card').nth(0)).toContainText('Ничья по соглашению.');
    await expect(c.locator('.hall-card').nth(1)).toContainText('Чёрные выиграли: время вышло.');
    await c.locator('.hall-card').nth(1).click();
    await expect(c.locator('#gm-moves .gm-mv')).toHaveText(['d4', 'd5']);
    await expect(c.locator('#gm-resign')).toHaveCount(0);
    await expect(c.locator('#gm-offer-btn')).toHaveCount(0);
    await c.locator('[data-gm="tohall"]').click();
    await expect(c.locator('.hall-card')).toHaveCount(2);
    // the coach's book «Партии зала <дата>»
    await expect.poll(async () => c.evaluate(() => { const b = window.__app.S.books.find((x) => /^Партии зала \d\d\.\d\d\.\d{4}$/.test(x.name)); return b ? b.items.map((i) => i.result).sort() : []; })).toEqual(['0-1', '1/2-1/2']);

    // a second hall: Тимур and Ерлан; Ерлан resigns
    await c.locator('[data-hv="home"]').click();
    await pickMode(c, 'hall'); await c.locator('#pl-hall-new').click();
    for (const id of [W.sid.b, W.sid.d]) await c.locator(`[data-hs-s="${id}"]`).uncheck();
    await c.locator('[data-hs="pair"]').click();
    await expect(c.locator('.hs-pair')).toHaveCount(1);
    await c.locator('#hs-tc').selectOption('none');
    await c.locator('[data-hs="start"]').click();
    await expect(c.locator('.hall-card')).toHaveCount(1);
    for (const P of [A, Cc]) {
      await P.page.locator('[data-gm="home"]').click();
      await poll(P.page);
    }
    await expect(A.page.locator('#gm-top')).toContainText('Ерлан'); // opened by itself on «Играть»
    await expect(Cc.page.locator('#gm-top')).toContainText('Тимур');
    await Cc.page.locator('#gm-resign').click();
    await Cc.page.locator('#gm-resign-yes').click();
    await expect(A.page.locator('#gm-status')).toHaveText('Вы выиграли: сдача.');

    // every game is in the students' cards («Партии ученика»): source 'room'
    const rows = (await W.P.sql("select student_id, result, color, source from public.student_games where source = 'room' order by created_at")).rows;
    expect(rows.length).toBe(6);
    await goSection(c, 'students');
    await c.locator('.st-row', { hasText: 'Тимур' }).first().click();
    await c.locator('[data-to$="/games"]').click();
    await expect(c.locator('#cv-games')).toContainText('игровой зал');
    await expect(c.locator('#cv-games .sp-game')).toHaveCount(2);
    for (const P of [C, A, B, Cc, D]) expect(P.errors).toEqual([]);
    expect(W.log.filter((x) => x.startsWith('denied'))).toEqual([]);
  });
});

test('phone 375 and 360: five tabs fit with readable labels; the engine game screen fits; nothing sticks out', async ({ browser }) => {
  for (const width of [375, 360]) {
    const ctx = await browser.newContext(Object.assign({}, PHONE, { viewport: { width, height: 780 } }));
    const page = await ctx.newPage();
    await fakeCloud(page, 'coach');
    await page.addInitScript(() => { window.__tetradPlayTest = { botMoves: ['e7e5'] }; });
    const errors = await openApp(page);
    const tabs = visibleTabs(page);
    await expect(tabs).toHaveText(['Тетрадь', 'Добавить', 'Играть', 'Ученики', 'Темы', 'Профиль']);
    for (const t of await tabs.all()) {
      const b = await t.boundingBox();
      expect(b.height).toBeGreaterThanOrEqual(44);
      expect(b.width).toBeGreaterThanOrEqual(44);
      // the label is not cut
      expect(await t.locator('span').evaluate((s) => s.scrollWidth <= s.clientWidth + 1)).toBe(true);
    }
    await goSection(page, 'play');
    await pickMode(page, 'engine');
    await page.locator('#pl-tc').selectOption('10+5');
    await page.locator('#pl-engine-go').click();
    await expect(page.locator('#gm-wrap svg')).toBeVisible();
    await playMove(page, 'e2', 'e4');
    await expect(page.locator('#gm-moves .gm-mv')).toHaveText(['e4', 'e5']);
    const r = await page.evaluate(() => {
      const root = document.querySelector('#sec-play'), small = [], out = [];
      root.querySelectorAll('button, select').forEach((el) => {
        const b = el.getBoundingClientRect();
        if (!b.width) return;
        if (b.height < 44 && !el.closest('.gm-moves')) small.push(el.textContent.trim().slice(0, 20) + ':' + Math.round(b.height));
        if (b.right > innerWidth + 1) out.push(el.textContent.trim().slice(0, 20));
      });
      return { small, out, scroll: document.documentElement.scrollWidth > innerWidth + 1 };
    });
    expect(r).toEqual({ small: [], out: [], scroll: false });
    const bd = await page.locator('#gm-wrap svg').boundingBox();
    expect(bd.width).toBeGreaterThan(width - 40);
    expect(errors).toEqual([]);
    await ctx.close();
  }
});

// internal audit A13 (user's decision): a new game while a game against the engine is on asks first
test('a new game during a game against the engine asks «Прервать текущую партию?»', async ({ page }) => {
  await fakeCloud(page, 'coach');
  const errors = await openApp(page);
  await goSection(page, 'play');
  await page.locator('#pl-engine-go').click();
  await expect(page.locator('#gm-wrap .pb-board')).toBeVisible();
  const first = await page.evaluate(() => JSON.parse(localStorage.getItem('st.play.bot')).id);
  // the coach goes to a student's card and presses «Вызвать на партию»: the home screen of «Играть»
  const toCard = async () => {
    await page.locator('.secnav-i[data-sec="students"]').click();
    await page.locator('#pl-leave').click(); // «Идёт партия… Всё равно перейти»
    await page.locator('.acc-row[data-sid="s1"]').click();
    await page.locator('#cv-play').click();
    await expect(page.locator('#pl-challenge')).toBeVisible(); // the form with this student is open
    await pickMode(page, 'engine');
    await expect(page.locator('#pl-engine-go')).toBeVisible();
  };
  await toCard();
  await page.locator('#pl-engine-go').click();
  await expect(page.locator('.modal h3')).toHaveText('Прервать текущую партию?');
  await page.locator('#pl-keep').click(); // «Нет» — back to the same game
  await expect(page.locator('#gm-wrap .pb-board')).toBeVisible();
  expect(await page.evaluate(() => JSON.parse(localStorage.getItem('st.play.bot')).id)).toBe(first);

  await toCard();
  await page.locator('#pl-engine-go').click();
  await page.locator('#pl-abort').click(); // «Прервать» — a new game
  await expect(page.locator('#gm-wrap .pb-board')).toBeVisible();
  expect(await page.evaluate(() => JSON.parse(localStorage.getItem('st.play.bot')).id)).not.toBe(first);
  expect(errors).toEqual([]);
});
