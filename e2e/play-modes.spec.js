// «Играть»: blind (the engine and the hall) and one colour (the hall). Online games run on the real SQL.
import { test, expect } from '@playwright/test';
import { openApp, goSection } from './helpers.js';
import { pickMode, playWorld, playMove, playSquare, poll, PHONE } from './play-helpers.js';

const pcs = (page, c) => page.locator('#gm-wrap use.pc' + (c ? '.' + c : ''));
const shot = async (page, name) => { if (process.env.SHOTS) await page.screenshot({ path: process.env.SHOTS + '/' + name + '.png', fullPage: true }); };
const noOverflow = (page) => page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth);

test.describe('phone, engine', () => {
  test.use({ viewport: PHONE.viewport, hasTouch: true });
  test('blind: no pieces, the move in words, a wrong move tells nothing more; a reload keeps it; the pieces come back at the end', async ({ page }) => {
    await page.addInitScript(() => { window.__tetradPlayTest = { botMoves: ['f2f3', 'g2g4'] }; });
    const errors = await openApp(page);
    await goSection(page, 'play');
    await shot(page, 'home-phone');
    await pickMode(page, 'engine-blind');
    await page.locator('[data-color="b"]').click();
    await shot(page, 'engine-card');
    await page.locator('#pl-engine-go').click();
    await expect(page.locator('#gm-last')).toHaveText('Соперник: 1. f3');
    await expect(pcs(page)).toHaveCount(0);
    await expect(page.locator('#gm-wrap .hl-last, #gm-wrap .dot')).toHaveCount(0);
    await shot(page, 'blind-phone');
    for (const [f, t] of [['e7', 'e4'], ['e4', 'e5'], ['e2', 'e4']]) { // too far; an empty square; the other side's pawn
      await playMove(page, f, t, true);
      await expect(page.locator('#toast')).toContainText('Так пойти нельзя.');
      await expect(page.locator('#gm-wrap .dot, #gm-wrap .dot-cap, #gm-wrap .hl-sel')).toHaveCount(0);
    }
    await playMove(page, 'e7', 'e5', true);
    await expect(page.locator('#gm-last')).toHaveText('Соперник: 2. g4');
    await page.reload();
    await goSection(page, 'play');
    await expect(page.locator('#gm-last')).toHaveText('Соперник: 2. g4');
    await expect(pcs(page)).toHaveCount(0);
    await page.locator('[data-gm="first"]').click(); // an earlier position is hidden too
    await expect(pcs(page)).toHaveCount(0);
    await page.locator('[data-gm="last"]').click();
    expect(await noOverflow(page)).toBe(true);
    // by dragging over the empty board
    const a = await playSquare(page, 'd8', true), b = await playSquare(page, 'h4', true);
    await page.mouse.move(a.x, a.y); await page.mouse.down(); await page.mouse.move(b.x, b.y, { steps: 4 }); await page.mouse.up();
    await expect(page.locator('#gm-status')).toHaveText('Вы выиграли: мат.');
    await expect(pcs(page)).toHaveCount(32);
    await expect(page.locator('#gm-last')).toBeHidden();
    expect(errors).toEqual([]);
  });
});

