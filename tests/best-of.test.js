// The better of two readings of a scanned book, per game (scan/best-of.js): the text-first tree
// (scan/book-text.js) against the diagram links (scan/game-moves.js). Books here are generated
// (tests/synth-book.js) or made up by hand, never real ones.
import { describe, it, expect } from 'vitest';
import { better, linksMayWin, readingUnits, decide, applyPicks, unitOf, pickOther, hasOther, textScore, linksScore, linkRuns, linksSnapshot, keepBetterLinks } from '../src/scan/best-of.js';
import { scanGroups } from '../src/scan/games.js';
import { readGameMoves } from '../src/scan/game-moves.js';
import { readBookGames } from '../src/scan/book-text.js';
import { makeBook } from './synth-book.js';
import { Chess } from '../src/core/chess.js';

const S = (linked, unsure, moves) => ({ linked, unsure, moves });

describe('best of two: which reading wins', () => {
  it('more diagrams confirmed by moves wins; on a tie fewer moves «под вопросом»', () => {
    expect(better(S(3, 50, 90), S(2, 0, 20))).toBe('text');
    expect(better(S(2, 0, 90), S(5, 9, 20))).toBe('links');
    expect(better(S(4, 10, 26), S(4, 3, 20))).toBe('links');
    expect(better(S(3, 5, 77), S(3, 0, 68))).toBe('text'); // the links lose the moves after the last diagram
    expect(better(S(4, 3, 90), S(4, 3, 20))).toBe('text'); // a full tie: the text (it has the variations)
  });
  it('a reading without moves never wins over one with moves', () => {
    expect(better(S(0, 105, 107), S(0, 0, 0))).toBe('text');
    expect(better(S(0, 0, 0), S(2, 1, 6))).toBe('links');
    expect(better(S(1, 0, 4), null)).toBe('text'); // the links not read
  });
  it('the links are read only where they could win', () => {
    expect(linksMayWin(S(3, 0, 40), 3)).toBe(false); // they reach at most 3: a tie, and the text has nothing doubtful
    expect(linksMayWin(S(3, 5, 40), 3)).toBe(true); // a tie with fewer doubtful moves is possible
    expect(linksMayWin(S(3, 5, 40), 4)).toBe(true);
    expect(linksMayWin(S(0, 0, 0), 2)).toBe(true);
    expect(linksMayWin(S(0, 0, 0), 0)).toBe(false); // no group of linked diagrams
  });
});

// a game of random legal moves and three diagrams on it (positions after plies 6, 12 and 18)
function smallGame() {
  const c = new Chess(), fens = [];
  const sans = ['e4', 'e5', 'Nf3', 'Nc6', 'Bb5', 'a6', 'Ba4', 'Nf6', 'O-O', 'Be7', 'Re1', 'b5', 'Bb3', 'd6', 'c3', 'O-O', 'h3', 'Nb8'];
  sans.forEach((s, i) => { c.move(s); if ((i + 1) % 6 === 0) fens.push(c.fen()); });
  return { sans, fens };
}
const diag = (id, page, index, fen, extra) => Object.assign({ id, page, index, fen, side: fen.split(' ')[1], sideKnown: true, valid: true, status: 'new', task: false, tg: '' }, extra);

