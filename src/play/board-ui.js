// The board of «Играть»: moves by tap or drag (with promotion), the player's own arrows and marked
// squares (right mouse button, or «Рисовать» on a phone). The drawing stays on this screen only: it is
// never sent to the opponent and disappears when the next move is made. No engine, no hints.
import { Chess } from '../core/chess.js';
import { fenToMap, kingSq } from '../board/position.js';
import { PIECE, boardSVG, sqFromEvent, svgPoint, pieceIcon } from '../board/svg.js';
import { currentDraw, toggleDraw, clearDraw } from '../board/draw.js';
import { shownPieces } from './modes.js';
import { premoveTargets, resolvePremove, premoveUci } from '../board/premove.js';

/**
 * @param {HTMLElement} wrap a .board-wrap element (position: relative)
 * @param {{ canMove: () => boolean, canPremove?: () => boolean, side: () => 'w'|'b'|null, onMove: (uci: string) => void, onBlocked?: () => void, onIllegal?: () => void, onPremove?: (pre: {from: string, to: string}|null) => void }} o
 */
export function createPlayBoard(wrap, o) {
  var host = document.createElement('div');
  host.className = 'pb-board';
  wrap.appendChild(host);
  var v = { fen: new Chess().fen(), last: null, flipped: false, key: 0, mode: 'normal' };
  var sel = null, dots = [], drag = null, dw = null, drawMode = false;
  var pre = null; // the premove {from, to, key}: played when the turn comes (key: the position it was made in)
  var D = { cur: 0, draw: null }; // the drawing (board/draw.js): attached to the position shown

  function legal(from) { return new Chess(v.fen).moves({ square: from, verbose: true }); }
  function render() {
    var g = new Chess(v.fen), pieces = shownPieces(fenToMap(v.fen), v.mode), blind = v.mode === 'blind', arrows = [], marks = [];
    D.cur = v.key;
    var dr = currentDraw(D);
    if (dr) { dr.arrows.forEach(function (a) { arrows.push({ from: a.from, to: a.to, cls: 'draw' }); }); marks = dr.marks.slice(); }
    if (dw && dw.to && dw.to !== dw.from) arrows.push({ from: dw.from, to: dw.to, cls: 'draw prev' });
    host.innerHTML = boardSVG(pieces, {
      flipped: v.flipped, last: blind ? null : v.last, sel: sel, pre: pre, dots: dots, check: g.in_check() && !blind ? kingSq(pieces, g.turn()) : null,
      arrows: arrows, marks: marks, dragSq: drag && drag.moved ? drag.from : null
    });
    host.classList.toggle('drawing', drawMode);
    host.setAttribute('data-mode', v.mode);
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
  // the pieces are hidden or all of one colour: the board must not give away whose piece it is
  function hidden() { return v.mode !== 'normal'; }
  function premoveOn() { return !hidden() && !!(o.canPremove && o.canPremove()); }
  function setPre(p) { pre = p; if (o.onPremove) o.onPremove(p ? { from: p.from, to: p.to } : null); }
  function attemptPre(from, to) {
    if (premoveTargets(fenToMap(v.fen), from).indexOf(to) < 0) return false;
    clearSel(); setPre({ from: from, to: to, key: v.key }); render();
    return true;
  }
  // a move now (my turn) or a premove (the opponent's turn)
  function tryMove(from, to) { return o.canMove() ? attempt(from, to) : premoveOn() ? attemptPre(from, to) : false; }
  // my piece on the board, whoever's turn it is (a premove may start from it)
  function myPiece(sq) { var p = fenToMap(v.fen)[sq], side = o.side(); return !!(p && side && p[0] === side); }
  function startPick(e, sq, targets) {
    sel = sq; dots = targets;
    drag = { from: sq, piece: shownPieces(fenToMap(v.fen), v.mode)[sq], moved: false, sx: e.clientX, sy: e.clientY };
    render();
    try { host.setPointerCapture(e.pointerId); } catch (x) { /* old browsers */ }
    e.preventDefault();
  }
  function mine(sq) {
    var p = fenToMap(v.fen)[sq], side = o.side();
    return !!(p && side && p[0] === side && new Chess(v.fen).turn() === side);
  }

  // hidden modes: any square (blind) or any piece (one colour) can be chosen, without dots; the answer to a
  // wrong move is the same whatever stands there
  function hiddenTap(e, sq) {
    var there = v.mode !== 'blind' && !!fenToMap(v.fen)[sq], was = sel;
    if (was === sq) { clearSel(); render(); return; }
    if (there || (!was && v.mode === 'blind')) { startPick(e, sq, []); return; }
    clearSel(); render();
    if (was && o.onIllegal) o.onIllegal();
  }

  host.addEventListener('contextmenu', function (e) { e.preventDefault(); });
  host.addEventListener('pointerdown', function (e) {
    var svg = host.querySelector('svg'); if (!svg) return;
    // a right click takes the premove back (and draws nothing); a left click takes it back and goes on
    if (pre && e.button === 2) { setPre(null); clearSel(); render(); e.preventDefault(); return; }
    if (pre && e.button === 0 && !drawMode) { setPre(null); render(); svg = host.querySelector('svg'); }
    if (e.button === 2 || (drawMode && e.button === 0)) {
      var q0 = sqFromEvent(svg, e, v.flipped); if (!q0) return;
      dw = { from: q0, to: null }; try { host.setPointerCapture(e.pointerId); } catch (x) { /* old browsers */ }
      e.preventDefault(); return;
    }
    if (e.button > 0) return;
    var sq = sqFromEvent(svg, e, v.flipped); if (!sq) return;
    if (!o.canMove()) {
      if (premoveOn()) {
        if (sel && sel !== sq && attemptPre(sel, sq)) { e.preventDefault(); return; }
        if (myPiece(sq)) startPick(e, sq, premoveTargets(fenToMap(v.fen), sq).map(function (t) { return { sq: t, cap: !!fenToMap(v.fen)[t] }; }));
        else { clearSel(); render(); }
        return;
      }
      if (mine(sq) && o.onBlocked) o.onBlocked();
      return;
    }
    if (sel && sel !== sq && attempt(sel, sq)) { e.preventDefault(); return; }
    if (hidden()) { hiddenTap(e, sq); return; }
    if (mine(sq)) startPick(e, sq, legal(sq).map(function (m) { return { sq: m.to, cap: !!m.captured || m.flags.indexOf('e') >= 0 }; }));
    else { clearSel(); render(); }
  });
  host.addEventListener('pointermove', function (e) {
    var svg = host.querySelector('svg'); if (!svg) return;
    if (dw) { var q = sqFromEvent(svg, e, v.flipped); if (q !== dw.to) { dw.to = q; render(); } return; }
    if (!drag) return;
    if (!drag.moved && Math.abs(e.clientX - drag.sx) + Math.abs(e.clientY - drag.sy) > 6) { drag.moved = true; render(); svg = host.querySelector('svg'); }
    if (drag.moved) {
      var ghost = svg.querySelector('.ghost');
      if (!ghost && drag.piece) {
        ghost = document.createElementNS('http://www.w3.org/2000/svg', 'use');
        ghost.setAttribute('class', 'pc ghost ' + drag.piece[0]); ghost.setAttribute('href', '#pc-' + drag.piece);
        ghost.setAttribute('width', String(PIECE)); ghost.setAttribute('height', String(PIECE));
        svg.appendChild(ghost);
      }
      if (!ghost) return; // blind: there is nothing to carry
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
      if (t && t !== dg.from && tryMove(dg.from, t)) return;
      clearSel();
      if (t && t !== dg.from && hidden() && o.canMove() && o.onIllegal) o.onIllegal();
    }
    render();
  });
  host.addEventListener('pointercancel', function () { drag = null; dw = null; render(); });

  return {
    el: host,
    /** @param {{fen: string, last: {from: string, to: string}|null, flipped: boolean, key: number, mode: import('./modes.js').PlayMode}} next */
    show: function (next) {
      var moved = next.fen !== v.fen || next.key !== v.key;
      v = next;
      if (pre && next.key !== pre.key) {
        // the position changed: the turn came (play the premove if it is still legal) or the player went away from the live position
        // played only when the opponent has made exactly one move; a takeback or a jump in history drops it
        var p0 = pre; setPre(null);
        if (next.key === p0.key + 1 && o.canMove()) {
          var mv = resolvePremove(next.fen, p0);
          if (mv) setTimeout(function () { if (o.canMove()) o.onMove(premoveUci(mv)); }, 0);
        }
      } else if (pre && !premoveOn()) setPre(null);
      if (moved) { clearSel(); if (D.draw && D.draw.node !== next.key) D.draw = null; host.querySelectorAll('.promo').forEach(function (x) { x.remove(); }); }
      render();
    },
    premove: function () { return pre ? { from: pre.from, to: pre.to } : null; },
    cancelPremove: function () { if (pre) { setPre(null); render(); } },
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
