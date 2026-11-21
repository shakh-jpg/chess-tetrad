// @ts-check
// Recognition references ("эталоны"): every board the coach confirms after recognition (the
// "Диаграмма" dialog or the review of a scanned book) is kept ON THIS DEVICE as a reference:
// the final position, what the recognizer read, which squares the coach corrected, the book and
// page when known, and small 48x48 grayscale images of the corrected or unsure squares only.
// Nothing is sent anywhere and nothing about the person is stored. The coach can download them
// as JSON (ml/eval_refs.py measures a model on that file) or clear them.
//
// Storage: the scan database (scan/scan-store.js), next to the scanned diagrams, as one small
// index record plus one record per board, so the counter never loads the images. The learned
// piece samples of a book (recognition/samples.js) stay where they are: those are features for
// recognition, these are test data; nothing is stored twice.
import { getRecord, putRecord, deleteRecord } from '../scan/scan-store.js';
import { CNN_CLASSES, CNN_SIZE } from './cnn.js';
import { LOW_MARGIN } from '../scan/cnn-post.js';
import { fenToMap, mapToFen } from '../board/position.js';

/** Boards kept at most; the oldest are dropped. */
export var REFS_MAX = 500;
var INDEX_ID = 'refs:index', PREFIX = 'ref:';

/**
 * @typedef {{ key: string, t: number, src: string, book: string, pieces: number, pieceOk: number, sqOk: number, fixed: number }} RefEntry
 * @typedef {{ id: string, v: number, t: number, src: string, book: string, page: number|null, fen: string, net: string,
 *   cnn: boolean, fixed: string[], unsure: string[], size: number, cells: Object<string, string> }} Ref
 */

/** @param {ArrayLike<number>} gray @returns {string} base64 of the raw bytes */
export function encodeGray(gray) {
  var s = '';
  for (var i = 0; i < gray.length; i++) s += String.fromCharCode(gray[i] & 255);
  return btoa(s);
}
/** @param {string} b64 @returns {Uint8Array} */
export function decodeGray(b64) {
  var s = atob(b64), out = new Uint8Array(s.length);
  for (var i = 0; i < s.length; i++) out[i] = s.charCodeAt(i);
  return out;
}

/** Board part of a FEN from a {sq: 'wP'} map. @param {Object<string, string>} cells */
export function boardFen(cells) { return mapToFen(cells, 'w', '-').split(' ')[0]; }

/**
 * Squares the recognizer was unsure of (orange in the editor): a piece with low confidence, or
 * (network only) an empty square with a small margin. Same rule as scan/recognize.js boardResult.
 * @param {any[]} res per-square results @param {boolean} cnn
 */
export function unsureSquares(res, cnn) {
  var out = [];
  res.forEach(function (c) {
    if ((c.p && c.conf < 0.1) || (cnn && !c.p && typeof c.margin === 'number' && c.margin < LOW_MARGIN)) out.push(c.sq);
  });
  return out;
}

/**
 * Builds a reference from a confirmed board.
 * @param {{ src: string, key?: string, now?: number, book?: string, page?: number|null, fen: string,
 *   net: Object<string, string>, final: Object<string, string>, cnn: boolean, unsure?: string[],
 *   grays: Object<string, ArrayLike<number>> }} o
 *   net: what the recognizer read, final: the position the coach confirmed, grays: 48x48 squares by name
 * @returns {Ref}
 */
export function makeRef(o) {
  var t = o.now || Date.now();
  var all = Object.keys(Object.assign({}, o.net, o.final));
  var fixed = all.filter(function (sq) { return (o.net[sq] || null) !== (o.final[sq] || null); }).sort();
  var unsure = (o.unsure || []).filter(function (sq) { return fixed.indexOf(sq) < 0; }).sort();
  /** @type {Object<string, string>} */ var cells = {};
  fixed.concat(unsure).forEach(function (sq) { var g = o.grays[sq]; if (g && g.length === CNN_SIZE * CNN_SIZE) cells[sq] = encodeGray(g); });
  return {
    id: PREFIX + (o.key || (o.src + ':' + t.toString(36) + ':' + Math.random().toString(36).slice(2, 8))),
    v: 1, t: t, src: o.src, book: String(o.book || '').slice(0, 120), page: typeof o.page === 'number' ? o.page : null,
    fen: o.fen, net: boardFen(o.net), cnn: !!o.cnn, fixed: fixed, unsure: unsure, size: CNN_SIZE, cells: cells
  };
}

