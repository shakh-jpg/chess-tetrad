// «Консультационная игра»: two teams, the common board, the secret trial boards, the captains, the division
// into single games at 5 minutes, a student without a pair (engine, coach). Runs on the real SQL.
import { test, expect } from '@playwright/test';
import { goSection } from './helpers.js';
import { pickMode, playWorld, playMove, playMoves, poll, NICKS } from './play-helpers.js';

const shot = async (page, name) => { if (process.env.SHOTS) await page.screenshot({ path: process.env.SHOTS + '/' + name + '.png', fullPage: true }); };
const noOverflow = (page) => page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth);
const enter = async (p) => { await goSection(p, 'play'); await poll(p); await expect(p.locator('.ct-tabs')).toBeVisible(); };
const tab = (p, t) => p.locator(`[data-ct-tab="${t}"]`).click();
const last = async (W) => (await W.P.sql('select * from public.play_consults order by created_at desc limit 1')).rows[0];
let W;
test.afterEach(async () => { await W.close(); });

// the coach's setup for `n` students; returns the teams as the keys of the students, seat by seat
async function setup(c, n, solo) {
  await goSection(c, 'play');
  await pickMode(c, 'teams'); await c.locator('#pl-team-new').click();
  await expect(c.locator('[data-hs-s]')).toHaveCount(n);
  await c.locator('[data-hs="pair"]').click();
  if (solo) await c.locator(`[data-solo="${solo}"]`).click();
  const key = (id) => Object.keys(W.sid).find((k) => W.sid[k] === id);
  const vals = (s) => c.locator(`select[data-slot$=":${s}"]`).evaluateAll((l) => l.map((x) => x.value));
  const w = (await vals('w')).map(key), b = (await vals('b')).map(key);
  if (n % 2) w.push(key(await c.locator('select[data-slot="bye"]').inputValue()));
  return { w, b };
}

