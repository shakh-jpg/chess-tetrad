// @ts-check
// Games read from the book text first (scan/book-text.js) put onto the scan results, so the
// grouping (scan/games.js), the review screen and the book items (scan/to-items.js) use them.
//   r.tg     id of the text game the diagram is in; '' = its page text was read, no game;
//            undefined = no text for its page (the diagram links of scan/games.js are the fallback)
//   r.tgame  the reading (BookGame, without debug data), on the game's first diagram only
// A game no diagram stands in has no r to be put on: looseGames() lists them for the review screen.
//   r.game   the coach's answer: the game's id = accepted («Объединить»), 'no' = refused
// The reading goes segment by segment (a segment of the text between game boundaries); a segment
// whose words, diagrams and the coach's decisions did not change is not read again (state.tcache).
import { bookPlan, readTextSegment, chainable } from './book-text.js';
import { Chess } from '../core/chess.js';

/**
 * @typedef {{ games: any[], fix: string }} CacheEntry
 * @typedef {{ tcache?: Object<string, CacheEntry>, tfix?: Object<string, { sans: string[], from: number }> }} TextState
 */

/** The coach's fixes for these game ids, as a key. @param {TextState} state @param {string[]} ids */
function fixSig(state, ids) {
  var f = state.tfix || {};
  return ids.filter(function (id) { return f[id]; }).sort().map(function (id) { return id + '=' + f[id].from + ':' + f[id].sans.join(','); }).join(';');
}

/** @param {any} g */
function lean(g) { var o = Object.assign({}, g); delete o.dbg; return o; }

/**
 * Reads the games of the book from its page texts, reusing what did not change.
 * @param {{ page: number, text: string }[]} pages in book order (pages with text)
 * @param {any[]} results all diagrams of the scan
 * @param {TextState} state where the readings and the coach's fixes are kept (saved with the scan)
 * @param {{ pause?: () => Promise<any>, progress?: (done: number, all: number) => void }} [opts]
 * @returns {Promise<{ games: any[], read: number, segments: number }>}
 */
export async function readTextGames(pages, results, state, opts) {
  opts = opts || {};
  var plan = bookPlan(pages, results), old = state.tcache || {}, cache = /** @type {Object<string, CacheEntry>} */ ({});
  var games = [], read = 0;
  for (var i = 0; i < plan.segs.length; i++) {
    var key = plan.keys[i], was = old[key];
    if (was && was.fix === fixSig(state, was.games.map(function (g) { return g.id; }))) { cache[key] = was; games.push.apply(games, was.games); continue; }
    if (opts.progress) opts.progress(i, plan.segs.length);
    if (opts.pause) await opts.pause();
    var got = readTextSegment(plan, i, { fixes: state.tfix || {} }).map(lean);
    read++;
    cache[key] = { games: got, fix: fixSig(state, got.map(function (g) { return g.id; })) };
    games.push.apply(games, got);
  }
  state.tcache = cache;
  return { games: games, read: read, segments: plan.segs.length };
}

/**
 * Puts the games on the diagrams. An answer of the coach stays with the game it was given to:
 * a game whose every diagram was accepted (in whatever game they were before: the coach cut it
 * or fixed a move) stays accepted.
 * @param {any[]} results @param {any[]} games @param {number[]} textPages pages whose text was read
 */
export function applyTextGames(results, games, textPages) {
  /** @type {Object<string, any>} */ var byId = {};
  results.forEach(function (r) { byId[r.id] = r; });
  results.forEach(function (r) {
    delete r.tgame;
    if (textPages.indexOf(r.page) >= 0) r.tg = ''; else delete r.tg;
  });
  games.forEach(function (g) {
    var m = g.members.map(function (id) { return byId[id]; }).filter(Boolean);
    if (!m.length) return;
    m.forEach(function (r) { r.tg = g.id; });
    m[0].tgame = g;
    var accepted = m.every(function (r) { return r.game && r.game !== 'no'; });
    var refused = m.some(function (r) { return r.game === 'no'; });
    m.forEach(function (r) { if (accepted) r.game = g.id; else if (!refused) delete r.game; });
  });
  games.forEach(function (g) { if (g.members.length === 1) positionMoves(byId[g.members[0]], g); });
  // a consent to a game that is gone means nothing now; a refusal stays with its diagrams
  results.forEach(function (r) { if (r.game && r.game !== 'no' && r.game !== r.tg) delete r.game; });
}

