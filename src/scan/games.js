// @ts-check
// Diagrams of one annotated game (a book like «Positional Decision Making» shows one game in
// several diagrams): consecutive diagrams are proposed as one game when the later position can
// follow the earlier one (scan/same-game.js). The coach decides on the review screen:
//   r.join === 'yes'  this diagram continues the game of the previous diagram (confirmed)
//   r.join === 'no'   it starts its own record (split by the coach)
//   r.join undefined  not decided: the automatic check makes a suggestion
// "Previous" = the previous diagram that can be part of a game (playable, not skipped, not a task
// «?»): tasks, unplayable and skipped diagrams stay separate and do not break a game around them.
// Only a group whose every link the coach confirmed becomes one 'game' item (scan/to-items.js).
// Text first (scan/book-text.js, scan/text-games.js): where the page text was read, the games come
// from the text — r.tg is the id of the game the diagram is in ('' none) and the game's first
// diagram holds the reading (r.tgame). The coach accepts such a game («Объединить»: r.game = its
// id on every diagram) or refuses it (r.game = 'no'); «Отделить отсюда» (r.join = 'no') cuts
// the text there. Diagrams of pages without text keep the diagram links above (the fallback).
// The better of the two readings per game (scan/best-of.js): r.rd === 'links' — this diagram's
// game is read by the diagram links although its page text was read.
import { reachable } from './same-game.js';

/**
 * @typedef {{ id: string, page: number, index: number, fen: string, task?: boolean, valid?: boolean,
 *   status?: string, join?: string, game?: string }} Diagram
 * @typedef {{ id: string, members: Diagram[], merged: boolean, auto: boolean, text?: any }} Group
 *   id: the id of its first diagram (text games: the game's id); merged: every link confirmed;
 *   auto: some link is only suggested; text: the game read from the text (scan/book-text.js)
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
      out.push({ id: cur[0].id, members: cur, merged: tail.every(function (r) { return r.join === 'yes'; }), auto: tail.some(function (r) { return r.join !== 'yes'; }) });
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
    var merged = m.every(function (r) { return r.game === id; });
    out.push({ id: id, members: m, merged: merged, auto: !merged, text: game });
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

/** «Объединить»: all links of the group confirmed. @param {Group} g */
export function mergeGroup(g) {
  if (g.text) { g.members.forEach(function (r) { r.game = g.id; }); return; }
  g.members.slice(1).forEach(function (r) { r.join = 'yes'; });
}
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
/** «Присоединить к предыдущей»: r continues the previous diagram's game (tasks and bad boards cannot). @param {Diagram} r */
export function joinPrevious(r) { if (!chainable(r)) return false; r.join = 'yes'; return true; }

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
