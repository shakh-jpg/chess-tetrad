// @ts-check
// Premoves (as on lichess / chess.com): a move chosen in advance while the opponent is to move.
// Pure functions, no DOM. A premove is {from, to}; it is played when the turn comes, only if it is
// legal in the position that has appeared by then (otherwise it is dropped). A promotion is a queen.
import { Chess } from '../core/chess.js';

var FILES = 'abcdefgh';
/** @param {string} sq */ function fx(sq) { return FILES.indexOf(sq[0]); }
/** @param {string} sq */ function rk(sq) { return parseInt(sq[1], 10); }
/** @param {number} f @param {number} r */ function at(f, r) { return f < 0 || f > 7 || r < 1 || r > 8 ? null : FILES[f] + r; }

/**
 * Squares a piece may be premoved to. The opponent's reply is unknown, so only the geometry counts:
 * sliding pieces ignore blockers, a pawn may capture diagonally, a king may try to castle.
 * @param {Record<string, string>} map square -> 'wP' | 'bK' ...
 * @param {string} from
 * @returns {string[]}
 */
export function premoveTargets(map, from) {
  var p = map[from]; if (!p) return [];
  var color = p[0], type = p[1], f = fx(from), r = rk(from), out = /** @type {string[]} */ ([]);
  /** @param {string|null} sq */
  function add(sq) { if (sq && !(map[sq] && map[sq][0] === color)) out.push(sq); }
  /** @param {number[][]} dirs */
  function slide(dirs) { dirs.forEach(function (d) { for (var i = 1; i < 8; i++) { var sq = at(f + d[0] * i, r + d[1] * i); if (!sq) break; add(sq); } }); }
  if (type === 'N') [[1, 2], [2, 1], [-1, 2], [-2, 1], [1, -2], [2, -1], [-1, -2], [-2, -1]].forEach(function (d) { add(at(f + d[0], r + d[1])); });
  else if (type === 'B') slide([[1, 1], [1, -1], [-1, 1], [-1, -1]]);
  else if (type === 'R') slide([[1, 0], [-1, 0], [0, 1], [0, -1]]);
  else if (type === 'Q') slide([[1, 1], [1, -1], [-1, 1], [-1, -1], [1, 0], [-1, 0], [0, 1], [0, -1]]);
  else if (type === 'K') {
    for (var dx = -1; dx <= 1; dx++) for (var dy = -1; dy <= 1; dy++) if (dx || dy) add(at(f + dx, r + dy));
    var home = color === 'w' ? 1 : 8;
    if (r === home && f === 4) { add(at(6, home)); add(at(2, home)); }
  } else if (type === 'P') {
    var dir = color === 'w' ? 1 : -1, start = color === 'w' ? 2 : 7;
    add(at(f, r + dir));
    if (r === start) add(at(f, r + 2 * dir));
    add(at(f - 1, r + dir)); add(at(f + 1, r + dir));
  }
  // a pawn's straight step is not a capture, but a square with an enemy piece on it is only a hint
  // for the player: legality is checked when the move is made
  return out;
}

/**
 * The real move for a premove in this position: {from, to, promotion?} or null if it is illegal now.
 * @param {string} fen @param {{from: string, to: string}|null} pre
 * @returns {{from: string, to: string, promotion?: string}|null}
 */
export function resolvePremove(fen, pre) {
  if (!pre) return null;
  var ms;
  try { ms = new Chess(fen).moves({ square: pre.from, verbose: true }); } catch (e) { return null; }
  var hit = ms.filter(function (/** @type {any} */ m) { return m.to === pre.to; })[0];
  if (!hit) return null;
  return hit.promotion ? { from: hit.from, to: hit.to, promotion: 'q' } : { from: hit.from, to: hit.to };
}

/** UCI text of a resolved move. @param {{from: string, to: string, promotion?: string}} m */
export function premoveUci(m) { return m.from + m.to + (m.promotion || ''); }
