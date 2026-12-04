// Panel «Страница книги»: the real page of the book (a picture saved when the book was loaded) next to
// the board, for the item that came from a diagram of that page. Own books only (never a coach's set).
// A book loaded before this feature has no pictures: «Указать файл книги» renders the pages again.
import { $, esc } from './util.js';
import { toast } from './dialogs.js';
import { getPageImage, savePageImages } from '../pdf-import/page-images.js';
import { fileFingerprint } from '../scan/source.js';
import { itemPages } from './key-positions.js';

/** Does the item have a book page to show? @param {any} book @param {any} item */
export function hasBookPage(book, item) {
  return !!(book && !book.remote && item && typeof item.srcPage === 'number' && item.srcPage >= 1 && item.id !== 'live');
}

/**
 * getSpot: the page (and diagram) of what is on the board — a game of several book diagrams
 * shows the page of its key position (ui/key-positions.js); by default the item's own page.
 * @param {{ getBook: () => any, getItem: () => any, getSpot?: () => ({ page: number, num?: number }|null), save: (book: any) => void }} ctx
 * @returns {{ update: () => void, close: () => void, isOpen: () => boolean }}
 */
export function createBookPage(ctx) {
  var open = false, zoom = false, seq = 0, el = null, btn = null;

  function build() {
    if (el) return;
    el = document.createElement('aside');
    el.id = 'bookpage'; el.className = 'bp'; el.hidden = true; el.setAttribute('aria-label', 'Страница книги');
    el.innerHTML = '<div class="bp-head"><div class="bp-ttl"><b id="bp-t">Страница книги</b><span id="bp-s" class="hint-note"></span></div>' +
      '<button type="button" class="icon-btn" id="bp-zoom" aria-label="Увеличить" title="Увеличить / вписать">⤢</button>' +
      '<button type="button" class="icon-btn" id="bp-x" aria-label="Закрыть страницу книги" title="Закрыть">×</button></div>' +
      '<div class="bp-body" id="bp-body"></div>';
    document.body.appendChild(el);
    $('#bp-x', el).addEventListener('click', close);
    $('#bp-zoom', el).addEventListener('click', function () { zoom = !zoom; el.classList.toggle('zoom', zoom); });
    el.addEventListener('click', function (e) {
      if (e.target.closest('#bp-file')) return;
      if (e.target.tagName === 'IMG') { zoom = !zoom; el.classList.toggle('zoom', zoom); }
    });
    document.addEventListener('keydown', function (e) { if (open && e.key === 'Escape' && !$('#modal-root').children.length) close(); });
  }
  function button() { if (!btn) btn = $('#btn-page'); return btn; }

  function body(html) { $('#bp-body', el).innerHTML = html; }
  async function paint() {
    var book = ctx.getBook(), it = ctx.getItem(), my = ++seq;
    if (!open || !el) return;
    if (!hasBookPage(book, it)) { body('<p class="hint-note">У этой записи нет страницы книги.</p>'); $('#bp-t', el).textContent = 'Страница книги'; $('#bp-s', el).textContent = ''; return; }
    var spot = (ctx.getSpot && ctx.getSpot()) || { page: it.srcPage, num: it.num };
    var pg = spot.page >= 1 ? spot.page : it.srcPage;
    $('#bp-t', el).textContent = 'Стр. ' + pg;
    $('#bp-s', el).textContent = book.name + (spot.num ? ' · диаграмма ' + spot.num : '');
    body('<p class="hint-note">Загружаю страницу…</p>');
    var img = it.fp ? await getPageImage(it.fp, pg) : null;
    if (my !== seq) return; // another item was opened meanwhile
    if (img) { body('<img alt="Страница ' + pg + ' книги «' + esc(book.name) + '»" src="' + img + '">'); return; }
    body('<p class="hint-note">Картинка этой страницы не сохранена на этом устройстве (книга загружена до появления этой функции или на другом устройстве).</p>' +
      '<p class="hint-note">Укажите тот же файл книги: приложение заново нарисует страницы с диаграммами. Файл никуда не отправляется.</p>' +
      '<label class="btn" id="bp-file-l">Указать файл книги<input type="file" id="bp-file" class="vh-input" accept=".pdf,.djvu,.djv"></label><p class="hint-note" id="bp-prog"></p>');
    $('#bp-file', el).addEventListener('change', function (e) { var f = e.target.files && e.target.files[0]; if (f) attach(f); });
  }
  // renders the pages of all items of the book from this file (the items remember the file)
  async function attach(file) {
    var book = ctx.getBook(); if (!book) return;
    var fp = fileFingerprint(file), pages = [];
    book.items.forEach(function (x) { itemPages(x).forEach(function (p) { if (pages.indexOf(p) < 0) pages.push(p); }); });
    var prog = $('#bp-prog', el), lab = $('#bp-file-l', el); if (lab) lab.hidden = true;
    try {
      var r = await savePageImages(file, pages, function (d, n) { if (prog) prog.textContent = 'Страницы: ' + d + ' из ' + n; }, fp);
      book.items.forEach(function (x) { if (typeof x.srcPage === 'number' && x.srcPage >= 1) x.fp = fp; });
      ctx.save(book);
      toast(r.failed ? 'Страницы сохранены, не получилось: ' + r.failed + '.' : 'Страницы книги сохранены на этом устройстве.');
    } catch (e) { toast('Не удалось прочитать файл: ' + ((e && e.message) || e)); }
    paint();
  }
  function setOpen(v) {
    build();
    open = v; el.hidden = !v;
    document.body.classList.toggle('bp-open', v);
    var b = button(); if (b) b.setAttribute('aria-pressed', String(v));
    if (v) paint();
  }
  function close() { setOpen(false); }
  function update() {
    var b = button(); if (!b) return;
    var ok = hasBookPage(ctx.getBook(), ctx.getItem());
    b.hidden = !ok;
    if (!ok && open) close(); else if (open) paint();
  }
  document.addEventListener('click', function (e) {
    var b = e.target.closest && e.target.closest('#btn-page'); if (!b) return;
    setOpen(!open);
  });

  return { update: update, close: close, isOpen: function () { return open; } };
}
