// «Новая партия» (its own screen, #/new) and the «Заголовки» dialog for recording a game over the board.
// The game itself is an ordinary 'game' item (analysis mode: moves, variations, comments),
// stored in the "Мои партии" book; see ui/record.js for the format.
// A signed-in student records with «Соперник / Турнир / Я играл белыми–чёрными»; such a game is
// marked `shared` and goes to the coach (sync: student_games). The screen says so before the start.
import { Core } from '../core/index.js';
import { esc, uid } from './util.js';
import { toast, openModal } from './dialogs.js';
import { S } from './state.js';
import { Store } from '../storage/store.js';
import { RECORD_BOOK, RESULTS, ensureBook, newGameItem, applyHeaders, defaultHeaders, resultLabel } from './record.js';
import { studentHeaders } from './record.js';
import { newUuid } from '../sync/model.js';
import { nav } from './shell.js';

// ctx: { loadItem(book, item), persist(), renderAll(), engineOff() }
export function createRecordDialog(ctx) {
  function fields(h, withResult) {
    return '<div class="row2"><label class="fld">Белые<input id="rh-white" type="text" maxlength="60" autocomplete="off" value="' + esc(h.White) + '"></label>' +
      '<label class="fld">Чёрные<input id="rh-black" type="text" maxlength="60" autocomplete="off" value="' + esc(h.Black) + '"></label></div>' +
      '<div class="row2"><label class="fld">Событие<input id="rh-event" type="text" maxlength="80" placeholder="Например: первенство клуба, тур 3" value="' + esc(h.Event) + '"></label>' +
      '<label class="fld">Дата<input id="rh-date" type="text" maxlength="10" inputmode="numeric" placeholder="ГГГГ.ММ.ДД" value="' + esc(h.Date) + '"></label></div>' +
      (withResult ? '<label class="fld">Результат<select id="rh-result">' + RESULTS.map(function (r) {
        return '<option value="' + r + '"' + (r === h.Result ? ' selected' : '') + '>' + (r === '*' ? '* (партия идёт / неизвестно)' : resultLabel(r)) + '</option>';
      }).join('') + '</select></label>' : '');
  }
  function read(el) {
    var v = function (id) { var x = el.querySelector(id); return x ? x.value : ''; };
    return { White: v('#rh-white'), Black: v('#rh-black'), Event: v('#rh-event'), Date: v('#rh-date'), Result: v('#rh-result') || '*' };
  }

  // The «Новая партия» screen: from the start position, or from the current position of the open item.
  function render(host) {
    if (!host) return;
    var student = nav.role() === 'student';
    var canFromHere = !student && !!(S.cur && S.cur.fen && S.cur.fen.split(' ')[0] !== Core.START.split(' ')[0]);
    var h = defaultHeaders(Date.now());
    var color = 'w';
    host.innerHTML = (student
      ? '<div class="note-send" id="rh-shared-note"><svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><path d="M22 2L11 13"/><path d="M22 2l-7 20-4-9-9-4 20-7z"/></svg>' +
        '<span>Когда вы запишете партию, она сама придёт тренеру. Он сможет её разобрать.</span></div>' +
        '<label class="fld">Соперник<input id="rh-opp" type="text" maxlength="60" autocomplete="off" placeholder="Имя или ник"></label>' +
        '<label class="fld">Турнир или где играли<input id="rh-event" type="text" maxlength="80" autocomplete="off" placeholder="Например: первенство клуба, 3 тур"></label>' +
        '<div class="seg2" role="group" aria-label="Мой цвет"><button type="button" class="btn pick on" data-color="w" aria-pressed="true">Я играл белыми</button><button type="button" class="btn pick" data-color="b" aria-pressed="false">Я играл чёрными</button></div>' +
        '<label class="fld">Дата<input id="rh-date" type="text" maxlength="10" inputmode="numeric" placeholder="ГГГГ.ММ.ДД" value="' + esc(h.Date) + '"></label>'
      : '<p class="hint-note">Своё окно: только доска и запись. Ходы записываются, пока вы двигаете фигуры, и сохраняются после каждого хода. Движок выключен — включите его сами, если нужен.</p>' +
        fields(h, false) +
        (canFromHere ? '<label class="chk"><input type="checkbox" id="rh-here"> Начать с текущей позиции на доске</label>' : '')) +
      '<div class="new-act"><button class="btn primary" id="rh-start">' + (student ? 'Записать ходы' : 'Начать запись') + '</button><button class="btn" id="rh-cancel">Отмена</button></div>';
    host.querySelectorAll('[data-color]').forEach(function (b) {
      b.addEventListener('click', function () {
        color = b.getAttribute('data-color');
        host.querySelectorAll('[data-color]').forEach(function (x) { var on = x === b; x.classList.toggle('on', on); x.setAttribute('aria-pressed', String(on)); });
      });
    });
    host.querySelector('#rh-cancel').addEventListener('click', function () { nav.back(); });
    host.querySelector('#rh-start').addEventListener('click', function () {
      var now = Date.now(), here = host.querySelector('#rh-here'), item;
      if (student) {
        var p = nav.profile() || {};
        var hd = studentHeaders({ me: p.nick || '', opponent: host.querySelector('#rh-opp').value, event: host.querySelector('#rh-event').value, color: color, date: host.querySelector('#rh-date').value });
        item = newGameItem({ id: uid('i'), now: now, headers: hd });
        item.shared = true; item.color = color; item.cloudId = newUuid(); item.opponent = host.querySelector('#rh-opp').value.trim().slice(0, 60);
      } else {
        item = newGameItem({ id: uid('i'), now: now, fen: here && here.checked ? S.cur.fen : undefined, headers: read(host) });
      }
      var r = ensureBook(S.books, RECORD_BOOK, function () { return uid('b'); }, now);
      r.book.items.push(item);
      Store.put(JSON.parse(JSON.stringify(r.book)));
      S.filter = 'all';
      ctx.engineOff();
      // back to the board; «Назад» in the browser does not reopen this form
      nav.go('tetrad', null, { replace: true });
      ctx.loadItem(r.book, item);
      if (item.shared) ctx.persist(); // the empty game is queued for the coach right away
      toast('Запись начата: «' + item.title + '». Делайте ходы на доске.' + (item.shared ? ' Тренер увидит партию.' : ''));
    });
    var first = host.querySelector('#rh-white, #rh-opp');
    if (first && window.matchMedia && window.matchMedia('(pointer: fine)').matches) first.focus();
  }

  function openHeaders() {
    var it = S.item;
    if (!it || !it.recorded) return null;
    var m = openModal('<h3>Заголовки партии</h3>' + (it.shared ? '<p class="hint-note">Эту партию видит ваш тренер.</p>' : '') + fields(it.headers || defaultHeaders(Date.now()), true) +
      '<div class="modal-act"><button class="btn" data-close>Отмена</button><button class="btn primary" id="rh-save">Сохранить</button></div>');
    m.el.querySelector('#rh-save').addEventListener('click', function () {
      applyHeaders(it, read(m.el), Date.now());
      m.close();
      ctx.persist();
      ctx.renderAll();
    });
    return m;
  }

  return { render: render, openHeaders: openHeaders };
}
