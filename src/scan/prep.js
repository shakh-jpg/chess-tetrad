// @ts-check
// Page clean-up before text recognition, all on the device (pure functions on gray images):
//  - adaptive binarisation (Sauvola-like: a threshold from the local mean and contrast of tiles,
//    interpolated between tile centres) — uneven scans and grey paper become black on white;
//  - deskew: the angle (within ±3°) at which the rows of text line up best, then a rotation;
//  - denoise: single dark specks without dark neighbours are removed;
//  - columns: a white gutter down the middle of the text splits the page into two columns, read
//    one after the other (two-column books, and score tables in old books).

/** @typedef {{ width: number, height: number, gray: Uint8ClampedArray }} Gray */

/**
 * Black-and-white page. tile: size of the local windows (px), k: how much contrast lowers the
 * threshold. @param {Gray} img @param {number} [tile] @param {number} [k] @returns {Gray}
 */
export function binarize(img, tile, k) {
  tile = tile || 48; k = k === undefined ? 0.2 : k;
  var w = img.width, h = img.height, g = img.gray;
  var tx = Math.max(1, Math.ceil(w / tile)), ty = Math.max(1, Math.ceil(h / tile));
  var mean = new Float32Array(tx * ty), sd = new Float32Array(tx * ty);
  for (var j = 0; j < ty; j++) for (var i = 0; i < tx; i++) {
    var s = 0, s2 = 0, n = 0;
    var y1 = Math.min(h, (j + 1) * tile), x1 = Math.min(w, (i + 1) * tile);
    for (var y = j * tile; y < y1; y += 2) for (var x = i * tile; x < x1; x += 2) { var v = g[y * w + x]; s += v; s2 += v * v; n++; }
    var m = n ? s / n : 255;
    mean[j * tx + i] = m; sd[j * tx + i] = n ? Math.sqrt(Math.max(0, s2 / n - m * m)) : 0;
  }
  // a tile with no ink (almost flat) uses the page's paper level: no specks from paper texture
  var out = new Uint8ClampedArray(w * h);
  for (y = 0; y < h; y++) {
    var fy = Math.min(ty - 1, Math.max(0, (y - tile / 2) / tile)), j0 = Math.floor(fy), j1 = Math.min(ty - 1, j0 + 1), wy = fy - j0;
    for (x = 0; x < w; x++) {
      var fx = Math.min(tx - 1, Math.max(0, (x - tile / 2) / tile)), i0 = Math.floor(fx), i1 = Math.min(tx - 1, i0 + 1), wx = fx - i0;
      var a = j0 * tx + i0, b = j0 * tx + i1, c = j1 * tx + i0, d = j1 * tx + i1;
      var mm = (mean[a] * (1 - wx) + mean[b] * wx) * (1 - wy) + (mean[c] * (1 - wx) + mean[d] * wx) * wy;
      var ss = (sd[a] * (1 - wx) + sd[b] * wx) * (1 - wy) + (sd[c] * (1 - wx) + sd[d] * wx) * wy;
      var t = mm * (1 + k * (ss / 128 - 1));
      if (ss < 8) t = mm - 40; // flat: only clearly dark pixels are ink
      out[y * w + x] = g[y * w + x] < t ? 0 : 255;
    }
  }
  return { width: w, height: h, gray: out };
}

/** Removes single dark pixels with at most one dark neighbour. @param {Gray} bin @returns {Gray} */
export function despeckle(bin) {
  var w = bin.width, h = bin.height, g = bin.gray, out = new Uint8ClampedArray(g);
  for (var y = 1; y < h - 1; y++) for (var x = 1; x < w - 1; x++) {
    var i = y * w + x;
    if (g[i]) continue;
    var n = 0;
    for (var dy = -1; dy <= 1; dy++) for (var dx = -1; dx <= 1; dx++) if ((dx || dy) && !g[i + dy * w + dx]) n++;
    if (n <= 1) out[i] = 255;
  }
  return { width: w, height: h, gray: out };
}

/**
 * The skew of the text in degrees (positive: lines go down to the right), from the sharpness of
 * the row profile at each angle. @param {Gray} bin @param {number} [max] @param {number} [step]
 */
