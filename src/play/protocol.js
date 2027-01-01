// @ts-check
// What travels for «Играть» and how it is checked before the app uses it. Pure functions.
//
// Server answers (play_get, my_play, play_move) and channel messages (play:<game id>) are data from
// the network: everything is clipped and checked here. Channel messages are only a fast path: a move
// message is applied if it is the next move and legal; anything unexpected makes the app read the
// game from the server again (the server is the truth for the order of moves, the clocks, the result).
//
// Channel events: 'mv' {ply, uci, san, w, b, at}  (the mover's app after the server accepted the move)
//                 'sync' {}                       (something else changed: resign, draw offer, result)
import { validTc } from './clock.js';
import { isUci } from './rules.js';
import { cleanMode } from './modes.js';

export var UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
var FEN_RE = /^[1-8pnbrqkPNBRQK/]{15,71} [wb] (-|[KQkq]{1,4}) (-|[a-h][36]) [0-9]{1,3} [0-9]{1,4}$/;
var SAN_RE = /^[A-Za-z0-9+#=x-]{2,10}$/;
var RESULTS = ['*', '1-0', '0-1', '1/2-1/2'];
var REASONS = ['mate', 'resign', 'flag', 'flag_draw', 'agreed', 'stalemate', 'insufficient', 'repetition', 'fifty'];
export var PLAY_LIMITS = { plies: 600, name: 40, title: 80, pairs: 15 };

/** @param {unknown} v @param {number} max */
export function cleanName(v, max) {
  return String(v == null ? '' : v).replace(/[\u0000-\u001f\u007f‪-‮⁦-⁩]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, max || PLAY_LIMITS.name);
}
/** @param {unknown} v */
function num(v) { return typeof v === 'number' && isFinite(v) ? v : null; }
/** @param {unknown} v */
function side(v) { return v === 'w' || v === 'b' ? v : null; }
/** @param {unknown} v */
export function isId(v) { return typeof v === 'string' && UUID_RE.test(v); }

/**
 * @typedef {Object} GameRow
 * @property {string} id
 * @property {'coach'|'room'} kind
 * @property {string|null} hall_id
 * @property {string} status
 * @property {boolean} live
 * @property {string} result
 * @property {string|null} reason
 * @property {number} base_s
 * @property {number} inc_s
 * @property {string} start_fen
 * @property {string[]} moves
 * @property {string[]} sans
 * @property {number|null} white_ms
 * @property {number|null} black_ms
 * @property {number|null} last_move_ms
 * @property {'w'|'b'|null} draw_offer
 * @property {'w'|'b'|null} my_side
 * @property {boolean} tb_ok the cloud has the takeback update (migration 20261130000001)
 * @property {'w'|'b'|null} tb_by who asked for a takeback (an open request)
 * @property {number} tb_left_ms
 * @property {number} tb_wait_ms
 * @property {number} tb_w
 * @property {number} tb_b
 * @property {import('./modes.js').PlayMode} mode how the players see the pieces
 * @property {string} white_name
 * @property {string} black_name
 * @property {number|null} now_ms
 */

/**
 * play_get() answer -> a clean game, or null if it cannot be used.
 * @param {any} r @returns {GameRow|null}
 */
export function cleanGame(r) {
  if (!r || typeof r !== 'object' || !isId(r.id)) return null;
  if (r.kind !== 'coach' && r.kind !== 'room') return null;
  var moves = Array.isArray(r.moves) ? r.moves.slice(0, PLAY_LIMITS.plies) : [];
  var sans = Array.isArray(r.sans) ? r.sans.slice(0, PLAY_LIMITS.plies) : [];
  if (!moves.every(isUci) || !sans.every(function (s) { return typeof s === 'string' && SAN_RE.test(s); })) return null;
  var base = num(r.base_s) || 0, inc = num(r.inc_s) || 0;
  if (!validTc(base, inc)) return null;
  return {
    id: r.id.toLowerCase(), kind: r.kind, hall_id: isId(r.hall_id) ? r.hall_id : null,
    status: ['invited', 'live', 'over', 'declined', 'cancelled'].indexOf(r.status) >= 0 ? r.status : 'over',
    live: r.live === true, result: RESULTS.indexOf(r.result) >= 0 ? r.result : '*', reason: REASONS.indexOf(r.reason) >= 0 ? r.reason : null,
    base_s: base, inc_s: inc, start_fen: typeof r.start_fen === 'string' && FEN_RE.test(r.start_fen) ? r.start_fen : 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1',
    moves: moves, sans: sans,
    white_ms: num(r.white_ms), black_ms: num(r.black_ms), last_move_ms: num(r.last_move_ms),
    draw_offer: side(r.draw_offer), my_side: side(r.my_side), mode: cleanMode(r.mode),
    tb_ok: r.tb_ok === true, tb_by: side(r.tb_by), tb_left_ms: Math.max(0, num(r.tb_left_ms) || 0), tb_wait_ms: Math.max(0, num(r.tb_wait_ms) || 0),
    tb_w: Math.max(0, Math.min(99, num(r.tb_w) || 0)), tb_b: Math.max(0, Math.min(99, num(r.tb_b) || 0)),
    white_name: cleanName(r.white_name) || '?', black_name: cleanName(r.black_name) || '?', now_ms: num(r.now_ms)
  };
}

/**
 * A move message from the channel, or null.
 * @param {any} p @returns {{ply: number, uci: string, san: string, w: number|null, b: number|null, at: number|null}|null}
 */
export function cleanMoveMsg(p) {
  if (!p || typeof p !== 'object') return null;
  if (!Number.isInteger(p.ply) || p.ply < 0 || p.ply >= PLAY_LIMITS.plies || !isUci(p.uci)) return null;
  if (typeof p.san !== 'string' || !SAN_RE.test(p.san)) return null;
  return { ply: p.ply, uci: p.uci, san: p.san, w: num(p.w), b: num(p.b), at: num(p.at) };
}

/**
 * my_play() answer -> clean lists (unknown entries dropped).
 * @param {any} r
 */
export function cleanMyPlay(r) {
  /** @type {{role: string, now_ms: number|null, invites: any[], games: any[], halls: any[], bye: any}} */
  var out = { role: 'none', now_ms: null, invites: [], games: [], halls: [], bye: null };
  if (!r || typeof r !== 'object') return out;
  out.role = r.role === 'coach' || r.role === 'student' ? r.role : 'none';
  out.now_ms = num(r.now_ms);
  var arr = function (/** @type {any} */ a) { return Array.isArray(a) ? a.slice(0, 100) : []; };
  out.invites = arr(r.invites).filter(function (x) { return x && isId(x.id); }).map(function (x) {
    return { id: x.id, status: typeof x.status === 'string' ? x.status : 'invited', color: side(x.color) || side(x.student_color), student_id: isId(x.student_id) ? x.student_id : null,
      nick: cleanName(x.nick), coach_name: cleanName(x.coach_name), base_s: num(x.base_s) || 0, inc_s: num(x.inc_s) || 0, created_ms: num(x.created_ms) };
  });
  out.games = arr(r.games).filter(function (x) { return x && isId(x.id); }).map(function (x) {
    return { id: x.id, kind: x.kind === 'room' ? 'room' : 'coach', hall_id: isId(x.hall_id) ? x.hall_id : null, color: side(x.color),
      opponent: cleanName(x.opponent) || '?', base_s: num(x.base_s) || 0, inc_s: num(x.inc_s) || 0, started_ms: num(x.started_ms) };
  });
  out.halls = arr(r.halls).filter(function (h) { return h && isId(h.id); }).map(function (h) {
    return {
      id: h.id, title: cleanName(h.title, PLAY_LIMITS.title), base_s: num(h.base_s) || 0, inc_s: num(h.inc_s) || 0, created_ms: num(h.created_ms),
      bye: h.bye && typeof h.bye === 'object' ? { name: cleanName(h.bye.name), mode: h.bye.mode === 'engine' ? 'engine' : 'rest' } : null,
      games: arr(h.games).filter(function (g) { return g && isId(g.id); }).map(function (g) {
        return {
          id: g.id, white_name: cleanName(g.white_name) || '?', black_name: cleanName(g.black_name) || '?',
          white_sid: isId(g.white_sid) ? g.white_sid : null, black_sid: isId(g.black_sid) ? g.black_sid : null,
          status: typeof g.status === 'string' ? g.status : 'over', live: g.live === true,
          result: RESULTS.indexOf(g.result) >= 0 ? g.result : '*', reason: REASONS.indexOf(g.reason) >= 0 ? g.reason : null,
          ply: Number.isInteger(g.ply) ? g.ply : 0, fen: typeof g.fen === 'string' && FEN_RE.test(g.fen) ? g.fen : null,
          last: isUci(g.last) ? g.last : null, white_ms: num(g.white_ms), black_ms: num(g.black_ms), last_move_ms: num(g.last_move_ms),
          draw_offer: side(g.draw_offer)
        };
      })
    };
  });
  if (r.bye && typeof r.bye === 'object' && isId(r.bye.hall_id)) out.bye = { hall_id: r.bye.hall_id, mode: r.bye.mode === 'engine' ? 'engine' : 'rest', title: cleanName(r.bye.title, PLAY_LIMITS.title), created_ms: num(r.bye.created_ms) };
  return out;
}

/**
 * First pairing of the chosen students for the hall, in the order given: 1–2, 3–4, …; the first of
 * each pair plays white. With an odd number the last one rests.
 * @param {string[]} ids
 * @returns {{pairs: {w: string, b: string}[], bye: string|null}}
 */
export function pairUp(ids) {
  var list = (ids || []).slice();
  var bye = list.length % 2 ? /** @type {string} */ (list.pop()) : null;
  /** @type {{w: string, b: string}[]} */ var pairs = [];
  for (var i = 0; i + 1 < list.length; i += 2) pairs.push({ w: list[i], b: list[i + 1] });
  return { pairs: pairs, bye: bye };
}

/**
 * Checks the coach's pairing before it is sent (the server checks it again).
 * @param {{w: string, b: string}[]} pairs @param {string|null} bye
 * @returns {string|null} an error text for the coach, or null when it is fine
 */
export function checkPairs(pairs, bye) {
  if (!pairs || !pairs.length) return 'Нужна хотя бы одна пара.';
  if (pairs.length > PLAY_LIMITS.pairs) return 'Не больше ' + PLAY_LIMITS.pairs + ' пар в одном зале.';
  /** @type {Record<string, boolean>} */ var seen = {};
  for (var i = 0; i < pairs.length; i++) {
    var p = pairs[i];
    if (!p || !p.w || !p.b) return 'В паре ' + (i + 1) + ' не выбран соперник.';
    if (p.w === p.b) return 'В паре ' + (i + 1) + ' ученик играет сам с собой.';
    if (seen[p.w] || seen[p.b]) return 'Один ученик стоит в двух парах.';
    seen[p.w] = seen[p.b] = true;
  }
  if (bye && seen[bye]) return 'Отдыхающий ученик стоит в паре.';
  return null;
}
