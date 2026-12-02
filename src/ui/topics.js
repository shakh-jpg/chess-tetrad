// «Темы» — the coach's curriculum by rating levels (coach only).
// Data and every change: topics/model.js (pure); stored on this device as the service record
// '__topics' in IndexedDB and, when the cloud has the 20261203 migration, copied to the coach's
// other devices (topics/cloud.js). Puzzles, games and sets of the notebook are linked (references
// with ids and titles, never copies); books stay with the coach. «Назначить ученику» uses the
// existing set assignment (the set carries the topic's name for the student).
import { LEVELS, SECTIONS } from '../topics/template.js';
import * as M from '../topics/model.js';
import { mergeRows, recordToRows } from '../topics/sync.js';
import { esc, lsGet, lsSet } from './util.js';
import { attachPreview } from './preview.js';
import { countLabel } from './plural.js';

var LEVEL_KEY = 'st.topics.level';
var EYE = '<svg viewBox="0 0 24 24" width="18" height="18" aria-hidden="true"><path d="M1.5 12S5.5 5 12 5s10.5 7 10.5 7S18.5 19 12 19 1.5 12 1.5 12z" fill="none" stroke="currentColor" stroke-width="2" stroke-linejoin="round"/><circle cx="12" cy="12" r="3.2" fill="currentColor"/></svg>';

/**
 * @param {{S: any, Store: any, toast: Function, openModal: Function, openItem: Function, openBook: Function,
 *   nav: any, assign?: (book: any, title: string) => void, onSaved?: () => void}} ctx
 */