export function skewAngle(bin, max, step) {
  max = max || 3; step = step || 0.25;
  var w = bin.width, h = bin.height, g = bin.gray, pts = [];
  for (var y = 0; y < h; y += 2) for (var x = 0; x < w; x += 3) if (!g[y * w + x]) pts.push(x, y);
  if (pts.length < 200) return 0;
  var best = 0, bestS = -1;
  for (var a = -max; a <= max + 1e-9; a += step) {
    var t = Math.tan(a * Math.PI / 180), rows = new Float64Array(h + w), off = Math.ceil(w * Math.abs(t)) + 1;
    for (var i = 0; i < pts.length; i += 2) { var r = Math.round(pts[i + 1] - pts[i] * t) + off; if (r >= 0 && r < rows.length) rows[r]++; }
    var s = 0;
    for (var k = 0; k < rows.length; k++) s += rows[k] * rows[k];
    if (s > bestS * 1.0001) { bestS = s; best = a; }
  }
  return Math.abs(best) < step / 2 ? 0 : best;
}

/** The page turned by -deg around its centre (white outside). @param {Gray} img @param {number} deg @returns {Gray} */
export function rotate(img, deg) {
  if (!deg) return img;
  var w = img.width, h = img.height, g = img.gray, out = new Uint8ClampedArray(w * h).fill(255);
  var a = deg * Math.PI / 180, c = Math.cos(a), s = Math.sin(a), cx = w / 2, cy = h / 2;
  for (var y = 0; y < h; y++) for (var x = 0; x < w; x++) {
    // source pixel of the straightened page
    var dx = x - cx, dy = y - cy, sx = Math.round(cx + dx * c - dy * s), sy = Math.round(cy + dx * s + dy * c);
    if (sx >= 0 && sx < w && sy >= 0 && sy < h) out[y * w + x] = g[sy * w + sx];
  }
  return { width: w, height: h, gray: out };
}

/** Where a point of the page goes after rotate(img, deg). @param {number} x @param {number} y @param {number} w @param {number} h @param {number} deg */
export function rotatePoint(x, y, w, h, deg) {
  if (!deg) return { x: x, y: y };
  var a = -deg * Math.PI / 180, c = Math.cos(a), s = Math.sin(a), dx = x - w / 2, dy = y - h / 2;
  return { x: w / 2 + dx * c - dy * s, y: h / 2 + dx * s + dy * c };
}

/**
 * Text regions in reading order: [{ x0, x1, y0, y1 }]. A page in two columns gives its left
 * column, then its right one; a page that starts across the whole width (a chapter heading, an
 * introduction) and goes on in two columns gives the wide part first, then each block of two
 * columns left then right. One region (the whole page) when there is no gutter.
 * @param {Gray} bin black-and-white page (diagrams blanked)
 * @returns {{ x0: number, x1: number, y0: number, y1: number }[]}
 */
