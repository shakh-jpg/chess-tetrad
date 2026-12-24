// @ts-check
// Lines of a game made of several book diagrams (scan/to-items.js gameItemFrom). item.keys holds
// the diagrams in book order: { fen, page, num, line?, ply?, text? }.
//   line -1: the key is on the item's own line (startFen + text); line j >= 0: on the line that
//            starts at key j (keys[j].fen + keys[j].text). ply: half-moves from that line's start
//            along its main line, where the diagram's position is reached.
// When the moves between the diagrams were read, all keys sit on line -1 (one game, move by
// move); a diagram the moves did not reach starts its own line. Items of the first version
// (05.12 prototype) have no line/ply: key 0 is on line -1, every other key starts its own line.
// Games read from the book text first (scan/book-text.js, 05.12) may hold a diagram inside a
// variation: such a key has `path`, the SAN moves from its line's start (variations included);
// ply is then the path's length. Keys without path stand on the main line.
// Pure helpers, used by the board (ui/), sets (sync/model.js) and the PGN export (ui/backup.js).
import { Core } from './index.js';

/** Number of key positions (0 for an ordinary item). @param {any} item */
export function keyCount(item) { return item && Array.isArray(item.keys) && item.keys.length > 1 ? item.keys.length : 0; }

/** A valid key index for the item. @param {any} item @param {number} k */
export function clampKey(item, k) { var n = keyCount(item); return n ? Math.max(0, Math.min(n - 1, Math.floor(k) || 0)) : 0; }

/** The line key k is on (-1 = the item's own). @param {any} item @param {number} k */
export function lineOf(item, k) {
  if (!keyCount(item)) return -1;
  k = clampKey(item, k);
  var l = item.keys[k].line;
  if (typeof l === 'number' && l >= -1 && l <= k && (l === -1 || l === k || lineOf(item, l) === l)) return l;
  return k === 0 ? -1 : k;
}

/** Half-moves from the line's start to key k. @param {any} item @param {number} k */
export function plyOf(item, k) {
  if (!keyCount(item)) return 0;
  var p = item.keys[clampKey(item, k)].ply;
  return typeof p === 'number' && p > 0 ? Math.floor(p) : 0;
}

/** Start position and moves of a line. @param {any} item @param {number} line @returns {{ fen: string, text: string }} */
export function lineSource(item, line) {
  if (line < 0 || !keyCount(item) || !item.keys[line]) return { fen: item.startFen, text: item.text || '' };
  var key = item.keys[line];
  return { fen: key.fen, text: key.text || '' };
}

/** Writes the moves of a line back. @param {any} item @param {number} line @param {string} text @param {number} plies */
export function storeLineText(item, line, text, plies) {
  if (line < 0 || !keyCount(item) || !item.keys[line]) { item.text = text; item.plies = plies; } else item.keys[line].text = text;
}

/**
 * The key shown at a half-move of a line: the last key of that line reached by then (the first
 * key of the line before it, e.g. in the opening before the first diagram), or -1 if the line has
 * no key. @param {any} item @param {number} line @param {number} ply
 */
export function keyAt(item, line, ply) {
  var n = keyCount(item), best = -1, first = -1;
  for (var k = 0; k < n; k++) {
    if (lineOf(item, k) !== line) continue;
    if (first < 0) first = k;
    if (plyOf(item, k) <= ply) best = k;
  }
  return best >= 0 ? best : first;
}

/** Keys of a line with their half-moves: [{ k, ply }]. @param {any} item @param {number} line */
export function lineKeys(item, line) {
  var out = [];
  for (var k = 0; k < keyCount(item); k++) if (lineOf(item, k) === line) out.push({ k: k, ply: plyOf(item, k) });
  return out;
}

/**
 * The node of a parsed line where key k stands: the main-line node at its half-move when the
 * pieces there are the diagram's; otherwise the first main-line node with the diagram's pieces
 * (the coach changed the moves); otherwise the line's start.
 * @param {any} root @param {any} item @param {number} k
 */
