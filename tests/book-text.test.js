// «Text first» reading of game books (scan/book-text.js) and what is built on it: the games on
// the scan results (scan/text-games.js), the book item (scan/to-items.js), diagrams inside
// variations (core/key-lines.js), the page clean-up (scan/prep.js) and page layout helpers
// (scan/page-text.js). Books here are generated (tests/synth-book.js), never real ones.
import { describe, it, expect } from 'vitest';
import { makeBook, score } from './synth-book.js';
import { readBookGames, bookPlan, readTextSegment, bookStream, segments, gameStart, START_FEN } from '../src/scan/book-text.js';
import { readTextGames, applyTextGames, fixTextMove, clearTextFix } from '../src/scan/text-games.js';
import { scanGroups, mergeGroup, splitGroup, splitAt } from '../src/scan/games.js';
import { gameItemFromText, scanUpdate } from '../src/scan/to-items.js';
import { keyNode, keyRows, pathNode, offMain } from '../src/core/key-lines.js';
import { Core } from '../src/core/index.js';
import { binarize, despeckle, skewAngle, rotate, columns, regionOf } from '../src/scan/prep.js';
import { detectAlphabet, structureMarks, markedPage, readingLines, goodLayer } from '../src/scan/page-text.js';
import { canonToken } from '../src/scan/moves.js';
import { Chess } from '../src/core/chess.js';

// held-out seeds: the reader's parameters were fixed on seeds 1000–1040 (calibration), these differ
var BOOKS = [
  [7001, { notation: 'fig', style: 'bold', lang: 'ru', noise: 0.5 }],
  [7002, { notation: 'en', style: 'paren', lang: 'en', noise: 0.5 }],
  [7003, { notation: 'ru-long', style: 'paren', lang: 'ru', noise: 0.5 }],
  [7004, { notation: 'de-long', style: 'table', lang: 'de', headers: true, full: 1, noise: 0.5 }]
];

