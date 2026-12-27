// @ts-check
// Rules of a played game: replaying the moves with chess.js, how a game ends, results and their texts.
// Pure functions (no DOM). The server (SQL) keeps the order of moves and the time and checks every move
// by the same rules (migration 20261227000001); the check here answers at once and shows the move.
import { Chess } from '../core/chess.js';

export var START_FEN = 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1';
var UCI_RE = /^[a-h][1-8][a-h][1-8][qrbn]?$/;

/** @param {unknown} u */
export function isUci(u) { return typeof u === 'string' && UCI_RE.test(u); }

/**
 * Plays a UCI move on a chess.js game. Returns the move (with its SAN) or null if it is illegal.
 * @param {any} g chess.js game @param {string} uci
 */
export function playUci(g, uci) {
  if (!isUci(uci)) return null;
  var from = uci.slice(0, 2), to = uci.slice(2, 4), pr = uci[4];
  var legal = g.moves({ verbose: true }).filter(function (/** @type {any} */ m) { return m.from === from && m.to === to && (!m.promotion || m.promotion === (pr || 'q')); });
  if (!legal.length) return null;
  // a promotion needs its piece; a non-promotion must not carry one
  if (legal[0].promotion && !pr) return null;
  if (!legal[0].promotion && pr) return null;
  return g.move({ from: from, to: to, promotion: pr });
}

/** UCI of a chess.js move. @param {{from: string, to: string, promotion?: string}} m */
export function uciOf(m) { return m.from + m.to + (m.promotion || ''); }

/**
 * Replays moves from the start position. Stops at the first illegal move (badAt = its index).
 * @param {string} startFen @param {unknown[]} ucis
 * @returns {{g: any, sans: string[], fens: string[], ucis: string[], badAt: number}}
 */
export function replay(startFen, ucis) {
  var g = new Chess(startFen || START_FEN);
  /** @type {string[]} */ var sans = [];
  /** @type {string[]} */ var fens = [g.fen()];
  /** @type {string[]} */ var ok = [];
  var badAt = -1;
  var list = Array.isArray(ucis) ? ucis : [];
  for (var i = 0; i < list.length; i++) {
    var m = playUci(g, /** @type {string} */ (list[i]));
    if (!m) { badAt = i; break; }
    sans.push(m.san); fens.push(g.fen()); ok.push(/** @type {string} */ (list[i]));
  }
  return { g: g, sans: sans, fens: fens, ucis: ok, badAt: badAt };
}

/** @typedef {'mate'|'stalemate'|'insufficient'|'repetition'|'fifty'} EndCode */

/**
 * How the position ends the game (after the last move), or null: mate, stalemate, no material for
 * mate on both sides, threefold repetition, 50 moves without a capture or a pawn move. Repetition
 * and the 50-move rule end the game at once (no claim needed: simpler for children).
 * @param {any} g chess.js game with its history
 * @returns {EndCode|null}
 */
export function endCode(g) {
  if (g.in_checkmate()) return 'mate';
  if (g.in_stalemate()) return 'stalemate';
  if (g.insufficient_material()) return 'insufficient';
  if (g.in_threefold_repetition()) return 'repetition';
  var half = parseInt(String(g.fen()).split(' ')[4], 10);
  if (half >= 100) return 'fifty';
  return null;
}

/**
 * Result of a game that ended by the position. The side that made the last move mates.
 * @param {EndCode} code @param {'w'|'b'} mover
 */
export function resultOfEnd(code, mover) {
  if (code === 'mate') return mover === 'w' ? '1-0' : '0-1';
  return '1/2-1/2';
}

/**
 * Can this side still checkmate by material? Same rule as _play_can_mate() in SQL: no with a bare
 * king, or with a single knight or bishop against a bare king.
 * @param {string} fen @param {'w'|'b'} side
 */
export function canMate(fen, side) {
  var b = String(fen || '').split(' ')[0];
  var white = b.replace(/[^PNBRQ]/g, ''), black = b.replace(/[^pnbrq]/g, '');
  var mine = side === 'w' ? white : black, theirs = side === 'w' ? black : white;
  if (!mine) return false;
  if (mine.length === 1 && /^[nb]$/i.test(mine) && !theirs) return false;
  return true;
}

/**
 * Result when `flagged` ran out of time: the opponent wins, or a draw if the opponent cannot mate.
 * @param {string} fen @param {'w'|'b'} flagged
 * @returns {{result: string, reason: string}}
 */
export function flagResult(fen, flagged) {
  var win = flagged === 'w' ? 'b' : 'w';
  if (!canMate(fen, win)) return { result: '1/2-1/2', reason: 'flag_draw' };
  return { result: win === 'w' ? '1-0' : '0-1', reason: 'flag' };
}

/** @param {'w'|'b'} side */
export function resignResult(side) { return side === 'w' ? '0-1' : '1-0'; }

var REASONS = {
  mate: 'мат', resign: 'сдача', flag: 'время вышло', flag_draw: 'время вышло, но матовать нечем',
  agreed: 'ничья по соглашению', stalemate: 'пат', insufficient: 'матовать нечем', repetition: 'троекратное повторение', fifty: 'правило 50 ходов'
};

/**
 * «Вы выиграли: мат.» / «Ничья: пат.» / «Белые выиграли: сдача.» (myColor null: a spectator).
 * @param {string} result @param {string|null|undefined} reason @param {'w'|'b'|null} myColor
 */
export function resultText(result, reason, myColor) {
  var why = reason && Object.prototype.hasOwnProperty.call(REASONS, reason) ? REASONS[/** @type {keyof typeof REASONS} */ (reason)] : '';
  var head;
  if (result === '1/2-1/2') head = 'Ничья';
  else if (result === '1-0' || result === '0-1') {
    var win = result === '1-0' ? 'w' : 'b';
    head = myColor ? (win === myColor ? 'Вы выиграли' : 'Вы проиграли') : (win === 'w' ? 'Белые выиграли' : 'Чёрные выиграли');
  } else head = 'Партия не закончена';
  return head + (why && why !== 'ничья по соглашению' ? ': ' + why : why ? ' по соглашению' : '') + '.';
}

/** «1. e4 e5 2. Nf3» from the SAN list (the game starts from the usual position). @param {string[]} sans */
export function movetextOf(sans) {
  return (sans || []).map(function (s, i) { return i % 2 === 0 ? (i / 2 + 1) + '. ' + s : s; }).join(' ');
}
