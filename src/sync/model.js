// @ts-check
// Mapping between the local library (books/items with SRS stats) and the cloud tables,
// plus the progress merge rule. Pure functions — no network, no DOM.
import { Core } from '../core/index.js';
import { Chess } from '../core/chess.js';
import { keyRows } from '../core/key-lines.js';

export var REMOTE_PREFIX = 'set-';

// ---------- merge rule (same as push_progress in SQL) ----------
// More attempts wins; on a tie the later attempt wins; otherwise keep `a`.
/**
 * @template {{n?: number, last?: number}} T
 * @param {T|null|undefined} a local
 * @param {T|null|undefined} b remote
 * @returns {T|null}
 */
export function mergeStat(a, b) {
  if (!a) return b || null;
  if (!b) return a;
  if ((b.n || 0) > (a.n || 0)) return b;
  if ((b.n || 0) === (a.n || 0) && (b.last || 0) > (a.last || 0)) return b;
  return a;
}
function sameStat(a, b) {
  if (!a || !b) return a === b;
  return a.n === b.n && (a.last || 0) === (b.last || 0) && a.box === b.box && a.res === b.res;
}

// ---------- coach -> cloud ----------
function clip(s, n) { s = String(s == null ? '' : s).replace(/\s+/g, ' ').trim(); return s.length > n ? s.slice(0, n - 1) + '…' : s; }

function dropComments(node) { node.comment = ''; node.kids.forEach(dropComments); }

// Moves, variations and NAGs always; comments only if the coach says they are their own.
// Book text, captions (item.note) and PDFs are never sent.
export function studentMovetext(item, includeComments) {
  var r = Core.parseMovetext(item.startFen, item.text || '');
  if (!includeComments) dropComments(r.root);
  return Core.toMovetext(r.root);
}

export function itemToRow(item, position, opts) {
  opts = opts || {};
  return {
    position: position,
    kind: item.type === 'puzzle' ? 'puzzle' : 'game',
    title: clip(item.title, 120),
    start_fen: item.startFen || Core.START,
    movetext: studentMovetext(item, !!opts.includeComments)
  };
}

// A game made of several book diagrams (scan/to-items.js, item.keys) goes to a set as one game
// row per key position («· позиция 2 из 3»): a set row has one start position, and the student
// should get every position of the game. Book pages are not sent (the student has no book).
export function expandKeys(items) {
  var out = [];
  items.forEach(function (it) {
    if (!it || !Array.isArray(it.keys) || it.keys.length < 2 || it.type === 'puzzle') { out.push(it); return; }
    var n = it.keys.length;
    // each position with the moves to the next one (core/key-lines.js keyRows)
    keyRows(it).forEach(function (row, i) {
      out.push({ type: 'game', title: clip(it.title, 100) + ' · позиция ' + (i + 1) + ' из ' + n, startFen: row.fen, text: row.text });
    });
  });
  return out;
}

// The "source" field is filled automatically from the book the items come from.
export function setFromBook(book, items, opts) {
  opts = opts || {};
  items = expandKeys(items);
  return {
    title: clip(opts.title || book.name || 'Набор', 120) || 'Набор',
    source: clip(book.remote && book.remote.source ? book.remote.source : book.name, 200),
    allowSolution: !!opts.allowSolution,
    topic: clip(opts.topic || '', 120),
    rows: items.map(function (it, i) { return itemToRow(it, i, opts); })
  };
}

// One finished attempt for the coach's statistics (table public.attempts, stage 6).
// Only what the statistics need: puzzle, result, wrong moves, hints, seconds, time.
/**
 * @param {string} itemId
 * @param {{kind: string, wrong?: number, hints?: number, seconds?: number|null, at?: number}} a
 * @param {() => string} [newId]
 */
export function attemptToRow(itemId, a, newId) {
  if (!a || ['clean', 'help', 'fail'].indexOf(a.kind) < 0) return null;
  var id = (newId || defaultId)();
  var n = function (v, hi) { v = Math.floor(Number(v) || 0); return Math.max(0, Math.min(hi, v)); };
  return {
    id: id, item_id: itemId, result: a.kind, mistakes: n(a.wrong, 99), hints: n(a.hints, 9),
    seconds: a.seconds == null ? null : n(a.seconds, 86400), at: a.at || Date.now()
  };
}
export function newUuid() { return defaultId(); }
function defaultId() {
  var c = typeof crypto !== 'undefined' ? crypto : null;
  if (c && c.randomUUID) return c.randomUUID();
  var b = new Uint8Array(16);
  if (c && c.getRandomValues) c.getRandomValues(b); else for (var i = 0; i < 16; i++) b[i] = Math.floor(Math.random() * 256);
  b[6] = (b[6] & 15) | 64; b[8] = (b[8] & 63) | 128;
  var h = Array.prototype.map.call(b, function (x) { return (x + 256).toString(16).slice(1); }).join('');
  return h.slice(0, 8) + '-' + h.slice(8, 12) + '-' + h.slice(12, 16) + '-' + h.slice(16, 20) + '-' + h.slice(20);
}

