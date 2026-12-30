// @ts-check
// Library backup (JSON) and PGN export. Pure functions.
// A backup file is untrusted input (it can be edited or come from someone else):
// every field is type-checked, clipped and normalized before it reaches the library.
import { Chess } from '../core/chess.js';
import { Core } from '../core/index.js';
import { normalizeHeaders } from './record.js';
import { keyCount, lineOf, lineKeys, lineSource } from '../core/key-lines.js';

export var BACKUP_APP = 'shakhmatnaya-tetrad';

function str(v, max) { return typeof v === 'string' ? v.slice(0, max) : ''; }
function int(v, min, max) { var n = Math.floor(Number(v)); return isFinite(n) ? Math.min(max, Math.max(min, n)) : min; }
function validFen(f) { return typeof f === 'string' && f.length <= 100 && new Chess().load(f); }

export function sanitizeStat(st) {
  if (!st || typeof st !== 'object') return undefined;
  var big = 1e15;
  return {
    n: int(st.n, 0, 1e6), ok: int(st.ok, 0, 1e6), clean: int(st.clean, 0, 1e6), fail: int(st.fail, 0, 1e6),
    box: int(st.box, 0, 5), last: int(st.last, 0, big), due: int(st.due, 0, big),
    res: st.res === 'clean' || st.res === 'help' || st.res === 'fail' ? st.res : ''
  };
}

// Returns a clean item or null (unusable: no id/title or an invalid start position).
export function sanitizeItem(it) {
  if (!it || typeof it.id !== 'string' || !it.id || it.id.length > 100 || typeof it.title !== 'string') return null;
  var fen = it.startFen === undefined ? Core.START : it.startFen;
  if (!validFen(fen)) return null;
  /** @type {Record<string, any>} */
  var out = {
    id: it.id, type: it.type === 'puzzle' ? 'puzzle' : 'game', title: str(it.title, 300), startFen: fen,
    text: str(it.text, 100000), plies: int(it.plies, 0, 10000),
    result: /^(1-0|0-1|1\/2-1\/2|\*)$/.test(it.result || '') ? it.result : '',
    warn: int(it.warn, 0, 10000), err: null
  };
  if (it.err && typeof it.err === 'object') out.err = { token: str(it.err.token, 100), ply: int(it.err.ply, 0, 10000), before: str(it.err.before, 100) };
  ['note', 'section', 'raw'].forEach(function (k) { if (typeof it[k] === 'string') out[k] = str(it[k], k === 'raw' ? 4000 : 300); });
  if (it.unchecked === true) out.unchecked = true; // read from a book, not checked by the coach yet
  // a game the app put together from a scan (scan/to-items.js): the marks in the list, and its place there
  if (it.byApp === true) out.byApp = true;
  if (typeof it.broken === 'number' && it.broken > 0) out.broken = int(it.broken, 1, 1000);
  if (typeof it.spot === 'string' && it.spot) out.spot = str(it.spot, 100);
  if (typeof it.num === 'number') out.num = int(it.num, 0, 100000);
  if (typeof it.srcPage === 'number') out.srcPage = int(it.srcPage, 0, 100000);
  if (typeof it.fp === 'string') out.fp = str(it.fp, 300); // the book file the page pictures belong to
  var keys = sanitizeKeys(it.keys, fen);
  if (keys) out.keys = keys;
  // (also without key positions: a game printed without a diagram, the moves of one diagram)
  var doubt = sanitizeDoubt(it.doubt, keys ? keys.length : 0); if (doubt.length) out.doubt = doubt;
  if (typeof it.autoTitle === 'string') out.autoTitle = str(it.autoTitle, 300);
  if (typeof it.autoText === 'string') out.autoText = str(it.autoText, 100000); // moves read from the book (scan/to-items.js)
  var st = sanitizeStat(it.stat); if (st) out.stat = st;
  if (it.solved === true) out.solved = true;
  // recorded games (ui/record.js): PGN headers and origin
  if (it.headers && typeof it.headers === 'object') { out.headers = normalizeHeaders(it.headers, Date.now()); out.result = out.headers.Result; }
  if (it.recorded === true) out.recorded = true;
  if (['record', 'live', 'engine', 'coach', 'room'].indexOf(it.source) >= 0) out.source = it.source; // «Играть»: engine / coach / room
  if (it.source === 'engine' && typeof it.engineLevel === 'number') out.engineLevel = int(it.engineLevel, 1, 8);
  if (typeof it.created === 'number') out.created = int(it.created, 0, 1e15);
  return out;
}

