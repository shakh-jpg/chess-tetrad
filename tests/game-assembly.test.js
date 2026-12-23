// Game assembly from the book text (scan/book-text.js): the OCR's type marks (ⓜ bold / ⓥ regular),
// results and move numbers are often wrong; the rules here keep a game together anyway. The games
// are made up for the tests, not from a book.
import { describe, it, expect, afterEach } from 'vitest';
import { readBookGames, splitBook, P, START_FEN } from '../src/scan/book-text.js';
import { Chess } from '../src/core/chess.js';

var GAME = 'e4 e5 Nf3 Nc6 Bc4 Bc5 c3 Nf6 d3 d6 O-O O-O Re1 a6 Bb3 Ba7 h3 h6 Nbd2 Re8 Nf1 Be6'.split(' ');

/** The position after the first k plies of `sans` (from the start). @param {string[]} sans @param {number} k */
function fenAfter(sans, k) { var c = new Chess(); for (var i = 0; i < k; i++) c.move(sans[i]); return c.fen(); }

/** Plies [from, to) of GAME as book text: «1.e4 e5 2.Nf3», a black first ply as «N...». @param {number} from @param {number} to */
function moves(from, to) {
  var out = [];
  for (var i = from; i < to; i++) {
    var n = Math.floor(i / 2) + 1;
    if (i % 2 === 0) out.push(n + '.' + GAME[i]);
    else out.push(i === from ? n + '...' + GAME[i] : GAME[i]);
  }
  return out.join(' ');
}

/** A diagram after ply k of `sans` (side as the scan saw it: `side`, or the right one, `known` false: no □/■). */
function diag(id, sans, k, o) {
  o = o || {};
  var fen = fenAfter(sans, k);
  if (o.side) { var p = fen.split(' '); p[1] = o.side; fen = p.join(' '); }
  return { id: '0:' + id, page: 0, index: id, fen: fen, side: fen.split(' ')[1], sideKnown: o.known !== false, valid: true, status: 'confirmed' };
}

/** @param {any} g */
function mainSans(g) { return g.dbg.filter(function (x) { return x.main && x.line === 0; }).map(function (x) { return x.san; }); }

