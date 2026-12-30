// @ts-check
// Diagrams of one annotated game (a book like «Positional Decision Making» shows one game in
// several diagrams): consecutive diagrams are proposed as one game when the later position can
// follow the earlier one (scan/same-game.js). The coach decides on the review screen:
//   r.join === 'yes'  this diagram continues the game of the previous diagram (confirmed)
//   r.join === 'no'   it starts its own record (split by the coach)
//   r.join undefined  not decided: the automatic check makes a suggestion
// "Previous" = the previous diagram that can be part of a game (playable, not skipped, not a task
// «?»): tasks, unplayable and skipped diagrams stay separate and do not break a game around them.
// Only a merged group becomes one 'game' item (scan/to-items.js): one the coach confirmed, or
// one merged without asking (23.12, autoMerge below):
//   r.auto   the key of the group (autoKey) on each of its diagrams, when every diagram of the group
//            is reached by moves read from the book, or the book prints it as one game. The coach's answers always win over it. Diagrams
//            confirmed one by one before do not stop it (28.12): their records stay in the book next
//            to the game (scan/to-items.js scanUpdate keep), a student may have progress on them.
// Text first (scan/book-text.js, scan/text-games.js): where the page text was read, the games come
// from the text — r.tg is the id of the game the diagram is in ('' none) and the game's first
// diagram holds the reading (r.tgame). The coach accepts such a game («Объединить»: r.game = its
// id on every diagram) or refuses it (r.game = 'no'); «Отделить отсюда» (r.join = 'no') cuts
// the text there. Diagrams of pages without text keep the diagram links above (the fallback).
// The better of the two readings per game (scan/best-of.js): r.rd === 'links' — this diagram's
// game is read by the diagram links although its page text was read.
import { reachable } from './same-game.js';
import { linkOk, gameLines } from './game-moves.js';

/**
 * @typedef {{ id: string, page: number, index: number, fen: string, task?: boolean, valid?: boolean,
 *   status?: string, join?: string, game?: string, auto?: string }} Diagram
 * @typedef {{ id: string, members: Diagram[], merged: boolean, auto: boolean, byApp: boolean, text?: any }} Group
 *   id: the id of its first diagram (text games: the game's id); merged: every link confirmed, or
 *   merged without asking (byApp); auto: some link is only suggested; text: the game read from the
 *   text (scan/book-text.js)
 */

/** Can this diagram be a position of a game? @param {Diagram} r */
export function chainable(r) { return !!r && !!r.valid && r.status !== 'skipped' && !r.task; }

/** @param {Diagram} a @param {Diagram} b */
function byPlace(a, b) { return a.page - b.page || a.index - b.index; }

/** Does b continue the game of a (the previous chainable diagram)? @param {Diagram} a @param {Diagram} b */
export function linked(a, b) {
  if (b.join === 'yes') return true;
  if (b.join === 'no') return false;
  return reachable(a.fen, b.fen).ok;
}

/** Groups of 2+ diagrams in book order (a game read from move 1 may have one). @param {Diagram[]} results @returns {Group[]} */
export function scanGroups(results) {
  var out = textGroups(results);
  // the diagrams read by the links; one read from the text between two of them breaks the run
  var order = results.filter(chainable).slice().sort(byPlace);
  /** @type {Diagram[]} */ var cur = [];
  /** @type {Diagram|null} */ var last = null;
  function flush() {
    if (cur.length >= 2) {
      var tail = cur.slice(1);
      out.push(group(cur[0].id, cur, tail.every(function (r) { return r.join === 'yes'; })));
    }
    cur = [];
  }
  order.forEach(function (r) {
    if (!byLinks(r)) { flush(); last = null; return; }
    if (last && !linked(last, r)) flush();
    cur.push(r); last = r;
  });
  flush();
  return out.sort(function (a, b) { return byPlace(a.members[0], b.members[0]); });
}