// ---------- cloud -> student ----------
export function statToRow(itemId, st) {
  return {
    item_id: itemId, n: st.n || 0, ok: st.ok || 0, clean: st.clean || 0, fail: st.fail || 0,
    box: st.box || 0, last: st.last || null, due: st.due || null, res: st.res || ''
  };
}
export function rowToStat(row) {
  var t = function (v) { var x = v ? Date.parse(v) : NaN; return isNaN(x) ? 0 : x; };
  return {
    n: row.n || 0, ok: row.ok || 0, clean: row.clean || 0, fail: row.fail || 0, box: row.box || 0,
    last: t(row.last_at), due: t(row.due_at), res: row.res || ''
  };
}

// Returns null for a row that cannot be shown safely (no id or an invalid position).
export function rowToItem(row) {
  if (!row || typeof row.id !== 'string' || typeof row.start_fen !== 'string' || !new Chess().load(row.start_fen)) return null;
  var r = Core.parseMovetext(row.start_fen, String(row.movetext || ''));
  return {
    id: row.id, type: row.kind === 'game' ? 'game' : 'puzzle', title: clip(row.title, 120) || (row.kind === 'game' ? 'Партия' : 'Задача'),
    startFen: row.start_fen, text: Core.toMovetext(r.root), plies: Core.mainLine(r.root).length, result: '', err: null, warn: 0
  };
}

// Builds/updates the local book for an assigned set, merging progress from both sides.
// Returns { book, toPush } where toPush are progress rows where the local copy is newer.
export function mergeRemoteSet(local, set, progressRows, now) {
  var byItem = {};
  (progressRows || []).forEach(function (p) { byItem[p.item_id] = rowToStat(p); });
  var localItems = {};
  ((local && local.items) || []).forEach(function (it) { localItems[it.id] = it; });
  var toPush = [];
  var rows = (set.set_items || []).slice().sort(function (a, b) { return (a.position || 0) - (b.position || 0); });
  var items = rows.map(function (row) {
    var it = rowToItem(row);
    if (!it) return null;
    var old = localItems[row.id], remote = byItem[row.id] || null;
    var st = mergeStat(old && old.stat, remote);
    if (st) {
      it.stat = st;
      if (st.ok > 0 || (old && old.solved)) it.solved = true;
      if (!sameStat(st, remote)) toPush.push(statToRow(row.id, st));
    }
    return it;
  }).filter(Boolean);
  var book = {
    id: REMOTE_PREFIX + set.id,
    name: clip(set.title, 120) || 'Набор',
    created: (local && local.created) || Date.parse(set.created_at) || now || Date.now(),
    remote: { setId: set.id, source: set.source || '', allowSolution: set.allow_solution === true },
    items: items
  };
  // «Темы»: the topic the coach assigned the set from (migration 20261203; absent before it)
  var topic = clip(set.topic || '', 120);
  if (topic) /** @type {any} */ (book.remote).topic = topic;
  return { book: book, toPush: toPush };
}

export function isRemoteBook(book) { return !!(book && book.remote && book.remote.setId); }

// A puzzle from the coach's set where the coach did not allow the solution: until it is solved,
// no "Показать решение", no free analysis and no engine; only "Пропустить" (counts as not solved).
// The student's own books and the coach's books are not affected.
export function solutionLocked(book, item) {
  return isRemoteBook(book) && !book.remote.allowSolution && !!item && item.type === 'puzzle';
}

// ---------- coach overview ----------
// data: { students:[{id,nick,last_seen_at,user_id?}], assignments:[{set_id,student_id}],
//         items:[{id,set_id}], progress:[{student_id,item_id,res,due_at,n}] }
export function summarize(data, now) {
  now = now || Date.now();
  var itemsBySet = {};
  // puzzles only: games in a set are not solved (the same rule as coach/stats.js and ui/tasks.js)
  (data.items || []).forEach(function (i) { if (i.kind !== 'game') (itemsBySet[i.set_id] = itemsBySet[i.set_id] || []).push(i.id); });
  var prog = {};
  (data.progress || []).forEach(function (p) { prog[p.student_id + '|' + p.item_id] = p; });
  return (data.students || []).map(function (s) {
    var r = { id: s.id, nick: s.nick, joined: !!s.bound_at, hasPassword: !!s.has_password, lastSeen: s.last_seen_at ? Date.parse(s.last_seen_at) : 0,
      sets: 0, total: 0, solved: 0, clean: 0, failed: 0, due: 0, untouched: 0 };
    (data.assignments || []).forEach(function (a) {
      if (a.student_id !== s.id) return;
      r.sets++;
      (itemsBySet[a.set_id] || []).forEach(function (itemId) {
        r.total++;
        var p = prog[s.id + '|' + itemId];
        if (!p || !p.n) { r.untouched++; return; }
        if (p.res === 'fail') { r.failed++; r.due++; return; }
        r.solved++; if (p.res === 'clean') r.clean++;
        if (p.due_at && Date.parse(p.due_at) <= now) r.due++;
      });
    });
    return r;
  });
}

