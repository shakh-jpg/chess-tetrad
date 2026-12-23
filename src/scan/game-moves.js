// @ts-check
// Moves of a game made of several book diagrams (scan/games.js): the moves between diagram k and
// k+1 are read from the text after diagram k, with diagram k+1 as the checkpoint (scan/segment.js).
// When the game text starts at move 1 before the first diagram, the opening is read too, with the
// first diagram as the checkpoint. Results are kept on the scan results (part of the scan job):
//   r.seg  on diagram k+1: the link from diagram k   r.lead on the first diagram: from move 1
// { sig, ok, moves: [{ san, sure, how, ti }], fen, num, fail, failTok, unsure, src, fix? }
//   sig: what the reading depends on (both positions and sides; read again when they change)
//   src: 'marks' (text between the diagram marks) | 'whole' (whole pages) — the token stretch
//   fix: the coach's moves { sans, from, src, picks } — the text is read on after them; picks:
//        the indices the coach chose (shown as his; the moves before them are 'kept')
// Only moves are kept, never the author's text.
import { readSegment, repairSegment, stretchTokens, sideAfter, underMark, DIAG, BEAM, WIDE_BEAM } from './segment.js';
import { Chess } from '../core/chess.js';

var WIDE_TOKENS = 80;
// time for one link before the slower second looks are skipped (a phone is several times slower;
// a link that needs more is shown to the coach)
var LINK_MS = 3000;

export var START_FEN = 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1';

/**
 * @typedef {{ id: string, page: number, index: number, fen: string, side?: string, sideKnown?: boolean,
 *   seg?: any, lead?: any, moves?: string, movesList?: { san: string, sure: boolean }[] }} Member
 * @typedef {{ page: number, text: string }} PageText
 */

/** @param {string} fen */
function placement(fen) { return String(fen || '').split(' ')[0]; }
/** @param {Member} r */
function sideOf(r) { return r.sideKnown === false ? '?' : String(r.fen || '').split(' ')[1]; }

/** What the link a -> b depends on. @param {Member|null} a null: from move 1 @param {Member} b */
export function linkSig(a, b) { return (a ? placement(a.fen) + ' ' + sideOf(a) : 'start') + '>' + placement(b.fen) + ' ' + sideOf(b); }

/** Is the stored reading of the link into b (from a) current? @param {Member|null} a @param {Member} b @param {any} seg */
export function current(a, b, seg) { return !!seg && seg.sig === linkSig(a, b); }

/** @param {string} fen @param {string} side */
function withSide(fen, side) { var p = fen.split(' '); p[1] = side; return p.join(' '); }

/**
 * Reads one link. Tries the text between the diagram marks first, then the whole pages (marks may
 * sit in the wrong place on a page with two columns). With the coach's fix, the same stretch as
 * before is read on after the fixed moves.
 * @param {string[]} starts start positions to try (a diagram without □/■: both sides)
 * @param {PageText[]} pages @param {Member|null} a @param {Member} b @param {any} [fix] @param {number} [num]
 */
function readLink(starts, pages, a, b, fix, num) {
  var r = readLinkAny(starts, pages, a, b, fix, num);
  return r.ok && r.src === 'whole' ? outsideMarks(r, pages, a, b) : r;
}

/**
 * A reading of the whole pages that reached the diagram with words from before diagram a's mark
 * or after diagram b's: the marks say those words are not between the two diagrams, so the moves
 * read from them are for the coach to check (a piece going there and back reaches the same
 * diagram as the book's moves). @param {any} r @param {PageText[]} pages @param {Member|null} a @param {Member} b
 */
