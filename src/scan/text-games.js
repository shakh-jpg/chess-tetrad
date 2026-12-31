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
import { bare } from '../core/key-lines.js';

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
 * Who reads the segments of the book: here one at a time (localReader), or workers (scan/games-run.js).
 * @typedef {{
 *   lanes: number,
 *   plan: (pages: any[], results: any[], fixes: Object<string, any>) => Promise<string[]>,
 *   read: (i: number) => Promise<any[]>,
 *   close: () => void
 * }} Reader plan: the keys of the segments; read: the games of segment i
 */

/** The reading on this thread. @returns {Reader} */
export function localReader() {
  /** @type {any} */ var plan = null, /** @type {any} */ given = {};
  return {
    lanes: 1,
    plan: async function (pages, results, fixes) { plan = bookPlan(pages, results); given = fixes; return plan.keys; },
    read: async function (i) { return readTextSegment(plan, i, { fixes: given }).map(lean); },
    close: function () { plan = null; }
  };
}

/**
 * Reads the games of the book from its page texts, reusing what did not change.
 * @param {{ page: number, text: string }[]} pages in book order (pages with text)
 * @param {any[]} results all diagrams of the scan
 * @param {TextState} state where the readings and the coach's fixes are kept (saved with the scan)
 * @param {{ pause?: () => Promise<any>, progress?: (done: number, all: number) => void, reader?: Reader, kept?: () => void }} [opts]
 *   progress: of the segments that are to be read; pause: may stop the reading (throws);
 *   kept: one more segment is in state.tcache (the caller may save the state: a reading broken off goes on from there)
 * @returns {Promise<{ games: any[], read: number, segments: number }>}
 */
export async function readTextGames(pages, results, state, opts) {
  var o = opts || {}, reader = o.reader || localReader(), old = state.tcache || {}, fixes = state.tfix || {};
  // (found: by segment; two short parts with the same words have the same key, each keeps its own games)
  var cache = /** @type {Object<string, CacheEntry>} */ ({}), found = /** @type {any[][]} */ ([]), todo = /** @type {number[]} */ ([]), done = 0, next = 0;
  try {
    var keys = await reader.plan(pages, results, fixes);
    keys.forEach(function (key, i) {
      var was = old[key];
      if (was && was.fix === fixSig(state, was.games.map(function (g) { return g.id; }))) { cache[key] = was; found[i] = was.games; } else todo.push(i);
    });
    // what was read before stays until the whole book is read: the reading may be stopped
    state.tcache = Object.assign({}, old, cache);
    var lane = async function () {
      while (next < todo.length) {
        var i = todo[next++];
        if (o.progress) o.progress(done, todo.length);
        if (o.pause) await o.pause();
        var got = found[i] = await reader.read(i);
        cache[keys[i]] = { games: got, fix: fixSig(state, got.map(function (g) { return g.id; })) };
        /** @type {any} */ (state.tcache)[keys[i]] = cache[keys[i]];
        done++;
        if (o.kept) o.kept();
      }
    };
    var lanes = [];
    for (var k = 0; k < Math.max(1, Math.min(reader.lanes, todo.length)); k++) lanes.push(lane());
    await Promise.all(lanes);
  } finally { reader.close(); }
  state.tcache = cache;
  var games = /** @type {any[]} */ ([]);
  found.forEach(function (g) { games.push.apply(games, g); });
  return { games: games, read: todo.length, segments: keys.length };
}

/**
 * Puts the games on the diagrams. An answer of the coach stays with the game it was given to:
 * a game whose every diagram was accepted (in whatever game they were before: the coach cut it
 * or fixed a move) stays accepted.
 * @param {any[]} results @param {any[]} games @param {number[]} textPages pages whose text was read
 * @returns {any[]} confirmed diagrams whose moves were wrong and are other ones now (the book needs them)
 */