describe('best of two: units of the book', () => {
  it('a text game and a run of linked diagrams that share a diagram are one unit', () => {
    const { fens } = smallGame();
    const R = [diag('0:0', 0, 0, fens[0]), diag('0:1', 0, 1, fens[1]), diag('1:0', 1, 0, fens[2])];
    // the text read a game with the first two diagrams only
    const games = [{ id: 'g1', members: ['0:0', '0:1'], keys: { '0:0': { line: 0, path: [] }, '0:1': { line: 0, path: ['a', 'b'] } }, lines: [{ fen: fens[0], text: '' }], main: 6, vars: 0, unsure: 4 }];
    expect(linkRuns(R).map((m) => m.map((r) => r.id))).toEqual([['0:0', '0:1', '1:0']]);
    const units = readingUnits(R, games);
    expect(units).toHaveLength(1);
    expect(units[0].ids).toEqual(['0:0', '0:1', '1:0']);
    expect(units[0].text).toEqual({ linked: 1, unsure: 4, moves: 6 });
    expect(units[0].bound).toBe(3);
  });
  it('diagrams of pages without text keep their own reading (no unit)', () => {
    const { fens } = smallGame();
    const R = [diag('0:0', 0, 0, fens[0], { tg: undefined }), diag('0:1', 0, 1, fens[1], { tg: undefined })];
    expect(readingUnits(R, [])).toHaveLength(0);
  });
  it('the links scored: a link that reaches its diagram joins both, the opening reaches the first', () => {
    const { fens } = smallGame();
    const m = [diag('a', 0, 0, fens[0]), diag('b', 0, 1, fens[1]), diag('c', 1, 0, fens[2])];
    m[0].lead = { ok: true, sig: 'start>' + fens[0].split(' ')[0] + ' ' + fens[0].split(' ')[1], moves: new Array(6).fill({}), unsure: 1 };
    const sig = (a, b) => a.fen.split(' ')[0] + ' ' + a.fen.split(' ')[1] + '>' + b.fen.split(' ')[0] + ' ' + b.fen.split(' ')[1];
    m[1].seg = { ok: true, sig: sig(m[0], m[1]), moves: new Array(6).fill({}), unsure: 0 };
    m[2].seg = { ok: false, sig: sig(m[1], m[2]), moves: [], unsure: 0 };
    expect(linksScore([m])).toEqual({ linked: 2, unsure: 1, moves: 12 });
  });
});

describe('best of two: a text game no diagram confirms', () => {
  it('has all its moves «под вопросом» (an opening read sure may still be an OCR slip)', () => {
    const start = 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1';
    const R = [diag('0:0', 0, 0, start)];
    const games = [{ id: 'g1', members: ['0:0'], keys: { '0:0': { line: 0, path: [] } }, lines: [{ fen: start, text: '1. e4 e6 2. Bd3 (2. d4 d5) 2... Bd6' }], doubt: [{ line: 0, path: ['e4', 'e6', 'Bd3', 'Bd6'] }], main: 4, vars: 2, unsure: 1 }];
    const units = decide(readingUnits(R, games), {});
    expect(units[0].pick).toBe('text');
    expect(units[0].text).toEqual({ linked: 0, unsure: 6, moves: 6 });
    expect(games[0].doubt.map((d) => d.path.join(' '))).toContain('e4');
    expect(games[0].doubt.map((d) => d.path.join(' '))).toContain('e4 e6 d4 d5');
    // the same again changes nothing
    decide(units, {});
    expect(games[0].doubt).toHaveLength(6);
  });
  it('a game that reaches a diagram keeps its sure moves', () => {
    const { fens } = smallGame();
    const R = [diag('0:0', 0, 0, fens[0]), diag('0:1', 0, 1, fens[1])];
    const games = [{ id: 'g1', members: ['0:0', '0:1'], keys: { '0:0': { line: 0, path: [] }, '0:1': { line: 0, path: ['a', 'b'] } }, lines: [{ fen: fens[0], text: '' }], doubt: [], main: 6, vars: 0, unsure: 0 }];
    const units = decide(readingUnits(R, games), {});
    expect(units[0].text.unsure).toBe(0);
    expect(games[0].doubt).toEqual([]);
  });
});

