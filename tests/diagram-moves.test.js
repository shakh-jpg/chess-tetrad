// The moves of a diagram that stays a record of its own: they are the ones printed after it, not a
// line put together from another game of the page. Invented games only.
import { describe, it, expect } from 'vitest';
import { Chess } from '../src/core/chess.js';
import { readTextGames, applyTextGames } from '../src/scan/text-games.js';
import { mergeScanItems, scanItemsFrom } from '../src/scan/to-items.js';
import { confirmResult } from '../src/scan/review.js';

const PLACE = '8/5pk1/6p1/3r4/8/1P6/P4PK1/3R4', B = PLACE + ' b - - 0 1', W = PLACE + ' w - - 0 1';
// printed: «1...Rc5 2.Rd7 Rc2 3.a4 Ra2 4.Kg3»; the page reader made White's moves up from elsewhere
const PRINTED = ['Rc5', 'Rd7', 'Rc2', 'a4', 'Ra2', 'Kg3'], TEXT = 'ⓓ0 ⓜ 1...♖c5 2.♖d7 ♖c2 3.a4 ♖a2 4.♔g3';
const WRONG = '1. Rxd5 Kf6 2. Rd7 Ke6';
const list = (t) => t.split(' ').filter((x) => !/^\d/.test(x)).map((san) => ({ san, sure: true }));
const diagram = (o) => Object.assign({ id: '3:0', page: 3, index: 0, fen: W, side: 'w', sideKnown: false, valid: true, status: 'new', task: false, moves: WRONG, movesList: list(WRONG) }, o);
async function read(r, text) { const g = await readTextGames([{ page: 3, text: text || TEXT }], [r], {}); return applyTextGames([r], g.games, [3]); }
const sans = (r) => r.movesList.map((m) => m.san);

describe('moves of a single diagram', () => {
  it('the printed moves tell whose move it is, when the scan only guessed', async () => {
    const r = diagram({});
    expect(await read(r)).toEqual([]);
    expect(sans(r)).toEqual(PRINTED);
    expect([r.fen, r.side]).toEqual([B, 'b']);
    expect(scanItemsFrom([r], 'Книга')[0]).toMatchObject({ startFen: B, text: r.moves });
    expect(scanItemsFrom([r], 'Книга')[0].note).toContain('Ход чёрных');
  });
  it('a side printed in the book or set by the coach stays; the moves that do not fit it are «под вопросом»', async () => {
    const r = diagram({ sideKnown: true });
    await read(r);
    expect(r.fen).toBe(W);
    expect(sans(r)).toEqual(list(WRONG).map((m) => m.san));
    expect(r.movesList.some((m) => m.sure)).toBe(false);
    expect(scanItemsFrom([r], 'Книга')[0].doubt.map((d) => d.path.length)).toEqual([1, 2, 3, 4]);
  });
  it('moves the text does not confirm are all «под вопросом», without the page text they stay as read', async () => {
    const r = diagram({}), old = diagram({});
    applyTextGames([r], [], [3]); applyTextGames([old], [], []);
    expect(r.movesList.some((m) => m.sure)).toBe(false);
    expect(r.movesDoubt).toHaveLength(4);
    expect(old.movesList.every((m) => m.sure)).toBe(true);
  });
  it('a check on the way does not hide the «?» of the moves after it', () => {
    const r = diagram({ fen: B, side: 'b', moves: '', movesList: [] }), text = '1... Rd2 2. Rxd2 g5 3. Rd7 Kf6 4. Rd6+ Ke5 5. Rh6', path = ['Rd2', 'Rxd2', 'g5', 'Rd7', 'Kf6', 'Rd6', 'Ke5'];
    applyTextGames([r], [{ id: '3:0', start: 'diagram', members: ['3:0'], keys: {}, lines: [{ fen: B, text }], doubt: [{ line: 0, path }] }], [3]);
    expect(r.movesList.filter((m) => !m.sure).map((m) => m.san)).toEqual(['Ke5']);
  });
  it('the second reading finds nothing to change and is not made again', async () => {
    const r = diagram({}), state = {}, pages = [{ page: 3, text: TEXT }];
    applyTextGames([r], (await readTextGames(pages, [r], state)).games, [3]);
    const res = await readTextGames(pages, [r], state);
    expect(r.side).toBe('b');
    expect(res.read).toBe(0);
    expect(applyTextGames([r], res.games, [3])).toEqual([]);
  });
});