test.describe('hall', () => {
  let W;
  test.beforeEach(async () => { W = await playWorld(); });
  test.afterEach(async () => { await W.close(); });
  async function startHall(c, mode) {
    await goSection(c, 'play');
    await pickMode(c, mode === 'normal' ? 'hall' : mode === 'blind' ? 'hall-blind' : 'hall-colour');
    if (mode === 'black') await c.locator('[data-hcolour="black"]').click();
    await c.locator('#pl-hall-new').click();
    await expect(c.locator('[data-hs-s]')).toHaveCount(4);
    for (const i of [2, 3]) await c.locator('[data-hs-s]').nth(i).uncheck();
    await c.locator('[data-hs="pair"]').click();
    await c.locator('#hs-tc').selectOption('5+3');
    if (mode === 'white') await c.locator('[data-hmode="white"]').click();
    await expect(c.locator('#hs-tc')).toHaveValue('5+3'); // the choice of the mode keeps the clock
    await c.locator('[data-hs="start"]').click();
  }

  test('one colour on two phones: 32 white pieces for both, no dots, a capture; the coach sees the usual colours; the end shows them to all', async ({ browser }) => {
    test.setTimeout(120000);
    const [C, A, B] = await Promise.all([W.open(browser, 'coach'), W.open(browser, 'a', { phone: true }), W.open(browser, 'b', { phone: true })]);
    const c = C.page, a = A.page, b = B.page;
    await startHall(c, 'white');
    await expect(c.locator('.hall-head')).toContainText('все белые');
    await shot(c, 'hall-coach');
    for (const p of [a, b]) {
      await goSection(p, 'play'); await poll(p);
      await expect(pcs(p, 'w')).toHaveCount(32);
      await expect(pcs(p, 'b')).toHaveCount(0);
      await expect(p.locator('#gm-mode')).toContainText('одним цветом');
    }
    await shot(b, 'one-colour-phone');
    // the opponent's piece is chosen like an own one: nothing gives it away
    const q = await playSquare(a, 'e7'); await a.mouse.click(q.x, q.y);
    await expect(a.locator('#gm-wrap .hl-sel')).toHaveCount(1);
    await expect(a.locator('#gm-wrap .dot, #gm-wrap .dot-cap')).toHaveCount(0);
    await playMove(a, 'e2', 'e4');
    await expect(b.locator('#gm-moves .gm-mv')).toHaveText(['e4']);
    await playMove(b, 'd7', 'd5', true);
    await expect(a.locator('#gm-moves .gm-mv')).toHaveText(['e4', 'd5']);
    await playMove(a, 'e4', 'd5');
    await expect(b.locator('#gm-moves .gm-mv')).toHaveText(['e4', 'd5', 'exd5']);
    await expect(pcs(b, 'w')).toHaveCount(31);
    await expect(c.locator('.hall-mini use.pc.b')).toHaveCount(15);
    await c.locator('.hall-card').click();
    await expect(pcs(c, 'b')).toHaveCount(15);
    await expect(c.locator('#gm-mode')).toHaveText('У учеников все фигуры белые.');
    await b.locator('#gm-resign').click(); await b.locator('#gm-resign-yes').click();
    for (const p of [a, b]) { await expect(pcs(p, 'b')).toHaveCount(15); await expect(pcs(p, 'w')).toHaveCount(16); }
    for (const x of [C, A, B]) expect(x.errors).toEqual([]);
  });

  test('blind in the hall; before the update of the cloud: a clear message, an ordinary hall still starts', async ({ browser }) => {
    test.setTimeout(120000);
    const [C, A, B] = await Promise.all([W.open(browser, 'coach'), W.open(browser, 'a'), W.open(browser, 'b')]);
    await startHall(C.page, 'blind');
    await expect(C.page.locator('.hall-mini use.pc')).toHaveCount(32);
    for (const p of [A.page, B.page]) { await goSection(p, 'play'); await poll(p); await expect(p.locator('#gm-last')).toHaveText('Ходов пока нет'); await expect(pcs(p)).toHaveCount(0); }
    await playMove(A.page, 'g1', 'f3');
    await expect(B.page.locator('#gm-last')).toHaveText('Соперник: 1. Кf3');
    await expect(A.page.locator('#gm-last')).toHaveText('Вы: 1. Кf3');
    await shot(B.page, 'blind-desktop');
    await A.page.locator('#gm-resign').click(); await A.page.locator('#gm-resign-yes').click();
    await expect(pcs(B.page)).toHaveCount(32);

    await W.P.sql('drop function public.play_start_hall_mode(text, integer, integer, jsonb, uuid, text, text)');
    await C.page.locator('[data-hv="home"]').click();
    await startHall(C.page, 'black');
    await expect(C.page.locator('#hs-st')).toContainText('Этот режим ещё не включён в облаке');
    await C.page.locator('[data-hs="back"]').click();
    await startHall(C.page, 'normal');
    await expect(C.page.locator('.hall-card')).toHaveCount(1);
    for (const x of [C, A, B]) expect(x.errors).toEqual([]);
  });
});