describe('«Сверить связи диаграмм»: the links read again on the older text of the pages', () => {
  const sg = (a, b) => a.fen.split(' ')[0] + ' ' + a.fen.split(' ')[1] + '>' + b.fen.split(' ')[0] + ' ' + b.fen.split(' ')[1];
  const seg = (a, b, ok, unsure) => ({ ok, sig: sg(a, b), moves: [{ san: 'x', sure: true }, { san: 'y', sure: !unsure }], unsure: unsure || 0 });
  it('a group keeps the better of its two readings of the links', () => {
    const { fens } = smallGame();
    const g1 = [diag('0:0', 0, 0, fens[0]), diag('0:1', 0, 1, fens[1]), diag('1:0', 1, 0, fens[2])];
    const g2 = [diag('2:0', 2, 0, fens[0]), diag('2:1', 2, 1, fens[1])];
    g1[1].seg = seg(g1[0], g1[1], true); g1[2].seg = seg(g1[1], g1[2], true); // both links reached
    g2[1].seg = seg(g2[0], g2[1], true, 1);
    const saved = linksSnapshot([g1, g2]);
    // read again: g1 now reaches one diagram less, g2 reaches as many with nothing doubtful
    g1[2].seg = seg(g1[1], g1[2], false); g2[1].seg = seg(g2[0], g2[1], true, 0);
    expect(keepBetterLinks(saved)).toBe(1);
    expect(linksScore([g1]).linked).toBe(3); // the earlier reading is back
    expect(linksScore([g2])).toEqual({ linked: 2, unsure: 0, moves: 2 }); // the new one stays
  });
});

describe('best of two: a game from the PDF text layer (no OCR slips)', () => {
  // a made-up game from move 1 to its result; the diagram shows a position of another opening,
  // so the text reaches no diagram (the unit has nothing linked)
  function read(text, layer) {
    const c = new Chess(); ['d4', 'd5', 'c4', 'e6', 'Nc3', 'Nf6', 'Bg5', 'Be7'].forEach((s) => c.move(s));
    const R = [diag('0:0', 0, 0, c.fen())];
    const games = readBookGames([{ page: 0, text, layer }], R);
    games.forEach((g) => { R[0].tg = g.id; });
    const units = decide(readingUnits(R, games), {});
    return { games, units };
  }
  const GAME = 'ⓗ ⓜ 1.e4 e5 2.Nf3 Nc6 3.Bb5 a6 4.Ba4 Nf6 5.O-O Be7 6.Re1 b5 ⓓ0 7.Bb3 d6 8.c3 O-O 9.h3 Nb8 10.d4 Nbd7 1-0';
  it('keeps the sure moves of a clean game (legal, from move 1 to the result, nothing made up)', () => {
    const { games, units } = read(GAME, true);
    expect(games).toHaveLength(1);
    expect(games[0].clean).toBe(true);
    expect(units[0].text.linked).toBe(0);
    expect(units[0].text.moves).toBe(20);
    expect(units[0].text.unsure).toBeLessThan(20);
    expect(units[0].text.unsure).toBe(games[0].unsure); // the reading's own marks stay as they were
  });
  it('the same text read by OCR: all moves «под вопросом»', () => {
    const { games, units } = read(GAME, false);
    expect(games[0].clean).toBe(false);
    expect(units[0].text).toEqual({ linked: 0, unsure: 20, moves: 20 });
  });
  it('a text-layer game without a clear end or with a move made up stays all «под вопросом»', () => {
    const open = read(GAME.replace(' 1-0', ''), true); // the scanned pages end in the middle of the game
    expect(open.games[0].clean).toBe(false);
    expect(open.units[0].text.unsure).toBe(open.units[0].text.moves);
    const gap = read(GAME.replace(' 4.Ba4 Nf6', ' 4.Ba4'), true); // a move the rules must make up
    expect(gap.games[0].clean).toBe(false);
    expect(gap.units[0].text.unsure).toBe(gap.units[0].text.moves);
  });
});

