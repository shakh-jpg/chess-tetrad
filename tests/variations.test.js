// Variations of a scanned game (scan/book-text.js): long, nested, out of order, spoiled by the OCR.
// The game is made up for the tests, not from a book.
import { describe, it, expect, afterEach, vi } from 'vitest';
import { readBookGames, splitBook, P } from '../src/scan/book-text.js';
import { Chess } from '../src/core/chess.js';

// the reading is slow when all the test files run at once
vi.setConfig({ testTimeout: 30000 });

var GAME = 'e4 e5 Nf3 Nc6 Bc4 Bc5 c3 Nf6 d3 d6 O-O O-O Re1 a6 Bb3 Ba7 h3 h6 Nbd2 Re8 Nf1 Be6'.split(' ');

/** The position after these moves from the start. @param {string[]} sans */
function fenAfter(sans) { var c = new Chess(); sans.forEach(function (m) { if (!c.move(m)) throw new Error('illegal ' + m); }); return c.fen(); }
/** Plies [from, to) of GAME as book text. @param {number} from @param {number} to */
function moves(from, to) {
  var out = [];
  for (var i = from; i < to; i++) {
    var n = Math.floor(i / 2) + 1;
    out.push(i % 2 === 0 ? n + '.' + GAME[i] : i === from ? n + '...' + GAME[i] : GAME[i]);
  }
  return out.join(' ');
}
/** @param {number} id @param {string[]} sans */
function diag(id, sans) { var fen = fenAfter(sans); return { id: '0:' + id, page: 0, index: id, fen: fen, side: fen.split(' ')[1], sideKnown: true, valid: true, status: 'confirmed' }; }

/**
 * Reads the game with a text put in after 7.Re1 (black to move).
 * @param {string} text the variations as printed, in regular type; «ⓓ3» is a diagram inside them
 * @param {string} [shown] the moves from 7... on that lead to the diagram ⓓ3
 */
function read(text, shown) {
  P.debug = true;
  var R = [diag(0, GAME.slice(0, 10)), diag(1, GAME.slice(0, 16)), diag(2, GAME)];
  if (shown) R.push(diag(3, GAME.slice(0, 13).concat(shown.split(' '))));
  var gs = readBookGames([{ page: 0, text: 'ⓗ ⓜ ' + moves(0, 10) + ' ⓓ0 ⓜ ' + moves(10, 13) + ' ⓥ ' + text + ' ⓜ ' + moves(13, 16) + ' ⓓ1 ⓜ ' + moves(16, 22) + ' ⓓ2' }], R);
  expect(gs.length).toBe(1);
  // the variations never change the game itself
  expect(gs[0].dbg.filter(function (n) { return n.main; }).map(function (n) { return n.san; })).toEqual(GAME);
  expect(gs[0].found).toBe(R.length);
  return lines(gs[0].dbg);
}
/** The variations from 7... on, «?» after a doubtful move. @param {any[]} dbg */
function lines(dbg) {
  /** @type {Object<string, string>} */ var mark = {};
  dbg.forEach(function (n) { mark[n.path] = n.san + (n.sure ? '' : '?'); });
  var paths = dbg.filter(function (n) { return !n.main; }).map(function (n) { return n.path; });
  return paths.filter(function (p) { return !paths.some(function (q) { return q.indexOf(p + ' ') === 0; }); }).map(function (p) {
    var ps = p.split(' ');
    return ps.map(function (m, i) { return mark[ps.slice(0, i + 1).join(' ')]; }).slice(13).join(' ');
  }).sort();
}

describe('splitBook: words the OCR ran together', function () {
  it('splits two moves glued together', function () {
    expect(splitBook('17.♖xe8♖xe8 18.♕a1')).toEqual(['17.', '♖xe8', '♖xe8', '18.', '♕a1']);
    expect(splitBook('9.h4♖a7')).toEqual(['9.', 'h4', '♖a7']);
    expect(splitBook('14.Лfb1Лab8')).toEqual(['14.', 'Лfb1', 'Лab8']);
  });
  it('drops the sign of a novelty and a dash before a move number', function () {
    expect(splitBook('7...exf4!N 8.♘h4')).toEqual(['7...', 'exf4!', '8.', '♘h4']);
    expect(splitBook('7...exf4!N8.♘h4')).toEqual(['7...', 'exf4!', '8.', '♘h4']);
    expect(splitBook('—5... ♖g8')).toEqual(['5...', '♖g8']);
  });
  it('leaves promotions, long notation and results alone', function () {
    expect(splitBook('40.e8♕ d5')).toEqual(['40.', 'e8♕', 'd5']);
    expect(splitBook('40.e8N')).toEqual(['40.', 'e8N']);
    expect(splitBook('1.e2-e4 ♘g1-f3')).toEqual(['1.', 'e2-e4', '♘g1-f3']);
    expect(splitBook('1-0')).toEqual(['1-0']);
  });
});

