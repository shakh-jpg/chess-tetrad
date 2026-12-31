// @ts-check
// The moves printed after the diagrams of one page (scan/moves.js), without the page's picture: read
// in a worker while the book is scanned (scan/games-worker.js).
import { readMoves, readPageMoves, tokenize, toMovetext } from './moves.js';

/**
 * Moves for a position from the page text (see scan/moves.js readMoves). Without a □/■ marker
 * the side to move is unknown: both are tried, and the side whose moves read better is returned.
 * @param {string} fen @param {string} text @param {boolean} [sideKnown] @param {string[]} [toks] tokenize(text) when the caller has it (the runs read on it are kept, scan/moves.js).
 */
export function movesFor(fen, text, sideKnown, toks) {
  var sides = sideKnown === false ? ['w', 'b'] : [fen.split(' ')[1]], best = /** @type {any} */ (null), list = toks || tokenize(text || '');
  sides.forEach(function (s) {
    var f = fen.replace(/ [wb] /, ' ' + s + ' '), run = readMoves(f, list);
    if (!best || run.sure > best.run.sure) best = { run: run, fen: f };
  });
  var r = best.run;
  return { fen: best.fen, side: best.fen.split(' ')[1], moves: r.moves.length ? toMovetext(best.fen, r.moves) : '', movesList: r.moves.map(function (m) { return { san: m.san, sure: m.sure }; }) };
}

/**
 * All diagrams of the page at once: a stretch of moves belongs to one diagram only.
 * Without a □/■ marker the side to move comes from the moves (movesFor tries both).
 * @param {{ fen: string, valid: boolean, sideKnown: boolean, keep: boolean }[]} list keep: this one stays as it is
 * @param {string} text the text of the page
 * @returns {({ fen: string, side: string, moves: string, movesList: { san: string, sure: boolean }[] }|null)[]} null: nothing to change
 */
export function movesOfPage(list, text) {
  var toks = tokenize(text || '');
  var fens = list.map(function (r) { return !r.valid ? null : r.keep || r.sideKnown ? r.fen : movesFor(r.fen, text, false, toks).fen; });
  return readPageMoves(/** @type {any} */ (fens), toks).map(function (run, k) {
    var fen = fens[k];
    if (!fen || !run.moves.length || list[k].keep) return null;
    return { fen: fen, side: fen.split(' ')[1], moves: toMovetext(fen, run.moves), movesList: run.moves.map(function (/** @type {any} */ m) { return { san: m.san, sure: m.sure }; }) };
  });
}