/** What r.auto holds on every diagram of a group merged without asking. @param {string} id @param {Diagram[]} members */
function autoKey(id, members) { return id + '~' + members.length; }
/** @param {string} id @param {Diagram[]} members @param {boolean} byCoach @param {any} [text] @returns {Group} */
function group(id, members, byCoach, text) {
  var key = autoKey(id, members), byApp = !byCoach && members.every(function (r) { return r.auto === key; });
  /** @type {Group} */ var g = { id: id, members: members, merged: byCoach || byApp, auto: !byCoach && !byApp, byApp: byApp };
  if (text) g.text = text;
  return g;
}

/** Is this diagram's game read by the diagram links? @param {any} r */
export function byLinks(r) { return r.tg === undefined || r.rd === 'links'; }

/** The games read from the text that the coach did not refuse. @param {Diagram[]} results @returns {Group[]} */
function textGroups(results) {
  /** @type {Object<string, Diagram[]>} */ var by = {};
  results.forEach(function (r) { var tg = /** @type {any} */ (r).tg; if (tg && chainable(r) && !byLinks(r)) (by[tg] = by[tg] || []).push(r); });
  var out = [];
  Object.keys(by).forEach(function (id) {
    var m = by[id].sort(byPlace), holder = m.find(function (r) { return /** @type {any} */ (r).tgame && /** @type {any} */ (r).tgame.id === id; });
    var game = holder ? /** @type {any} */ (holder).tgame : null;
    if (!game || m.some(function (r) { return r.game === 'no'; })) return;
    if (m.length < 2 && !(game.start === 'start' && game.main > 0)) return;
    out.push(group(id, m, m.every(function (r) { return r.game === id; }), game));
  });
  return out;
}

/** The group a diagram is in (or null). @param {Group[]} groups @param {string} id */
export function groupOf(groups, id) {
  for (var i = 0; i < groups.length; i++) if (groups[i].members.some(function (r) { return r.id === id; })) return groups[i];
  return null;
}

/** The previous chainable diagram before r in book order (or null). @param {Diagram[]} results @param {Diagram} r */
export function previousOf(results, r) {
  var order = results.filter(chainable).slice().sort(byPlace), i = order.indexOf(r);
  return i > 0 ? order[i - 1] : null;
}

/**
 * How many diagrams of a game read from the text its moves reach. A diagram where the reading had
 * to start again is not reached, though the reading counts it as found (BookGame.found).
 * @param {{ members: Diagram[], text?: any }} g
 */
export function reachedByText(g) {
  return g.members.filter(function (r, i) {
    var k = g.text.keys[r.id];
    return !!k && k.line === 0 && (k.path.length > 0 || (i === 0 && g.text.start !== 'start'));
  }).length;
}

/**
 * Did every diagram of the group meet the moves read from the book? Then nothing is left to ask.
 * Moves «под вопросом» on the way are fine (they are marked «?»), a link with nothing but made-up
 * moves is not: the book says nothing there. @param {Group} g
 */
export function allMet(g) {
  var m = /** @type {any[]} */ (g.members);
  if (g.text) {
    var t = g.text;
    return !t.timedOut && t.main > 0 && t.lines.length === 1 && reachedByText(g) === m.length &&
      m.some(function (r) { return t.keys[r.id].path.length > 0; });
  }
  return m.length > 1 && m.every(function (r, i) {
    return i === 0 || (linkOk(m[i - 1], r) && !r.seg.stale && r.seg.moves.some(function (/** @type {any} */ x) { return x.how !== 'ins' && x.how !== 'sub'; }));
  });
}

/**
 * Did the coach say these diagrams are not one game? A refusal stays on the diagrams whichever
 * reading the game has now. A game with one diagram next to a cut may be what is left of a group
 * he did not merge. @param {Group} g @param {Diagram[]} results
 */
