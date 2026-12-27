// Plies the OCR lost (scan/book-text.js readMain, «lostPlies»): 1–2 missing half-moves are made up
// by the rules when the words after them read again (or a diagram confirms them); the made-up
// moves stay «под вопросом». The game here is made up for the test, not from a book.
import { describe, it, expect, afterEach } from 'vitest';
import { readBookGames, P, START_FEN } from '../src/scan/book-text.js';
import { Chess } from '../src/core/chess.js';

var GAME = ('d4 Nf6 c4 e6 Nc3 Bb4 Qc2 O-O a3 Bxc3+ Qxc3 b6 Bg5 Bb7 f3 h6 Bh4 d5 e3 Nbd7 cxd5 Nxd5 Bxd8 Nxc3 ' +
  'bxc3 Raxd8 Bd3 c5 Ne2 Ba6 Bxa6 e5 O-O exd4 cxd4 cxd4 Nxd4 Nc5 Rfd1 Rfe8').split(' ');
// the reader writes moves without «+»
var PLAIN = GAME.map(function (m) { return m.replace(/[+#]$/, ''); });

/** Positions after ply k (1-based: after GAME[k - 1]). @param {number} k */
function fenAfter(k) { var c = new Chess(); for (var i = 0; i < k; i++) c.move(GAME[i]); return c.fen(); }

/**
 * The game as bold book text, the plies in `drop` lost (a white ply with its number unless
 * `keepNum`; the black move after a lost white one gets «N...» unless `noDots`), diagrams after
 * the plies in `diags`, the text cut after `upTo` plies and `tail` words added.
 * @param {number[]} drop @param {number[]} diags @param {{ keepNum?: boolean, noDots?: boolean, tail?: string, upTo?: number }} [o]
 */
function book(drop, diags, o) {
  o = o || {};
  var words = ['ⓗ', 'ⓜ'], n = o.upTo || GAME.length;
  for (var i = 0; i < n; i++) {
    var white = i % 2 === 0, num = Math.floor(i / 2) + 1;
    if (drop.indexOf(i) >= 0) { if (white && o.keepNum) words.push(num + '.'); continue; }
    if (white) words.push(num + '.');
    else if (drop.indexOf(i - 1) >= 0 && !o.keepNum && !o.noDots) words.push(num + '...');
    words.push(GAME[i]);
    var k = diags.indexOf(i + 1);
    if (k >= 0) words.push('ⓓ' + k);
  }
  if (o.tail) words.push(o.tail);
  var R = diags.map(function (p, k) { return { id: '0:' + k, page: 0, index: k, fen: fenAfter(p), side: fenAfter(p).split(' ')[1], valid: true, status: 'confirmed' }; });
  return { pages: [{ page: 0, text: words.join(' ') }], R: R };
}

/** The main line of line 0 as SAN (P.debug on). @param {any} g */
function mainSans(g) { return g.dbg.filter(function (x) { return x.main && x.line === 0; }).map(function (x) { return x.san; }); }

describe('lost plies: the reading makes up 1–2 half-moves the OCR lost', function () {
  var probe = P.insProbe;
  afterEach(function () { P.debug = false; P.insProbe = probe; });

  it('a clean text needs nothing made up', { timeout: 30000 }, function () {
    P.debug = true;
    var b = book([], [24, 40]);
    var g = readBookGames(b.pages, b.R)[0];
    expect(mainSans(g)).toEqual(PLAIN);
    expect(g.dbg.filter(function (x) { return x.how === 'ins'; }).length).toBe(0);
    expect(g.found).toBe(2);
  });

  it('one lost black ply (the next number shows the gap) is made up and marked «под вопросом»', function () {
    P.debug = true;
    var b = book([13], [24, 40]);
    var g = readBookGames(b.pages, b.R)[0];
    expect(mainSans(g)).toEqual(PLAIN);
    var ins = g.dbg.filter(function (x) { return x.how === 'ins'; });
    expect(ins.map(function (x) { return x.san; })).toEqual([PLAIN[13]]);
    expect(ins[0].sure).toBe(false);
    expect(g.doubt.some(function (d) { return d.line === 0 && d.path.length === 14 && d.path[13] === PLAIN[13]; })).toBe(true);
    expect(g.found).toBe(2);
    expect(g.lines.length).toBe(1);
  });

  it('one lost white ply with its number, the black move after it with «N...», is made up', function () {
    P.debug = true;
    var b = book([20], [24, 40]);
    var g = readBookGames(b.pages, b.R)[0];
    expect(mainSans(g)).toEqual(PLAIN);
    expect(g.dbg.filter(function (x) { return x.how === 'ins'; }).map(function (x) { return x.san; })).toEqual([PLAIN[20]]);
    expect(g.found).toBe(2);
  });

  it('one lost white ply with its number, no number left before the next word that does not read, is made up', function () {
    P.debug = true;
    var b = book([20], [24, 40], { noDots: true });
    var g = readBookGames(b.pages, b.R)[0];
    expect(mainSans(g)).toEqual(PLAIN);
    expect(g.dbg.filter(function (x) { return x.how === 'ins'; }).map(function (x) { return x.san; })).toEqual([PLAIN[20]]);
    expect(g.found).toBe(2);
  });

  it('two lost plies are made up; the words after them pick the right pair', function () {
    P.debug = true;
    var b = book([22, 23], [30, 40]);
    var g = readBookGames(b.pages, b.R)[0];
    expect(mainSans(g)).toEqual(PLAIN);
    var ins = g.dbg.filter(function (x) { return x.how === 'ins'; });
    expect(ins.map(function (x) { return x.san; })).toEqual([PLAIN[22], PLAIN[23]]);
    ins.forEach(function (x) { expect(x.sure).toBe(false); });
    expect(g.found).toBe(2);
  });

  it('three lost plies are not made up: the line breaks as before', function () {
    P.debug = true;
    var b = book([22, 23, 24], [30, 40]);
    var g = readBookGames(b.pages, b.R)[0];
    expect(mainSans(g)).not.toEqual(PLAIN);
    // never more than two made-up plies in a row
    var run = 0, most = 0;
    g.dbg.filter(function (x) { return x.main && x.line === 0; }).forEach(function (x) { run = x.how === 'ins' ? run + 1 : 0; most = Math.max(most, run); });
    expect(most).toBeLessThanOrEqual(2);
    // the made-up moves are never sure
    g.dbg.filter(function (x) { return x.how === 'ins'; }).forEach(function (x) { expect(x.sure).toBe(false); });
  });

  it('a made-up ply is trusted only when enough words after it read', function () {
    P.debug = true;
    // 5...Bxc3+ lost; after it three words read (6.Qxc3 b6 7.Bg5), then words that are no moves
    var b = book([9], [9], { upTo: 13, tail: 'Kd5 Kd5 Kd5 Kd5' });
    var g = readBookGames(b.pages, b.R)[0];
    // three words are enough by default
    expect(g.dbg.filter(function (x) { return x.how === 'ins'; }).map(function (x) { return x.san; })).toEqual([PLAIN[9]]);
    expect(mainSans(g).slice(0, 13)).toEqual(PLAIN.slice(0, 13));
    // asked for five, the guess is dropped and the line goes on without it
    P.insProbe = 5;
    g = readBookGames(b.pages, b.R)[0];
    expect(g.dbg.filter(function (x) { return x.how === 'ins'; }).length).toBe(0);
    expect(mainSans(g)).not.toContain(PLAIN[10]);
  });

  it('the start is the initial position', function () {
    var b = book([13], [24, 40]);
    expect(readBookGames(b.pages, b.R)[0].lines[0].fen.split(' ')[0]).toBe(START_FEN.split(' ')[0]);
  });
});
