// Books of exercises: numbered diagrams, their answers at the end of the book. Invented texts only.
import { describe, it, expect } from 'vitest';
import { isShiftedRussian, fromCp1251, fixStrings } from '../src/scan/text-fix.js';
import { answerMarks, pageNumbers, labelLayer, placeAnswers } from '../src/scan/answers.js';
import { readTextGames, applyTextGames } from '../src/scan/text-games.js';
import { scanItemsFrom } from '../src/scan/to-items.js';
import { moveSpans } from '../src/scan/moves.js';
import { coachPasswordOk } from '../src/sync/code.js';

// Russian text as such a font gives it: the cp1251 bytes shown as Latin-1
const shifted = (s) => s.replace(/[А-я]/g, (c) => String.fromCharCode(c.charCodeAt(0) - 0x410 + 0xc0));
const word = (text, x0, y0, w) => ({ text, x0, y0, x1: x0 + (w || text.length * 10), y1: y0 + 20 });
const line = (text, x, y) => { let at = x; return text.split(' ').map((t) => { const w = word(t, at, y); at = w.x1 + 8; return w; }); };

describe('text layers with the wrong characters', () => {
  it('Russian shown as Latin-1 is put right, other languages stay', () => {
    const ru = shifted('Белые начинают и выигрывают фигуру после точного удара');
    expect(isShiftedRussian([ru])).toBe(true);
    expect(fromCp1251(ru)).toBe('Белые начинают и выигрывают фигуру после точного удара');
    for (const s of ['Weiß zieht und gewinnt über die schöne Öffnung', 'Le roi noir est exposé à un échec très gênant', 'Обычный русский текст книги'])
      expect(fixStrings([s])).toEqual([s]);
  });
  it('a piece sign counts only before a move', () => {
    expect(fixStrings(['1. \u00a5:c3 \u00a3d8+'])).toEqual(['1. ♗:c3 ♕d8+']);
    expect(fixStrings(['\u00a4', 'f3'])).toEqual(['♘', 'f3']);
    expect(fixStrings(['It costs \u00a35 in London'])).toEqual(['It costs \u00a35 in London']);
  });
  it('a pawn capture by files alone belongs to the moves of a text layer', () => {
    const w = line('1... ♗b5 2. ab ♕:e2#', 0, 0);
    expect(moveSpans(w, true)[0]).toMatchObject({ x0: 0, x1: w[w.length - 1].x1 });
    const end = line('1. ♗b5 a6 2. ab', 0, 0), x1 = (clean) => moveSpans(end, clean)[0].x1;
    expect([x1(true), x1(false) < x1(true)]).toEqual([end[4].x1, true]);
  });
});

describe('the numbers and the answers of a page', () => {
  const boards = [{ x: 100, y: 100, w: 300, h: 300 }, { x: 500, y: 100, w: 300, h: 300 }];
  it('the number at the corner of every board, one after another', () => {
    const labels = [word('№7', 60, 95, 30), word('№8', 460, 95, 30)];
    expect(pageNumbers(labels, boards)).toEqual(['7', '8']);
    expect(labelLayer(labels, boards)).toBe(true);
    expect(pageNumbers([word('№7', 60, 95, 30), word('№12', 460, 95, 30)], boards)).toBe(null);
    expect(pageNumbers(labels.slice(1), boards)).toBe(null);
  });
  it('the ranks along a board are not numbers', () => {
    const ranks = boards.flatMap((b) => [8, 7, 6, 5, 4, 3, 2, 1].map((n, i) => word(String(n), b.x - 15, b.y + 8 + i * 37, 10)));
    expect(pageNumbers(ranks, boards)).toBe(null);
  });
  it('headings and answers are marked, a paragraph with a number is not', () => {
    const w = [...line('Тест № 4', 300, 0), ...line('№ 3 Иванов – Петров, Город, 1994', 0, 40), ...line('1. ♘f3 ♗g4', 0, 80), ...line('12. Конь стоит плохо и уйдёт', 0, 120), ...line('594. Сидоров,', 0, 160), ...line('Город, 1970.', 0, 200)];
    expect(answerMarks(w, w, () => '').map((m) => m.text)).toEqual(['ⓣ4', 'ⓐ3', 'ⓐ594']);
  });
  it('a heading cut by the two columns is found across the page', () => {
    const a = word('Тест', 350, 0), b = word('№', 420, 0), c = word('2', 440, 0);
    expect(answerMarks([a, word('текст', 0, 60), b, c], [a, b, c, word('текст', 0, 60)], () => '').map((m) => m.text)).toEqual(['ⓣ2']);
  });
});

