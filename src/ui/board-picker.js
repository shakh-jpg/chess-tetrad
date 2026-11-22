// Board selection on a picture in the "Диаграмма" dialog: the field as 4 corners with an 8x8 grid
// drawn over it. On a photo or screenshot the board is found automatically (scan/photo-board.js);
// the coach can drag each corner (44 px handles, a magnifier while dragging) or draw a new frame.
// A frame drawn by hand on a photo snaps to the cell borders when a board is found near it.
import { findPhotoBoard, snapQuad, homography, mapPt } from '../scan/photo-board.js';

var SVGNS = 'http://www.w3.org/2000/svg';
var LOUPE = 132, ZOOM = 3;

/**
 * @param {HTMLElement} stage container
 * @param {HTMLCanvasElement} cv the picture (already drawn)
 * @param {{photo: boolean, onChange: function(string, boolean): void}} opts photo: search and snap
 *   (pictures; PDF pages keep the plain hand frame). onChange(message, ready) after every change.
 */
export function createBoardPicker(stage, cv, opts) {
  var w = cv.width, h = cv.height;
  var P = {
    /** @type {[number, number][]|null} corners TL, TR, BR, BL in canvas pixels */ quad: null,
    /** @type {{x:number,y:number,w:number,h:number}|null} a plain hand frame (old path: no straightening) */ rect: null
  };
  var wrap = document.createElement('div'); wrap.className = 'dg-wrap'; wrap.id = 'dg-wrap';
  wrap.appendChild(cv); cv.id = 'dg-cv';
  var svg = document.createElementNS(SVGNS, 'svg');
  svg.setAttribute('class', 'dg-grid'); svg.setAttribute('viewBox', '0 0 ' + w + ' ' + h); svg.setAttribute('preserveAspectRatio', 'none');
  svg.setAttribute('aria-hidden', 'true');
  wrap.appendChild(svg);
  var handles = [0, 1, 2, 3].map(function (i) {
    var b = document.createElement('button');
    b.type = 'button'; b.className = 'dg-h'; b.hidden = true;
    b.setAttribute('aria-label', ['Левый верхний угол доски', 'Правый верхний угол', 'Правый нижний угол', 'Левый нижний угол'][i]);
    b.dataset.i = String(i);
    wrap.appendChild(b);
    return b;
  });
  var loupe = document.createElement('canvas'); loupe.className = 'dg-loupe'; loupe.hidden = true;
  loupe.width = loupe.height = LOUPE * 2; // sharp on retina screens
  wrap.appendChild(loupe);
  stage.innerHTML = ''; stage.appendChild(wrap);

  function scale() { var r = cv.getBoundingClientRect(); return { r: r, k: w / Math.max(1, r.width), kh: h / Math.max(1, r.height) }; }
  function draw() {
    svg.innerHTML = '';
    var q = P.quad;
    handles.forEach(function (b, i) {
      b.hidden = !q;
      if (q) { b.style.left = (q[i][0] / w * 100) + '%'; b.style.top = (q[i][1] / h * 100) + '%'; }
    });
    if (!q) return;
    var H = homography(/** @type {any} */ (q)), d = '';
    for (var i = 0; i <= 8; i++) {
      var a = mapPt(H, i / 8, 0), b = mapPt(H, i / 8, 1), c = mapPt(H, 0, i / 8), e = mapPt(H, 1, i / 8);
      d += 'M' + a[0].toFixed(1) + ' ' + a[1].toFixed(1) + 'L' + b[0].toFixed(1) + ' ' + b[1].toFixed(1);
      d += 'M' + c[0].toFixed(1) + ' ' + c[1].toFixed(1) + 'L' + e[0].toFixed(1) + ' ' + e[1].toFixed(1);
    }
    var fill = document.createElementNS(SVGNS, 'polygon');
    fill.setAttribute('points', q.map(function (p) { return p[0].toFixed(1) + ',' + p[1].toFixed(1); }).join(' '));
    fill.setAttribute('class', 'dg-area');
    var path = document.createElementNS(SVGNS, 'path');
    path.setAttribute('d', d); path.setAttribute('class', 'dg-lines');
    svg.appendChild(fill); svg.appendChild(path);
  }
  /** @param {string} msg */
  function changed(msg) { draw(); opts.onChange(msg, !!P.quad); }

  /** @param {[number, number][]} q @param {boolean} plainRect */
  function setQuad(q, plainRect) {
    P.quad = q;
    P.rect = plainRect ? { x: q[0][0], y: q[0][1], w: q[1][0] - q[0][0], h: q[3][1] - q[0][1] } : null;
  }

  // ---- drawing a new frame ----
  var start = null;
  wrap.addEventListener('pointerdown', function (e) {
    if (/** @type {HTMLElement} */ (e.target).classList.contains('dg-h')) return;
    var s = scale();
    start = { x: (e.clientX - s.r.left) * s.k, y: (e.clientY - s.r.top) * s.kh };
    wrap.setPointerCapture(e.pointerId);
    frameTo(e);
  });
  wrap.addEventListener('pointermove', function (e) { if (start) frameTo(e); });
  wrap.addEventListener('pointerup', function (e) {
    if (!start) return;
    frameTo(e); start = null;
    if (!P.quad || P.quad[1][0] - P.quad[0][0] < 40) { P.quad = null; P.rect = null; changed('Область слишком мала.'); return; }
    if (opts.photo) {
      var id = cv.getContext('2d', { willReadFrequently: true }).getImageData(0, 0, w, h);
      var sn = snapQuad(id, /** @type {any} */ (P.quad));
      if (sn.snapped) { setQuad(sn.quad, false); changed('Сетка подогнана под клетки. Если линии не совпадают с клетками, перетащите углы.'); return; }
    }
    changed('Область выбрана. Сетка 8×8 должна совпадать с клетками. Если нет, перетащите углы или обведите заново.');
  });
  /** @param {PointerEvent} e */
  function frameTo(e) {
    var s = scale();
    var x = Math.max(0, Math.min(w, (e.clientX - s.r.left) * s.k)), y = Math.max(0, Math.min(h, (e.clientY - s.r.top) * s.kh));
    var dx = x - start.x, dy = y - start.y, side = Math.max(Math.abs(dx), Math.abs(dy));
    var x0 = Math.max(0, dx < 0 ? start.x - side : start.x), y0 = Math.max(0, dy < 0 ? start.y - side : start.y);
    setQuad([[x0, y0], [x0 + side, y0], [x0 + side, y0 + side], [x0, y0 + side]], true);
    draw();
  }

  // ---- dragging a corner ----
  handles.forEach(function (b, i) {
    var drag = false;
    b.addEventListener('pointerdown', function (e) { e.stopPropagation(); drag = true; b.setPointerCapture(e.pointerId); b.classList.add('on'); loupeAt(i); });
    b.addEventListener('pointermove', function (e) {
      if (!drag || !P.quad) return;
      var s = scale();
      var q = P.quad.map(function (p) { return /** @type {[number, number]} */ ([p[0], p[1]]); });
      q[i] = [Math.max(0, Math.min(w, (e.clientX - s.r.left) * s.k)), Math.max(0, Math.min(h, (e.clientY - s.r.top) * s.kh))];
      setQuad(q, false); draw(); loupeAt(i);
    });
    var end = function () { if (!drag) return; drag = false; b.classList.remove('on'); loupe.hidden = true; changed('Угол передвинут. Сетка 8×8 должна совпадать с клетками.'); };
    b.addEventListener('pointerup', end); b.addEventListener('pointercancel', end);
    // keyboard: arrows move the focused corner by 1 px (Shift: 10 px)
    b.addEventListener('keydown', function (e) {
      var st = e.shiftKey ? 10 : 1, d = { ArrowLeft: [-st, 0], ArrowRight: [st, 0], ArrowUp: [0, -st], ArrowDown: [0, st] }[e.key];
      if (!d || !P.quad) return;
      e.preventDefault();
      var q = P.quad.map(function (p) { return /** @type {[number, number]} */ ([p[0], p[1]]); });
      q[i] = [Math.max(0, Math.min(w, q[i][0] + d[0])), Math.max(0, Math.min(h, q[i][1] + d[1]))];
      setQuad(q, false); changed('Угол передвинут. Сетка 8×8 должна совпадать с клетками.');
    });
  });
  /** Magnifier: the picture around the corner, 3x, in the opposite top corner of the picture. @param {number} i */
  function loupeAt(i) {
    if (!P.quad) return;
    var s = scale(), p = P.quad[i], ctx = loupe.getContext('2d');
    var src = LOUPE / ZOOM * s.k; // canvas pixels shown
    loupe.hidden = false;
    loupe.style.left = p[0] < w / 2 ? 'auto' : '6px'; loupe.style.right = p[0] < w / 2 ? '6px' : 'auto';
    ctx.imageSmoothingEnabled = false;
    ctx.fillStyle = '#000'; ctx.fillRect(0, 0, loupe.width, loupe.height);
    ctx.drawImage(cv, p[0] - src / 2, p[1] - src / 2, src, src, 0, 0, loupe.width, loupe.height);
    // the grid lines near the corner, then a cross at the corner
    var H = homography(/** @type {any} */ (P.quad)), f = loupe.width / src;
    var tx = function (/** @type {number[]} */ q) { return [(q[0] - p[0]) * f + loupe.width / 2, (q[1] - p[1]) * f + loupe.height / 2]; };
    ctx.strokeStyle = 'rgba(0, 170, 255, .9)'; ctx.lineWidth = 2; ctx.beginPath();
    for (var k = 0; k <= 8; k++) {
      var a = tx(mapPt(H, k / 8, 0)), b = tx(mapPt(H, k / 8, 1)), c = tx(mapPt(H, 0, k / 8)), e = tx(mapPt(H, 1, k / 8));
      ctx.moveTo(a[0], a[1]); ctx.lineTo(b[0], b[1]); ctx.moveTo(c[0], c[1]); ctx.lineTo(e[0], e[1]);
    }
    ctx.stroke();
    ctx.strokeStyle = '#ff3b30'; ctx.lineWidth = 2; ctx.beginPath();
    ctx.moveTo(loupe.width / 2 - 14, loupe.height / 2); ctx.lineTo(loupe.width / 2 + 14, loupe.height / 2);
    ctx.moveTo(loupe.width / 2, loupe.height / 2 - 14); ctx.lineTo(loupe.width / 2, loupe.height / 2 + 14);
    ctx.stroke();
  }

  // ---- automatic search ----
  /** @returns {boolean} found */
  function autoFind() {
    var id = cv.getContext('2d', { willReadFrequently: true }).getImageData(0, 0, w, h);
    var f = findPhotoBoard(id);
    if (!f) return false;
    setQuad(f.quad, false);
    changed('Доска найдена. Проверьте: линии сетки должны лечь на границы клеток. Если нет, перетащите углы.');
    return true;
  }
  /** The whole (square) picture as the board: a screenshot of just the board. */
  function selectAll() {
    var s = Math.min(w, h);
    setQuad([[0, 0], [s, 0], [s, s], [0, s]], true);
    changed('Похоже, на картинке только доска — она выбрана целиком. Если это не так, обведите доску заново.');
  }
  draw();
  return { state: P, autoFind: autoFind, selectAll: selectAll };
}