export function keyNode(root, item, k) {
  var key = item.keys[clampKey(item, k)], want = String(key.fen || '').split(' ')[0];
  var nodes = [root].concat(Core.mainLine(root)), ply = plyOf(item, k);
  /** @param {any} n */
  function same(n) { return n && String(n.fen).split(' ')[0] === want; }
  var at = pathNode(root, key.path);
  if (same(at)) return at;
  if (same(nodes[ply])) return nodes[ply];
  for (var i = 0; i < nodes.length; i++) if (same(nodes[i])) return nodes[i];
  return nodes[Math.min(ply, nodes.length - 1)] || root;
}

/**
 * The node reached by SAN moves from the root (any variation), or null. Signs (+ # ! ?) do not matter.
 * @param {any} root @param {any} path @returns {any}
 */
export function pathNode(root, path) {
  if (!Array.isArray(path) || !path.length) return null;
  var n = root;
  for (var i = 0; i < path.length; i++) {
    var next = null, want = bare(path[i]);
    for (var j = 0; j < n.kids.length; j++) if (bare(n.kids[j].san) === want) { next = n.kids[j]; break; }
    if (!next) return null;
    n = next;
  }
  return n;
}

/** SAN without check and mate signs (readers write them differently). @param {string} san */
export function bare(san) { return String(san || '').replace(/[+#!?]+$/, ''); }

/** Is key k inside a variation of its line (not on the main line)? @param {any} item @param {number} k */
export function offMain(item, k) {
  var key = keyCount(item) ? item.keys[clampKey(item, k)] : null;
  return !!(key && Array.isArray(key.path) && key.offMain);
}

/**
 * One start position and its moves per key, for what cannot jump between positions (a set row,
 * a PGN game): key k gets the moves of its line from its position to the next key of the line
 * (the first key of a line gets them from the line's start: the opening before the first diagram
 * stays with key 0). Main line only, with the comments on it.
 * @param {any} item @returns {{ fen: string, text: string }[]}
 */
export function keyRows(item) {
  var n = keyCount(item);
  if (!n) return [{ fen: item.startFen, text: item.text || '' }];
  /** @type {Object<string, any[]>} */ var parsed = {};
  var out = [];
  for (var k = 0; k < n; k++) {
    var line = lineOf(item, k), src = lineSource(item, line);
    if (!parsed[line]) { var r = Core.parseMovetext(src.fen, src.text); parsed[line] = [r.root].concat(Core.mainLine(r.root)); }
    var nodes = parsed[line];
    if (offMain(item, k)) { out.push(variationRow(src, item.keys[k], nodes)); continue; }
    var keys = lineKeys(item, line).filter(function (x) { return !offMain(item, x.k); }), at = keys.findIndex(function (x) { return x.k === k; });
    var from = at === 0 ? 0 : Math.min(plyOf(item, k), nodes.length - 1);
    var to = at + 1 < keys.length ? Math.min(keys[at + 1].ply, nodes.length - 1) : nodes.length - 1;
    out.push({ fen: from === 0 ? src.fen : nodes[from].fen, text: slice(nodes, from, to) });
  }
  return out;
}

/**
 * A diagram inside a variation: its position and the variation's moves from it.
 * @param {{ fen: string, text: string }} src @param {any} key @param {any[]} nodes
 */
function variationRow(src, key, nodes) {
  var node = pathNode(nodes[0], key.path);
  if (!node) return { fen: key.fen, text: '' };
  var line = [node];
  for (var n = node; n.kids.length; n = n.kids[0]) line.push(n.kids[0]);
  return { fen: node.fen, text: slice(line, 0, line.length - 1) };
}

/** Movetext of main-line nodes (from, to] with their comments and signs. @param {any[]} nodes @param {number} from @param {number} to */
function slice(nodes, from, to) {
  if (to <= from) return '';
  var root = Core.makeRoot(nodes[from].fen), cur = root;
  for (var i = from + 1; i <= to; i++) {
    var n = nodes[i], ch = Core.addChild(cur, n.san, n.fen);
    ch.comment = n.comment || ''; if (n.nag) ch.nag = n.nag;
    cur = ch;
  }
  return Core.toMovetext(root);
}