// SAN moves from the start of a line (core/key-lines.js pathNode), or null.
function sanitizePath(p) {
  if (!Array.isArray(p) || !p.length || p.length > 1000) return null;
  return p.every(function (m) { return typeof m === 'string' && m.length > 0 && m.length <= 12; }) ? p.slice() : null;
}
// Moves «под вопросом» of a game read from a book (scan/to-items.js): shown with «?» on the move
// list. Without them a restored game would look checked.
function sanitizeDoubt(list, keys) {
  /** @type {{ line: number, path: string[] }[]} */ var out = [];
  (Array.isArray(list) ? list.slice(0, 5000) : []).forEach(function (d) {
    var path = d && sanitizePath(d.path);
    if (path && Number.isInteger(d.line) && d.line >= -1 && d.line < keys) out.push({ line: d.line, path: path });
  });
  return out;
}

// Key positions of a game made of several book diagrams (scan/to-items.js): key 0 is the item's
// own start position; a key with a bad position is dropped, fewer than two keys -> no keys.
function sanitizeKeys(list, fen) {
  if (!Array.isArray(list)) return null;
  var out = [];
  list.slice(0, 200).forEach(function (k, i) {
    if (!k || typeof k !== 'object' || (i > 0 && !validFen(k.fen))) return;
    // key 0 keeps its own position when the item starts earlier (the opening before the first diagram)
    var c = { fen: i === 0 && !(validFen(k.fen) && typeof k.ply === 'number' && k.ply > 0) ? fen : k.fen, page: int(k.page, 0, 100000), num: int(k.num, 0, 100000) };
    if (typeof k.rid === 'string') c.rid = str(k.rid, 100);
    // the line it is on and where (core/key-lines.js); a wrong line falls back to the key's own
    if (typeof k.line === 'number' && k.line >= -1 && k.line <= out.length) c.line = Math.floor(k.line);
    if (typeof k.ply === 'number' && k.ply >= 0) c.ply = int(k.ply, 0, 100000);
    // a diagram inside a variation: the moves to it
    var path = sanitizePath(k.path);
    if (path) { c.path = path; if (k.offMain === true) c.offMain = true; }
    if (i > 0 && typeof k.text === 'string') c.text = str(k.text, 100000);
    if (typeof k.autoText === 'string') c.autoText = str(k.autoText, 100000);
    if (k.unchecked === true) c.unchecked = true;
    if (typeof k.number === 'string') c.number = str(k.number, 20);
    if (i === 0 || out.length) out.push(c);
  });
  return out.length > 1 ? out : null;
}

// Games of a scan the coach deleted (scan/to-items.js forgetGame): a new reading does not bring them back.
function sanitizeGone(list) {
  return (Array.isArray(list) ? list.slice(0, 2000) : []).filter(function (x) { return x && typeof x.id === 'string' && x.id && validFen(x.startFen); }).map(function (x) {
    /** @type {Record<string, any>} */
    var c = { id: str(x.id, 100), srcPage: int(x.srcPage, 0, 100000), startFen: x.startFen, autoText: str(x.autoText, 100000),
      keys: (Array.isArray(x.keys) ? x.keys.slice(0, 200) : []).filter(function (k) { return k && validFen(k.fen); }).map(function (k) { return { page: int(k.page, 0, 100000), fen: k.fen }; }) };
    if (typeof x.fp === 'string') c.fp = str(x.fp, 300);
    return c;
  });
}

export function sanitizeBook(b) {
  if (!b || typeof b.id !== 'string' || !b.id || b.id.length > 100 || b.id.indexOf('__') === 0) return null;
  if (typeof b.name !== 'string' || !Array.isArray(b.items)) return null;
  var items = [], skipped = 0;
  b.items.forEach(function (it) { var c = sanitizeItem(it); if (c) items.push(c); else skipped++; });
  var out = { id: b.id, name: str(b.name, 200) || 'Книга', created: int(b.created, 0, 1e15), items: items };
  if (b.sample === true) out.sample = true;
  if (typeof b.scanFp === 'string' && b.scanFp) out.scanFp = str(b.scanFp, 300); // the scanned file (books/book-name.js)
  var gone = sanitizeGone(b.gone); if (gone.length) out.gone = gone;
  if (b.remote && typeof b.remote === 'object' && typeof b.remote.setId === 'string') {
    out.remote = { setId: str(b.remote.setId, 100), source: str(b.remote.source, 200) };
    if (b.remote.allowSolution === true) out.remote.allowSolution = true;
    if (typeof b.remote.topic === 'string' && b.remote.topic) out.remote.topic = str(b.remote.topic, 120);
  }
  return { book: out, skipped: skipped };
}