function refused(g, results) {
  if (g.members.some(function (r, i) { return r.game === 'no' || (i > 0 && r.join === 'no'); })) return true;
  if (g.members.length > 1) return false;
  var order = results.filter(chainable).slice().sort(byPlace), next = order[order.indexOf(g.members[0]) + 1];
  return g.members[0].join === 'no' || (!!next && next.join === 'no');
}

/**
 * Does the book itself say these diagrams are one game (28.12)? They stand between its printed header
 * (players or number) with move 1 after it and the next game, and each can follow the one before.
 * Then nothing is left to ask even where the moves broke off: what was not confirmed has its «?».
 * Its beginning must be read, though (ten moves before the first break): a stub is asked about.
 * @param {Group} g
 */
export function printedGame(g) {
  var m = /** @type {any[]} */ (g.members), holder = m.find(function (r) { return !!r.tgame; }), t = g.text || (holder && holder.tgame);
  if (!t || !t.tags || !(t.tags.White || t.tags.Black || t.tags.No) || t.start !== 'start' || t.timedOut || firstLine(g) < BEGINNING) return false;
  // (read by the links: the same diagrams as in the text between the headers)
  if (!g.text && !(t.members && t.members.length === m.length && m.every(function (r) { return t.members.indexOf(r.id) >= 0; }))) return false;
  return m.every(function (r, i) { return i === 0 || reachable(m[i - 1].fen, r.fen).ok; });
}

var BEGINNING = 20; // half-moves
/** Half-moves read before the first break. @param {Group} g */
function firstLine(g) {
  if (g.text) return g.text.lines[0].ti.length;
  var gl = gameLines(/** @type {any[]} */ (g.members));
  return gl.lines['-1'].sans.length;
}

/** Half-moves a game needs to go into the book by itself (two moves). */
export var MIN_PLIES = 3;
/** @param {Group} g */
function scrap(g) {
  if (g.text) return g.text.main < MIN_PLIES;
  return g.members.reduce(function (n, /** @type {any} */ r, i) { return n + (i ? r.seg.moves.length : r.lead && r.lead.ok ? r.lead.moves.length : 0); }, 0) < MIN_PLIES;
}

/**
 * Merges the games that need no question (23.12): every diagram met the moves (allMet) or the book
 * prints them as one game (printedGame), it is not a scrap, and the coach did not refuse. Computed again after every reading. Returns the groups merged now that
 * were not before.
 * @param {Diagram[]} results
 * @returns {Group[]}
 */
export function autoMerge(results) {
  /** @type {Object<string, string|undefined>} */ var was = {};
  results.forEach(function (r) { was[r.id] = r.auto; delete r.auto; });
  return scanGroups(results).filter(function (g) {
    if (g.merged || !(printedGame(g) || (allMet(g) && !scrap(g))) || refused(g, results)) return false;
    var key = autoKey(g.id, g.members);
    g.members.forEach(function (r) { r.auto = key; });
    return g.members.some(function (r) { return was[r.id] !== key; });
  });
}

/**
 * A game merged without asking is as good as confirmed once the coach confirms a position of it with
 * the game on the screen. seen: the diagrams confirmed just now; one confirmed before the game was
 * put together says nothing about the game (without the list: any confirmed diagram).
 * @param {Diagram[]} results @param {Diagram[]} [seen]
 */
export function settleMerged(results, seen) {
  scanGroups(results).forEach(function (g) { if (g.byApp && g.members.some(function (r) { return r.status === 'confirmed' && (!seen || seen.indexOf(r) >= 0); })) mergeGroup(g); });
}

/**
 * The other reading of a game took over: diagrams that were together in a game the coach merged
 * (or that is in the book) stay merged. @param {Group[]} before @param {Diagram[]} results
 */
export function carryMerged(before, results) {
  scanGroups(results).forEach(function (g) {
    if (g.merged || refused(g, results)) return;
    if (before.some(function (b) { return b.merged && !b.byApp && g.members.every(function (r) { return b.members.indexOf(r) >= 0; }); })) mergeGroup(g);
  });
}