function outsideMarks(r, pages, a, b) {
  var toks = stretchTokens(pages, a, b, true), ia = a ? toks.indexOf(DIAG + a.index) : -1, ib = toks.lastIndexOf(DIAG + b.index);
  if (ia < 0 && ib < 0) return r; // no marks on these pages: nothing to tell
  var moves = r.moves.map(function (/** @type {any} */ m) {
    var out = m.ti >= 0 && ((ia >= 0 && m.ti < ia) || (ib >= 0 && m.ti > ib));
    return out && m.how !== 'coach' ? Object.assign({}, m, { sure: false }) : m;
  });
  var fail = moves.findIndex(function (/** @type {any} */ m) { return !m.sure; });
  return Object.assign({}, r, { moves: moves, unsure: moves.filter(function (/** @type {any} */ m) { return !m.sure; }).length, fail: fail, failTok: fail >= 0 ? moves[fail].tok || '' : '' });
}

/** @param {string[]} starts @param {PageText[]} pages @param {Member|null} a @param {Member} b @param {any} [fix] @param {number} [num] */
function readLinkAny(starts, pages, a, b, fix, num) {
  // a diagram without □/■: the move number printed after it tells the side, when there is one
  var target = { placement: placement(b.fen), side: b.sideKnown === false ? sideAfter(pages, b) : String(b.fen).split(' ')[1] };
  var srcs = fix ? [fix.src] : ['marks', 'whole'];
  /** @type {any[]} */ var tries = [];
  for (var i = 0; i < srcs.length; i++) {
    // the words under the diagram may be the move that led to it (a caption)
    var toks = srcs[i] === 'whole' ? stretchTokens(pages, a, b, true) : stretchTokens(pages, a, b).concat(underMark(pages, b));
    if (i > 0 && sameTokens(toks, tries[0].toks)) continue; // no marks on these pages: read already
    for (var j = 0; j < starts.length; j++) tries.push({ src: srcs[i], start: starts[j], toks: toks });
  }
  /** @type {any} */ var best = null, bestTry = null;
  var t0 = Date.now(), dl = t0 + 2 * LINK_MS; // the hard limit: every search stops there
  // a narrow beam for every way to read first; the wide one only for the most promising
  for (var t = 0; t < tries.length; t++) {
    if (best && Date.now() - t0 > LINK_MS) break;
    var x = tries[t], r = readSegment(x.start, x.toks, target, { prefix: fix ? fix.sans : undefined, from: fix ? fix.from : 0, num: num, deadline: dl, beam: BEAM });
    var res = Object.assign({}, r, { src: x.src, start: x.start });
    if (!best || better(res, best)) { best = res; bestTry = x; }
    if (r.ok && !r.unsure) return best;
  }
  if (best.ok || Date.now() - t0 > LINK_MS) return best;
  // the wide beam costs time in proportion to the text: only for shorter stretches
  if (bestTry.toks.length > WIDE_TOKENS) return Object.assign({}, repairSegment(best.start, bestTry.toks, target, best, { prefix: fix ? fix.sans : undefined, from: fix ? fix.from : 0, num: num, deadline: dl }), { src: bestTry.src, start: best.start });
  var w = readSegment(bestTry.start, bestTry.toks, target, { prefix: fix ? fix.sans : undefined, from: fix ? fix.from : 0, num: num, deadline: dl, beam: WIDE_BEAM });
  var wr = Object.assign({}, w, { src: bestTry.src, start: bestTry.start });
  if (wr.ok) return wr;
  if (Date.now() - t0 > LINK_MS) return wr.moves.length >= best.moves.length ? wr : best;
  // a second look at near-ties of the furthest reading
  var part = wr.moves.length >= best.moves.length ? wr : best;
  var rp = repairSegment(part.start, bestTry.toks, target, part, { prefix: fix ? fix.sans : undefined, from: fix ? fix.from : 0, num: num, deadline: dl });
  return Object.assign({}, rp, { src: bestTry.src, start: part.start });
}
/** @param {string[]} a @param {string[]} b */
function sameTokens(a, b) { return a.length === b.length && a.every(function (t, i) { return t === b[i]; }); }
/** @param {any} a @param {any} b */
function better(a, b) {
  if (a.ok !== b.ok) return a.ok;
  if (a.ok) return a.unsure < b.unsure;
  return a.fail > b.fail;
}

