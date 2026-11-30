// A small board that appears next to a list row: «what is the position of task №N?» while the coach
// ticks tasks to assign. Mouse: hover (or keyboard focus on the eye). Touch: a long press on the row or
// a tap on the eye. Closes by a tap outside, Escape or scrolling. No dependencies on the app state.
import { fenToMap } from '../board/position.js';
import { boardSVG } from '../board/svg.js';
import { esc } from './util.js';

/**
 * What the preview shows for a library item: the position to start from and who moves.
 * @param {any} item
 * @returns {{fen: string, turn: 'w'|'b', flipped: boolean, label: string}|null}
 */
export function previewInfo(item) {
  var fen = item && typeof item.startFen === 'string' ? item.startFen : '';
  var parts = fen.split(' ');
  if (parts.length < 2 || !/^[wb]$/.test(parts[1]) || parts[0].split('/').length !== 8) return null;
  var turn = /** @type {'w'|'b'} */ (parts[1]);
  return { fen: fen, turn: turn, flipped: turn === 'b', label: turn === 'w' ? 'Ходят белые' : 'Ходят чёрные' };
}

/** HTML of the popup (escaped). @param {any} item @param {number} n */
export function previewHTML(item, n) {
  var info = previewInfo(item);
  if (!info) return '<div class="pv-none">Позиция не задана</div>';
  return '<div class="pv-board">' + boardSVG(fenToMap(info.fen), { flipped: info.flipped }) + '</div>' +
    '<div class="pv-cap"><span class="pv-dot ' + info.turn + '" aria-hidden="true"></span><b>' + esc(info.label) + '</b> · № ' + n + '</div>' +
    (item.title ? '<div class="pv-title">' + esc(item.title) + '</div>' : '');
}

/**
 * @param {HTMLElement} root the list (rows: [data-pv="<index>"], eye buttons: [data-eye="<index>"])
 * @param {(i: number) => any} itemAt
 * @returns {{ hide: () => void, destroy: () => void }}
 */
var current = null; // only one list at a time has a preview
export function attachPreview(root, itemAt) {
  if (current) current.destroy();
  var pop = document.createElement('div');
  pop.className = 'pv-pop'; pop.hidden = true; pop.setAttribute('role', 'tooltip'); pop.id = 'pv-pop';
  document.body.appendChild(pop);
  var timer = 0, press = 0, shownFor = -1, swallow = false;

  // to the right of the row if there is room, else to the left, else over the row (a phone)
  function place(anchor) {
    var r = anchor.getBoundingClientRect(), w = pop.offsetWidth, h = pop.offsetHeight, vw = window.innerWidth, vh = window.innerHeight;
    var left;
    if (r.right + 10 + w <= vw) left = r.right + 10;
    else if (r.left - 10 - w >= 0) left = r.left - 10 - w;
    else left = Math.max(8, Math.min(vw - w - 8, r.left + (r.width - w) / 2));
    var top = Math.max(8, Math.min(vh - h - 8, r.top + r.height / 2 - h / 2));
    var overlaps = left < r.right && left + w > r.left;
    if (overlaps) top = r.top - h - 8 >= 8 ? r.top - h - 8 : Math.min(vh - h - 8, r.bottom + 8);
    pop.style.left = Math.round(left) + 'px'; pop.style.top = Math.round(top) + 'px';
  }
  function show(i, anchor) {
    var it = itemAt(i); if (!it) return;
    clearTimeout(timer);
    pop.innerHTML = previewHTML(it, i + 1); pop.hidden = false; shownFor = i;
    place(anchor);
  }
  function hide() { clearTimeout(timer); clearTimeout(press); pop.hidden = true; shownFor = -1; }
  function rowOf(t) { return t && t.closest ? t.closest('[data-pv]') : null; }
  function idx(el) { return +el.getAttribute('data-pv'); }

  // mouse: hover
  root.addEventListener('pointerover', function (e) {
    if (e.pointerType !== 'mouse') return;
    var row = rowOf(e.target); if (!row) return;
    if (shownFor === idx(row) && !pop.hidden) return;
    clearTimeout(timer); timer = setTimeout(function () { show(idx(row), row); }, 120);
  });
  root.addEventListener('pointerout', function (e) {
    if (e.pointerType !== 'mouse') return;
    var row = rowOf(e.target), to = rowOf(e.relatedTarget);
    if (row && row !== to) hide();
  });
  // keyboard: focus on the eye
  root.addEventListener('focusin', function (e) { var b = e.target.closest && e.target.closest('[data-eye]'); if (b) show(+b.getAttribute('data-eye'), b.closest('[data-pv]') || b); });
  root.addEventListener('focusout', hide);
  // a tap / click on the eye toggles; the click that ends a long press must not tick the box
  root.addEventListener('click', function (e) {
    if (swallow) { swallow = false; e.preventDefault(); e.stopPropagation(); return; }
    var b = e.target.closest && e.target.closest('[data-eye]'); if (!b) return;
    e.preventDefault();
    var i = +b.getAttribute('data-eye');
    // a mouse already showed it by hovering: a click keeps it; a finger (no hover) toggles
    if (!pop.hidden && shownFor === i && e.pointerType !== 'mouse') hide(); else show(i, b.closest('[data-pv]') || b);
  }, true);
  // touch: a long press on a row
  root.addEventListener('pointerdown', function (e) {
    if (e.pointerType === 'mouse') return;
    var row = rowOf(e.target); if (!row || (e.target.closest && e.target.closest('[data-eye]'))) return;
    clearTimeout(press);
    press = setTimeout(function () { swallow = true; show(idx(row), row); }, 480);
  });
  ['pointerup', 'pointercancel'].forEach(function (t) { root.addEventListener(t, function (e) { if (e.pointerType !== 'mouse') clearTimeout(press); }); });
  root.addEventListener('contextmenu', function (e) { if (rowOf(e.target) && !pop.hidden) e.preventDefault(); });
  function outside(e) {
    if (pop.hidden || e.pointerType === 'mouse') return;
    if (e.target.closest && (e.target.closest('[data-eye]') || e.target.closest('#pv-pop'))) return;
    hide();
  }
  function onKey(e) { if (e.key === 'Escape') hide(); }
  document.addEventListener('pointerdown', outside, true);
  document.addEventListener('keydown', onKey);
  root.addEventListener('scroll', hide);

  var api = {
    hide: hide,
    destroy: function () { hide(); pop.remove(); document.removeEventListener('pointerdown', outside, true); document.removeEventListener('keydown', onKey); if (current === api) current = null; }
  };
  current = api;
  return api;
}
