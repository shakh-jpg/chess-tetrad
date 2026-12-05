// @ts-check
// Games read from the book text first (scan/book-text.js) put onto the scan results, so the
// grouping (scan/games.js), the review screen and the book items (scan/to-items.js) use them.
//   r.tg     id of the text game the diagram is in; '' = its page text was read, no game;
//            undefined = no text for its page (the diagram links of scan/games.js are the fallback)
//   r.tgame  the reading (BookGame, without debug data), on the game's first diagram only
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
  // an answer about a game that is gone means nothing now
  results.forEach(function (r) { if (r.game && r.game !== 'no' && r.game !== r.tg) delete r.game; if (r.game === 'no' && !r.tg) delete r.game; });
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
  if (from < 0) return false;
  state.tfix = state.tfix || {};
  state.tfix[game.id] = { sans: sans.slice(), from: from };
  return true;
}

/** «Сбросить мои исправления». @param {TextState} state @param {string} id */
export function clearTextFix(state, id) { if (state.tfix) delete state.tfix[id]; }

export { chainable };
