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
import { reachable } from './same-game.js';

/**
 * @typedef {{ id: string, page: number, index: number, fen: string, task?: boolean, valid?: boolean,
 *   status?: string, join?: string }} Diagram
 * @typedef {{ id: string, members: Diagram[], merged: boolean, auto: boolean }} Group
 *   id: the id of its first diagram; merged: every link confirmed; auto: some link is only suggested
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

/** Groups of 2+ diagrams in book order. @param {Diagram[]} results @returns {Group[]} */
export function scanGroups(results) {
  var order = results.filter(chainable).slice().sort(byPlace), out = [];
  /** @type {Diagram[]} */ var cur = [];
  function flush() {
    if (cur.length >= 2) {
      var tail = cur.slice(1);
      out.push({ id: cur[0].id, members: cur, merged: tail.every(function (r) { return r.join === 'yes'; }), auto: tail.some(function (r) { return r.join !== 'yes'; }) });
    }
    cur = [];
  }
  order.forEach(function (r, i) {
    if (i > 0 && !linked(order[i - 1], r)) flush();
    cur.push(r);
  });
  flush();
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
export function mergeGroup(g) { g.members.slice(1).forEach(function (r) { r.join = 'yes'; }); }
/** «Не объединять»: every diagram of the group on its own. @param {Group} g */
export function splitGroup(g) { g.members.slice(1).forEach(function (r) { r.join = 'no'; }); }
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