/** @param {any} r @param {string} sig @param {any} [fix] */
function stored(r, sig, fix) {
  var picks = fix && fix.picks ? fix.picks : null;
  var out = {
    sig: sig, ok: r.ok, moves: r.moves.map(function (/** @type {any} */ m, /** @type {number} */ k) {
      // the coach's moves: the ones picked; the read ones before them were only kept
      var how = m.how === 'coach' && picks && picks.indexOf(k) < 0 ? 'kept' : m.how;
      return { san: m.san, sure: m.sure, how: how, ti: m.ti };
    }),
    fen: r.fen, start: r.start, num: r.num, fail: r.fail, failTok: String(r.failTok || '').slice(0, 24), unsure: r.unsure, src: r.src
  };
  if (fix) /** @type {any} */ (out).fix = fix;
  return out;
}

/**
 * Reads the links of a game whose readings are not current (or all with force). Members in book
 * order; pages: page texts in book order (the pages of the game and up to two before it).
 * Returns the number of links read (at most opts.limit: the caller lets the screen breathe between).
 * @param {Member[]} members @param {PageText[]} pages @param {{ force?: boolean, lead?: boolean, limit?: number }} [opts]
 */
export function readGameMoves(members, pages, opts) {
  opts = opts || {};
  var n = 0, first = members[0];
  if (opts.lead !== false && (opts.force || !current(null, first, first.lead))) {
    var near = pages.filter(function (p) { return p.page >= first.page - 2 && p.page <= first.page; });
    var lr = readLink([START_FEN], near, null, first, null, 1);
    // the opening is kept only when it reaches the first diagram: nothing to fix by hand there
    first.lead = stored(lr, linkSig(null, first));
    n++;
  }
  var limit = opts.limit || Infinity;
  for (var k = 1; k < members.length; k++) {
    var a = members[k - 1], b = members[k], prev = a.seg && a.seg.ok ? a.seg : k === 1 && first.lead && first.lead.ok ? first.lead : null;
    var sig = linkSig(a, b) + (prev ? '<' + prev.fen : '');
    if (!opts.force && b.seg && b.seg.sig === sig && !b.seg.stale) continue;
    if (n >= limit) break;
    var fix = b.seg && b.seg.fix && b.seg.sig === sig ? b.seg.fix : null;
    // the start: where the previous link ended (exact side, castling), else the diagram itself
    var hint = a.sideKnown === false ? sideAfter(pages, a) : '';
    var starts = prev ? [prev.fen] : hint ? [withSide(a.fen, hint)] : a.sideKnown === false ? [withSide(a.fen, 'w'), withSide(a.fen, 'b')] : [a.fen];
    var num = prev && prev.num ? nextNumber(prev) : 0;
    b.seg = stored(readLink(starts, pages, a, b, fix, num), sig, fix);
    n++;
  }
  return n;
}

/** Move number after a link (its first number plus the moves made). @param {any} seg */
function nextNumber(seg) {
  var white = String(seg.start || '').split(' ')[1] !== 'b';
  return seg.num + Math.floor((seg.moves.length + (white ? 0 : 1)) / 2);
}

/** Is the stored link reading current for its pair? @param {Member} a @param {Member} b */
export function linkOk(a, b) {
  return !!b.seg && b.seg.ok && b.seg.sig.indexOf(linkSig(a, b)) === 0;
}

/**
 * The coach picks the move at index i of the link into b: the moves before it stay, the text is
 * read on after it. Call readGameMoves afterwards (the link is marked stale until then).
 * @param {Member} b @param {number} i @param {string} san
 */
export function fixMove(b, i, san) {
  var seg = b.seg; if (!seg) return;
  var before = seg.moves.slice(0, i), at = seg.moves[i];
  var lastTi = -1;
  before.forEach(function (/** @type {any} */ m) { if (m.ti > lastTi) lastTi = m.ti; });
  var from = (seg.fix ? seg.fix.from : 0);
  // read on right after the last word the kept moves used: the replaced move may have taken a
  // word much further on
  from = Math.max(from, lastTi + 1);
  void at;
  // picks: the indices the coach chose (the moves before them were read and only kept)
  var picks = (seg.fix && seg.fix.picks || []).filter(function (/** @type {number} */ k) { return k < i; }).concat([i]);
  seg.fix = { sans: before.map(function (/** @type {any} */ m) { return m.san; }).concat([san]), from: from, src: seg.src || 'marks', picks: picks };
  seg.stale = true; // read again (readGameMoves)
}

