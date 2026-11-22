// Toast notifications, modal dialogs, clipboard.
// Moved from ui/app.js (review fixes). Design review fixes: every dialog has a «Закрыть» (×) in
// its corner (a phone has no Esc key), focus goes into the dialog, Tab stays inside it and comes
// back to the button that opened it; a toast may carry one action («Вернуть»).
import { $, $$ } from './util.js';

  // ================= уведомления и окна =================
  var toastT;
// toast(msg, kind, action): action = { label, run } shows a button in the toast (e.g. «Вернуть»)
export function toast(msg, kind, action) {
    var el = $('#toast'); el.textContent = '';
    var span = document.createElement('span'); span.textContent = msg; el.appendChild(span);
    if (action && action.label && typeof action.run === 'function') {
      var b = document.createElement('button'); b.type = 'button'; b.className = 'btn toast-act'; b.textContent = action.label;
      b.addEventListener('click', function () { clearTimeout(toastT); el.className = 'toast'; action.run(); });
      el.appendChild(b);
    }
    el.className = 'toast show ' + (kind || '') + (action ? ' has-act' : '');
    clearTimeout(toastT); toastT = setTimeout(function () { el.className = 'toast'; }, action ? 10000 : 4200);
  }

var FOCUSABLE = 'a[href], button:not([disabled]), input:not([disabled]):not([type=hidden]), select:not([disabled]), textarea:not([disabled]), summary, [tabindex]:not([tabindex="-1"])';
function visible(el) { return !!(el.offsetWidth || el.offsetHeight || el.getClientRects().length) && !el.closest('[hidden]'); }
var modalSeq = 0;

export function openModal(html, cls) {
    var back = document.createElement('div'); back.className = 'modal-back';
    var id = 'modal-h-' + (++modalSeq);
    back.innerHTML = '<div class="modal ' + (cls || '') + '" role="dialog" aria-modal="true" tabindex="-1">' +
      '<button type="button" class="icon-btn modal-x" data-close aria-label="Закрыть" title="Закрыть">×</button>' + html + '</div>';
    var opener = document.activeElement;
    $('#modal-root').appendChild(back);
    var dlg = back.firstChild, h = $('h3', dlg);
    if (h) { h.id = h.id || id; dlg.setAttribute('aria-labelledby', h.id); }
    var api = {
      el: dlg, back: back,
      close: function () {
        if (!back.parentNode) return;
        back.parentNode.removeChild(back); document.removeEventListener('keydown', onKey, true);
        if (api.onclose) api.onclose();
        // focus back to the button that opened the dialog (if it is still on the page)
        if (opener && opener.focus && document.contains(opener) && !$('#modal-root').children.length) { try { opener.focus({ preventScroll: true }); } catch (e) { /* old browser */ } }
      }
    };
    function top() { var r = $('#modal-root'); return r.lastChild === back; }
    function onKey(e) {
      if (!top()) return;
      if (e.key === 'Escape') { e.stopPropagation(); api.close(); return; }
      if (e.key !== 'Tab') return;
      var list = $$(FOCUSABLE, dlg).filter(visible);
      if (!list.length) { e.preventDefault(); dlg.focus(); return; }
      var first = list[0], last = list[list.length - 1], cur = document.activeElement;
      if (!dlg.contains(cur)) { e.preventDefault(); first.focus(); }
      else if (e.shiftKey && (cur === first || cur === dlg)) { e.preventDefault(); last.focus(); }
      else if (!e.shiftKey && cur === last) { e.preventDefault(); first.focus(); }
    }
    document.addEventListener('keydown', onKey, true);
    back.addEventListener('mousedown', function (e) { if (e.target === back && !cls) api.close(); });
    // buttons with data-close added later (re-rendered dialog bodies) close it too
    dlg.addEventListener('click', function (e) { var c = e.target.closest('[data-close]'); if (c && dlg.contains(c)) api.close(); });
    // focus into the dialog: the dialog itself (so a screen reader reads the title); a field
    // focused by the caller right after opening keeps its focus
    try { dlg.focus({ preventScroll: true }); } catch (e) { dlg.focus(); }
    return api;
  }

export function copyText(t, okMsg) {
    var done = function () { toast(okMsg || 'Скопировано'); };
    try { navigator.clipboard.writeText(t).then(done, function () { toast(t); }); } catch (e) { toast(t); }
  }
