// @ts-check
// Library panel markup (books and items). Pure functions: data in, HTML string out.
// Every value that can come from a book, PGN, backup file or the cloud is escaped or normalized:
// ids and names via esc(), the item type is reduced to 'puzzle' | 'game', counts to numbers.
import { esc } from './util.js';
import { puzzleStatus } from './tasks.js';
import { movesLabel } from './plural.js';
import { isAppBookName } from '../books/book-name.js';
import { isScanGame, pagesOf } from '../scan/to-items.js';

export function itemType(it) { return it && it.type === 'puzzle' ? 'puzzle' : 'game'; }
function num(v) { var n = Number(v); return isFinite(n) && n > 0 ? Math.floor(n) : 0; }

// opts.sharedName: name of the local book whose games the coach sees (a student's «Мои партии»)
// opts.noDelete: no «×» at any book (a student in the online lesson)
export function booksHTML(books, currentId, delArm, opts) {
  var shared = opts && opts.sharedName, noDelete = !!(opts && opts.noDelete);
  if (!books.length) return '<p class="empty-note">Пока нет книг. Нажмите «Добавить».</p>';
  return books.map(function (b) {
    var on = currentId === b.id, armed = delArm === b.id, id = esc(b.id);
    var tag = shared && b.name === shared && !b.remote ? ' <span class="bk-tag">видит тренер</span>' : '';
    return '<div class="book' + (on ? ' on' : '') + '"><button class="book-main" data-book="' + id + '"><span class="bk-name">' + esc(b.name) + tag + '</span><span class="bk-n">' + num((b.items || []).length) + '</span></button>' +
      // a coach's set is not renamed or deleted by the student (the next sync would overwrite it anyway)
      (b.remote || noDelete ? '' :
        (isAppBookName(b.name) ? '' : '<button type="button" class="icon-btn" data-renbook="' + id + '" title="Переименовать книгу" aria-label="Переименовать книгу «' + esc(b.name) + '»">✎</button>') +
        '<button type="button" class="icon-btn' + (armed ? ' danger' : '') + '" data-delbook="' + id + '" title="Удалить книгу" aria-label="Удалить книгу «' + esc(b.name) + '»">' + (armed ? 'Удалить?' : '×') + '</button>') + '</div>';
  }).join('');
}

export function filterItems(items, filter, q) {
  q = String(q || '').trim().toLowerCase();
  return items.filter(function (it) {
    if (filter === 'game' && itemType(it) !== 'game') return false;
    if (filter === 'puzzle' && itemType(it) !== 'puzzle') return false;
    return !q || String(it.title || '').toLowerCase().indexOf(q) >= 0;
  });
}

// list: already filtered items; currentId: id of the open item; q: search text (sections are hidden while searching)
// opts.noEdit: no "edit moves" button (a coach's set where the solution is hidden)
// opts.noDelete: no "×" (a coach's set: the student cannot delete the coach's puzzles)
// opts.now: time for «повторить сегодня»
// opts.groups: a scanned book with games: «Партии», then «Позиции»
export function itemsHTML(list, currentId, q, opts) {
  opts = opts || {};
  var noEdit = !!opts.noEdit, noDelete = !!opts.noDelete, now = opts.now || Date.now();
  if (!list.length) return '<p class="empty-note">Ничего не найдено.</p>';
  var searching = !!String(q || '').trim(), lastSec = null;
  if (opts.groups && !searching) {
    var one = Object.assign({}, opts, { groups: false });
    return [['Партии', 'game'], ['Позиции', 'puzzle']].map(function (g) {
      var part = list.filter(function (it) { return itemType(it) === g[1]; });
      return part.length ? '<h3 class="lib-part">' + g[0] + ' <span>' + part.length + '</span></h3>' + itemsHTML(part, currentId, q, one) : '';
    }).join('');
  }
  return list.map(function (it) {
    var on = currentId === it.id, head = '', id = esc(it.id), type = itemType(it);
    // a game of a scanned book: its pages stand under its name, not as a heading over every game
    var pages = pagesOf(it), scanned = isScanGame(it);
    if (it.section && it.section !== lastSec && !searching && !scanned) head = '<div class="sec-title">' + esc(it.section) + '</div>';
    if (!searching) lastSec = scanned ? null : it.section || lastSec;
    return head + '<div class="item' + (on ? ' on' : '') + '" data-item="' + id + '">' +
      '<span class="tag ' + type + '">' + (type === 'puzzle' ? 'З' : 'П') + '</span>' +
      '<button class="it-main" data-open="' + id + '"><span class="it-title">' + esc(it.title) + '</span>' +
      '<span class="it-meta">' + (type === 'puzzle' ? 'Задача · ' + puzzleStatus(it, now) : (pages ? pages + ' · ' : '') + (Array.isArray(it.keys) && it.keys.length > 1 && !(scanned && it.plies) ? 'Позиций из книги: ' + num(it.keys.length) : movesLabel(it.plies)) + (scanned && it.unchecked && !/не проверено/.test(it.title) ? it.byApp ? ' · собрана сама, не проверена' : ' · не проверено' : '') + (it.broken ? ' · <b class="warn">не хватает ходов</b>' : '')) + (it.err ? ' · <b class="warn">ошибка разбора</b>' : '') +
      (it.shared ? ' · <span class="bk-tag">видит тренер</span>' : '') + '</span></button>' +
      (noEdit ? '' : '<button class="icon-btn" data-edit="' + id + '" title="Править текст ходов" aria-label="Править">✎</button>') +
      (noDelete ? '' : '<button class="icon-btn" data-delitem="' + id + '" title="Удалить" aria-label="Удалить «' + esc(it.title) + '»">×</button>') + '</div>';
  }).join('');
}
