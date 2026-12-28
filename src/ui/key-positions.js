// @ts-check
// Key positions of a game made of several book diagrams (scan/to-items.js gameItemFrom):
// item.keys = [{ fen, page, num, line?, ply?, text? }, ...] (lines: core/key-lines.js). Every reader
// that knows only startFen/text sees the item's own line. Pure helpers + the bar markup.
import { esc } from './util.js';
import { Core } from '../core/index.js';
import { keyCount, clampKey, lineOf, plyOf, lineSource, storeLineText, keyAt, lineKeys, keyNode, keyRows } from '../core/key-lines.js';

export { keyCount, clampKey, lineOf, plyOf, lineSource, storeLineText, keyAt, lineKeys, keyNode, keyRows };

/**
 * Does a game of a book open at the start position? A game known from its first move does (its
 * diagrams stand further on); a fragment opens at its first diagram. @param {any} item
 */
export function opensAtStart(item) {
  return !!item && item.type !== 'puzzle' && !!item.text && String(item.startFen || Core.START).split(' ').slice(0, 2).join(' ') === Core.START.split(' ').slice(0, 2).join(' ');
}

/** Start position and moves of the line key k is on. @param {any} item @param {number} k @returns {{ fen: string, text: string }} */
export function keySource(item, k) { return lineSource(item, lineOf(item, k)); }

/** Writes the moves of the line key k is on. @param {any} item @param {number} k @param {string} text @param {number} plies */
export function storeKeyText(item, k, text, plies) { storeLineText(item, lineOf(item, k), text, plies); }

/** The book page of what is on the board: the key position's own page. @param {any} item @param {number} k */
export function keyPage(item, k) {
  if (!keyCount(item)) return item ? { page: item.srcPage, num: item.num } : null;
  var key = item.keys[clampKey(item, k)];
  return { page: key.page, num: key.num };
}

/** Every book page an item shows (its own and its key positions'). @param {any} item @returns {number[]} */
export function itemPages(item) {
  var out = [];
  if (item && typeof item.srcPage === 'number' && item.srcPage >= 1) out.push(item.srcPage);
  if (keyCount(item)) item.keys.forEach(function (/** @type {any} */ k) { if (typeof k.page === 'number' && k.page >= 1 && out.indexOf(k.page) < 0) out.push(k.page); });
  return out;
}

/** «Позиция 2 из 3 · стр. 46». @param {any} item @param {number} k */
export function keyLabel(item, k) {
  var n = keyCount(item); if (!n) return '';
  k = clampKey(item, k);
  return 'Позиция ' + (k + 1) + ' из ' + n + ' · стр. ' + item.keys[k].page;
}

/** The bar under the board: ‹ [1 · стр. 45] [2 · стр. 46] … ›. @param {any} item @param {number} k @param {boolean} [locked] */
export function keyBarHTML(item, k, locked) {
  var n = keyCount(item); if (!n) return '';
  k = clampKey(item, k);
  var dis = locked ? ' disabled' : '';
  return '<span class="kb-ttl">Позиции из книги</span>' +
    '<button class="btn kb-nav" data-key="' + (k - 1) + '" aria-label="Предыдущая позиция"' + (k === 0 || locked ? ' disabled' : '') + '>‹</button>' +
    item.keys.map(function (/** @type {any} */ key, /** @type {number} */ i) {
      return '<button class="btn kb-k' + (i === k ? ' on' : '') + '" data-key="' + i + '" aria-pressed="' + (i === k) + '"' + dis +
        ' title="Позиция ' + (i + 1) + ', стр. ' + esc(String(key.page)) + (key.unchecked ? ' (не проверено)' : '') + '">' +
        (i + 1) + ' <small>стр. ' + esc(String(key.page)) + '</small>' + (key.unchecked ? ' <small class="warn">?</small>' : '') + '</button>';
    }).join('<span class="kb-arr" aria-hidden="true">→</span>') +
    '<button class="btn kb-nav" data-key="' + (k + 1) + '" aria-label="Следующая позиция"' + (k === n - 1 || locked ? ' disabled' : '') + '>›</button>';
}