export function createTopics(ctx) {
  var S = ctx.S, data = null, loading = null, level = lsGet(LEVEL_KEY, 'novice'), sel = null, editing = false;
  var pending = null; // «Загрузить новую книгу»: {topic, ids} — a book that appears after it is linked
  var cloud = ''; // the line about the cloud copy (set by topics/cloud.js); '' = no cloud
  if (!LEVELS.some(function (l) { return l.id === level; })) level = 'novice';

  function host() { return document.getElementById('topics-body'); }
  function now() { return Date.now(); }
  function persist() { return ctx.Store.put(JSON.parse(JSON.stringify(data))); }
  function save() { persist(); if (ctx.onSaved) ctx.onSaved(); }
  // a new topic id: unique across the coach's devices
  function newId() { return 'tp' + Date.now().toString(36) + Math.random().toString(36).slice(2, 10); }
  async function ensure() {
    if (data) return data;
    loading = loading || ctx.Store.get(M.RECORD_ID).then(function (rec) {
      data = M.load(rec, now());
      if (!rec) save();
      return data;
    });
    return loading;
  }
  function books() { return S.books.filter(function (b) { return !b.remote; }); }
  function sectionTitle(id) { return (SECTIONS.filter(function (s) { return s.id === id; })[0] || { title: id }).title; }
  function levelTitle(id) { return (LEVELS.filter(function (l) { return l.id === id; })[0] || { title: id }).title; }

  // ------------------------------------------------------------ the list
  function countsHTML(t) {
    var c = M.linkCounts(t), n = c.item + c.sec + c.book;
    return n ? '<span class="tp-badge" title="Задач и партий: ' + c.item + ', наборов: ' + c.sec + ', книг: ' + c.book + '">' + n + '</span>' : '';
  }
  function rowHTML(t, i, len) {
    var id = esc(t.id);
    return '<li class="tp-row' + (sel === t.id ? ' on' : '') + '" data-id="' + id + '">' +
      '<button class="tp-open" data-tp="open" aria-current="' + (sel === t.id) + '"><span class="tp-t">' + esc(t.title) + '</span>' +
      (t.note ? '<span class="tp-n">' + esc(t.note) + '</span>' : '') + '</button>' + countsHTML(t) +
      (editing ? '<span class="tp-ed">' +
        '<button class="icon-btn" data-tp="up" aria-label="Выше: ' + esc(t.title) + '" title="Выше"' + (i === 0 ? ' disabled' : '') + '>↑</button>' +
        '<button class="icon-btn" data-tp="down" aria-label="Ниже: ' + esc(t.title) + '" title="Ниже"' + (i === len - 1 ? ' disabled' : '') + '>↓</button>' +
        '<button class="icon-btn" data-tp="rename" aria-label="Изменить: ' + esc(t.title) + '" title="Изменить">✎</button>' +
        '<button class="icon-btn" data-tp="del" aria-label="Удалить: ' + esc(t.title) + '" title="Удалить">×</button></span>' : '') +
      '</li>';
  }
  function listHTML() {
    return SECTIONS.map(function (s) {
      var list = M.topicsOf(data, level, s.id);
      if (!list.length && !editing) return '';
      return '<section class="tp-sec" data-sec="' + s.id + '"><h3>' + esc(s.title) + ' <span class="tp-cnt">' + list.length + '</span></h3>' +
        '<ol class="tp-ol">' + list.map(function (t, i) { return rowHTML(t, i, list.length); }).join('') + '</ol>' +
        (editing ? '<button class="btn tp-add" data-tp="add" data-sec="' + s.id + '">+ Тема</button>' : '') + '</section>';
    }).join('');
  }

  // ------------------------------------------------------------ one topic
  function linkRow(t, l) {
    var r = M.resolveLink(l, S.books), key = esc(M.linkKey(l)), del = '<button class="icon-btn" data-tp="unlink" data-key="' + key + '" aria-label="Убрать из темы" title="Убрать из темы (в тетради останется)">×</button>';
    if (r.missing) return '<li class="tp-link gone"><span class="tp-lt">' + (l.t ? '«' + esc(l.t) + '»' + (l.k === 'sec' ? ' · ' + esc(l.s) : '') + ' — нет в тетради на этом устройстве' : l.k === 'book' ? 'Книга удалена' : l.k === 'sec' ? 'Набор удалён или пуст' : 'Запись удалена из тетради') + '</span>' + del + '</li>';
    if (l.k === 'book') return '<li class="tp-link"><button class="tp-lopen" data-tp="openbook" data-key="' + key + '"><span class="tp-lt">' + esc(r.book.name) + '</span><span class="tp-lm">' + countLabel((r.book.items || []).length, 'запись', 'записи', 'записей') + ' · только у вас</span></button>' + del + '</li>';
    if (l.k === 'sec') return '<li class="tp-link"><button class="tp-lopen" data-tp="opensec" data-key="' + key + '"><span class="tp-lt">' + esc(l.s) + '</span><span class="tp-lm">' + esc(r.book.name) + ' · ' + countLabel(r.items.length, 'запись', 'записи', 'записей') + '</span></button>' + del + '</li>';
    var it = r.item, pz = it.type === 'puzzle';
    return '<li class="tp-link"><span class="tag ' + (pz ? 'puzzle' : 'game') + '">' + (pz ? 'З' : 'П') + '</span><button class="tp-lopen" data-tp="openitem" data-key="' + key + '"><span class="tp-lt">' + esc(it.title) + '</span><span class="tp-lm">' + esc(r.book.name) + (it.section ? ' · ' + esc(it.section) : '') + '</span></button>' + del + '</li>';
  }
  function detailHTML() {
    var t = sel && M.find(data, sel);
    if (!t) return '<div class="tp-empty"><p class="hint-note">Выберите тему слева: к ней можно привязать задачи и партии из тетради, наборы и книги, а потом назначить ученику.</p></div>';
    var by = { item: [], sec: [], book: [] };
    t.links.forEach(function (l) { by[l.k].push(linkRow(t, l)); });
    var canAssign = !!M.assignBook(t, S.books);
    function group(title, k, act, add) {
      return '<div class="tp-grp"><div class="tp-gh"><h4>' + title + '</h4><button class="btn" data-tp="' + act + '">' + add + '</button></div>' +
        (by[k].length ? '<ul class="tp-links">' + by[k].join('') + '</ul>' : '<p class="hint-note">Пока нет.</p>') + '</div>';
    }
    return '<div class="tp-card" data-topic="' + esc(t.id) + '">' +
      '<button class="btn tp-back" data-tp="back" aria-label="К списку тем">← Темы</button>' +
      '<p class="tp-where">' + esc(levelTitle(t.level)) + ' · ' + esc(sectionTitle(t.section)) + '</p>' +
      '<h3 class="tp-title">' + esc(t.title) + '</h3>' + (t.note ? '<p class="tp-note">' + esc(t.note) + '</p>' : '') +
      '<div class="seg wrap tp-acts"><button class="btn primary" data-tp="assign"' + (canAssign ? '' : ' disabled title="Сначала привяжите задачи или набор"') + '>Назначить ученику</button>' +
      '<button class="btn" data-tp="rename">Изменить</button><button class="btn" data-tp="del">Удалить тему</button></div>' +
      group('Задачи и партии', 'item', 'pickitems', '+ Из тетради') +
      group('Наборы', 'sec', 'picksets', '+ Набор') +
      group('Книги', 'book', 'pickbooks', '+ Книга') +
      '<p class="hint-note">Задачи, партии и наборы — ссылки на записи тетради, не копии. Книги остаются только у вас: ученику уходят позиции и ходы через «Назначить ученику».</p></div>';
  }

  function render() {
    var h = host(); if (!h || !data) return;
    var keepY = h.querySelector('.tp-list') ? h.querySelector('.tp-list').scrollTop : 0;
    h.innerHTML = '<div class="tp' + (sel ? ' has-sel' : '') + '">' +
      '<div class="tp-top"><div class="seg tp-levels" role="group" aria-label="Уровень">' + LEVELS.map(function (l) {
        var n = data.topics.filter(function (t) { return t.level === l.id; }).length;
        return '<button class="btn' + (l.id === level ? ' on' : '') + '" data-tp="level" data-level="' + l.id + '" aria-pressed="' + (l.id === level) + '"><span class="tp-lv-full">' + esc(l.title) + '</span><span class="tp-lv-short">' + esc(l.short) + '</span> <span class="tp-cnt">' + n + '</span></button>';
      }).join('') + '</div>' +
      '<div class="seg tp-tools"><button class="btn' + (editing ? ' on' : '') + '" data-tp="edit" aria-pressed="' + editing + '">' + (editing ? 'Готово' : 'Править список') + '</button>' +
      (editing ? '<button class="btn" data-tp="reset">Вернуть шаблон</button>' : '') + '</div>' +
      (cloud ? '<p class="hint-note tp-cloud" id="tp-cloud">' + esc(cloud) + '</p>' : '') + '</div>' +
      '<div class="tp-grid"><div class="tp-list">' + listHTML() + '</div><div class="tp-detail">' + detailHTML() + '</div></div></div>';
    var l = h.querySelector('.tp-list'); if (l) l.scrollTop = keepY;
  }

  // ------------------------------------------------------------ dialogs
  function editDialog(t, sec) {
    var isNew = !t;
    var m = ctx.openModal('<h3>' + (isNew ? 'Новая тема' : 'Изменить тему') + '</h3>' +
      '<label class="fld">Название<input id="tp-title" type="text" maxlength="120" value="' + esc(t ? t.title : '') + '"></label>' +
      '<label class="fld">Подпись в одну строку<input id="tp-note" type="text" maxlength="200" value="' + esc(t ? t.note : '') + '"></label>' +
      '<div class="row2"><label class="fld">Уровень<select id="tp-level">' + LEVELS.map(function (l) { return '<option value="' + l.id + '">' + esc(l.title) + '</option>'; }).join('') + '</select></label>' +
      '<label class="fld">Раздел<select id="tp-sec">' + SECTIONS.map(function (s) { return '<option value="' + s.id + '">' + esc(s.title) + '</option>'; }).join('') + '</select></label></div>' +
      '<p id="tp-st" class="status"></p>' +
      '<div class="modal-act"><button class="btn" data-close>Отмена</button><button class="btn primary" id="tp-save">' + (isNew ? 'Добавить' : 'Сохранить') + '</button></div>');
    m.el.querySelector('#tp-level').value = t ? t.level : level;
    m.el.querySelector('#tp-sec').value = t ? t.section : sec;
    var title = m.el.querySelector('#tp-title'); title.focus();
    function go() {
      var o = { title: title.value, note: m.el.querySelector('#tp-note').value, level: m.el.querySelector('#tp-level').value, section: m.el.querySelector('#tp-sec').value };
      if (!M.clip(o.title, 120)) { var st = m.el.querySelector('#tp-st'); st.className = 'status bad'; st.textContent = 'Введите название темы.'; return; }
      if (isNew) { var nt = M.addTopic(data, o, newId(), now()); if (nt) sel = nt.id; }
      else M.editTopic(data, t.id, o, now());
      if (o.level !== level) { level = o.level; lsSet(LEVEL_KEY, level); }
      save(); m.close(); render();
      ctx.toast(isNew ? 'Тема добавлена.' : 'Тема изменена.');
    }
    m.el.querySelector('#tp-save').addEventListener('click', go);
    title.addEventListener('keydown', function (e) { if (e.key === 'Enter') go(); });
  }
  function confirmDialog(title, text, yes, run) {
    var m = ctx.openModal('<h3>' + esc(title) + '</h3><p>' + esc(text) + '</p><div class="modal-act"><button class="btn" data-close>Отмена</button><button class="btn danger" id="tp-yes">' + esc(yes) + '</button></div>');
    m.el.querySelector('#tp-yes').addEventListener('click', function () { m.close(); run(); });
  }
  function deleteTopic(t) {
    confirmDialog('Удалить тему?', '«' + t.title + '» и её привязки будут удалены. Сами задачи, наборы и книги останутся в тетради.', 'Удалить', function () {
      var r = M.removeTopic(data, t.id, now());
      if (sel === t.id) sel = null;
      save(); render();
      ctx.toast('Тема удалена.', '', { label: 'Вернуть', run: function () { if (M.restoreTopic(data, r, now())) { save(); render(); } } });
    });
  }

  // The topic has no room for all the chosen links (300 links / the cloud's size limit): say so.
  function fullNote(t, added, asked) {
    if (added >= asked || !M.linksFull(t)) return false;
    ctx.toast('В теме «' + t.title + '» больше нет места: добавлено ' + added + ' из ' + asked + '. Разделите тему на две или уберите лишние привязки.', 'bad');
    return true;
  }
  // picker: puzzles and games of the coach's books (links)
  function pickItems(t) {
    var type = '', q = '', found = [], picked = {};
    var m = ctx.openModal('<h3>Задачи и партии из тетради</h3>' +
      '<input id="tp-q" type="search" placeholder="Поиск по названию, разделу, книге" aria-label="Поиск">' +
      '<div class="seg tp-type" role="group" aria-label="Тип"><button class="btn on" data-type="">Все</button><button class="btn" data-type="puzzle">Задачи</button><button class="btn" data-type="game">Партии</button></div>' +
      '<p class="hint-note" id="tp-found"></p><div class="acc-pick tp-pick" id="tp-pick"></div>' +
      '<div class="modal-act"><button class="btn" data-close>Отмена</button><button class="btn primary" id="tp-addsel" disabled>Добавить</button></div>', 'tp-modal');
    var box = m.el.querySelector('#tp-pick'), pv = null, have = {};
    t.links.forEach(function (l) { have[M.linkKey(l)] = true; });
    function key(x) { return 'item:' + x.book.id + ':' + x.item.id; }
    function draw() {
      found = M.searchItems(S.books, q, type);
      var shown = found.slice(0, 200);
      m.el.querySelector('#tp-found').textContent = found.length ? 'Найдено: ' + found.length + (found.length > shown.length ? ' (показаны первые 200 — уточните поиск)' : '') : 'Ничего не найдено.';
      box.innerHTML = shown.map(function (x, i) {
        var k = key(x), already = have[k];
        return '<div class="pv-row" data-pv="' + i + '"><label class="chk"><input type="checkbox" data-k="' + esc(k) + '"' + (already || picked[k] ? ' checked' : '') + (already ? ' disabled' : '') + '> ' +
          '<span class="tag ' + (x.item.type === 'puzzle' ? 'puzzle' : 'game') + '">' + (x.item.type === 'puzzle' ? 'З' : 'П') + '</span> ' + esc(x.item.title) +
          ' <span class="hint-note">' + esc(x.book.name) + (x.item.section ? ' · ' + esc(x.item.section) : '') + (already ? ' · уже в теме' : '') + '</span></label>' +
          '<button type="button" class="pv-eye" data-eye="' + i + '" aria-label="Показать позицию" title="Показать позицию">' + EYE + '</button></div>';
      }).join('');
      if (pv) pv.destroy();
      pv = attachPreview(box, function (i) { return shown[i] && shown[i].item; });
    }
    function count() { var n = Object.keys(picked).length, b = m.el.querySelector('#tp-addsel'); b.disabled = !n; b.textContent = n ? 'Добавить (' + n + ')' : 'Добавить'; }
    m.el.querySelector('#tp-q').addEventListener('input', function () { q = this.value; draw(); });
    m.el.querySelector('.tp-type').addEventListener('click', function (e) {
      var b = e.target.closest('[data-type]'); if (!b) return;
      type = b.getAttribute('data-type');
      m.el.querySelectorAll('.tp-type .btn').forEach(function (x) { x.classList.toggle('on', x === b); });
      draw();
    });
    box.addEventListener('change', function (e) { var c = e.target.closest('[data-k]'); if (!c) return; var k = c.getAttribute('data-k'); if (c.checked) picked[k] = true; else delete picked[k]; count(); });
    m.el.querySelector('#tp-addsel').addEventListener('click', function () {
      var links = Object.keys(picked).map(function (k) {
        var x = found.filter(function (f) { return key(f) === k; })[0], p = k.split(':');
        return { k: 'item', b: p[1], i: p.slice(2).join(':'), t: x ? x.item.title : '' };
      });
      var n = M.addLinks(data, t.id, links, now());
      save(); m.close(); render();
      if (!fullNote(t, n, links.length)) ctx.toast('Добавлено в тему: ' + countLabel(n, 'запись', 'записи', 'записей') + '.');
    });
    m.onclose = function () { if (pv) pv.destroy(); };
    draw();
  }
  function pickSets(t) {
    var list = M.bookSections(S.books), have = {};
    t.links.forEach(function (l) { have[M.linkKey(l)] = true; });
    var m = ctx.openModal('<h3>Наборы из тетради</h3><p class="hint-note">Набор — раздел книги со всеми его записями. Тема ссылается на него: новые записи раздела тоже попадут в тему.</p>' +
      (list.length ? '<div class="acc-pick tp-pick">' + list.map(function (x, i) {
        var k = 'sec:' + x.book.id + ':' + x.section, already = have[k];
        return '<label class="chk"><input type="checkbox" data-i="' + i + '"' + (already ? ' checked disabled' : '') + '> ' + esc(x.section) + ' <span class="hint-note">' + esc(x.book.name) + ' · ' + countLabel(x.count, 'запись', 'записи', 'записей') + (already ? ' · уже в теме' : '') + '</span></label>';
      }).join('') + '</div>' : '<p class="status warn">В книгах тетради пока нет разделов.</p>') +
      '<div class="modal-act"><button class="btn" data-close>Отмена</button><button class="btn primary" id="tp-addsets">Добавить</button></div>', 'tp-modal');
    m.el.querySelector('#tp-addsets').addEventListener('click', function () {
      var links = Array.prototype.filter.call(m.el.querySelectorAll('[data-i]'), function (c) { return c.checked && !c.disabled; }).map(function (c) { var x = list[+c.getAttribute('data-i')]; return { k: 'sec', b: x.book.id, s: x.section, t: x.book.name }; });
      var n = M.addLinks(data, t.id, links, now());
      save(); m.close(); render();
      if (!fullNote(t, n, links.length) && n) ctx.toast('Добавлено наборов: ' + n + '.');
    });
  }
  function pickBooks(t) {
    var list = books(), have = {};
    t.links.forEach(function (l) { have[M.linkKey(l)] = true; });
    var m = ctx.openModal('<h3>Книга к теме</h3><p class="hint-note">Книга остаётся только у вас (ученикам книги не отправляются).</p>' +
      (list.length ? '<div class="acc-pick tp-pick">' + list.map(function (b, i) {
        var already = have['book:' + b.id + ':'];
        return '<label class="chk"><input type="checkbox" data-i="' + i + '"' + (already ? ' checked disabled' : '') + '> ' + esc(b.name) + ' <span class="hint-note">' + countLabel((b.items || []).length, 'запись', 'записи', 'записей') + (already ? ' · уже в теме' : '') + '</span></label>';
      }).join('') + '</div>' : '') +
      '<div class="modal-act"><button class="btn" id="tp-upload">Загрузить новую книгу</button><button class="btn" data-close>Отмена</button><button class="btn primary" id="tp-addbooks">Привязать</button></div>', 'tp-modal');
    m.el.querySelector('#tp-addbooks').addEventListener('click', function () {
      var links = Array.prototype.filter.call(m.el.querySelectorAll('[data-i]'), function (c) { return c.checked && !c.disabled; }).map(function (c) { var bk = list[+c.getAttribute('data-i')]; return { k: 'book', b: bk.id, t: bk.name }; });
      var n = M.addLinks(data, t.id, links, now());
      save(); m.close(); render();
      if (!fullNote(t, n, links.length) && n) ctx.toast('Книга привязана к теме.');
    });
    // the usual «Добавить → Книга»; the book that appears is linked when the coach comes back to «Темы»
    m.el.querySelector('#tp-upload').addEventListener('click', function () {
      pending = { topic: t.id, ids: S.books.map(function (b) { return b.id; }) };
      m.close();
      ctx.toast('Загрузите книгу в разделе «Добавить», затем вернитесь в «Темы» — она привяжется к теме.');
      ctx.nav.go('add');
    });
  }
  function linkPending() {
    if (!pending || !data) return;
    var fresh = S.books.filter(function (b) { return !b.remote && pending.ids.indexOf(b.id) < 0 && String(b.id).indexOf('__') !== 0; });
    if (!fresh.length) return;
    var n = M.addLinks(data, pending.topic, fresh.map(function (b) { return { k: 'book', b: b.id, t: b.name }; }), now());
    sel = pending.topic; pending = null;
    if (n) { save(); ctx.toast('Книга «' + fresh[fresh.length - 1].name + '» привязана к теме.'); }
  }

  // ------------------------------------------------------------ clicks
  function onClick(e) {
    var b = e.target.closest('[data-tp]'); if (!b || !data) return;
    var a = b.getAttribute('data-tp'), row = b.closest('[data-id]'), card = b.closest('[data-topic]');
    var t = M.find(data, (row && row.getAttribute('data-id')) || (card && card.getAttribute('data-topic')) || '');
    if (a === 'level') { level = b.getAttribute('data-level'); lsSet(LEVEL_KEY, level); sel = null; render(); return; }
    if (a === 'edit') { editing = !editing; render(); return; }
    if (a === 'reset') {
      confirmDialog('Вернуть шаблон?', 'Список тем станет как в шаблоне: ваши новые темы и переименования пропадут. Привязки тем из шаблона сохранятся.', 'Вернуть шаблон', function () {
        M.resetTemplate(data, now()); sel = null; save(); render(); ctx.toast('Шаблон тем восстановлен.');
      });
      return;
    }
    if (a === 'add') { editDialog(null, b.getAttribute('data-sec')); return; }
    if (a === 'back') { sel = null; render(); return; }
    if (!t) return;
    if (a === 'open') { sel = t.id; render(); var d = host().querySelector('.tp-detail'); if (d && window.innerWidth < 900) window.scrollTo(0, 0); return; }
    if (a === 'up' || a === 'down') { if (M.moveTopic(data, t.id, a === 'up' ? -1 : 1, now())) { save(); render(); var nb = host().querySelector('[data-id="' + CSS.escape(t.id) + '"] [data-tp="' + a + '"]'); if (nb && !nb.disabled) nb.focus(); } return; }
    if (a === 'rename') { editDialog(t); return; }
    if (a === 'del') { deleteTopic(t); return; }
    if (a === 'pickitems') { pickItems(t); return; }
    if (a === 'picksets') { pickSets(t); return; }
    if (a === 'pickbooks') { pickBooks(t); return; }
    if (a === 'unlink') { if (M.removeLink(data, t.id, b.getAttribute('data-key'), now())) { save(); render(); } return; }
    var key = b.getAttribute('data-key'), link = key ? t.links.filter(function (l) { return M.linkKey(l) === key; })[0] : null;
    if (link && (a === 'openitem' || a === 'opensec' || a === 'openbook')) {
      var r = M.resolveLink(link, S.books);
      if (r.missing) return;
      if (a === 'openitem') ctx.openItem(r.book, r.item);
      else if (a === 'opensec') ctx.openItem(r.book, r.items[0]);
      else ctx.openBook(r.book);
      return;
    }
    if (a === 'assign') {
      var bk = M.assignBook(t, S.books);
      if (!bk) { ctx.toast('Сначала привяжите к теме задачи или набор.'); return; }
      if (!ctx.assign) { ctx.toast('Назначать ученикам можно после входа тренера в облако («Профиль → Аккаунт»). Сейчас ушло бы: ' + countLabel(bk.items.length, 'запись', 'записи', 'записей') + '.'); return; }
      ctx.assign(bk, t.title);
    }
  }

  var bound = false;
  async function show() {
    var h = host(); if (!h) return;
    if (!bound) { bound = true; h.addEventListener('click', onClick); }
    if (!data) h.innerHTML = '<p class="hint-note">Загружаю темы…</p>';
    await ensure();
    linkPending();
    render();
  }
  return {
    show: show,
    _data: function () { return data; },
    // for topics/cloud.js: the record (loaded on demand), saving it without a new upload, a redraw
    data: ensure,
    // the coach account of this device (topics/cloud.js, before every round). The first coach takes
    // the local topics (the one-time upload); another coach gets their own record and the previous
    // one is kept on the device as '__topics-<owner>' (back when that coach signs in again).
    useOwner: async function (uid) {
      await ensure();
      if (!uid || data.owner === uid) return false;
      if (!data.owner) { data.owner = uid; await persist(); return false; }
      var keep = JSON.parse(JSON.stringify(data));
      keep.id = M.RECORD_ID + '-' + data.owner;
      await ctx.Store.put(keep);
      var mine = await ctx.Store.get(M.RECORD_ID + '-' + uid);
      data = mine ? M.load(Object.assign({}, mine, { id: M.RECORD_ID }), now()) : M.fromTemplate(now());
      data.owner = uid; sel = null;
      await persist();
      if (ctx.nav.section && ctx.nav.section() === 'topics') render();
      return true;
    },
    // «Данные»: the record for the library copy (null when this device never opened «Темы»)
    exportRecord: async function () {
      var rec = data || await ctx.Store.get(M.RECORD_ID);
      return rec ? JSON.parse(JSON.stringify(rec)) : null;
    },
    // a library copy (a record) or a cloud copy ({rows}): merged, the later change of every topic wins
    restore: async function (input) {
      await ensure();
      var rows = input && Array.isArray(input.rows) ? input.rows : recordToRows(M.load(input, now()));
      var n = mergeRows(data, rows, M.cleanLinks);
      save();
      if (n) { if (sel && !M.find(data, sel)) sel = null; if (ctx.nav.section && ctx.nav.section() === 'topics') render(); }
      return n;
    },
    persist: persist,
    redraw: function () { if (sel && !M.find(data, sel)) sel = null; if (ctx.nav.section && ctx.nav.section() === 'topics') render(); },
    setCloud: function (text) {
      if (cloud === text) return;
      cloud = text;
      var el = host() && host().querySelector('#tp-cloud');
      if (el && text) el.textContent = text; else if (ctx.nav.section && ctx.nav.section() === 'topics' && data) render();
    }
  };
}
