// @ts-check
// Key positions of a game made of several book diagrams (scan/to-items.js gameItemFrom):
// item.keys = [{ fen, page, num, text? }, ...]. Key 0 is the item itself (startFen + text), so
// every reader that knows only startFen/text sees the first position. Pure helpers + the bar markup.
import { esc } from './util.js';

/** Number of key positions (0 for an ordinary item). @param {any} item */
export function keyCount(item) { return item && Array.isArray(item.keys) && item.keys.length > 1 ? item.keys.length : 0; }

/** A valid key index for the item. @param {any} item @param {number} k */
export function clampKey(item, k) { var n = keyCount(item); return n ? Math.max(0, Math.min(n - 1, Math.floor(k) || 0)) : 0; }

/** Start position and moves of key k. @param {any} item @param {number} k @returns {{ fen: string, text: string }} */
export function keySource(item, k) {
  k = clampKey(item, k);
  if (k === 0) return { fen: item.startFen, text: item.text || '' };
  var key = item.keys[k];
  return { fen: key.fen, text: key.text || '' };
}

/** Writes the moves of key k back. @param {any} item @param {number} k @param {string} text @param {number} plies */
export function storeKeyText(item, k, text, plies) {
  k = clampKey(item, k);
  if (k === 0) { item.text = text; item.plies = plies; } else item.keys[k].text = text;
}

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