export function columns(bin) {
  var w = bin.width, h = bin.height, g = bin.gray;
  var all = [{ x0: 0, x1: w, y0: 0, y1: h }];
  // rows with ink (the running head and the page number at the very top and bottom left out)
  var top = Math.round(h * 0.05), bottom = Math.round(h * 0.96);
  var rowInk = new Uint8Array(h), textRows = 0;
  for (var y = top; y < bottom; y++) { var n = 0; for (var x = 0; x < w; x += 2) if (!g[y * w + x]) n++; if (n > 2) { rowInk[y] = 1; textRows++; } }
  if (textRows < h * 0.1) return all;
  // lines of text: runs of rows with ink
  /** @type {{ y0: number, y1: number }[]} */ var lines = [];
  for (y = top; y < bottom; y++) {
    if (!rowInk[y]) continue;
    var y0 = y; while (y < bottom && rowInk[y]) y++;
    lines.push({ y0: y0, y1: y });
  }
  // ink per column of pixels, over all lines
  var col = new Float64Array(w);
  lines.forEach(function (l) { for (var yy = l.y0; yy < l.y1; yy += 2) for (var xx = 0; xx < w; xx++) if (!g[yy * w + xx]) col[xx]++; });
  var left = 0, right = w - 1, maxC = 0;
  for (x = 0; x < w; x++) if (col[x] > maxC) maxC = col[x];
  while (left < w && col[left] < maxC * 0.02) left++;
  while (right > 0 && col[right] < maxC * 0.02) right--;
  var span = right - left;
  if (span < w * 0.3) return all;
  // the gutter candidate: the emptiest band (smoothed) in the middle part of the text
  var lo = Math.floor(left + span * 0.3), hi = Math.floor(left + span * 0.7), half = Math.max(3, Math.round(span * 0.008));
  var sm = new Float64Array(w), best = -1;
  for (x = Math.max(0, lo - 40); x <= Math.min(w - 1, hi + 40); x++) { var v = 0; for (var d = -half; d <= half; d++) v += col[x + d] || 0; sm[x] = v / (2 * half + 1); }
  for (x = lo; x <= hi; x++) if (best < 0 || sm[x] < sm[best]) best = x;
  if (best < 0) return all;
  // the whole empty band around it (wide lines leave the same little ink all along it)
  var base = sm[best] * 1.6 + maxC * 0.06, a = best, b = best;
  while (a > lo && col[a - 1] <= base) a--;
  while (b < hi && col[b + 1] <= base) b++;
  if (b - a < Math.max(6, span * 0.012)) return all; // gaps between letters, not a gutter
  best = Math.round((a + b) / 2);
  // each row: across the gutter (ink in it) or not; a short run of rows across (specks, the tail
  // of a letter) does not count, a heading across both columns does
  var gap = Math.max(1, Math.min(Math.round(span * 0.01), Math.floor((b - a) / 2) - 1));
  var across = new Uint8Array(h);
  for (y = top; y < bottom; y++) { var c = 0; for (x = best - gap; x <= best + gap; x++) if (!g[y * w + x]) c++; across[y] = c >= 2 ? 1 : 0; }
  var minRun = Math.max(3, Math.round(h * 0.006));
  for (y = top; y < bottom;) {
    if (!across[y]) { y++; continue; }
    var r0 = y; while (y < bottom && across[y]) y++;
    if (y - r0 < minRun) for (var yy = r0; yy < y; yy++) across[yy] = 0;
  }
  // blocks of rows: across (wide) or not (two columns when both sides have ink)
  /** @type {{ y0: number, y1: number, two: boolean }[]} */ var blocks = [];
  for (y = top; y < bottom;) {
    var st = y, kind = across[y];
    while (y < bottom && across[y] === kind) y++;
    var two = false;
    if (!kind) {
      var L = 0, R = 0, H = 0;
      for (var ry = st; ry < y; ry += 2) {
        if (!rowInk[ry]) continue;
        H += 2;
        for (x = left; x <= right; x += 2) if (!g[ry * w + x]) { if (x < best) L++; else R++; }
      }
      two = L > 0.15 * (L + R) && R > 0.15 * (L + R) && H > h * 0.06;
    }
    blocks.push({ y0: st, y1: y, two: two });
  }
  // merge neighbouring blocks of the same kind (a one-sided short line between wide ones is wide)
  /** @type {{ y0: number, y1: number, two: boolean }[]} */ var merged = [];
  blocks.forEach(function (b) { var m = merged[merged.length - 1]; if (m && m.two === b.two) m.y1 = b.y1; else merged.push({ y0: b.y0, y1: b.y1, two: b.two }); });
  var twoH = merged.reduce(function (a, b) { return a + (b.two ? b.y1 - b.y0 : 0); }, 0);
  if (!twoH || twoH < h * 0.1) return all;
  // regions: the blocks cover the page from top to bottom (the space between them goes to the next)
  var out = [], prevY = 0;
  merged.forEach(function (b, n) {
    var y1 = n + 1 < merged.length ? Math.round((b.y1 + merged[n + 1].y0) / 2) : h;
    if (b.two) { out.push({ x0: 0, x1: best, y0: prevY, y1: y1 }); out.push({ x0: best, x1: w, y0: prevY, y1: y1 }); }
    else out.push({ x0: 0, x1: w, y0: prevY, y1: y1 });
    prevY = y1;
  });
  return out;
}

/** The region of a point (index in the reading order). @param {{ x0: number, x1: number, y0: number, y1: number }[]} regions @param {number} x @param {number} y */
export function regionOf(regions, x, y) {
  for (var i = 0; i < regions.length; i++) { var r = regions[i]; if (x >= r.x0 && x < r.x1 && y >= r.y0 && y < r.y1) return i; }
  // outside every region (the very edge): the nearest by height
  var bi = 0, bd = Infinity;
  regions.forEach(function (r, k) { var d = y < r.y0 ? r.y0 - y : y >= r.y1 ? y - r.y1 : 0; d += x < r.x0 ? r.x0 - x : x >= r.x1 ? x - r.x1 : 0; if (d < bd) { bd = d; bi = k; } });
  return bi;
}

/**
 * The whole clean-up for OCR: binarise, despeckle, straighten. Returns the clean page and the
 * angle it was turned by (to move boxes found on the original page). @param {Gray} img
 */
export function prepare(img) {
  var bin = despeckle(binarize(img, Math.max(24, Math.round(img.width / 36))));
  var deg = skewAngle(bin);
  return { img: deg ? rotate(bin, deg) : bin, deg: deg };
}