/** Drops the coach's fixes of the link into b. @param {Member} b */
export function clearFix(b) { if (b.seg) { delete b.seg.fix; b.seg.stale = true; } }

/**
 * The game as lines of moves for the book record (scan/to-items.js). Line -1 starts at the first
 * diagram, or at the initial position when the opening was read; a link that does not reach its
 * diagram starts a new line at that diagram (line = its index). Each line ends with the moves read
 * after its last diagram (the diagram's own reading, scan/moves.js), as long as they are legal.
 * @param {Member[]} m
 * doubt: the indices of a line's moves that are «под вопросом» (made up by the rules, read inexactly).
 * @returns {{ lines: Object<string, { fen: string, sans: string[], doubt: number[] }>, keys: { line: number, ply: number }[], linked: number, links: number, lead: boolean }}
 */
export function gameLines(m) {
  /** @type {Object<string, { fen: string, sans: string[], doubt: number[] }>} */ var lines = {};
  var keys = [], linked = 0;
  /** @param {{ sans: string[], doubt: number[] }} line @param {any[]} moves */
  function add(line, moves) { moves.forEach(function (x) { if (x.sure === false) line.doubt.push(line.sans.length); line.sans.push(x.san); }); }
  var lead = !!(m[0].lead && m[0].lead.ok && current(null, m[0], m[0].lead));
  var cur = '-1';
  lines[cur] = { fen: lead ? START_FEN : numbered(m[0].fen, m[1] && m[1].seg && m[1].seg.num), sans: [], doubt: [] };
  if (lead) add(lines[cur], m[0].lead.moves);
  keys.push({ line: -1, ply: lines[cur].sans.length });
  for (var k = 1; k < m.length; k++) {
    if (linkOk(m[k - 1], m[k])) {
      add(lines[cur], m[k].seg.moves);
      keys.push({ line: +cur, ply: lines[cur].sans.length });
      linked++;
    } else {
      tail(lines[cur], m[k - 1]);
      cur = String(k);
      lines[cur] = { fen: numbered(m[k].fen, m[k + 1] && m[k + 1].seg && m[k + 1].seg.num), sans: [], doubt: [] };
      keys.push({ line: k, ply: 0 });
    }
  }
  tail(lines[cur], m[m.length - 1]);
  return { lines: lines, keys: keys, linked: linked, links: m.length - 1, lead: lead };
}
/** A start position with the move number the text gave. @param {string} fen @param {number} [num] */
function numbered(fen, num) { if (!num) return fen; var p = fen.split(' '); p[5] = String(num); return p.join(' '); }

/** Appends the diagram's own moves (read after it) while they stay legal. @param {{ fen: string, sans: string[], doubt: number[] }} line @param {Member} r */
function tail(line, r) {
  // the reading as a list, or as movetext («9. d4 Na5»)
  var list = r.movesList && r.movesList.length ? r.movesList
    : String(/** @type {any} */ (r).moves || '').split(/\s+/).filter(function (t) { return t && !/^\d+\.+$/.test(t); }).map(function (t) { return { san: t, sure: true }; });
  if (!list.length) return;
  var c = new Chess(line.fen);
  for (var i = 0; i < line.sans.length; i++) if (!c.move(line.sans[i], { sloppy: true })) return;
  if (placement(c.fen()) !== placement(r.fen)) return;
  for (var j = 0; j < list.length; j++) { var mv = c.move(list[j].san, { sloppy: true }); if (!mv) break; if (!list[j].sure) line.doubt.push(line.sans.length); line.sans.push(mv.san); }
}
