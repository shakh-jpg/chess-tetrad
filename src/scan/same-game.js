// @ts-check
// Can diagram B be a later position of the same game as diagram A? A pure check on two FENs,
// used to suggest «one game» for consecutive diagrams of a scanned book (scan/games.js).
// It only says "possible" or "impossible": pieces can wander anywhere in a few moves, so two
// different games may look reachable (the coach splits them by hand), but material and pawns
// never go back, and that is what separates most games of a book:
//  - no piece type grows except by promotion, and every promoted piece needs a pawn of that colour
//    that is gone (bishops are counted by square colour: a light-squared bishop stays light);
//  - pawns only go forward; a pawn changes its file only by capturing (one file per capture and
//    at least one rank per file), and the captures of one side cannot exceed the opponent's
//    missing pieces and pawns;
//  - a castling right the FEN explicitly dropped (king and rook still at home) does not come back
//    (scanned diagrams have rights guessed from the placement, so for them this never fires);
//  - the same placement twice is not a new position (a repeated diagram, not progress).

var FILES = 'abcdefgh';

/**
 * @typedef {{ cells: Object<string, string>, side: string, castling: string }} Parsed
 * @typedef {{ ok: boolean, why: string }} Verdict
 *   why: '' (ok) | 'invalid' | 'same' | 'pieces' | 'pawns' | 'castling'
 */

/** FEN -> { cells: { e4: 'wP' }, side, castling } or null when it cannot be read. @param {string} fen @returns {Parsed|null} */
export function parseFen(fen) {
  var parts = String(fen || '').trim().split(/\s+/), rows = (parts[0] || '').split('/');
  if (rows.length !== 8) return null;
  /** @type {Object<string, string>} */ var cells = {};
  for (var r = 0; r < 8; r++) {
    var f = 0;
    for (var i = 0; i < rows[r].length; i++) {
      var ch = rows[r][i];
      if (/[1-8]/.test(ch)) { f += +ch; continue; }
      if (!/[pnbrqkPNBRQK]/.test(ch) || f > 7) return null;
      cells[FILES[f] + (8 - r)] = (ch === ch.toUpperCase() ? 'w' : 'b') + ch.toUpperCase();
      f++;
    }
    if (f !== 8) return null;
  }
  return { cells: cells, side: parts[1] === 'b' ? 'b' : 'w', castling: parts[2] || '-' };
}

/** @param {string} sq */
function lightSquare(sq) { return (FILES.indexOf(sq[0]) + +sq[1]) % 2 === 0; } // h1 light, a1 dark

/**
 * Counts of one colour: kinds P N R Q K, bishops split into BL (light squares) and BD (dark),
 * the pawns as [file, rank], all units.
 * @param {Object<string, string>} cells @param {string} c 'w' | 'b'
 */
function side(cells, c) {
  /** @type {Object<string, number>} */ var n = { P: 0, N: 0, BL: 0, BD: 0, R: 0, Q: 0, K: 0 };
  /** @type {number[][]} */ var pawns = [];
  var total = 0;
  Object.keys(cells).forEach(function (sq) {
    var p = cells[sq];
    if (p[0] !== c) return;
    total++;
    var t = p[1] === 'B' ? (lightSquare(sq) ? 'BL' : 'BD') : p[1];
    n[t]++;
    if (t === 'P') pawns.push([FILES.indexOf(sq[0]), +sq[1]]);
  });
  return { n: n, pawns: pawns, total: total };
}

/**
 * The smallest total file shift that maps every pawn of B to its own pawn of A going forward
 * (|file shift| <= ranks advanced), or Infinity. Up to 8 pawns: a DP over subsets of A's pawns.
 * @param {number[][]} a pawns of A @param {number[][]} b pawns of B @param {string} c colour
 */
export function pawnShift(a, b, c) {
  if (b.length > a.length) return Infinity;
  var dir = c === 'w' ? 1 : -1;
  /** @type {Object<number, number>} */ var best = { 0: 0 };
  b.forEach(function (pb) {
    /** @type {Object<number, number>} */ var next = {};
    Object.keys(best).forEach(function (k) {
      var mask = +k, cost = best[mask];
      a.forEach(function (pa, j) {
        if (mask & (1 << j)) return;
        var adv = (pb[1] - pa[1]) * dir, df = Math.abs(pb[0] - pa[0]);
        if (adv < 0 || df > adv) return;
        var m2 = mask | (1 << j), c2 = cost + df;
        if (next[m2] === undefined || c2 < next[m2]) next[m2] = c2;
      });
    });
    best = next;
  });
  var out = Infinity;
  Object.keys(best).forEach(function (k) { out = Math.min(out, best[+k]); });
  return out;
}

// castling rights the placement still allows (king and rook on their squares)
/** @param {Object<string, string>} cells */
function placementRights(cells) {
  var cs = '';
  if (cells.e1 === 'wK') { if (cells.h1 === 'wR') cs += 'K'; if (cells.a1 === 'wR') cs += 'Q'; }
  if (cells.e8 === 'bK') { if (cells.h8 === 'bR') cs += 'k'; if (cells.a8 === 'bR') cs += 'q'; }
  return cs;
}

/**
 * Is position B (fenB) possibly a later position of the same game as A (fenA)?
 * @param {string} fenA @param {string} fenB @returns {Verdict}
 */
export function reachable(fenA, fenB) {
  var A = parseFen(fenA), B = parseFen(fenB);
  if (!A || !B) return { ok: false, why: 'invalid' };
  var ca = A.cells, cb = B.cells, keysA = Object.keys(ca), keysB = Object.keys(cb);
  if (keysA.length === keysB.length && keysA.every(function (sq) { return ca[sq] === cb[sq]; })) return { ok: false, why: 'same' };
  var sa = { w: side(A.cells, 'w'), b: side(A.cells, 'b') }, sb = { w: side(B.cells, 'w'), b: side(B.cells, 'b') };
  if (sa.w.n.K !== 1 || sa.b.n.K !== 1 || sb.w.n.K !== 1 || sb.b.n.K !== 1) return { ok: false, why: 'invalid' };
  var cols = ['w', 'b'];
  for (var i = 0; i < 2; i++) {
    var c = cols[i], o = cols[1 - i], x = sa[c], y = sb[c];
    if (y.n.P > x.n.P) return { ok: false, why: 'pawns' };
    // promoted pieces: every extra piece needs a pawn that is gone
    var extra = 0;
    ['N', 'BL', 'BD', 'R', 'Q'].forEach(function (t) { extra += Math.max(0, y.n[t] - x.n[t]); });
    if (extra > x.n.P - y.n.P) return { ok: false, why: 'pieces' };
    // captures this side made are opponent units that are gone
    var captures = sa[o].total - sb[o].total;
    if (captures < 0) return { ok: false, why: 'pieces' };
    if (pawnShift(x.pawns, y.pawns, c) > captures) return { ok: false, why: 'pawns' };
  }
  var have = placementRights(A.cells), allowB = placementRights(B.cells);
  var csA = A.castling, csB = B.castling;
  var lost = have.split('').filter(function (r) { return csA.indexOf(r) < 0; });
  if (lost.some(function (r) { return allowB.indexOf(r) >= 0 && csB.indexOf(r) >= 0; })) return { ok: false, why: 'castling' };
  return { ok: true, why: '' };
}