describe('book-text: generated books', function () {
  BOOKS.forEach(function (b) {
    it('reads the games of a ' + b[1].notation + '/' + b[1].style + ' book', function () {
      var book = makeBook(b[0], b[1]);
      var games = readBookGames(book.pages, book.diagrams);
      var s = score(book, games);
      // every game of the book is found, puzzles never join a game
      expect(s.games).toBeGreaterThanOrEqual(s.truthGames - 1);
      expect(s.puzzlesIn).toBe(0);
      // most moves are read right; a move left unmarked is almost never wrong
      expect(s.right / s.moves).toBeGreaterThan(0.75);
      expect(s.wrongSure).toBeLessThanOrEqual(Math.max(2, s.sure * 0.03));
      // diagrams are found in the moves (main line or variations)
      expect(s.found / s.diagrams).toBeGreaterThan(0.5);
    }, 60000);
  });

  it('a clean book: all games, all diagrams, nothing in doubt that is wrong', function () {
    var book = makeBook(7010, { notation: 'en', style: 'paren', lang: 'en', noise: 0, foreign: 0 });
    var games = readBookGames(book.pages, book.diagrams);
    var s = score(book, games);
    expect(s.games).toBe(s.truthGames);
    expect(s.wrongSure).toBe(0);
    expect(s.found).toBe(s.diagrams);
    expect(s.right).toBe(s.moves);
  }, 60000);

  it('a game from move 1 starts at the initial position', function () {
    var book = makeBook(7011, { notation: 'en', style: 'paren', lang: 'en', noise: 0, full: 1, foreign: 0 });
    var games = readBookGames(book.pages, book.diagrams);
    expect(games.length).toBeGreaterThan(0);
    games.forEach(function (g) { expect(g.start).toBe('start'); expect(g.lines[0].fen.split(' ')[0]).toBe(START_FEN.split(' ')[0]); });
  }, 60000);

  it('the plan keys change only for the segment whose diagram changed', function () {
    var book = makeBook(7012, { notation: 'en', style: 'paren', lang: 'en', noise: 0 });
    var a = bookPlan(book.pages, book.diagrams);
    expect(a.segs.length).toBeGreaterThan(1);
    var d = book.diagrams.find(function (x) { return !x.task; });
    d.join = 'no';
    var b = bookPlan(book.pages, book.diagrams);
    var same = a.keys.filter(function (k) { return b.keys.indexOf(k) >= 0; }).length;
    expect(same).toBeGreaterThan(0);
    expect(same).toBeLessThan(a.keys.length + (b.keys.length - a.keys.length) + 1);
    expect(b.keys.join()).not.toBe(a.keys.join());
  });

  it('a variation in parentheses goes into the tree, its diagram is found there', function () {
    // 1.e4 e5 2.Nf3 (2.f4 exf4 ⓓ1) 2...Nc6 3.Bb5 a6 ⓓ2
    var c = new Chess(); ['e4', 'e5', 'Nf3', 'Nc6', 'Bb5', 'a6'].forEach(function (m) { c.move(m); });
    var v = new Chess(); ['e4', 'e5', 'f4', 'exf4'].forEach(function (m) { v.move(m); });
    var d0 = { id: 'p:0', page: 0, index: 0, fen: START_FEN, valid: true, status: 'new' };
    var d1 = { id: 'p:1', page: 0, index: 1, fen: v.fen(), valid: true, status: 'new' };
    var d2 = { id: 'p:2', page: 0, index: 2, fen: c.fen(), valid: true, status: 'new' };
    var pages = [{ page: 0, text: 'ⓗ ⓓ0 1. e4 e5 2. Nf3 ( 2. f4 exf4 ⓓ1 ) 2... Nc6 3. Bb5 a6 ⓓ2 ⓡ' }];
    var games = readBookGames(pages, [d0, d1, d2]);
    expect(games.length).toBe(1);
    var g = games[0];
    expect(g.found).toBe(3);
    expect(g.keys['p:1'].off).toBe(true);
    expect(g.keys['p:1'].path).toEqual(['e4', 'e5', 'f4', 'exf4']);
    expect(g.lines[0].text).toContain('(2. f4 exf4)');
  });

  it('cut and segment helpers', function () {
    var pages = [{ page: 0, text: 'ⓗ 1. e4 e5 2. Nf3 Nc6 ⓡ ⓗ 1. d4 d5 ⓡ' }];
    var cls = bookStream(pages, []);
    var segs = segments(cls);
    expect(segs.length).toBe(2);
    var st = gameStart(cls, segs[0][0], segs[0][1]);
    expect(st && st.kind).toBe('start');
    expect(readTextSegment(bookPlan(pages, []), 0)).toEqual([]); // no diagram: no game
  });
});

// a small book: a game from a diagram with three more diagrams on the next page
function smallBook() {
  var c = new Chess(), fens = [];
  ['e4', 'e5', 'Nf3', 'Nc6', 'Bb5', 'a6', 'Ba4', 'Nf6', 'O-O', 'Be7', 'Re1', 'b5', 'Bb3', 'd6'].forEach(function (m, i) { c.move(m); if (i === 3 || i === 7 || i === 13) fens.push(c.fen()); });
  var R = fens.map(function (f, i) { return { id: (i ? 1 : 0) + ':' + (i ? i - 1 : 0), page: i ? 1 : 0, index: i ? i - 1 : 0, fen: f, side: f.split(' ')[1], valid: true, status: 'confirmed' }; });
  var pages = [
    { page: 0, text: 'ⓗ 1. e4 e5 2. Nf3 Nc6 ⓓ0 3. Bb5 a6' },
    { page: 1, text: '4. Ba4 Nf6 ⓓ0 5. O-O Be7 6. Re1 b5 7. Bb3 d6 ⓓ1 ⓡ' }
  ];
  return { R: R, pages: pages };
}

