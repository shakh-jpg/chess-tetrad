// The board of «Играть»: moves by tap or drag (with promotion), the player's own arrows and marked
// squares (right mouse button, or «Рисовать» on a phone). The drawing stays on this screen only: it is
// never sent to the opponent and disappears when the next move is made. No engine, no hints.
import { Chess } from '../core/chess.js';
import { fenToMap, kingSq } from '../board/position.js';
import { PIECE, boardSVG, sqFromEvent, svgPoint, pieceIcon } from '../board/svg.js';
import { currentDraw, toggleDraw, clearDraw } from '../board/draw.js';

/**
 * @param {HTMLElement} wrap a .board-wrap element (position: relative)
 * @param {{ canMove: () => boolean, side: () => 'w'|'b'|null, onMove: (uci: string) => void, onBlocked?: () => void }} o
 */
export function createPlayBoard(wrap, o) {
  var host = document.createElement('div');
  host.className = 'pb-board';
  wrap.appendChild(host);
  var v = { fen: new Chess().fen(), last: null, flipped: false, key: 0 };
  var sel = null, dots = [], drag = null, dw = null, drawMode = false;
  var D = { cur: 0, draw: null }; // the drawing (board/draw.js): attached to the position shown

  function legal(from) { return new Chess(v.fen).moves({ square: from, verbose: true }); }
  function render() {
    var g = new Chess(v.fen), pieces = fenToMap(v.fen), arrows = [], marks = [];
    D.cur = v.key;
    var dr = currentDraw(D);
    if (dr) { dr.arrows.forEach(function (a) { arrows.push({ from: a.from, to: a.to, cls: 'draw' }); }); marks = dr.marks.slice(); }
    if (dw && dw.to && dw.to !== dw.from) arrows.push({ from: dw.from, to: dw.to, cls: 'draw prev' });
    host.innerHTML = boardSVG(pieces, {
      flipped: v.flipped, last: v.last, sel: sel, dots: dots, check: g.in_check() ? kingSq(pieces, g.turn()) : null,
      arrows: arrows, marks: marks, dragSq: drag && drag.moved ? drag.from : null
    });
    host.classList.toggle('drawing', drawMode);
  }
  function clearSel() { sel = null; dots = []; }
  function choosePromotion(color, cb) {
    var box = document.createElement('div');
    box.className = 'promo';
    box.innerHTML = '<div class="promo-in"><span>Превратить в</span>' + ['q', 'r', 'b', 'n'].map(function (p) {
      return '<button class="pbtn ' + color + '" data-p="' + p + '" aria-label="' + ({ q: 'ферзь', r: 'ладья', b: 'слон', n: 'конь' })[p] + '">' + pieceIcon(color + p.toUpperCase()) + '</button>';
    }).join('') + '</div>';
    wrap.appendChild(box);
    box.addEventListener('click', function (e) {
      var b = e.target.closest('[data-p]');
      if (!b) { if (e.target === box) { box.remove(); clearSel(); render(); } return; }
      box.remove(); cb(b.getAttribute('data-p'));
    });
  }
  function attempt(from, to) {
    var ms = legal(from).filter(function (m) { return m.to === to; });
    if (!ms.length) return false;
    clearSel();
    if (ms[0].promotion) { render(); choosePromotion(ms[0].color, function (p) { o.onMove(from + to + p); }); return true; }
    o.onMove(from + to);
    return true;
  }
  function mine(sq) {
    var p = fenToMap(v.fen)[sq], side = o.side();
    return !!(p && side && p[0] === side && new Chess(v.fen).turn() === side);
  }

  host.addEventListener('contextmenu', function (e) { e.preventDefault(); });
  host.addEventListener('pointerdown', function (e) {
    var svg = host.querySelector('svg'); if (!svg) return;
    if (e.button === 2 || (drawMode && e.button === 0)) {
      var q0 = sqFromEvent(svg, e, v.flipped); if (!q0) return;
      dw = { from: q0, to: null }; try { host.setPointerCapture(e.pointerId); } catch (x) { /* old browsers */ }
      e.preventDefault(); return;
    }
    if (e.button > 0) return;
    var sq = sqFromEvent(svg, e, v.flipped); if (!sq) return;
    if (!o.canMove()) { if (mine(sq) && o.onBlocked) o.onBlocked(); return; }
    if (sel && sel !== sq && attempt(sel, sq)) { e.preventDefault(); return; }
    if (mine(sq)) {
      sel = sq;
      dots = legal(sq).map(function (m) { return { sq: m.to, cap: !!m.captured || m.flags.indexOf('e') >= 0 }; });
      drag = { from: sq, piece: fenToMap(v.fen)[sq], moved: false, sx: e.clientX, sy: e.clientY };
      render();
      try { host.setPointerCapture(e.pointerId); } catch (x) { /* old browsers */ }
      e.preventDefault();
    } else { clearSel(); render(); }
  });
  host.addEventListener('pointermove', function (e) {
    var svg = host.querySelector('svg'); if (!svg) return;
    if (dw) { var q = sqFromEvent(svg, e, v.flipped); if (q !== dw.to) { dw.to = q; render(); } return; }
    if (!drag) return;
    if (!drag.moved && Math.abs(e.clientX - drag.sx) + Math.abs(e.clientY - drag.sy) > 6) { drag.moved = true; render(); svg = host.querySelector('svg'); }
    if (drag.moved) {
      var ghost = svg.querySelector('.ghost');
      if (!ghost) {
        ghost = document.createElementNS('http://www.w3.org/2000/svg', 'use');
        ghost.setAttribute('class', 'pc ghost ' + drag.piece[0]); ghost.setAttribute('href', '#pc-' + drag.piece);
        ghost.setAttribute('width', String(PIECE)); ghost.setAttribute('height', String(PIECE));
        svg.appendChild(ghost);
      }
      var p = svgPoint(svg, e); ghost.setAttribute('x', p.x - PIECE / 2); ghost.setAttribute('y', p.y - PIECE / 2);
    }
  });
  host.addEventListener('pointerup', function (e) {
    var svg = host.querySelector('svg');
    if (dw) {
      var d = dw; dw = null;
      var to = svg ? sqFromEvent(svg, e, v.flipped) : null;
      D.cur = v.key;
      if (to) toggleDraw(D, d.from, to);
      render(); return;
    }
    var dg = drag; if (!dg) return; drag = null;
    if (dg.moved && svg) {
      var t = sqFromEvent(svg, e, v.flipped);
      if (t && t !== dg.from && attempt(dg.from, t)) return;
      clearSel();
    }
    render();
  });
  host.addEventListener('pointercancel', function () { drag = null; dw = null; render(); });

  return {
    el: host,
    /** @param {{fen: string, last: {from: string, to: string}|null, flipped: boolean, key: number}} next */
    show: function (next) {
      var moved = next.fen !== v.fen || next.key !== v.key;
      v = next;
      if (moved) { clearSel(); if (D.draw && D.draw.node !== next.key) D.draw = null; host.querySelectorAll('.promo').forEach(function (x) { x.remove(); }); }
      render();
    },
    setDrawMode: function (on) { drawMode = !!on; render(); },
    drawMode: function () { return drawMode; },
    clearDrawing: function () { D.cur = v.key; clearDraw(D); render(); },
    hasDrawing: function () { D.cur = v.key; return !!currentDraw(D); }
  };
}

/** A small board for the coach's hall (no interaction). @param {string} fen @param {{from: string, to: string}|null} last @param {boolean} [flipped] */
export function miniBoardHTML(fen, last, flipped) {
  return boardSVG(fenToMap(fen), { flipped: !!flipped, last: last });
}