export function applyTextGames(results, games, textPages) {
  /** @type {Object<string, any>} */ var byId = {};
  results.forEach(function (r) { byId[r.id] = r; });
  results.forEach(function (r) {
    delete r.tgame; delete r.tags;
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
  /** @type {Object<string, boolean>} */ var read = {};
  var mended = /** @type {any[]} */ ([]);
  games.forEach(function (g) {
    var r = byId[g.members[0]], done = g.members.length === 1 && r ? positionMoves(r, g) : '';
    if (done) read[r.id] = true;
    if (done === 'mended') mended.push(r);
  });
  results.forEach(function (r) { if (typeof r.tg === 'string' && !read[r.id]) guessedMoves(r); });
  // a consent to a game that is gone means nothing now; a refusal stays with its diagrams
  results.forEach(function (r) { if (r.game && r.game !== 'no' && r.game !== r.tg) delete r.game; });
  return mended;
}

/**
 * Moves of the page reader (scan/moves.js) that the reading of the text did not confirm: it looks
 * for a legal line anywhere on the page, so every one of them is «под вопросом». @param {any} r
 */
function guessedMoves(r) {
  if (r.status === 'confirmed' || r.noMoves || !r.movesList || !r.movesList.length) return;
  var path = /** @type {string[]} */ ([]);
  r.movesList = r.movesList.map(function (/** @type {any} */ m) { return Object.assign({}, m, { sure: false }); });
  r.movesDoubt = r.movesList.map(function (/** @type {any} */ m) { path.push(m.san); return path.slice(); });
}

/**
 * A position printed with its moves (an ending, an exercise with its solution) stays a record of
 * its own; the reading of the whole text gives it the moves printed after it, and the variations.
 * It also tells whose move it is when the scan only guessed (no □/■ marker): until 24.12 such a
 * reading was thrown away for the other side's sake, and the diagram kept the moves the page
 * reader (scan/moves.js) had put together from anywhere on the page, the game before included.
 * «Без ходов» of the coach is not touched. A confirmed diagram (its board was confirmed; all at once
 * the moves are not even shown) gets the reading only when its moves cannot be the printed ones:
 * its first move was read for sure and is another one, or the other side's. The record gets its «?» back.
 * @param {any} r @param {any} g BookGame of this diagram alone
 * @returns {'' | 'read' | 'mended'} '' the reading does not fit this diagram
 */
function positionMoves(r, g) {
  if (g.start !== 'diagram' || g.lines.length !== 1 || r.noMoves) return '';
  var ln = g.lines[0], at = ln.fen.split(' '), own = String(r.fen).split(' ');
  if (at[0] !== own[0] || (at[1] !== own[1] && r.sideKnown !== false)) return '';
  /** @type {Object<string, boolean>} */ var doubt = {};
  g.doubt.forEach(function (/** @type {any} */ d) { doubt[d.path.map(bare).join(' ')] = true; });
  var c = new Chess(ln.fen), path = /** @type {string[]} */ ([]), list = [];
  mainOf(ln.text).some(function (san) { var m = c.move(san, { sloppy: true }); if (!m) return true; path.push(bare(m.san)); list.push({ san: m.san, sure: !doubt[path.join(' ')] }); return false; });
  if (!list.length) return '';
  // the players of the position, printed with its answer
  if (g.tags && (g.tags.White || g.tags.Black)) r.tags = g.tags;
  var was = r.movesList || [], sure = r.status === 'confirmed';
  // a reading unsure of its first move may have begun in the middle of the line
  if (!list[0].sure && (sure || list.length < was.length)) return '';
  if (sure && at[1] === own[1] && (!was.length || was[0].san === list[0].san)) return 'read';
  if (sure) { r.movesWas = r.moves || ''; delete r.movesSeen; }
  if (at[1] !== own[1]) { own[1] = r.side = at[1]; r.fen = own.join(' '); }
  r.moves = ln.text; r.movesList = list; r.movesDoubt = g.doubt.map(function (/** @type {any} */ d) { return d.path; });
  return sure ? 'mended' : 'read';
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
