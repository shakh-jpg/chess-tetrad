// @ts-check
// Online lesson: message formats and validation. Pure functions (no network, no DOM).
//
// Two channels per lesson (see supabase/migrations/20261118000001_live_lessons.sql):
//   'c' — the coach's channel: only the coach can send (Realtime policies), students receive.
//   's' — the students' channel: students send requests, only the coach receives them.
// Everything that arrives over the network is untrusted: every message is type-checked and
// size-limited here, positions are checked with chess.js, moves are replayed with chess.js
// (an illegal move rejects the whole message), and text is clipped and stripped of control
// characters. The UI escapes it again when it shows it.
import { Chess } from '../core/chess.js';
import { Core } from '../core/index.js';
import { cleanDraw as cleanDrawShared, DRAW_LIMITS } from '../board/draw.js';

export var LIMITS = { bigMsg: 60000, smallMsg: 4000, path: 600, kid: 100, title: 120, nick: 40, arrows: DRAW_LIMITS.arrows, marks: DRAW_LIMITS.marks };

var DOC_ID = /^[a-z0-9]{4,24}$/;
var SAN = /^(?:O-O(?:-O)?|[KQRBN]?[a-h]?[1-8]?x?[a-h][1-8](?:=[QRBN])?)[+#]?$/;
var SQ = /^[a-h][1-8]$/;

/** @param {unknown} v @param {number} max */
export function cleanText(v, max) {
  // \s also covers the line/paragraph separators U+2028/U+2029
  return String(v == null ? '' : v).replace(/[\x00-\x1f\x7f]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, max);
}
function isInt(v, min, max) { return typeof v === 'number' && Math.floor(v) === v && v >= min && v <= max; }
function isObj(v) { return !!v && typeof v === 'object' && !Array.isArray(v); }
function size(p) { try { return JSON.stringify(p).length; } catch (e) { return Infinity; } }

/** @param {unknown} p @returns {number[]|null} */
export function cleanPath(p) {
  if (!Array.isArray(p) || p.length > LIMITS.path) return null;
  for (var i = 0; i < p.length; i++) if (!isInt(p[i], 0, LIMITS.kid)) return null;
  return p.slice();
}

/** Path of a node from the root: child indexes. @param {any} node */
export function nodePath(node) {
  var p = [];
  while (node && node.parent) { p.unshift(node.parent.kids.indexOf(node)); node = node.parent; }
  return p;
}
/** Node at a path, or null if the path does not exist. @param {any} root @param {number[]} path */
export function nodeAt(root, path) {
  var n = root;
  for (var i = 0; i < path.length; i++) { n = n.kids[path[i]]; if (!n) return null; }
  return n;
}

/**
 * The coach's arrows and marked squares: {a: ['e2e4'], m: ['d5']} or undefined (nothing drawn).
 * Checked in board/draw.js: real squares only, no zero-length arrows, no repeats, at most 30 arrows
 * and 64 marks. There are no colours: every drawing has the board's one drawing colour.
 */
export var cleanDraw = cleanDrawShared;

/**
 * The coach's puzzle-solving state (null: free analysis). Only numbers, flags, squares and a short
 * status text: the solution itself never travels in it (a hint is one or two squares, as on the
 * coach's board).
 * @param {unknown} sv
 * @returns {{done: boolean, wrong: number, hints: number, msg: string, hint: {from: string, to?: string}|null}|null}
 */
export function cleanSolve(sv) {
  if (!isObj(sv)) return null;
  var v = /** @type {any} */ (sv);
  /** @type {{from: string, to?: string}|null} */
  var hint = null;
  if (isObj(v.hint) && typeof v.hint.from === 'string' && SQ.test(v.hint.from)) {
    hint = { from: v.hint.from };
    if (typeof v.hint.to === 'string' && SQ.test(v.hint.to)) hint.to = v.hint.to;
  }
  return {
    done: v.done === true,
    wrong: isInt(v.wrong, 0, 999) ? v.wrong : 0,
    hints: isInt(v.hints, 0, 999) ? v.hints : 0,
    msg: cleanText(v.msg, 80),
    hint: hint
  };
}

/** @param {unknown} fen */
export function validFen(fen) {
  if (typeof fen !== 'string' || fen.length > 100 || !/^[rnbqkpRNBQKP1-8/]+ [wb] [KQkq-]+ (?:[a-h][36]|-) \d+ \d+$/.test(fen)) return false;
  var placement = fen.split(' ')[0];
  // exactly one king of each colour (chess.js 0.10 alone accepts a board without kings)
  if ((placement.match(/K/g) || []).length !== 1 || (placement.match(/k/g) || []).length !== 1) return false;
  return !!new Chess().load(fen);
}

/**
 * Parses movetext from the network: every move must be legal (chess.js), otherwise null.
 * @param {string} fen @param {unknown} mt
 */
export function parseTree(fen, mt) {
  if (typeof mt !== 'string' || mt.length > LIMITS.bigMsg) return null;
  var r = Core.parseMovetext(fen, mt);
  if (r.err) return null;
  return r.root;
}

/**
 * Plays a move at a path; null if the path does not exist or the move is not legal there.
 * @param {any} root @param {number[]} path @param {string} san
 */
export function applyMoveAt(root, path, san) {
  var at = nodeAt(root, path);
  if (!at || typeof san !== 'string' || !SAN.test(san)) return null;
  var g = new Chess(at.fen), m = g.move(san);
  if (!m) return null;
  return Core.addChild(at, m.san, g.fen());
}

/**
 * Copy of the tree for the students: book comments (bookComments: node id -> original comment) are
 * left out (comments the coach wrote or changed stay); with `visible` (node id -> true) only those
 * nodes are copied — the hidden solution never leaves the coach's device.
 * Every copy has .orig (the coach's node); map: coach's node id -> copy.
 * @param {any} root @param {{bookComments?: Record<string, string>|null, visible?: Record<string, boolean>|null}} [o]
 */
export function projectTree(root, o) {
  var book = (o && o.bookComments) || null, vis = (o && o.visible) || null;
  /** @type {Record<string, any>} */
  var map = {};
  /** @param {any} n @param {any} parent */
  function clone(n, parent) {
    var c = Object.assign({}, n, { parent: parent, kids: [], orig: n });
    if (n.comment && book && book[n.id] === n.comment) c.comment = '';
    map[n.id] = c;
    c.kids = n.kids.filter(function (/** @type {any} */ k) { return !vis || vis[k.id]; }).map(function (/** @type {any} */ k) { return clone(k, c); });
    return c;
  }
  return { root: clone(root, null), map: map };
}
/** Movetext for the students (book comments left out). @param {any} root @param {Record<string, string>|null} bookComments */
export function lessonMovetext(root, bookComments) {
  return Core.toMovetext(projectTree(root, { bookComments: bookComments }).root);
}
/**
 * "Solution hidden": the moves from the root to the current one, plus the moves made during the
 * lesson (not in `original`, the node ids present when the record was opened) and their parents.
 * @param {any} root @param {any} cur @param {Record<string, boolean>} original
 */
export function visibleIds(root, cur, original) {
  /** @type {Record<string, boolean>} */
  var vis = {};
  /** @param {any} n */
  function up(n) { while (n && !vis[n.id]) { vis[n.id] = true; n = n.parent; } }
  up(cur);
  (function walk(n) { if (!original[n.id]) up(n); n.kids.forEach(walk); })(root);
  vis[root.id] = true;
  return vis;
}
/** Ids of all nodes. @param {any} root */
export function allIds(root) {
  /** @type {Record<string, boolean>} */
  var out = {};
  (function walk(n) { out[n.id] = true; n.kids.forEach(walk); })(root);
  return out;
}
/** Comments present when a book item is opened in the lesson. @param {any} root */
export function collectComments(root) {
  /** @type {Record<string, string>} */
  var out = {};
  (function walk(n) { if (n.comment) out[n.id] = n.comment; n.kids.forEach(walk); })(root);
  return out;
}

// ---------------------------------------------------------------- coach -> students ('c')
/**
 * @param {string} evt @param {unknown} payload
 * @returns {any} a clean message or null
 */
export function parseCoachMsg(evt, payload) {
  if (!isObj(payload)) return null;
  var p = /** @type {any} */ (payload), n = size(p);
  if (evt === 'state') {
    if (n > LIMITS.bigMsg + 2000) return null;
    if (!isObj(p.doc) || !DOC_ID.test(p.doc.id) || !validFen(p.doc.fen) || !isInt(p.rev, 0, 1e9)) return null;
    if (typeof p.mt !== 'string') return null;
    var cur = cleanPath(p.cur);
    if (!cur) return null;
    return {
      t: 'state', doc: { id: p.doc.id, fen: p.doc.fen, type: p.doc.type === 'puzzle' ? 'puzzle' : 'game', title: cleanText(p.doc.title, LIMITS.title) || 'Урок' },
      rev: p.rev, mt: p.mt, cur: cur, dw: cleanDraw(p.dw),
      lock: p.lock !== false, eng: p.eng === true, flip: p.flip === true, hide: p.hide === true, coach: cleanText(p.coach, 60),
      sv: cleanSolve(p.sv)
    };
  }
  if (n > (evt === 'tree' || evt === 'view' ? LIMITS.bigMsg : LIMITS.smallMsg)) return null;
  if (evt === 'mode') return { t: 'mode', lock: p.lock !== false, eng: p.eng === true, flip: p.flip === true };
  if (evt === 'end') return { t: 'end' };
  // The puzzle counter. Nothing personal travels here (everyone in the lesson reads this channel):
  // 'pz' — facts about the lesson: t = puzzles counted so far; with d: this puzzle is finished
  //        (how: solved / shown / left, h: hints, c: the coach played a solving move);
  // 'av' — the verdict on a solving move made at a position (at, san): right or wrong. It names no
  //        student: each student's device matches it with its own move and keeps its own numbers.
  if (evt === 'pz') {
    if (!isInt(p.t, 0, 9999)) return null;
    /** @type {any} */
    var pz = { t: 'pz', total: p.t };
    if (p.d !== undefined) {
      if (!DOC_ID.test(p.d) || ['solved', 'shown', 'left'].indexOf(p.how) < 0) return null;
      pz.d = p.d; pz.how = p.how; pz.h = isInt(p.h, 0, 999) ? p.h : 0; pz.c = p.c === true;
    }
    return pz;
  }
  if (evt === 'av') {
    var atv = cleanPath(p.at);
    if (!DOC_ID.test(p.d) || !atv || typeof p.san !== 'string' || !SAN.test(p.san) || typeof p.ok !== 'boolean') return null;
    return { t: 'av', d: p.d, at: atv, san: p.san, ok: p.ok };
  }
  // the coach's answer to a takeback request (for the student with this key)
  if (evt === 'tba') {
    var ka = cleanText(p.k, 24), ga = cleanText(p.g, 40);
    if (!ka || !ga || typeof p.ok !== 'boolean') return null;
    return { t: 'tba', k: ka, g: ga, ok: p.ok };
  }
  if (!DOC_ID.test(p.d) || !isInt(p.rev, 0, 1e9)) return null;
  var path = cleanPath(evt === 'cur' ? p.path : p.cur);
  if (!path) return null;
  if (evt === 'cur') return { t: 'cur', d: p.d, rev: p.rev, path: path, dw: cleanDraw(p.dw), sv: cleanSolve(p.sv) };
  if (evt === 'mv') {
    var at = cleanPath(p.at);
    if (!at || typeof p.san !== 'string' || !SAN.test(p.san)) return null;
    return { t: 'mv', d: p.d, rev: p.rev, at: at, san: p.san, cur: path, dw: cleanDraw(p.dw), sv: cleanSolve(p.sv) };
  }
  if (evt === 'tree') {
    if (typeof p.mt !== 'string') return null;
    return { t: 'tree', d: p.d, rev: p.rev, mt: p.mt, cur: path, dw: cleanDraw(p.dw), sv: cleanSolve(p.sv) };
  }
  // "Решение: скрыто / показано" switched: the new tree (only the visible part when hidden)
  if (evt === 'view') {
    if (typeof p.mt !== 'string' || typeof p.hide !== 'boolean') return null;
    return { t: 'view', d: p.d, rev: p.rev, hide: p.hide, mt: p.mt, cur: path, dw: cleanDraw(p.dw), sv: cleanSolve(p.sv) };
  }
  return null;
}

// ---------------------------------------------------------------- students -> coach ('s')
/** @param {string} evt @param {unknown} payload */
export function parseStudentMsg(evt, payload) {
  if (!isObj(payload) || size(payload) > LIMITS.smallMsg) return null;
  var p = /** @type {any} */ (payload);
  if (evt === 'hello') return { t: 'hello' };
  // «Попросить вернуть ход» in a game against the engine: k = the student's key, g = the game, n = the nick
  if (evt === 'tbq') {
    var kq = cleanText(p.k, 24), gq = cleanText(p.g, 40);
    if (!kq || !gq || !isInt(p.ply, 0, 1000)) return null;
    return { t: 'tbq', k: kq, g: gq, ply: p.ply, n: cleanText(p.n, LIMITS.nick) };
  }
  if (!DOC_ID.test(p.d) || !isInt(p.rev, 0, 1e9)) return null;
  var path = cleanPath(p.at);
  if (!path) return null;
  if (evt === 'go') return { t: 'go', d: p.d, rev: p.rev, at: path };
  if (evt === 'mv' && typeof p.san === 'string' && SAN.test(p.san)) {
    /** @type {any} */
    var out = { t: 'mv', d: p.d, rev: p.rev, at: path, san: p.san };
    // who made the move (the lesson's puzzle counter): the student's key and nick, both optional
    var kw = cleanText(p.k, 24), nw = cleanText(p.n, LIMITS.nick);
    if (kw) out.k = kw;
    if (nw) out.n = nw;
    return out;
  }
  return null;
}

/** Presence entry: {r: 'c'|'s', n: nick}. @param {unknown} meta */
export function cleanPresence(meta) {
  if (!isObj(meta)) return null;
  var m = /** @type {any} */ (meta);
  var out = { r: m.r === 'c' ? 'c' : 's', n: cleanText(m.n, LIMITS.nick) || '—' };
  var k = cleanText(m.k, 24);
  if (k) /** @type {any} */ (out).k = k; // the student's key in this lesson (the counter is sent to it)
  return out;
}

/** Short random id for a lesson document. */
export function docId() { return Math.random().toString(36).slice(2, 10) + Date.now().toString(36).slice(-4); }