// three invented positions: a rook endgame, a mate on the back rank, Black takes a knight
const FENS = ['8/5pk1/6p1/3r4/8/1P6/P4PK1/3R4', '6k1/5ppp/8/8/8/8/5PPP/3R2K1', '6k1/5ppp/2n5/8/3N4/8/5PPP/6K1'];
const book = () => FENS.map((f, i) => ({ id: '1:' + i, page: 1, index: i, number: String(i + 1), fen: f + ' w - - 0 1', side: 'w', sideKnown: false, valid: true, status: 'new', task: false, moves: '', movesList: [] }));
const PUZZLES = 'ⓣ1 ⓓ0 1. ? ⓓ1 1. ? ⓓ2 1... ? ';
const ANSWERS = 'ⓣ1 ⓐ1{White=Иванов&Black=Петров} ⓜ 1. ♖:d5 ⓐ2 ⓥ 1. ♖d8# ⓐ3 ⓜ 1... ♘:d4 ⓥ и у чёрных лишняя фигура ';
async function solve(answers, R = book()) {
  const g = await readTextGames([{ page: 1, text: PUZZLES, layer: true }, { page: 9, text: answers, layer: true }], R, {});
  applyTextGames(R, g.games, [1, 9]);
  return R;
}
const sans = (R) => R.map((r) => (r.movesList || []).map((m) => m.san).join(' '));

describe('answers at the end of the book', () => {
  it('every exercise gets its own solution, its side to move and its players', async () => {
    const R = await solve(ANSWERS);
    expect(sans(R)).toEqual(['Rxd5', 'Rd8#', 'Nxd4']);
    expect(R.map((r) => r.side)).toEqual(['w', 'w', 'b']);
    expect(R[0].tags).toMatchObject({ White: 'Иванов', Black: 'Петров' });
    expect(scanItemsFrom(R, 'Сборник')[0].title).toContain('Иванов');
  });
  it('the answers of another test are not taken', () => {
    const p = [{ page: 1, text: PUZZLES }, { page: 9, text: ANSWERS.replace('ⓣ1', 'ⓣ2') }];
    expect(placeAnswers(p, book()).some((x) => x.exercise)).toBe(false);
  });
  it('a move impossible in the position is not made up', async () => {
    const R = await solve(ANSWERS.replace('♖d8#', '♕h5'));
    expect(sans(R)).toEqual(['Rxd5', '', 'Nxd4']);
  });
  it('two diagrams with one number get no answer; two answers are no list', () => {
    const p = [{ page: 1, text: PUZZLES }, { page: 9, text: ANSWERS }], R = book();
    R[1].number = '1';
    expect(placeAnswers(p, R).some((x) => x.exercise)).toBe(false);
    expect(placeAnswers([p[0], { page: 9, text: ANSWERS.split('ⓐ3')[0] }], book()).some((x) => x.exercise)).toBe(false);
  });
  it('a book without answers stays as it was, no mark is left in the text', () => {
    const plain = [{ page: 1, text: 'ⓓ0 ⓜ 1. ♖d8#' }];
    expect(placeAnswers(plain, book())).toBe(plain);
    expect(placeAnswers([{ page: 1, text: PUZZLES }, { page: 9, text: ANSWERS }], []).map((x) => x.text).join('')).not.toMatch(/[ⓣⓐ]/);
  });
});

describe('the password of a coach', () => {
  it('ten characters with letters and digits, as the server asks', () => {
    expect(['short1', 'longpassword', '1234567890', 'пароль12345'].map(coachPasswordOk)).toEqual([false, false, false, false]);
    expect(coachPasswordOk('invented-pass-7')).toBe(true);
  });
});
