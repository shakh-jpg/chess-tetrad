// Two students play each other from two phones (375x812, touch): premove and «Попросить вернуть ход»
// in a LIVE game. The server is the real SQL of the migrations on PGlite (e2e/play-db.js), the channel is
// the test bus: this is NOT the real Supabase. Data are invented.
import { test, expect } from '@playwright/test';
import { playWorld, USERS, poll } from './play-helpers.js';

const SHOTS = process.env.SHOTS || '';
const shot = (page, name) => (SHOTS ? page.screenshot({ path: SHOTS + '/' + name }) : Promise.resolve());

// a tap on a square of the play board (a finger, not a mouse)
async function tapSq(page, sq, flipped) {
  const svg = page.locator('#gm-wrap .pb-board svg');
  await expect(svg).toBeVisible();
  const box = await svg.boundingBox();
  const f = 'abcdefgh'.indexOf(sq[0]), r = parseInt(sq[1], 10);
  const col = flipped ? 7 - f : f, row = flipped ? r - 1 : 8 - r;
  await page.touchscreen.tap(box.x + (col + 0.5) * box.width / 8, box.y + (row + 0.5) * box.height / 8);
}
const tapMove = async (page, a, b, flipped) => { await tapSq(page, a, flipped); await tapSq(page, b, flipped); };
const moves = (page) => page.locator('#gm-moves .gm-mv').allInnerTexts();
const dbMoves = async (W, id) => (await W.P.sql('select moves from public.play_games where id = $1', [id])).rows[0].moves;

async function startGame(W, A, B) {
  const r = await W.P.rpc(USERS.coach, 'play_start_hall', { p_title: 'T', p_base: 0, p_inc: 0, p_pairs: [{ w: W.sid.a, b: W.sid.b }], p_bye: null, p_bye_mode: null });
  expect(r.ok).toBe(true);
  for (const P of [A, B]) {
    await poll(P.page);
    await P.page.locator('[data-pb="open"]').click();
    await expect(P.page.locator('#gm-wrap svg')).toBeVisible();
  }
  return r.games[0].id;
}

test('online game on two phones: premove by a tap, played by itself once, dropped when illegal, taken back by a tap', async ({ browser }) => {
  test.setTimeout(240000);
  const W = await playWorld();
  try {
    const A = await W.open(browser, 'a', { phone: true });
    const B = await W.open(browser, 'b', { phone: true });
    // a slow network for the white phone: every move it sends takes 700 ms
    await A.page.evaluate(() => { const t = window.__tetradPlayTest, o = t.rpc; t.rpc = (fn, a) => (fn === 'play_move' ? new Promise((r) => setTimeout(r, 700)).then(() => o(fn, a)) : o(fn, a)); });
    const g = await startGame(W, A, B);

    await tapMove(A.page, 'e2', 'e4');
    await expect.poll(() => moves(B.page)).toEqual(['e4']);
    // white premoves Nf3 while black thinks (a tap on the knight, a tap on f3)
    await tapMove(A.page, 'g1', 'f3');
    await expect(A.page.locator('#gm-wrap .hl-pre')).toHaveCount(2);
    await expect(A.page.locator('#gm-status')).toContainText('Премув g1–f3');
    await shot(A.page, 'online-premove-set.png');
    // black answers: the premove is played by itself, once (slow network: 700 ms)
    await tapMove(B.page, 'e7', 'e5', true);
    await expect(A.page.locator('#gm-wrap .hl-pre')).toHaveCount(0);
    await expect.poll(() => dbMoves(W, g), { timeout: 15000 }).toEqual(['e2e4', 'e7e5', 'g1f3']);
    await A.page.waitForTimeout(2000);
    expect(await dbMoves(W, g)).toEqual(['e2e4', 'e7e5', 'g1f3']); // not sent twice
    await expect.poll(() => moves(B.page)).toHaveLength(3);

    // a premove taken back by a tap on the board: nothing is played
    await tapMove(A.page, 'd2', 'd3');
    await expect(A.page.locator('#gm-wrap .hl-pre')).toHaveCount(2);
    await tapSq(A.page, 'a3');
    await expect(A.page.locator('#gm-wrap .hl-pre')).toHaveCount(0);
    await tapMove(B.page, 'b8', 'c6', true);
    await expect.poll(() => moves(A.page)).toHaveLength(4);
    await A.page.waitForTimeout(1500);
    expect(await dbMoves(W, g)).toHaveLength(4);
    await expect(A.page.locator('#gm-status')).toContainText('Ваш ход');

    // a premove and then a takeback request: asking drops the premove, an accepted takeback leaves nothing to play
    await tapMove(A.page, 'f1', 'b5'); // a real move (white to move)
    await expect.poll(() => moves(B.page)).toHaveLength(5);
    await tapMove(A.page, 'd2', 'd4'); // a premove (black to move)
    await expect(A.page.locator('#gm-wrap .hl-pre')).toHaveCount(2);
    await A.page.locator('#gm-takeback').click();
    await expect(A.page.locator('#gm-wrap .hl-pre')).toHaveCount(0);
    await expect(B.page.locator('[data-gm="tbyes"]')).toBeVisible();
    await B.page.locator('[data-gm="tbyes"]').click();
    await expect.poll(() => dbMoves(W, g)).toHaveLength(4);
    await A.page.waitForTimeout(1500);
    expect(await dbMoves(W, g)).toHaveLength(4); // the premove did not go out after the rollback
    await expect(A.page.locator('#gm-status')).toContainText('Ваш ход');
    expect(A.errors).toEqual([]); expect(B.errors).toEqual([]);
  } finally { await W.close(); }
});