describe('best of two: the pick on the diagrams and the coach\'s «Другая разборка»', () => {
  function setup() {
    const { fens } = smallGame();
    const R = [diag('0:0', 0, 0, fens[0], { tg: 'g1' }), diag('0:1', 0, 1, fens[1], { tg: 'g1' })];
    const game = { id: 'g1', members: ['0:0', '0:1'], keys: { '0:0': { line: 0, path: [] }, '0:1': { line: 1, path: [] } }, lines: [{ fen: fens[0], text: '' }, { fen: fens[1], text: '', rid: '0:1' }], main: 3, vars: 0, unsure: 3, missing: [], doubt: [], start: 'diagram', found: 1, total: 2 };
    R[0].tgame = game;
    const sig = (a, b) => a.fen.split(' ')[0] + ' w>' + b.fen.split(' ')[0] + ' w';
    R[0].lead = { ok: false, sig: 'x', moves: [] };
    R[1].seg = { ok: true, sig: sig(R[0], R[1]), moves: new Array(6).fill({ san: 'e4', sure: true }), unsure: 0 };
    return { R, game };
  }
  it('the links win here: the diagrams go to the links (r.rd), the text game is not offered', () => {
    const { R, game } = setup();
    const units = decide(readingUnits(R, [game]), {});
    expect(units[0].auto).toBe('links');
    applyPicks(R, units);
    expect(R.every((r) => r.rd === 'links')).toBe(true);
    const gs = scanGroups(R);
    expect(gs).toHaveLength(1);
    expect(gs[0].text).toBeUndefined(); // a group of the links
    expect(hasOther(units[0])).toBe(true);
  });
  it('the coach takes the other reading; it stays with the diagrams', () => {
    const { R, game } = setup();
    const picks = {};
    let units = decide(readingUnits(R, [game]), picks);
    expect(pickOther(unitOf(units, '0:1'), picks)).toBe('text');
    expect(picks).toEqual({ '0:0': 'text', '0:1': 'text' });
    units = decide(readingUnits(R, [game]), picks);
    expect(units[0].pick).toBe('text');
    expect(units[0].coach).toBe(true);
    applyPicks(R, units);
    expect(R.some((r) => r.rd)).toBe(false);
    expect(scanGroups(R)[0].text).toBe(game);
  });
  it('a run of the links does not jump over a game read from the text', () => {
    const { fens } = smallGame();
    // a (links) - b (text game) - c (links): a and c must not become one group
    const R = [diag('a', 0, 0, fens[0], { rd: 'links' }), diag('b', 0, 1, fens[1], { tg: 'g' }), diag('c', 0, 2, fens[2], { rd: 'links' })];
    expect(scanGroups(R).filter((g) => !g.text)).toHaveLength(0);
  });
});

describe('best of two on generated books', () => {
  // the best of both confirms at least as many diagrams as either reading, in every book
  [[7101, { notation: 'fig', noise: 1.5, games: 2 }], [7102, { notation: 'en', style: 'paren', lang: 'en', noise: 1, games: 2 }]].forEach(([seed, opts]) => {
    it('is never worse than either reading (' + opts.notation + ')', () => {
      const book = makeBook(seed, opts);
      const R = book.diagrams.map((d) => Object.assign({}, d, { tg: '' }));
      const games = readBookGames(book.pages, R);
      games.forEach((g) => g.members.forEach((id) => { const r = R.find((x) => x.id === id); if (r) r.tg = g.id; }));
      const units = readingUnits(R, games);
      units.forEach((u) => u.groups.forEach((m) => readGameMoves(m, book.pages)));
      decide(units, {});
      const best = units.reduce((a, u) => a + (u.pick === 'links' ? u.links.linked : u.text.linked), 0);
      expect(best).toBeGreaterThanOrEqual(textScore(games).linked);
      expect(best).toBeGreaterThanOrEqual(linksScore(units.flatMap((u) => u.groups)).linked);
      units.forEach((u) => { if (u.links) expect(u.pick === 'links' ? u.links.linked : u.text.linked).toBe(Math.max(u.links.linked, u.text.linked)); });
    }, 120000);
  });
});