/**
 * A position printed with its moves (an ending, an exercise with its solution) stays a record of
 * its own; the reading of the whole text gives it more moves, and the variations.
 * The coach's own answers (confirmed, «Без ходов») are not touched.
 * @param {any} r @param {any} g BookGame of this diagram alone
 */
function positionMoves(r, g) {
  if (!r || g.start !== 'diagram' || g.lines.length !== 1 || r.status === 'confirmed' || r.noMoves) return;
  var ln = g.lines[0], had = r.movesList || [];
  if (ln.fen.split(' ').slice(0, 2).join(' ') !== String(r.fen).split(' ').slice(0, 2).join(' ')) return;
  /** @type {Object<string, boolean>} */ var doubt = {};
  g.doubt.forEach(function (/** @type {any} */ d) { doubt[d.path.join(' ')] = true; });
  var c = new Chess(ln.fen), path = /** @type {string[]} */ ([]), list = [];
  mainOf(ln.text).some(function (san) { var m = c.move(san, { sloppy: true }); if (!m) return true; path.push(m.san); list.push({ san: m.san, sure: !doubt[path.join(' ')] }); return false; });
  if (list.length < had.length || !list.length) return;
  r.moves = ln.text; r.movesList = list; r.movesDoubt = g.doubt.map(function (/** @type {any} */ d) { return d.path; });
}
/** The main-line moves of a movetext. @param {string} text @returns {string[]} */
function mainOf(text) {
  var depth = 0, out = /** @type {string[]} */ ([]);
  text.replace(/\{[^}]*\}/g, ' ').replace(/([()])/g, ' $1 ').split(/\s+/).forEach(function (t) {
    if (t === '(') depth++; else if (t === ')') depth--;
    else if (!depth && /^[KQRBNO a-h]/.test(t)) out.push(t);
  });
  return out;
}

/**
 * The games read from the text alone: no diagram of the scan stands in them. n: its number among
 * such games that begin on the page (the record's id in the book).
 * @param {any[]} games @returns {{ page: number, n: number, text: any }[]}
 */
export function looseGames(games) {
  /** @type {Object<number, number>} */ var seen = {};
  return games.filter(function (g) { return !g.members.length && g.lines.length; }).map(function (g) { var p = g.pages[0]; seen[p] = (seen[p] || 0) + 1; return { page: p, n: seen[p], text: g }; });
}

/** Was the page text of any diagram read text first? @param {any[]} results */
export function hasTextGames(results) { return results.some(function (r) { return typeof r.tg === 'string'; }); }

/**
 * The coach's main-line move: the game is read again from the word after the move it replaces,
 * with the moves before it (and this one) fixed.
 * @param {TextState} state @param {any} game BookGame @param {number} at index of the main-line move (line 0)
 * @param {string[]} sans the main line up to and including the coach's move
 */
export function fixTextMove(state, game, at, sans) {
  var c = new Chess(game.lines[0].fen);
  for (var i = 0; i < sans.length; i++) if (!c.move(sans[i], { sloppy: true })) return false;
  var ti = game.lines[0].ti, from = -1;
  for (var j = at; j >= 0 && from < 0; j--) if (ti[j] >= 0) from = ti[j] + 1;
  // the move right after an earlier fix: no word was read since, so go on from the same place
  var was = state.tfix && state.tfix[game.id];
  if (from < 0 && was && at >= was.sans.length) from = was.from;
  if (from < 0) return false;
  state.tfix = state.tfix || {};
  state.tfix[game.id] = { sans: sans.slice(), from: from };
  return true;
}

/** «Сбросить мои исправления». @param {TextState} state @param {string} id */
export function clearTextFix(state, id) { if (state.tfix) delete state.tfix[id]; }

export { chainable };