test('4 against 3: trial boards, a new captain, a reload, the division with an engine board, the score of the teams', async ({ browser }) => {
  test.setTimeout(480000); // eight pages: slow in WebKit
  W = await playWorld(['a', 'b', 'c', 'd', 'e', 'f', 'g']);
  const C = await W.open(browser, 'coach'), c = C.page;
  const T = await setup(c, 7, 'engine');
  expect([T.w.length, T.b.length]).toEqual([4, 3]);
  await c.locator('[data-sololevel="2"]').click();
  await c.locator('#hs-title').fill('Среда');
  await c.locator('select[data-cap="w"]').selectOption(W.sid[T.w[1]]);
  await expect(c.locator('#hs-team-min')).toHaveValue('30');
  await shot(c, 'consult-setup');
  await c.locator('[data-hs="start"]').click();
  await expect(c.locator('.ct-trials .hint-note')).toHaveCount(2);

  const X = {};
  // phones for the second and the last student of white and the first of black
  for (const k of [...T.w, ...T.b]) X[k] = await W.open(browser, k, { phone: [T.w[1], T.w[3], T.b[0]].includes(k), botMoves: ['e7e6', 'a7a6'] });
  const pg = (k) => X[k].page;
  for (const k of [...T.w, ...T.b]) await enter(pg(k));
  const wCap = pg(T.w[1]), w0 = pg(T.w[0]), w3 = pg(T.w[3]), bCap = pg(T.b[0]), b1 = pg(T.b[1]);
  await expect(wCap.locator('#gm-status')).toHaveText('Вы капитан, ход за вами.');
  await expect(w0.locator('#gm-status')).toHaveText(`Ход вашей команды. Капитан: ${NICKS[T.w[1]]}.`);
  await expect(bCap.locator('#gm-status')).toContainText('Думают соперники');
  await expect(w3.locator('#ct-later')).toContainText('один против движка');
  await expect(b1.locator('#ct-later')).toContainText(`соперник ${NICKS[T.w[1]]}`);
  await expect(w0.locator('#gm-top')).toContainText(`${NICKS[T.b[0]]} и команда`);

  // not the captain: the common board does not move
  await playMove(w0, 'e2', 'e4');
  await expect(w0.locator('#gm-moves .gm-mv')).toHaveCount(0);
  // the trial board: everybody in the team moves, the other team sees nothing
  for (const p of [w0, w3, wCap, b1]) await tab(p, 'try');
  await playMove(w0, 'e2', 'e4');
  await expect(w3.locator('.ct-line')).toHaveText('e4');
  await playMove(w3, 'c7', 'c5');
  await expect(wCap.locator('.ct-line')).toHaveText('e4 c5');
  await expect(w0.locator('.ct-line')).toHaveText('e4 c5');
  await expect(b1.locator('.ct-line')).toHaveCount(0);
  await expect(w0.locator('[data-ct="play"]')).toHaveCount(0);
  await expect(c.locator('.ct-trials')).toContainText('Обсуждают белые');
  await shot(wCap, 'consult-try-phone'); await shot(w0, 'consult-try-desktop');
  expect(await noOverflow(wCap)).toBe(true);
  await w0.locator('[data-ct="back"]').click();
  await expect(w3.locator('.ct-line')).toHaveText('e4');
  // the captain plays the first trial move on the common board; the trial boards start again from it
  await wCap.locator('[data-ct="play"]').click();
  for (const p of [w0, w3, wCap, bCap, b1, c]) await expect(p.locator('#gm-moves .gm-mv')).toHaveText(['e4']);
  await expect(w0.locator('.ct-line')).toHaveCount(0);
  await shot(bCap, 'consult-game-phone');

  // the captain of black is lost: the coach appoints another one
  await c.locator(`[data-ct-cap="${W.sid[T.b[1]]}"]`).click();
  await expect(b1.locator('#gm-status')).toContainText('Вы капитан');
  await expect(bCap.locator('#gm-status')).toContainText(NICKS[T.b[1]]);
  await tab(b1, 'game');
  await playMove(b1, 'd7', 'd5', true);
  await expect(w0.locator('#gm-moves .gm-mv')).toHaveText(['e4', 'd5']);
  await shot(c, 'consult-coach');

  // white thinks until less than 5 minutes are left; a phone that was reloaded notices it first
  const con = await last(W);
  await W.P.age(con.game_id, 25.5 * 60000);
  await w3.reload();
  await enter2(w3);
  for (const k of [...T.w.slice(0, 3), ...T.b]) {
    await expect(pg(k).locator('#gm-resign')).toBeVisible({ timeout: 25000 });
    expect(await playMoves(pg(k))).toEqual(['e4', 'd5']);
  }
  await expect(pg(T.w[2]).locator('#gm-top')).toContainText(NICKS[T.b[2]]);
  // every board has the same clocks: 5:00 for white, almost 30 for black
  const rows = (await W.P.sql('select white_ms, black_ms, base_s from public.play_games where hall_id is not null')).rows;
  expect(rows).toHaveLength(3);
  expect(new Set(rows.map((r) => r.white_ms + ':' + r.black_ms)).size).toBe(1);
  expect(Number(rows[0].white_ms)).toBe(300000); expect(Number(rows[0].black_ms)).toBeGreaterThan(1600000);
  await shot(wCap, 'consult-own-phone');

  // the engine board: a student who comes back from another device (nothing kept here) is at the own board again
  await w3.evaluate(() => localStorage.removeItem('st.play.bot'));
  await w3.reload(); await enter2(w3);
  // the same position; the moves reach the coach
  await expect(w3.locator('#gm-top')).toContainText('Движок');
  await expect.poll(() => playMoves(w3)).toEqual(['e4', 'd5']);
  await playMove(w3, 'e4', 'd5');
  await expect.poll(() => playMoves(w3)).toEqual(['e4', 'd5', 'exd5', 'e6']);
  await expect.poll(async () => (await last(W)).e_moves).toEqual(['e2e4', 'd7d5', 'e4d5', 'e7e6']);
  await w3.locator('#gm-resign').click(); await w3.locator('#gm-resign-yes').click();
  await expect.poll(async () => (await last(W)).e_result).toBe('0-1');

  // two boards end: 1 point for white, 2 for black in all; one board still goes on
  await pg(T.b[0]).locator('#gm-resign').click(); await pg(T.b[0]).locator('#gm-resign-yes').click();
  await pg(T.w[1]).locator('#gm-resign').click(); await pg(T.w[1]).locator('#gm-resign-yes').click();
  await w0.locator('[data-gm="team"]').click();
  await expect(w0.locator('.ct-score')).toHaveText('Белые 1 : 2 Чёрные');
  await expect(w0.locator('#ct-end')).toContainText('Ещё идут партии: 1.');
  await expect(c.locator('.ct-score')).toHaveText('Белые 1 : 2 Чёрные', { timeout: 20000 });
  await shot(c, 'consult-score-coach'); await shot(w0, 'consult-score');
  await pg(T.w[2]).locator('#gm-resign').click(); await pg(T.w[2]).locator('#gm-resign-yes').click();
  await expect(c.locator('#ct-end')).toContainText('Победила команда чёрных.', { timeout: 20000 });
  for (const x of [C, ...Object.values(X)]) expect(x.errors).toEqual([]);
});
// after a reload the student may already be on the own board
async function enter2(p) { await goSection(p, 'play'); await poll(p); await expect(p.locator('#gm-wrap')).toBeVisible(); }

