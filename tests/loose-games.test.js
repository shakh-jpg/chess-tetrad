// Games of the page text no diagram stands in, and positions printed with their moves: how they
// reach the review screen and the book. Invented games only.
import { describe, it, expect } from 'vitest';
import { Chess } from '../src/core/chess.js';
import { readTextGames, applyTextGames, looseGames, fixTextMove } from '../src/scan/text-games.js';
import { looseItems, mergeScanItems, scanItemsFrom } from '../src/scan/to-items.js';

function line(seed, n, start) {
  const c = new Chess(start || undefined), out = []; let s = seed;
  for (let i = 0; i < n; i++) { const ms = c.moves(); s = (s * 48271 + 11) % 2147483647; const m = ms[s % ms.length]; out.push({ fen: c.fen(), san: m.replace(/[+#]/g, '') }); c.move(m); }
  return out;
}
const num = (ms) => ms.map((m, i) => (i % 2 ? '' : i / 2 + 1 + '. ') + m.san).join(' ');
const END = '8/8/4k3/8/4P3/4K3/8/6R1 w - - 0 1';
const position = (o) => Object.assign({ id: '3:0', page: 3, index: 0, fen: END, side: 'w', sideKnown: true, valid: true, status: 'new', task: false, moves: '', movesList: [] }, o);

describe('games printed without a diagram', () => {
  const a = line(5, 30), b = line(9, 26);
  async function read() { return (await readTextGames([{ page: 7, text: 'ⓜ № 1. ' + num(a) + ' ⓡ № 2. ' + num(b) }], [], {})).games; }
  it('are listed with their page and number, and become records with moves only', { timeout: 30000 }, async () => {
    const loose = looseGames(await read());
    expect(loose.map((x) => [x.page, x.n])).toEqual([[7, 1], [7, 2]]);
    const items = looseItems(loose, 'Книга', 'fp');
    expect(items.map((x) => x.id)).toEqual(['scan-text-7-1', 'scan-text-7-2']);
    expect(items[0]).toMatchObject({ type: 'game', plies: 30, srcPage: 8, unchecked: true, keys: [] });
    expect(items[0].title).toBe('Партия 1, стр. 8');
  });
  it('added twice they are updated, the moves the coach changed stay', async () => {
    const book = { items: [] }, loose = looseGames(await read());
    expect(mergeScanItems(book, looseItems(loose, 'Книга'), []).added).toBe(2);
    book.items[0].text = '1. e4 e5';
    expect(mergeScanItems(book, looseItems(loose, 'Книга'), [])).toMatchObject({ added: 0, updated: 2 });
    expect(book.items[0].text).toBe('1. e4 e5');
    expect(book.items.length).toBe(2);
  });
});

describe('a position printed with its moves', () => {
  const e = line(4, 8, END), other = new Chess(e[2].fen).moves().map((x) => x.replace(/[+#]/g, '')).find((x) => x !== e[2].san);
  const text = 'ⓓ0 ⓜ ' + num(e.slice(0, 3)) + ' ⓥ (2. ' + other + ') ⓜ 2... ' + e.slice(3).map((m, i) => (i % 2 ? (i + 5) / 2 + '. ' : '') + m.san).join(' ');
  async function read(r) { const g = await readTextGames([{ page: 3, text }], [r], {}); applyTextGames([r], g.games, [3]); return { r, games: g.games }; }
  it('stays a position, with the moves and the variation of the text', async () => {
    const { r, games } = await read(position({}));
    expect(looseGames(games)).toEqual([]);
    expect(r.movesList.map((m) => m.san.replace(/[+#]/g, ''))).toEqual(e.map((m) => m.san));
    expect(r.moves).toContain('(');
    expect(scanItemsFrom([r], 'Книга')[0]).toMatchObject({ type: 'puzzle', plies: 8, text: r.moves });
  });
  it('an exercise too; the coach\'s answers are not touched', async () => {
    expect((await read(position({ task: true }))).r.movesList.length).toBe(8);
    expect((await read(position({ noMoves: true }))).r.movesList.length).toBe(0);
    expect((await read(position({ status: 'confirmed' }))).r.movesList.length).toBe(0);
  });
});

describe('the coach fixes two moves one after the other', () => {
  it('the second fix goes on from the place of the first one, an earlier move cannot be fixed that way', () => {
    const state = {}, start = 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1', game = (ti) => ({ id: 'g', lines: [{ fen: start, ti }] });
    expect(fixTextMove(state, game([1, 2]), 2, ['e4', 'e5', 'Nf3'])).toBe(true);
    expect(state.tfix.g.from).toBe(3);
    expect(fixTextMove(state, game([-1, -1, -1]), 3, ['e4', 'e5', 'Nf3', 'Nc6'])).toBe(true);
    expect(state.tfix.g).toEqual({ sans: ['e4', 'e5', 'Nf3', 'Nc6'], from: 3 });
    expect(fixTextMove(state, game([-1, -1, -1, -1]), 1, ['e4', 'c5'])).toBe(false);
  });
});