test('online game: a premove that is illegal when the turn comes is dropped', async ({ browser }) => {
  test.setTimeout(120000);
  const W = await playWorld();
  try {
    const A = await W.open(browser, 'a', { phone: true });
    const B = await W.open(browser, 'b', { phone: true });
    const g = await startGame(W, A, B);
    await tapMove(A.page, 'e2', 'e4');
    await expect.poll(() => moves(B.page)).toEqual(['e4']);
    await tapMove(A.page, 'e4', 'e5'); // a pawn push, blocked once black plays ...e5
    await expect(A.page.locator('#gm-wrap .hl-pre')).toHaveCount(2);
    await tapMove(B.page, 'e7', 'e5', true);
    await expect.poll(() => moves(A.page)).toEqual(['e4', 'e5']);
    await expect(A.page.locator('#gm-wrap .hl-pre')).toHaveCount(0);
    await A.page.waitForTimeout(1200);
    expect(await dbMoves(W, g)).toEqual(['e2e4', 'e7e5']);
    await expect(A.page.locator('#gm-status')).toContainText('Ваш ход');
    expect(A.errors).toEqual([]); expect(B.errors).toEqual([]);
  } finally { await W.close(); }
});

test('online game: «Попросить вернуть ход» is a request; the server takes the move back for both only after «Принять»', async ({ browser }) => {
  test.setTimeout(240000);
  const W = await playWorld();
  try {
    const A = await W.open(browser, 'a', { phone: true });
    const B = await W.open(browser, 'b', { phone: true });
    const g = await startGame(W, A, B);
    const a = A.page, b = B.page;
    await expect(a.locator('#gm-takeback')).toBeDisabled(); // nothing to take back yet
    await tapMove(a, 'e2', 'e4');
    await expect.poll(() => moves(b)).toEqual(['e4']);
    // only the one who has just moved can ask
    await expect(a.locator('#gm-takeback')).toBeEnabled();
    await expect(b.locator('#gm-takeback')).toBeDisabled();
    expect(await b.evaluate((id) => window.__tetradPlayTest.rpc('play_takeback', { p_game: id, p_action: 'ask' }), g)).toMatchObject({ ok: false, error: 'not_last' });
    await a.locator('#gm-takeback').click();
    await expect(a.locator('#gm-takeback')).toBeDisabled();
    await expect(a.locator('#gm-takeback')).toContainText('Запрос отправлен');
    await expect(a.locator('#gm-status')).toContainText('Ждём ответа');
    await expect(b.locator('#gm-offer')).toContainText('Соперник просит вернуть ход');
    await expect(b.locator('#gm-status')).toContainText('просит вернуть ход');
    await shot(b, 'online-takeback-incoming.png');
    await shot(a, 'online-takeback-waiting.png');
    // nobody moves meanwhile (the asker's turn is not here, the opponent must answer first)
    await tapMove(b, 'e7', 'e5', true);
    await b.waitForTimeout(600);
    expect(await dbMoves(W, g)).toEqual(['e2e4']);
    // the asker cannot accept his own request
    expect(await a.evaluate((id) => window.__tetradPlayTest.rpc('play_takeback', { p_game: id, p_action: 'accept' }), g)).toMatchObject({ ok: false, error: 'no_request' });
    expect(await dbMoves(W, g)).toEqual(['e2e4']);

    // «Отклонить»: nothing changes, a pause before the next request
    await b.locator('[data-gm="tbno"]').click();
    await expect(a.locator('#gm-status')).toContainText('отклонил');
    await expect(a.locator('#gm-takeback')).toBeDisabled();
    await expect(a.locator('#gm-takeback')).toContainText('через');
    expect(await dbMoves(W, g)).toEqual(['e2e4']);
    await expect(a.locator('#gm-takeback')).toBeEnabled({ timeout: 20000 }); // the pause (10 s) is over

    // «Принять»: both boards go back, the asker is to move again
    await a.locator('#gm-takeback').click();
    await expect(b.locator('[data-gm="tbyes"]')).toBeVisible();
    await b.locator('[data-gm="tbyes"]').click();
    await expect.poll(() => dbMoves(W, g)).toEqual([]);
    await expect.poll(() => moves(a)).toEqual([]);
    await expect.poll(() => moves(b)).toEqual([]);
    await expect(a.locator('#gm-status')).toContainText('Ваш ход');
    await expect(a.locator('#gm-takeback')).toContainText('осталось 2');
    // the game goes on from the same position on both phones
    await tapMove(a, 'd2', 'd4');
    await expect.poll(() => moves(b)).toEqual(['d4']);
    await tapMove(b, 'd7', 'd5', true);
    await expect.poll(() => moves(a)).toEqual(['d4', 'd5']);
    expect(A.errors).toEqual([]); expect(B.errors).toEqual([]);
  } finally { await W.close(); }
});

test('online game: until the cloud has the update the button is simply absent', async ({ browser }) => {
  const W = await playWorld();
  try {
    const A = await W.open(browser, 'a', { phone: true });
    const B = await W.open(browser, 'b', { phone: true });
    // the old server does not know «tb_ok»
    for (const P of [A, B]) await P.page.evaluate(() => { const t = window.__tetradPlayTest, o = t.rpc; t.rpc = async (fn, a) => { const r = await o(fn, a); if (fn === 'play_get' && r) delete r.tb_ok; return r; }; });
    await startGame(W, A, B);
    await tapMove(A.page, 'e2', 'e4');
    await expect.poll(() => moves(B.page)).toEqual(['e4']);
    await expect(A.page.locator('#gm-takeback')).toBeHidden();
    await expect(B.page.locator('#gm-takeback')).toBeHidden();
    expect(A.errors).toEqual([]); expect(B.errors).toEqual([]);
  } finally { await W.close(); }
});
