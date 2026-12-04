// @ts-check
// Scan results -> library items. Each diagram becomes a 'puzzle' item with its position;
// the page and diagram number go into the source note. Diagrams marked with "?" are tasks.
// Diagrams the coach merged into one game (scan/games.js) become ONE 'game' item instead: its
// key positions (item.keys) in book order, each with its page, so the book page panel follows
// the position shown. Key 0 is the item itself (startFen + text); keys 1.. keep their own moves.
import { scanGroups, groupOf, pagesLabel } from './games.js';
import { Core } from '../core/index.js';

/**
 * @typedef {{ id: string, page: number, index: number, fen: string, side: string, task: boolean,
 *   valid: boolean, number?: string, moves?: string, movesList?: { san: string, sure: boolean }[], status?: string, checked?: boolean }} ScanResult
 */

/** @param {string} file @returns {string} */
export function scanBookName(file) { return String(file || 'Скан').replace(/\.[^.]+$/, '').slice(0, 80) + ' (скан)'; }

/**
 * @param {ScanResult} r
 * @param {string} source book name for the note
 */
export function scanTitle(r, source) {
  var num = r.number ? r.number : 'стр. ' + (r.page + 1) + ', диаграмма ' + (r.index + 1);
  return (r.number ? 'Диаграмма ' + num : 'Диаграмма (' + num + ')') + (r.task ? ' · задание' : '') +
    (r.status === 'confirmed' ? '' : ' · не проверено');
}

/**
 * Only valid (playable), not skipped results become items. Ids are stable (page:index) so saving
 * twice updates instead of duplicating. A position the coach has not confirmed on the review
 * screen is marked "не проверено": a playable position may still have misread pieces.
 * @param {ScanResult[]} results @param {string} source @param {string} [fp] key of the book file (page pictures)
 */
export function scanItemsFrom(results, source, fp) {
  return results.filter(function (r) { return r.valid && r.status !== 'skipped'; }).map(function (r) {
    var it = {
      id: puzzleIdOf(r), type: 'puzzle', title: scanTitle(r, source), startFen: r.fen,
      text: r.moves || '', plies: (r.movesList || []).length, result: '', err: null, warn: 0,
      note: (r.status === 'confirmed' ? '' : 'Распознано автоматически, не проверено. ') + (r.task ? 'Задание. ' : '') + (r.side === 'b' ? 'Ход чёрных.' : 'Ход белых.'),
      unchecked: r.status !== 'confirmed',
      section: 'Стр. ' + (r.page + 1), srcPage: r.page + 1, num: r.index + 1,
      source: source + ', стр. ' + (r.page + 1) + (r.number ? ', диаграмма ' + r.number : '')
    };
    if (fp) /** @type {any} */ (it).fp = fp;
    return it;
  });
}

/** @param {{ page: number, index: number }} r */
export function puzzleIdOf(r) { return 'scan-' + r.page + '-' + r.index; }
/** The game item of a group is named after its first diagram. @param {{ page: number, index: number }} r */
export function gameIdOf(r) { return 'scan-game-' + r.page + '-' + r.index; }

/** @param {ScanResult[]} members */
function gameTitle(members) {
  var unchecked = members.some(function (r) { return r.status !== 'confirmed'; });
  return 'Партия, ' + pagesLabel(members) + ' (позиций: ' + members.length + ')' + (unchecked ? ' · не проверено' : '');
}

/**
 * One 'game' item for diagrams merged by the coach.
 * @param {{ id: string, members: ScanResult[] }} g @param {string} source @param {string} [fp]
 */
export function gameItemFrom(g, source, fp) {
  var m = g.members, first = m[0];
  var keys = m.map(function (r, k) {
    /** @type {any} */ var key = { fen: r.fen, page: r.page + 1, num: r.index + 1, rid: r.id };
    if (k > 0) key.text = r.moves || '';
    if (r.status !== 'confirmed') key.unchecked = true;
    if (r.number) key.number = r.number;
    return key;
  });
  var unchecked = m.some(function (r) { return r.status !== 'confirmed'; });
  var text = first.moves || '';
  var it = {
    id: gameIdOf(first), type: 'game', title: gameTitle(m), startFen: first.fen, text: text,
    plies: Core.mainLine(Core.parseMovetext(first.fen, text).root).length, result: '', err: null, warn: 0,
    keys: keys,
    note: (unchecked ? 'Распознано автоматически, не всё проверено. ' : '') + 'Позиции из книги, ходы между ними не записаны.',
    unchecked: unchecked,
    section: 'Стр. ' + (first.page + 1), srcPage: first.page + 1, num: first.index + 1,
    source: source + ', ' + pagesLabel(m)
  };
  /** @type {any} */ (it).autoTitle = it.title;
  if (fp) /** @type {any} */ (it).fp = fp;
  return it;
}