describe('text-games: games on the scan results', function () {
  it('puts the game on its diagrams, groups it, keeps the coach\'s answer', async function () {
    var b = smallBook(), state = {};
    var res = await readTextGames(b.pages, b.R, state);
    expect(res.games.length).toBe(1);
    applyTextGames(b.R, res.games, [0, 1]);
    expect(b.R.every(function (r) { return r.tg === res.games[0].id; })).toBe(true);
    var gs = scanGroups(b.R);
    expect(gs.length).toBe(1);
    expect(gs[0].text).toBeTruthy();
    expect(gs[0].merged).toBe(false);
    mergeGroup(gs[0]);
    expect(scanGroups(b.R)[0].merged).toBe(true);
    // read again (nothing changed): cached, still accepted
    var again = await readTextGames(b.pages, b.R, state);
    expect(again.read).toBe(0);
    // a scan saved by a version with older reading rules (its keys had no version) is read again
    var stale = { tcache: Object.fromEntries(Object.entries(state.tcache).map(function (e) { return [e[0].replace(/^\d+\./, ''), e[1]]; })) };
    expect((await readTextGames(b.pages, b.R, stale)).read).toBe(res.read);
    applyTextGames(b.R, again.games, [0, 1]);
    expect(scanGroups(b.R)[0].merged).toBe(true);
    splitGroup(scanGroups(b.R)[0]);
    expect(scanGroups(b.R).length).toBe(0);
  });

  it('«Отделить отсюда» cuts the text there and reads two games', async function () {
    var b = smallBook(), state = {};
    applyTextGames(b.R, (await readTextGames(b.pages, b.R, state)).games, [0, 1]);
    splitAt(b.R[1]);
    var res = await readTextGames(b.pages, b.R, state);
    expect(res.read).toBeGreaterThan(0);
    applyTextGames(b.R, res.games, [0, 1]);
    expect(b.R[1].tg).not.toBe(b.R[0].tg);
  });

  it('the coach\'s move is kept and the game is read on from it', async function () {
    var b = smallBook(), state = {};
    var g = (await readTextGames(b.pages, b.R, state)).games[0];
    var main = Core.mainLine(Core.parseMovetext(g.lines[0].fen, g.lines[0].text).root);
    expect(fixTextMove(state, g, 1, ['e4', 'Bc4'])).toBe(false); // not a legal line
    expect(fixTextMove(state, g, 4, main.slice(0, 4).map(function (x) { return x.san; }).concat(['Bc4']))).toBe(true);
    var res = await readTextGames(b.pages, b.R, state);
    expect(res.read).toBe(1);
    expect(res.games[0].lines[0].text).toContain('Bc4');
    clearTextFix(state, g.id);
    expect(state.tfix[g.id]).toBeUndefined();
  });

  it('diagrams on pages without text keep the diagram links', function () {
    var b = smallBook();
    applyTextGames(b.R, [], [5]);
    expect(b.R.every(function (r) { return r.tg === undefined; })).toBe(true);
  });
});

describe('to-items: the game item from the text', function () {
  it('one item with keys on its nodes, variations and doubtful moves', async function () {
    var b = smallBook(), state = {};
    b.pages[1].text = '4. Ba4 ( 4. Bxc6 dxc6 ) 4... Nf6 ⓓ0 5. O-O Be7 6. Re1 b5 7. Bb3 d6 ⓓ1 ⓡ';
    applyTextGames(b.R, (await readTextGames(b.pages, b.R, state)).games, [0, 1]);
    var g = scanGroups(b.R)[0];
    mergeGroup(g);
    var it = gameItemFromText(scanGroups(b.R)[0], 'Книга');
    expect(it.type).toBe('game');
    expect(it.text).toContain('(4. Bxc6 dxc6)');
    expect(it.keys.length).toBe(3);
    var root = Core.parseMovetext(it.startFen, it.text).root;
    it.keys.forEach(function (k, i) { expect(keyNode(root, it, i).fen.split(' ')[0]).toBe(b.R[i].fen.split(' ')[0]); });
    expect(Array.isArray(it.doubt)).toBe(true);
    var up = scanUpdate(b.R, b.R, 'Книга');
    expect(up.items.length).toBe(1);
    expect(up.items[0].keys.length).toBe(3);
  });
});