describe('a diagram already confirmed', () => {
  it('moves of another game are put right, with «?», once', async () => {
    const r = diagram({ status: 'confirmed', movesSeen: true });
    expect(await read(r)).toEqual([r]);
    expect(sans(r)).toEqual(PRINTED);
    expect(r.status).toBe('confirmed');
    expect(r.movesSeen).toBeUndefined();
    expect(await read(r)).toEqual([]);
  });
  it('a line that begins as printed, «Без ходов» and a side the coach set are left alone', async () => {
    const good = '1... Rc5 2. Rd7', a = diagram({ status: 'confirmed', fen: B, side: 'b', moves: good, movesList: list(good) });
    const b = diagram({ status: 'confirmed', noMoves: true, moves: '', movesList: [] }), c = diagram({ status: 'confirmed', sideKnown: true });
    for (const r of [a, b, c]) { const was = [r.fen, r.moves]; expect(await read(r)).toEqual([]); expect([r.fen, r.moves]).toEqual(was); }
    expect(c.movesList.every((m) => m.sure)).toBe(true);
  });
  it('its record in the book follows, the statistics stay', async () => {
    const r = diagram({ status: 'confirmed' }), book = { items: scanItemsFrom([r], 'Книга') };
    delete book.items[0].autoText; book.items[0].stat = { tries: 2 }; // a record saved before 24.12
    await read(r);
    expect(mergeScanItems(book, scanItemsFrom([r], 'Книга'))).toMatchObject({ added: 0, updated: 1 });
    expect(book.items[0]).toMatchObject({ startFen: B, text: r.moves, autoText: r.moves, stat: { tries: 2 } });
    expect(book.items[0].textWas).toBeUndefined();
  });
  it('a record whose moves the coach changed is not touched', async () => {
    const r = diagram({ status: 'confirmed' }), book = { items: scanItemsFrom([r], 'Книга') };
    delete book.items[0].autoText; book.items[0].text = '1. Rxd5 {моё} Kh6';
    await read(r);
    expect(mergeScanItems(book, scanItemsFrom([r], 'Книга')).updated).toBe(0);
    expect(book.items[0]).toMatchObject({ startFen: W, text: '1. Rxd5 {моё} Kh6' });
    const own = { items: scanItemsFrom([r], 'Книга') }; own.items[0].text = '1... Kf6';
    mergeScanItems(own, scanItemsFrom([r], 'Книга'));
    expect(own.items[0].text).toBe('1... Kf6');
  });
});

describe('«?» of the moves in the book', () => {
  const doubted = () => diagram({ fen: B, side: 'b', moves: '1... Rc5 2. Rd7', movesList: [{ san: 'Rc5', sure: true }, { san: 'Rd7', sure: false }], movesDoubt: [['Rc5', 'Rd7']] });
  it('confirmed all at once (the moves are not shown) they stay, one by one they go', () => {
    const r = doubted(), book = { items: [] };
    confirmResult(r);
    mergeScanItems(book, scanItemsFrom([r], 'Книга'));
    expect(book.items[0].doubt).toEqual([{ line: -1, path: ['Rc5', 'Rd7'] }]);
    confirmResult(r, true);
    mergeScanItems(book, scanItemsFrom([r], 'Книга'));
    expect(book.items[0].doubt).toBeUndefined();
    confirmResult(r);
    expect(scanItemsFrom([r], 'Книга')[0].doubt).toHaveLength(1);
  });
  it('the moves of the test line are legal', () => {
    const c = new Chess(B); PRINTED.forEach((m) => expect(c.move(m)).toBeTruthy());
  });
});