// ---------- student's recorded games -> coach (table public.student_games) ----------
// Only what the coach needs to go through the game: moves, start position, opponent and event as
// typed, result, the student's colour, the date. Not the student's name (the coach knows the nick).
export var GAME_LIMITS = { movetext: 20000, opponent: 60, event: 80, perStudent: 300, batch: 50 };
var UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
var RESULTS = ['*', '1-0', '0-1', '1/2-1/2'];

/**
 * Row for push_student_games() from a shared recorded item; null if it cannot be sent.
 * @param {any} item @param {number} [now]
 */
export function gameToRow(item, now) {
  if (!item || !item.shared || !UUID_RE.test(String(item.cloudId || ''))) return null;
  var h = item.headers || {};
  var color = item.color === 'b' ? 'b' : 'w';
  // the opponent is the other side of the headers (the student may fix it later in «Заголовки»)
  var opp = color === 'w' ? h.Black : h.White;
  var m = /^(\d{4})\.(\d{2})\.(\d{2})$/.exec(String(h.Date || ''));
  var text = String(item.text || '');
  if (text.length > GAME_LIMITS.movetext) return null; // the server refuses it too; never cut moves silently
  return {
    id: String(item.cloudId).toLowerCase(), start_fen: String(item.startFen || Core.START).slice(0, 100), movetext: text,
    opponent: clip(opp === '?' ? '' : opp, GAME_LIMITS.opponent), event: clip(h.Event, GAME_LIMITS.event),
    result: RESULTS.indexOf(h.Result) >= 0 ? h.Result : '*', color: color,
    played_on: m ? m[1] + '-' + m[2] + '-' + m[3] : null, updated_at: now || Date.now(),
    // «Играть → С движком»: the engine level goes with the game (a cloud without the 20261126 migration ignores both)
    source: item.source === 'engine' ? 'engine' : 'otb',
    engine_level: item.source === 'engine' && item.engineLevel >= 1 && item.engineLevel <= 8 ? Math.round(item.engineLevel) : null
  };
}

/** The game was deleted on the student's device. @param {any} item */
export function gameDeleteRow(item) {
  return item && UUID_RE.test(String(item.cloudId || '')) ? { id: String(item.cloudId).toLowerCase(), deleted: true, updated_at: Date.now() } : null;
}

/**
 * Where a student's game comes from: 'otb' (recorded over the board), 'engine', 'coach' (against the
 * coach in «Играть»), 'room' (the coach's playing hall). Older clouds have no column: 'otb'.
 * @param {any} row
 */
export function gameSource(row) {
  var s = row && row.source;
  return s === 'engine' || s === 'coach' || s === 'room' ? s : 'otb';
}

/**
 * A student's game from the cloud as an item of the coach's library (book «Партии учеников»).
 * Returns null for a row that cannot be shown safely.
 * @param {any} row @param {string} nick
 */
export function gameRowToItem(row, nick) {
  if (!row || typeof row.id !== 'string' || !UUID_RE.test(row.id)) return null;
  var fen = typeof row.start_fen === 'string' && new Chess().load(row.start_fen) ? row.start_fen : Core.START;
  var r = Core.parseMovetext(fen, String(row.movetext || '').slice(0, GAME_LIMITS.movetext));
  var me = clip(nick, 40) || 'Ученик', opp = clip(row.opponent, GAME_LIMITS.opponent) || '?';
  var white = row.color === 'b' ? opp : me, black = row.color === 'b' ? me : opp;
  var res = RESULTS.indexOf(row.result) >= 0 ? row.result : '*';
  var d = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(row.played_on || ''));
  var date = d ? d[1] + '.' + d[2] + '.' + d[3] : '????.??.??';
  var event = clip(row.event, GAME_LIMITS.event);
  var text = Core.toMovetext(r.root);
  return {
    id: 'sg-' + row.id, type: 'game', title: white + ' — ' + black + (event ? ' · ' + event : '') + (d ? ' · ' + d[3] + '.' + d[2] + '.' + d[1] : ''),
    startFen: fen, text: text, plies: Core.mainLine(r.root).length, result: res, err: null, warn: 0,
    headers: { White: white, Black: black, Event: event, Date: date, Result: res },
    fromStudent: { gameId: row.id, cloudText: text, source: gameSource(row) }
  };
}