describe('key-lines: a diagram inside a variation', function () {
  var item = {
    type: 'game', startFen: START_FEN, text: '1. e4 e5 2. Nf3 (2. f4 exf4 3. Nf3) 2... Nc6',
    keys: [
      { fen: START_FEN, page: 1, line: -1, ply: 0 },
      { fen: '', page: 1, line: -1, ply: 4, path: ['e4', 'e5', 'f4', 'exf4'], offMain: true },
      { fen: '', page: 2, line: -1, ply: 4, path: ['e4', 'e5', 'Nf3', 'Nc6'] }
    ]
  };
  var v = new Chess(); ['e4', 'e5', 'f4', 'exf4'].forEach(function (m) { v.move(m); }); item.keys[1].fen = v.fen();
  var c = new Chess(); ['e4', 'e5', 'Nf3', 'Nc6'].forEach(function (m) { c.move(m); }); item.keys[2].fen = c.fen();
  it('keyNode follows the path into the variation', function () {
    var root = Core.parseMovetext(item.startFen, item.text).root;
    expect(pathNode(root, ['e4', 'e5', 'f4']).san).toBe('f4');
    expect(pathNode(root, ['e4', 'd5'])).toBe(null);
    // the readers write checks differently: the signs do not matter
    var r2 = Core.parseMovetext(START_FEN, '1. e4 e5 2. Qh5 Nc6 3. Qxf7+ Kxf7').root;
    expect(pathNode(r2, ['e4', 'e5', 'Qh5', 'Nc6', 'Qxf7', 'Kxf7']).san).toBe('Kxf7');
    expect(keyNode(root, item, 1).fen).toBe(v.fen());
    expect(keyNode(root, item, 2).fen).toBe(c.fen());
    expect(offMain(item, 1)).toBe(true);
    expect(offMain(item, 2)).toBe(false);
  });
  it('keyRows: the variation diagram gets the variation\'s moves, the main line is not cut by it', function () {
    var rows = keyRows(item);
    expect(rows.length).toBe(3);
    expect(rows[1].fen).toBe(v.fen());
    expect(rows[1].text).toContain('Nf3');
    expect(rows[0].text).toContain('Nf3');
    expect(rows[0].text).not.toContain('f4');
    expect(rows[2].fen).toBe(c.fen());
  });
});