/** @param {string} fen board part or a full FEN @returns {Object<string, string>} */
export function cellsFromFen(fen) { return /** @type {Object<string, string>} */ (fenToMap(fen)); }

/** Short summary kept in the index (no images). @param {Ref} ref @returns {RefEntry} */
export function refEntry(ref) {
  var fin = cellsFromFen(ref.fen), net = cellsFromFen(ref.net), pieces = 0, pieceOk = 0;
  Object.keys(fin).forEach(function (sq) { pieces++; if (net[sq] === fin[sq]) pieceOk++; });
  return { key: ref.id, t: ref.t, src: ref.src, book: ref.book, pieces: pieces, pieceOk: pieceOk, sqOk: 64 - ref.fixed.length, fixed: ref.fixed.length };
}

/** @param {RefEntry[]} entries */
export function refStats(entries) {
  var s = { boards: entries.length, pieces: 0, pieceOk: 0, squares: 64 * entries.length, sqOk: 0, exact: 0, pct: 0 };
  entries.forEach(function (e) { s.pieces += e.pieces; s.pieceOk += e.pieceOk; s.sqOk += e.sqOk; if (!e.fixed) s.exact++; });
  s.pct = s.pieces ? Math.round(s.pieceOk / s.pieces * 1000) / 10 : 0;
  return s;
}

/**
 * @param {{ get: (id: string) => Promise<any>, put: (rec: any) => Promise<boolean>, del: (id: string) => Promise<boolean> }} db
 * @param {number} [max]
 */
export function createRefs(db, max) {
  var limit = max || REFS_MAX, queue = Promise.resolve();
  /** @returns {Promise<RefEntry[]>} */
  function entries() { return db.get(INDEX_ID).then(function (r) { return r && Array.isArray(r.items) ? r.items : []; }); }
  /** one change at a time (two quick confirmations must not lose an index entry) @param {() => Promise<any>} fn */
  function serial(fn) { var p = queue.then(fn, fn); queue = p.then(function () {}, function () {}); return p; }
  /** @param {Ref} ref @returns {Promise<number>} boards kept now */
  function add(ref) {
    return serial(async function () {
      var items = (await entries()).filter(function (e) { return e.key !== ref.id; });
      if (!(await db.put(ref))) return items.length;
      items.push(refEntry(ref));
      var drop = items.length > limit ? items.splice(0, items.length - limit) : [];
      await db.put({ id: INDEX_ID, items: items });
      for (var i = 0; i < drop.length; i++) await db.del(drop[i].key);
      return items.length;
    });
  }
  function stats() { return entries().then(refStats); }
  /** Everything as one JSON-able object (for ml/eval_refs.py). */
  function exportAll() {
    return serial(async function () {
      var items = await entries(), refs = [];
      for (var i = 0; i < items.length; i++) { var r = await db.get(items[i].key); if (r) refs.push(r); }
      return { format: 'tetrad-recognition-refs', v: 1, exported: new Date().toISOString(), classes: CNN_CLASSES, size: CNN_SIZE, refs: refs };
    });
  }
  /** @returns {Promise<number>} boards removed */
  function clear() {
    return serial(async function () {
      var items = await entries();
      for (var i = 0; i < items.length; i++) await db.del(items[i].key);
      await db.del(INDEX_ID);
      return items.length;
    });
  }
  return { add: add, entries: entries, stats: stats, exportAll: exportAll, clear: clear, get max() { return limit; } };
}

/** The app's references, in the scan database. */
export var Refs = createRefs({ get: getRecord, put: putRecord, del: deleteRecord });