/**
 * Merged games of the book (put there by the app or by the coach) that a new reading alone took
 * apart (the coach did not cut, refuse, skip or change them): the record stays in the book until
 * the coach answers.
 * @param {Group[]} before @param {Group[]} after
 */
export function keptGames(before, after) {
  /** @type {Object<string, boolean>} */ var now = {};
  after.forEach(function (g) { if (g.merged) g.members.forEach(function (r) { now[r.id] = true; }); });
  return before.filter(function (g) {
    return g.merged && g.members.every(function (r, i) { return !now[r.id] && chainable(r) && r.game !== 'no' && (i === 0 || r.join !== 'no'); });
  });
}

/** «Объединить»: all links of the group confirmed. @param {Group} g */
export function mergeGroup(g) {
  if (g.text) { g.members.forEach(function (r) { r.game = g.id; }); return; }
  g.members.slice(1).forEach(function (r) { r.join = 'yes'; });
}
/** «Партия верна»: a game the app put together is right, its positions too. @param {Group} g */
export function acceptGroup(g) { mergeGroup(g); g.members.forEach(function (r) { r.status = 'confirmed'; }); }
/** «Не объединять»: every diagram of the group on its own. @param {Group} g */
export function splitGroup(g) {
  if (g.text) { g.members.forEach(function (r) { r.game = 'no'; }); return; }
  g.members.slice(1).forEach(function (r) { r.join = 'no'; });
}
/** A game from the text the coach refused, offered again. @param {Diagram[]} results @param {Diagram} r */
export function unrefuse(results, r) {
  var tg = /** @type {any} */ (r).tg;
  results.forEach(function (x) { if (/** @type {any} */ (x).tg === tg && x.game === 'no') delete x.game; });
}
/** «Отделить отсюда»: r starts a new record. @param {Diagram} r */
export function splitAt(r) { r.join = 'no'; }
/** «Присоединить к предыдущей»: r continues the previous diagram's game (tasks and bad boards cannot). @param {Diagram} r @param {Diagram|null} [prev] */
export function joinPrevious(r, prev) {
  if (!chainable(r)) return false;
  r.join = 'yes';
  // the newer answer: an earlier refusal of a game with these two is over
  [r, prev].forEach(function (x) { if (x && x.game === 'no') delete x.game; });
  return true;
}

/**
 * Ids of diagrams whose book record changes between two groupings (merged groups only: a mere
 * suggestion does not change the book). @param {Group[]} before @param {Group[]} after
 */
export function changedDiagrams(before, after) {
  /** @param {Group[]} gs */
  function sig(gs) {
    /** @type {Object<string, string>} */ var m = {};
    gs.forEach(function (g) { if (g.merged) { var s = g.members.map(function (r) { return r.id; }).join(','); g.members.forEach(function (r) { m[r.id] = s; }); } });
    return m;
  }
  var a = sig(before), b = sig(after), out = [];
  Object.keys(Object.assign({}, a, b)).forEach(function (id) { if (a[id] !== b[id]) out.push(id); });
  return out;
}

/** «стр. 45–47» / «стр. 45». @param {Diagram[]} members */
export function pagesLabel(members) {
  var a = members[0].page + 1, b = members[members.length - 1].page + 1;
  return a === b ? 'стр. ' + a : 'стр. ' + a + '–' + b;
}

/**
 * Diagram numbers in the scan (1-based, in book order of all found diagrams): «4–6» or «4, 5, 7».
 * @param {Diagram[]} results @param {Diagram[]} members
 */
export function numbersLabel(results, members) {
  var all = results.slice().sort(byPlace), n = members.map(function (r) { return all.indexOf(r) + 1; });
  var run = n.every(function (x, i) { return i === 0 || x === n[i - 1] + 1; });
  return run && n.length > 2 ? n[0] + '–' + n[n.length - 1] : n.join(', ');
}
