// @ts-check
// Arrows and marked squares drawn on the board («Рисовать» or the right mouse button).
// One drawing at a time, attached to the move (tree node) it was drawn on: it is shown only while
// that move is the current one, and comes back when the board returns to it (as in the prototype).
// In the online lesson the coach's drawing travels with the current move in the compact form
// {a: ['e2e4'], m: ['d5']} (live/session.js); this module builds that form and checks it (data from
// the network go through cleanDraw before they reach the board). Engine and hint arrows are not
// part of a drawing: they are added by the board rendering only.

export var DRAW_LIMITS = { arrows: 30, marks: 64 };
var SQ = /^[a-h][1-8]$/;
var SCAN = 256; // at most this many entries of an incoming list are looked at

/** @typedef {{from: string, to: string}} Arrow */
/** @typedef {{node: any, arrows: Arrow[], marks: string[]}} Drawing */
/** @typedef {{a: string[], m: string[]}} DrawPayload */

/** @param {unknown} x */
function isArrow(x) { return typeof x === 'string' && x.length === 4 && SQ.test(x.slice(0, 2)) && SQ.test(x.slice(2)) && x.slice(0, 2) !== x.slice(2); }
/** @param {unknown} x */
function isSquare(x) { return typeof x === 'string' && SQ.test(x); }
/** @param {unknown} list @param {(x: unknown) => boolean} ok @param {number} max @returns {string[]} */
function pick(list, ok, max) {
  /** @type {string[]} */
  var out = [];
  if (!Array.isArray(list)) return out;
  for (var i = 0; i < list.length && i < SCAN && out.length < max; i++) {
    var x = list[i];
    if (ok(x) && out.indexOf(/** @type {string} */ (x)) < 0) out.push(/** @type {string} */ (x));
  }
  return out;
}

/**
 * A drawing from the network or from storage: only real squares, an arrow never starts and ends on
 * the same square, no repeats, at most DRAW_LIMITS of each. Anything else is dropped.
 * @param {unknown} dw
 * @returns {DrawPayload|undefined} undefined: nothing drawn
 */
export function cleanDraw(dw) {
  if (!dw || typeof dw !== 'object' || Array.isArray(dw)) return undefined;
  var d = /** @type {any} */ (dw);
  var a = pick(d.a, isArrow, DRAW_LIMITS.arrows), m = pick(d.m, isSquare, DRAW_LIMITS.marks);
  return a.length || m.length ? { a: a, m: m } : undefined;
}

/** The drawing of the current move (null: nothing drawn on it). @param {any} S @returns {Drawing|null} */
export function currentDraw(S) {
  var d = S.draw;
  return d && d.node === S.cur && (d.arrows.length || d.marks.length) ? d : null;
}

/** What the students get: the drawing of the current move. @param {any} S @returns {DrawPayload|undefined} */
export function drawPayload(S) {
  var d = currentDraw(S);
  if (!d) return undefined;
  return { a: d.arrows.map(function (x) { return x.from + x.to; }), m: d.marks.slice() };
}

/** The coach's drawing arrives with the current move (the student's S.cur is already set). @param {any} S @param {unknown} dw */
export function applyDraw(S, dw) {
  var c = cleanDraw(dw);
  S.draw = c ? { node: S.cur, arrows: c.a.map(function (x) { return { from: x.slice(0, 2), to: x.slice(2) }; }), marks: c.m } : null;
}

/**
 * A stroke on the board: from === to toggles the mark of a square, otherwise the arrow is added or
 * (drawn again) removed. Returns true if the drawing changed.
 * @param {any} S @param {string} from @param {string} to
 */
export function toggleDraw(S, from, to) {
  if (!isSquare(from) || !isSquare(to)) return false;
  if (!S.draw || S.draw.node !== S.cur) S.draw = { node: S.cur, arrows: [], marks: [] };
  var d = S.draw;
  if (from === to) {
    var mi = d.marks.indexOf(to);
    if (mi >= 0) d.marks.splice(mi, 1); else if (d.marks.length < DRAW_LIMITS.marks) d.marks.push(to); else return false;
    return true;
  }
  var ai = -1;
  d.arrows.forEach(function (/** @type {Arrow} */ a, /** @type {number} */ i) { if (a.from === from && a.to === to) ai = i; });
  if (ai >= 0) { d.arrows.splice(ai, 1); return true; }
  if (d.arrows.length >= DRAW_LIMITS.arrows) return false;
  d.arrows.push({ from: from, to: to });
  return true;
}

/** «Стереть»: the drawing of the current move. Returns true if something was erased. @param {any} S */
export function clearDraw(S) {
  if (!currentDraw(S)) return false;
  S.draw = null;
  return true;
}