test('2 against 1: the last student plays the coach', async ({ browser }) => {
  test.setTimeout(180000);
  W = await playWorld(['a', 'b', 'c']);
  const C = await W.open(browser, 'coach'), c = C.page;
  const T = await setup(c, 3, 'coach');
  await c.locator('[data-hs="start"]').click();
  await expect(c.locator('.ct-trials .hint-note')).toHaveCount(2);
  const X = {}; for (const k of [...T.w, ...T.b]) { X[k] = await W.open(browser, k); await enter(X[k].page); }
  const w0 = X[T.w[0]].page, w1 = X[T.w[1]].page, b0 = X[T.b[0]].page;
  await playMove(w0, 'f2', 'f3'); await expect(b0.locator('#gm-moves .gm-mv')).toHaveText(['f3']);
  await playMove(b0, 'e7', 'e5', true); await expect(w0.locator('#gm-moves .gm-mv')).toHaveText(['f3', 'e5']);
  // the coach plays the last student after the division
  await W.P.age((await last(W)).game_id, 26 * 60000);
  await w0.reload(); await enter2(w0);
  await expect(w1.locator('#gm-top')).toContainText('Тренер Тест', { timeout: 25000 });
  await playMove(w1, 'g2', 'g4'); await expect.poll(() => playMoves(w1)).toEqual(['f3', 'e5', 'g4']);
  await expect(c.locator('#ct-score')).toBeVisible({ timeout: 20000 });
  await expect(c.locator('[data-ct-board]')).toHaveCount(1);
  await c.locator('[data-ct-board]').click();
  await playMove(c, 'd8', 'h4', true);
  await expect(w1.locator('#gm-status')).toContainText('мат');
  for (const x of [C, ...Object.values(X)]) expect(x.errors).toEqual([]);

});

test('a mate before the division: every member gets the game; the cloud without the update', async ({ browser }) => {
  test.setTimeout(120000);
  W = await playWorld(['a', 'b', 'c']);
  const C = await W.open(browser, 'coach'), c = C.page, X = {};
  const T2 = await setup(c, 3, 'coach');
  await c.locator('[data-hs="start"]').click();
  await expect(c.locator('.ct-trials .hint-note')).toHaveCount(2);
  for (const k of ['a', 'b', 'c']) { X[k] = await W.open(browser, k); await enter(X[k].page); }
  const w = X[T2.w[0]].page, b = X[T2.b[0]].page;
  for (const [i, m] of [['f2', 'f3'], ['e7', 'e5'], ['g2', 'g4'], ['d8', 'h4']].entries()) {
    const p = i % 2 ? b : w; await playMove(p, m[0], m[1], i % 2 === 1);
    if (i < 3) await expect((i % 2 ? w : b).locator('#gm-moves .gm-mv')).toHaveCount(i + 1);
  }
  await expect(X[T2.w[1]].page.locator('#ct-end')).toContainText('Общая партия закончилась раньше');
  expect((await W.P.sql("select count(*)::int as n from public.student_games where event like 'Консультационная игра%'")).rows[0].n).toBe(3);

  // the site is newer than the cloud: a clear message, the rest works
  await W.P.sql('drop function public.consult_start(text, integer, jsonb, jsonb, uuid, uuid, text, integer)');
  await W.P.sql('drop function public.my_consults()');
  await c.reload(); await setup(c, 3, 'coach'); await c.locator('[data-hs="start"]').click();
  await expect(c.locator('#hs-st')).toContainText('ещё не включена в облаке');
  for (const x of [C, ...Object.values(X)]) expect(x.errors).toEqual([]);
});