describe('variations of a scanned game', function () {
  afterEach(function () { P.debug = false; });

  it('moves and numbers glued together are read as printed', function () {
    expect(read('7...Bxf2+ 8.Kxf2 Ng4+9.Kg1♕f6 10.Qe2')).toEqual(['Bxf2 Kxf2 Ng4 Kg1 Qf6 Qe2']);
  });

  it('one word spoiled by the OCR does not end the variation, everything from it on is «?»', function () {
    // 11.Bb3 printed, «Bb8» read: no such move
    expect(read('(7...Bxf2+ 8.Kxf2 Ng4+ 9.Kg1 Qf6 10.Qe2 Na5 11.Bb8 Nxb3 12.axb3 Bd7)')).toEqual(['Bxf2 Kxf2 Ng4 Kg1 Qf6 Qe2 Na5 Bb3? Nxb3? axb3? Bd7?']);
  });

  it('one move the OCR lost is put in when only one fits, everything from it on is «?»', function () {
    // 11.Bb3 Nxb3 12.axb3: «Nxb3» is missing
    expect(read('(7...Bxf2+ 8.Kxf2 Ng4+ 9.Kg1 Qf6 10.Qe2 Na5 11.Bb3 12.axb3 Bd7 13.h3 Nh6)')).toEqual(['Bxf2 Kxf2 Ng4 Kg1 Qf6 Qe2 Na5 Bb3 Nxb3? axb3? Bd7? h3? Nh6?']);
  });

  it('stops where several moves are missing: the moves after the gap are not put at a wrong number', function () {
    // 11.… 12.… are missing: 13.h3 is legal right after 10...Na5, but it is not move 11
    expect(read('(7...Bxf2+ 8.Kxf2 Ng4+ 9.Kg1 Qf6 10.Qe2 Na5 13.h3 Nh6)')).toEqual(['Bxf2 Kxf2 Ng4 Kg1 Qf6 Qe2 Na5']);
  });

  it('a black move whose number lost its dots («7.» for «7...») is found, with «?»', function () {
    expect(read('7.Bxf2+ 8.Kxf2 Ng4+ 9.Kg1')).toEqual(['Bxf2? Kxf2? Ng4? Kg1?']);
  });

  it('… and a diagram after it takes the «?» away', function () {
    expect(read('7.Bxf2+ 8.Kxf2 Ng4+ 9.Kg1 ⓓ3', 'Bxf2+ Kxf2 Ng4+ Kg1')).toEqual(['Bxf2 Kxf2 Ng4 Kg1']);
  });

  it('a variation that goes on from one printed later is found on a second look, with «?»', function () {
    expect(read('(9.Kg1 Qf6 10.Qe2 Na5) (7...Bxf2+ 8.Kxf2 Ng4+)')).toEqual(['Bxf2? Kxf2? Ng4? Kg1? Qf6? Qe2? Na5?']);
  });

  it('the same number printed again is another move there, not the next one', function () {
    expect(read('7...Bxf2+ 8.Kxf2 Ng4+ 9.Kg1 Qf6 9...Qh4 10.Qe2')).toEqual(['Bxf2 Kxf2 Ng4 Kg1 Qf6', 'Bxf2 Kxf2 Ng4 Kg1 Qh4 Qe2']);
  });

  it('a move after «или» stands instead of the move before it', function () {
    expect(read('7...Bxf2+ 8.Kxf2 Ng4+ 9.Kg1 или Ke2 Qf6')).toEqual(['Bxf2 Kxf2 Ng4 Ke2 Qf6', 'Bxf2 Kxf2 Ng4 Kg1']);
  });

  it('text outside the brackets that goes on from a move inside them is «?»', function () {
    var got = read('(7...Bxf2+ 8.Kxf2 Ng4+ 9.Kg1) 9.Ke2 Qf6 10.h3 Nh6 11.d4');
    expect(got).toContain('Bxf2 Kxf2 Ng4 Ke2? Qf6? h3? Nh6? d4?');
  });

  it('a variation off a doubtful move of the game is doubtful too', function () {
    // the last diagram is not reached, so the moves of the game before it are «?»
    P.debug = true;
    var gs = readBookGames([{ page: 0, text: 'ⓗ ⓜ ' + moves(0, 10) + ' ⓓ0 ⓜ ' + moves(10, 16) + ' ⓓ1 ⓜ ' + moves(16, 18) + ' ⓥ (8.Be3 Bxe3 9.fxe3 Bg4 10.Nbd2 Qe7 11.Qe2)' }],
      [diag(0, GAME.slice(0, 10)), diag(1, GAME.slice(0, 16).concat(['a4', 'b5', 'h3']))]);
    expect(gs[0].missing).toEqual(['0:1']);
    expect(gs[0].dbg.filter(function (n) { return n.main && n.san === 'a6'; })[0].sure).toBe(false);
    expect(lines(gs[0].dbg)).toEqual(['a6? Be3? Bxe3? fxe3? Bg4? Nbd2? Qe7? Qe2?']);
  });

  it('a bare move printed after the game went on does not go on from the old variation for sure', function () {
    P.debug = true;
    // 8...Kh8 is printed before 8.Be3, the move it answers; it also fits the variation read before
    var gs = readBookGames([{ page: 0, text: 'ⓗ ⓜ ' + moves(0, 13) + ' ⓥ 7...Bg4 8.Nbd2 Qd7 9.Nf1 Rae8 ⓜ ' + moves(13, 16) + ' ⓓ0 ⓥ 9...Kh8 ⓜ ' + moves(16, 22) + ' ⓓ1' }],
      [diag(0, GAME.slice(0, 16)), diag(1, GAME)]);
    expect(lines(gs[0].dbg)).toEqual(['Bg4 Nbd2 Qd7 Nf1 Kh8?', 'Bg4 Nbd2 Qd7 Nf1 Rae8']);
  });
});