describe('page clean-up and layout', function () {
  function page(w, h, fill) { var g = new Uint8ClampedArray(w * h).fill(fill); return { width: w, height: h, gray: g }; }
  // letters: ink at irregular places of a text line (not in a regular pattern)
  function ink(x, y) { var v = Math.sin(x * 12.9898 + y * 78.233) * 43758.5453; return v - Math.floor(v) < 0.55; }
  it('binarize: dark text on uneven grey paper becomes black on white', function () {
    var img = page(200, 100, 0);
    for (var y = 0; y < 100; y++) for (var x = 0; x < 200; x++) img.gray[y * 200 + x] = 150 + Math.round(x / 4); // paper gets lighter
    for (y = 40; y < 46; y++) for (x = 20; x < 180; x++) img.gray[y * 200 + x] = 60; // a line of ink
    var bin = binarize(img);
    expect(bin.gray[43 * 200 + 100]).toBe(0);
    expect(bin.gray[10 * 200 + 10]).toBe(255);
    expect(bin.gray[90 * 200 + 190]).toBe(255);
  });
  it('despeckle removes lone specks, keeps strokes', function () {
    var img = page(20, 20, 255);
    img.gray[5 * 20 + 5] = 0;
    for (var x = 2; x < 18; x++) img.gray[12 * 20 + x] = 0;
    var out = despeckle(img);
    expect(out.gray[5 * 20 + 5]).toBe(255);
    expect(out.gray[12 * 20 + 10]).toBe(0);
  });
  it('skewAngle finds the tilt of text rows, rotate undoes it', function () {
    var img = page(400, 300, 255);
    for (var r = 0; r < 8; r++) for (var x = 20; x < 380; x++) { var y = Math.round(40 + r * 30 + x * Math.tan(1.5 * Math.PI / 180)); for (var t = 0; t < 4; t++) img.gray[(y + t) * 400 + x] = 0; }
    var a = skewAngle(img);
    expect(Math.abs(a - 1.5)).toBeLessThan(0.6);
    var back = rotate(img, a);
    expect(Math.abs(skewAngle(back))).toBeLessThan(0.6);
  });
  it('columns: a white gutter in the middle splits the page', function () {
    var img = page(400, 300, 255);
    for (var y = 20; y < 280; y++) for (var x = 20; x < 380; x++) if (y % 12 < 6 && (x < 185 || x > 215) && ink(x, y)) img.gray[y * 400 + x] = 0;
    var cols = columns(img);
    expect(cols.length).toBe(2);
    expect(cols[0].x1).toBeLessThanOrEqual(cols[1].x0);
    // a running head across the gutter at the top of the page does not hide it
    for (y = 4; y < 12; y++) for (x = 40; x < 360; x++) if (ink(x, y)) img.gray[y * 400 + x] = 0;
    expect(columns(img).length).toBe(2);
    // one column of text: one
    var one = page(400, 300, 255);
    for (y = 20; y < 280; y++) for (x = 20; x < 380; x++) if (y % 12 < 6 && ink(x, y)) one.gray[y * 400 + x] = 0;
    expect(columns(one).length).toBe(1);
    // a wide introduction, then two columns: the wide part first, then left and right
    var mix = page(400, 300, 255);
    for (y = 20; y < 280; y++) for (x = 20; x < 380; x++) {
      if (y % 12 >= 6 || !ink(x, y)) continue;
      if (y < 90 || x < 185 || x > 215) mix.gray[y * 400 + x] = 0;
    }
    var reg = columns(mix);
    expect(reg.length).toBe(3);
    expect(reg[0].x1 - reg[0].x0).toBe(400);
    expect(reg[1].x1).toBeLessThanOrEqual(reg[2].x0);
    expect(reg[1].y0).toBeGreaterThan(60);
    expect(regionOf(reg, 100, 40)).toBe(0);
    expect(regionOf(reg, 100, 200)).toBe(1);
    expect(regionOf(reg, 300, 200)).toBe(2);
  });
  it('the alphabet of the moves, results and headers, reading order, the text layer', function () {
    var W = function (text, x, y) { return { text: text, x0: x, y0: y, x1: x + 30, y1: y + 10 }; };
    expect(detectAlphabet([W('Sf3', 0, 0), W('Lb5', 0, 0), W('Te1', 0, 0)])).toBe('german');
    expect(detectAlphabet([W('Кf3', 0, 0), W('Сb5', 0, 0), W('Лe1', 0, 0)])).toBe('russian');
    expect(detectAlphabet([W('Nf3', 0, 0), W('Bb5', 0, 0), W('Re1', 0, 0)])).toBe('latin');
    var marks = structureMarks([W('Ivanov', 0, 0), W('—', 40, 0), W('Petrov', 80, 0), W('1.', 0, 20), W('e4', 40, 20), W('1-0', 80, 20)]);
    expect(marks.map(function (m) { return m.text; }).sort()).toEqual(['ⓗ{White=Ivanov&Black=Petrov}', 'ⓡ']);
    var order = readingLines([W('b', 50, 0), W('a', 0, 1), W('c', 0, 20)], [{ x0: 0, x1: 1000, y0: 0, y1: 1000 }]);
    expect(order.map(function (w) { return w.text; })).toEqual(['a', 'b', 'c']);
    expect(markedPage(['1.e4', 'e5'], [{ x0: 0, y0: 0, x1: 10, y1: 10 }, { x0: 0, y0: 100, x1: 10, y1: 110 }], [{ x: 0, y: 40, w: 50, h: 50 }], [], [{ x0: 0, x1: 1000, y0: 0, y1: 1000 }])).toBe('1.e4 ⓓ0 e5');
    expect(goodLayer([W('Nf3', 0, 0)])).toBe(false);
  });
  it('German letters are read as pieces', function () {
    expect(canonToken('Sf3')).toContain('Nf3');
    expect(canonToken('Lb5')).toContain('Bb5');
  });
});