/**
 * What saving these diagrams changes in the book, given the grouping of all diagrams of the scan:
 * merged groups -> one game item (built from all its diagrams, once at least one is confirmed),
 * other confirmed diagrams -> puzzles; ids to remove: the separate puzzles of merged diagrams and
 * game items that no longer start at their diagram (the coach split or joined differently).
 * @param {ScanResult[]} touched @param {ScanResult[]} all @param {string} source @param {string} [fp]
 * @returns {{ items: any[], remove: string[] }}
 */
export function scanUpdate(touched, all, source, fp) {
  var groups = scanGroups(all).filter(function (g) { return g.merged; });
  /** @type {any[]} */ var items = [];
  /** @type {string[]} */ var remove = [];
  /** @type {Object<string, boolean>} */ var done = {};
  touched.forEach(function (r) {
    var g = groupOf(groups, r.id);
    if (g) {
      if (!done[g.id]) {
        done[g.id] = true;
        var mem = /** @type {ScanResult[]} */ (g.members);
        if (mem.some(function (x) { return x.status === 'confirmed'; })) items.push(gameItemFrom({ id: g.id, members: mem }, source, fp));
        mem.forEach(function (x) { remove.push(puzzleIdOf(x)); if (x !== mem[0]) remove.push(gameIdOf(x)); });
      }
      return;
    }
    remove.push(gameIdOf(r));
    if (r.status === 'confirmed') items.push.apply(items, scanItemsFrom([r], source, fp));
  });
  var keep = items.map(function (it) { return it.id; });
  remove = remove.filter(function (id, i) { return keep.indexOf(id) < 0 && remove.indexOf(id) === i; });
  return { items: items, remove: remove };
}

/**
 * Adds/updates items of a scan book (by id) keeping the coach's own changes to existing items.
 * A game keeps the coach's moves and comments at every key position that did not change, and a
 * title the coach gave it. Removes (the ids in `remove`) only records the coach did not edit.
 * @param {{ items: any[] }} book @param {any[]} items @param {string[]} [remove]
 * @returns {{ added: number, updated: number, removed: number }}
 */
export function mergeScanItems(book, items, remove) {
  var added = 0, updated = 0, removed = 0;
  items.forEach(function (it) {
    var i = book.items.findIndex(function (x) { return x.id === it.id; });
    if (i < 0) { book.items.push(it); added++; return; }
    var old = book.items[i];
    if (old.edited) return;
    if (it.type === 'game' && it.keys) {
      if (old.type !== 'game') return; // the coach turned it into something else
      it = keepGameEdits(old, it);
    }
    book.items[i] = Object.assign({}, old, it, { stat: old.stat, solved: old.solved });
    updated++;
  });
  (remove || []).forEach(function (id) {
    var i = book.items.findIndex(function (x) { return x.id === id; });
    if (i >= 0 && !book.items[i].edited) { book.items.splice(i, 1); removed++; }
  });
  book.items.sort(function (a, b) { return (a.srcPage || 0) - (b.srcPage || 0) || (a.num || 0) - (b.num || 0); });
  return { added: added, updated: updated, removed: removed };
}

/** @param {any} old @param {any} it */
function keepGameEdits(old, it) {
  it = Object.assign({}, it, { keys: it.keys.map(function (/** @type {any} */ k) { return Object.assign({}, k); }) });
  if (old.title && old.autoTitle && old.title !== old.autoTitle) it.title = old.title;
  if (old.startFen === it.startFen && old.text) { it.text = old.text; it.plies = old.plies; }
  var before = {};
  (old.keys || []).forEach(function (/** @type {any} */ k) { /** @type {any} */ (before)[k.rid + '|' + k.fen] = k; });
  it.keys.forEach(function (/** @type {any} */ k, /** @type {number} */ n) {
    var o = /** @type {any} */ (before)[k.rid + '|' + k.fen];
    if (n > 0 && o && o.text) k.text = o.text;
  });
  return it;
}