describe('game assembly: a game kept together when the OCR misreads type, results and numbers', function () {
  afterEach(function () { P.debug = false; });

  it('splits an ellipsis glued to a move («15…h6», «21….Nd5») and a square glued to the next number («a613.»)', function () {
    expect(splitBook('15…h6')).toEqual(['15...', 'h6']);
    expect(splitBook('21….♘d5')).toEqual(['21...', '♘d5']);
    expect(splitBook('…e5,')).toEqual(['e5,']);
    expect(splitBook('a613.b4')).toEqual(['a6', '13.', 'b4']);
    // a square with a figurine read as a digit («Rc83») is not cut
    expect(splitBook('♖c83')).toEqual(['♖c83']);
  });

  it('a game whose first moves the OCR marked regular type starts from move 1, not from its first diagram', function () {
    P.debug = true;
    var text = 'ⓗ ⓥ ' + moves(0, 6) + ' ⓜ ' + moves(6, 10) + ' ⓓ0 ' + moves(10, 16) + ' ⓓ1';
    var R = [diag(0, GAME, 10), diag(1, GAME, 16)];
    var gs = readBookGames([{ page: 0, text: text }], R);
    expect(gs.length).toBe(1);
    expect(gs[0].start).toBe('start');
    expect(gs[0].lines[0].fen).toBe(START_FEN);
    expect(mainSans(gs[0])).toEqual(GAME.slice(0, 16));
    expect(gs[0].found).toBe(2);
  });

  it('a few bare moves named in the comments are «?»; a longer variation keeps its marks', function () {
    var R = [diag(0, GAME, 10), diag(1, GAME, 16)];
    var read = function (v) { return readBookGames([{ page: 0, text: 'ⓜ ' + moves(0, 10) + ' ⓓ0 ⓜ ' + moves(10, 13) + ' ⓥ ' + v + ' ⓜ ' + '7...a6 ' + moves(14, 16) + ' ⓓ1' }], R)[0]; };
    var short = read('(7...Bg4)');
    expect(short.vars).toBe(1);
    expect(short.doubt.map(function (d) { return d.path[d.path.length - 1]; })).toEqual(['Bg4']);
    var long = read('(7...Bg4 8.h3 Bh5 9.Nbd2)');
    expect(long.vars).toBe(4);
    expect(long.doubt).toEqual([]);
    expect(read('(7...Bg4 8.h3 Bh5)').doubt.length).toBe(3);
  });

  it('moves named after the diagram of a variation are «?»; the diagram confirms only the moves up to it', function () {
    var line = GAME.slice(0, 13).concat(['Bg4', 'h3', 'Bh5', 'Nbd2', 'g5']);
    var text = 'ⓜ ' + moves(0, 10) + ' ⓓ0 ⓜ ' + moves(10, 13) + ' ⓥ (7...Bg4 8.h3 Bh5 ⓓ1 ⓥ 9.Nbd2 g5) ⓜ 7...a6 ' + moves(14, 16) + ' ⓓ2';
    var R = [diag(0, GAME, 10), diag(1, line, 16), diag(2, GAME, 16)];
    var g = readBookGames([{ page: 0, text: text }], R)[0];
    expect(g.found).toBe(3);
    expect(g.doubt.map(function (d) { return d.path[d.path.length - 1]; })).toEqual(['Nbd2', 'g5']);
  });

  it('… also after the result of the game before and some words (no header)', function () {
    P.debug = true;
    var text = 'ⓜ 1.d4 d5 ⓡ слова между партиями ⓥ ' + moves(0, 6) + ' ⓜ ' + moves(6, 10) + ' ⓓ0 ' + moves(10, 16) + ' ⓓ1';
    var R = [diag(0, GAME, 10), diag(1, GAME, 16)];
    var g = readBookGames([{ page: 0, text: text }], R).find(function (x) { return x.members.indexOf('0:0') >= 0; });
    expect(g.start).toBe('start');
    expect(mainSans(g)).toEqual(GAME.slice(0, 16));
  });

  it('after the result of a game, a game from «1.» without a header starts there (in a book with headers)', function () {
    var other = 'd4 d5 c4 e6 Nc3 Nf6'.split(' ');
    var text = 'ⓗ ⓜ 1.d4 d5 2.c4 e6 3.Nc3 Nf6 ⓓ0 ⓡ ' + 'ⓜ ' + moves(0, 10) + ' ⓓ1 ' + moves(10, 14) + ' ⓓ2';
    var R = [diag(0, other, 6), diag(1, GAME, 10), diag(2, GAME, 14)];
    var gs = readBookGames([{ page: 0, text: text }], R);
    var g = gs.find(function (x) { return x.members.indexOf('0:1') >= 0; });
    expect(g).toBeTruthy();
    expect(g.start).toBe('start');
    expect(g.found).toBe(2);
    expect(g.lines[0].text.indexOf('1. e4 e5')).toBe(0);
  });

  it('a result in regular type ends a variation, not the game', function () {
    var text = 'ⓗ ⓜ ' + moves(0, 5) + ' ⓥ 3.Bb5 a6 4.Ba4 ⓡ ⓜ 3...Bc5 4.c3 Nf6 ⓓ0 ' + moves(8, 14) + ' ⓓ1';
    var R = [diag(0, GAME, 8), diag(1, GAME, 14)];
    var gs = readBookGames([{ page: 0, text: text }], R);
    expect(gs.length).toBe(1);
    expect(gs[0].start).toBe('start');
    expect(gs[0].found).toBe(2);
    expect(gs[0].lines.length).toBe(1);
  });

  it('a result in regular type followed by words and a new «1.» still ends the game', function () {
    var other = 'd4 d5 c4 e6 Nc3 Nf6 Bg5 Be7 e3 O-O Nf3 h6'.split(' ');
    var text = 'ⓗ ⓜ ' + moves(0, 10) + ' ⓓ0 ⓥ 6.O-O ⓡ слова после партии ⓜ 1.d4 d5 2.c4 e6 3.Nc3 Nf6 4.Bg5 Be7 5.e3 O-O 6.Nf3 h6 ⓓ1';
    var R = [diag(0, GAME, 10), diag(1, other, 12)];
    var gs = readBookGames([{ page: 0, text: text }], R);
    expect(gs.length).toBe(2);
    var g = gs.find(function (x) { return x.members.indexOf('0:1') >= 0; });
    expect(g.start).toBe('start');
    expect(g.found).toBe(1);
  });

  it('a result closed by «)» ends a variation, not the game (no type marks)', function () {
    var text = 'ⓗ ' + moves(0, 5) + ' (3.Bb5 a6 4.Ba4 1-0) 3...Bc5 4.c3 Nf6 ⓓ0 ' + moves(8, 14) + ' ⓓ1';
    var R = [diag(0, GAME, 8), diag(1, GAME, 14)];
    var gs = readBookGames([{ page: 0, text: text }], R);
    expect(gs.length).toBe(1);
    expect(gs[0].start).toBe('start');
    expect(gs[0].found).toBe(2);
  });

  it('a diagram without □/■ is met with black to move although the number after it lost its dots («6.» for «6...»)', function () {
    P.debug = true;
    var text = 'ⓗ ⓜ ' + moves(0, 9) + ' ⓓ0 6.d6 ' + moves(10, 16) + ' ⓓ1';
    // the scan took white to move (no marker): the position is the one after 5.d3
    var R = [diag(0, GAME, 9, { side: 'w', known: false }), diag(1, GAME, 16)];
    var g = readBookGames([{ page: 0, text: text }], R)[0];
    expect(g.lines.length).toBe(1);
    expect(mainSans(g)).toEqual(GAME.slice(0, 16));
    expect(g.found).toBe(2);
  });

  it('main-line moves the OCR marked regular type are read when their numbers go on with the game', function () {
    P.debug = true;
    var text = 'ⓗ ⓜ ' + moves(0, 4) + ' ⓥ ' + moves(4, 12) + ' ⓓ0 ⓜ ' + moves(12, 18) + ' ⓓ1';
    var R = [diag(0, GAME, 12), diag(1, GAME, 18)];
    var g = readBookGames([{ page: 0, text: text }], R)[0];
    expect(g.lines.length).toBe(1);
    expect(mainSans(g)).toEqual(GAME.slice(0, 18));
    expect(g.found).toBe(2);
  });

  it('a move named right before a diagram that shows the position before it does not break the game', function () {
    P.debug = true;
    // «… 5.d3 (5...d6 lost) 6.O-O [diagram of the position before it] 6...O-O 7.Re1 …»
    var text = 'ⓗ ⓜ ' + moves(0, 9) + ' 6.O-O ⓥ и ⓓ0 ⓜ ' + moves(11, 16) + ' ⓓ1';
    var R = [diag(0, GAME, 10), diag(1, GAME, 16)];
    var g = readBookGames([{ page: 0, text: text }], R)[0];
    expect(g.lines.length).toBe(1);
    expect(mainSans(g)).toEqual(GAME.slice(0, 16));
    expect(g.found).toBe(2);
  });

  it('a variation without brackets whose last move is misread as bold: that move is not taken for the main line', function () {
    P.debug = true;
    // a variation replacing 5.d3, its moves made up by a fixed rule from the legal moves
    var vr = GAME.slice(0, 8), c = new Chess(fenAfter(GAME, 8));
    for (var k = 0; k < 6; k++) { var ms = c.moves(); var m = ms[(k * 9 + 2) % ms.length]; c.move(m); vr.push(m); }
    var vw = [];
    for (var i = 8; i < vr.length; i++) vw.push((i % 2 === 0 ? (Math.floor(i / 2) + 1) + '.' : '') + vr[i]);
    var last = vw.pop();
    var text = 'ⓗ ⓜ ' + moves(0, 9) + ' ⓥ ' + vw.join(' ') + ' ⓜ ' + last + ' ⓓ0 ⓜ ' + moves(9, 16) + ' ⓓ1 ' + moves(16, 20) + ' ⓓ2';
    var R = [diag(0, vr, vr.length), diag(1, GAME, 16), diag(2, GAME, 20)];
    var g = readBookGames([{ page: 0, text: text }], R)[0];
    expect(g.lines.length).toBe(1);
    expect(mainSans(g)).toEqual(GAME.slice(0, 20));
    expect(g.found).toBe(3);
  });

  it('a variation printed without brackets (its number goes back) is skipped; its diagram does not restart the game', function () {
    P.debug = true;
    var vr = GAME.slice(0, 7).concat('d6 d4 exd4 cxd4 Bb4+ Bd2 Bxd2+ Nbxd2 Nf6'.split(' '));
    // the variation in regular type, its last move misread as bold, then its diagram
    var text = 'ⓗ ⓜ ' + moves(0, 8) + ' ⓥ 4...d6 5.d4 exd4 6.cxd4 Bb4+ 7.Bd2 Bxd2+ 8.Nbxd2 ⓜ 8...Nf6 ⓓ0 ⓜ ' + moves(8, 14) + ' ⓓ1 ' + moves(14, 18) + ' ⓓ2';
    var R = [diag(0, vr, vr.length), diag(1, GAME, 14), diag(2, GAME, 18)];
    var g = readBookGames([{ page: 0, text: text }], R)[0];
    expect(g.lines.length).toBe(1);
    expect(mainSans(g)).toEqual(GAME.slice(0, 18));
    expect(g.found).toBe(3);
    expect(g.keys['0:0'].off).toBe(true);
  });
});