// text -> { err } | { books: [...], samples, skipped }
export function parseBackup(text) {
  var o;
  try { o = JSON.parse(text); } catch (e) { return { err: 'Это не файл копии: не читается как JSON.' }; }
  if (!o || o.app !== BACKUP_APP || !Array.isArray(o.books)) return { err: 'Это не копия библиотеки «Шахматной тетради».' };
  var books = [], skipped = 0;
  o.books.forEach(function (b) {
    var r = sanitizeBook(b);
    if (!r) { skipped++; return; }
    books.push(r.book); skipped += r.skipped;
  });
  // «Темы» (the record '__topics'; checked again by topics/model.js load when it is restored)
  var topics = o.topics && typeof o.topics === 'object' && o.topics.id === '__topics' && Array.isArray(o.topics.topics) ? o.topics : null;
  return { books: books, samples: o.samples && typeof o.samples === 'object' ? o.samples : null, skipped: skipped, topics: topics };
}

// topics: the coach's «Темы» record (or null: no topics on this device)
export function makeBackup(books, samples, now, topics) {
  /** @type {Record<string, any>} */
  var out = { app: BACKUP_APP, v: 1, date: new Date(now || Date.now()).toISOString(), books: JSON.parse(JSON.stringify(books)), samples: samples };
  if (topics) out.topics = JSON.parse(JSON.stringify(topics));
  return out;
}

// ---------- PGN export (moved from the prototype UI) ----------
export function safeName(n) {
  return String(n || 'kniga').replace(/[\\/:*?"<>|]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 60) || 'kniga';
}
// Recorded games carry real headers (White, Black, Event, Date, Result), games read from a book
// scan also the place (Site, scan/to-items.js); other items keep the old tags.
export function pgnOf(it, movetext) {
  var fen = it.startFen || Core.START, t = function (k, v) { return '[' + k + ' "' + String(v).replace(/[\\"]/g, ' ') + '"]'; };
  var h = it.headers || {};
  var r0 = h.Result || it.result;
  var res = r0 && /^(1-0|0-1|1\/2-1\/2|\*)$/.test(r0) ? r0 : '*';
  var tags = [t('Event', h.Event || it.title || '?'), t('Site', h.Site || '?'), t('Date', h.Date || '????.??.??'), t('Round', '?'),
    t('White', h.White || '?'), t('Black', h.Black || '?'), t('Result', res)];
  if (fen.split(' ')[0] !== Core.START.split(' ')[0]) { tags.push(t('SetUp', '1')); tags.push(t('FEN', fen)); }
  var mt = movetext || '';
  var body = (mt ? mt + ' ' : '') + res;
  return tags.join('\n') + '\n\n' + body.replace(/(.{1,90})(\s+|$)/g, '$1\n').trim() + '\n';
}
// An item as PGN; a game of several book diagrams as one PGN game per line of moves (PGN cannot
// jump between positions without moves): one game when the moves between the diagrams were read,
// else one more per diagram the moves did not reach. «· позиции 1–3 из 3, стр. 46–50» in Event.
export function pgnsOf(it) {
  var n = keyCount(it);
  if (!n) return pgnOf(it, it.text || '');
  var lines = [];
  for (var k = 0; k < n; k++) { var l = lineOf(it, k); if (lines.indexOf(l) < 0) lines.push(l); }
  return lines.map(function (line) {
    var ks = lineKeys(it, line).map(function (x) { return x.k; }), a = ks[0], b = ks[ks.length - 1];
    var src = lineSource(it, line);
    var what = a === b ? 'позиция ' + (a + 1) + ' из ' + n + ', стр. ' + it.keys[a].page
      : 'позиции ' + (a + 1) + '–' + (b + 1) + ' из ' + n + ', стр. ' + it.keys[a].page + '–' + it.keys[b].page;
    var one = Object.assign({}, it, { startFen: src.fen, title: (it.title || 'Партия') + ' · ' + what });
    return pgnOf(one, src.text);
  }).join('\n');
}
