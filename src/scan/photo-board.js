// @ts-check
// A board on a photo of a screen or a page: the 8x8 playing field as a quadrilateral (4 corners,
// slight perspective), found automatically and straightened (homography) into the 48x48 squares
// the recognizer works on. Pure functions on RGBA pixels: no DOM, so they run in tests and Node.
//
// Search: a coarse scan of axis-aligned rectangles for the strongest 8x8 light/dark alternation
// (cell means from an integral image), then a fine search of the 4 corners: the corners of each
// cell (where pieces rarely reach) must alternate light/dark, and the cell borders must be edges.
// The frame with coordinates and miniatures of other boards around do not alternate like that.

/**
 * @typedef {{ width: number, height: number, data: Uint8ClampedArray | Uint8Array }} Rgba
 * @typedef {{ width: number, height: number, gray: Float32Array }} GrayF
 * @typedef {[number, number]} Pt
 * @typedef {[Pt, Pt, Pt, Pt]} Quad corners of the field: a8, h8, h1, a1 as seen on the picture (TL, TR, BR, BL)
 */

/** Luminance (0..255) of an RGBA image, optionally downscaled by an integer box factor. @param {Rgba} img @param {number} [f] */
export function grayOf(img, f) {
  f = Math.max(1, Math.floor(f || 1));
  var w = Math.floor(img.width / f), h = Math.floor(img.height / f), g = new Float32Array(w * h), d = img.data, W = img.width;
  for (var y = 0; y < h; y++) for (var x = 0; x < w; x++) {
    var s = 0;
    for (var yy = 0; yy < f; yy++) for (var xx = 0; xx < f; xx++) {
      var o = ((y * f + yy) * W + x * f + xx) * 4;
      s += 0.299 * d[o] + 0.587 * d[o + 1] + 0.114 * d[o + 2];
    }
    g[y * w + x] = s / (f * f);
  }
  return { width: w, height: h, gray: g };
}

/**
 * Homography that maps the unit square (u, v in 0..1; u to the right, v down) onto the quad.
 * @param {Quad} q @returns {number[]} 8 coefficients a..h: x = (a u + b v + c) / (g u + h v + 1), y = (d u + e v + f) / (...)
 */
export function homography(q) {
  var x0 = q[0][0], y0 = q[0][1], x1 = q[1][0], y1 = q[1][1], x2 = q[2][0], y2 = q[2][1], x3 = q[3][0], y3 = q[3][1];
  var dx1 = x1 - x2, dx2 = x3 - x2, dy1 = y1 - y2, dy2 = y3 - y2;
  var sx = x0 - x1 + x2 - x3, sy = y0 - y1 + y2 - y3, g = 0, h = 0;
  if (Math.abs(sx) > 1e-9 || Math.abs(sy) > 1e-9) {
    var den = dx1 * dy2 - dx2 * dy1;
    g = (sx * dy2 - dx2 * sy) / den; h = (dx1 * sy - sx * dy1) / den;
  }
  return [x1 - x0 + g * x1, x3 - x0 + h * x3, x0, y1 - y0 + g * y1, y3 - y0 + h * y3, y0, g, h];
}
/** @param {number[]} H @param {number} u @param {number} v @returns {Pt} */
export function mapPt(H, u, v) {
  var w = H[6] * u + H[7] * v + 1;
  return [(H[0] * u + H[1] * v + H[2]) / w, (H[3] * u + H[4] * v + H[5]) / w];
}

/** Bilinear sample of a float gray image (clamped at the borders). @param {GrayF} g @param {number} x @param {number} y */
export function sample(g, x, y) {
  var w = g.width, h = g.height;
  if (x < 0) x = 0; if (y < 0) y = 0; if (x > w - 1.001) x = w - 1.001; if (y > h - 1.001) y = h - 1.001;
  var xi = x | 0, yi = y | 0, fx = x - xi, fy = y - yi, k = yi * w + xi, a = g.gray;
  return (a[k] * (1 - fx) + a[k + 1] * fx) * (1 - fy) + (a[k + w] * (1 - fx) + a[k + w + 1] * fx) * fy;
}

/**
 * Straightens the field into a size x size gray picture (0..255, Uint8), supersampled so that the
 * screen's pixel grid (moire) is averaged out.
 * @param {GrayF} g @param {Quad} q @param {number} [size] 384 = 8 squares of 48 px
 */
export function warpGray(g, q, size) {
  size = size || 384;
  var H = homography(q), out = new Uint8Array(size * size);
  var side = Math.max(dist(q[0], q[1]), dist(q[1], q[2]), dist(q[2], q[3]), dist(q[3], q[0]));
  var n = Math.max(1, Math.min(5, Math.ceil(side / size))); // source pixels per output pixel
  for (var y = 0; y < size; y++) for (var x = 0; x < size; x++) {
    var s = 0;
    for (var j = 0; j < n; j++) for (var i = 0; i < n; i++) {
      var p = mapPt(H, (x + (i + 0.5) / n) / size, (y + (j + 0.5) / n) / size);
      s += sample(g, p[0], p[1]);
    }
    var v = s / (n * n);
    out[y * size + x] = v < 0 ? 0 : v > 255 ? 255 : Math.round(v);
  }
  return out;
}
/** @param {Pt} a @param {Pt} b */
function dist(a, b) { return Math.hypot(a[0] - b[0], a[1] - b[1]); }

/** 64 squares (row 0 = top of the picture) of S x S pixels from a straightened 8S x 8S board. @param {Uint8Array} board @param {number} [S] */
export function squaresOfWarp(board, S) {
  S = S || 48;
  var W = S * 8, out = [];
  for (var row = 0; row < 8; row++) for (var col = 0; col < 8; col++) {
    var gray = new Uint8Array(S * S);
    for (var y = 0; y < S; y++) for (var x = 0; x < S; x++) gray[y * S + x] = board[(row * S + y) * W + col * S + x];
    out.push({ row: row, col: col, gray: gray });
  }
  return out;
}

// ---------- automatic search ----------

/** Integral image of a float gray picture. @param {GrayF} g */
function integral(g) {
  var w = g.width, h = g.height, I = new Float64Array((w + 1) * (h + 1));
  for (var y = 0; y < h; y++) { var run = 0; for (var x = 0; x < w; x++) { run += g.gray[y * w + x]; I[(y + 1) * (w + 1) + x + 1] = I[y * (w + 1) + x + 1] + run; } }
  return I;
}

// cell means of an axis-aligned w x h board at (x, y): correlation with the checker pattern
// (light a8: (row+col) even is light). Signed: a board shifted by one cell scores negative.
/** @param {Float64Array} I @param {number} W image width @param {number} x @param {number} y @param {number} w @param {number} h @param {Float64Array} m scratch (64) */
function checkerScore(I, W, x, y, w, h, m) {
  var cw = w / 8, ch = h / 8, s1 = 0, s2 = 0, sp = 0, W1 = W + 1;
  for (var r = 0; r < 8; r++) for (var c = 0; c < 8; c++) {
    // inner 70% of the cell: blur and misalignment at the borders matter less
    var x0 = Math.round(x + (c + 0.15) * cw), x1 = Math.round(x + (c + 0.85) * cw), y0 = Math.round(y + (r + 0.15) * ch), y1 = Math.round(y + (r + 0.85) * ch);
    var v = (I[y1 * W1 + x1] - I[y0 * W1 + x1] - I[y1 * W1 + x0] + I[y0 * W1 + x0]) / Math.max(1, (x1 - x0) * (y1 - y0));
    m[r * 8 + c] = v; s1 += v; s2 += v * v; sp += (r + c) % 2 ? -v : v;
  }
  var mean = s1 / 64, sd = Math.sqrt(Math.max(1e-6, s2 / 64 - mean * mean));
  return { ncc: sp / 64 / sd, contrast: sd };
}

/**
 * Coarse search: the axis-aligned rectangle with the strongest checker pattern. Larger boards win
 * over the small previews of other boards (they are often cut by the edge of the photo, too).
 * @param {GrayF} g small gray picture (about 150 px)
 * @returns {{x:number,y:number,w:number,h:number,ncc:number}|null}
 */
export function coarseBoard(g) {
  var W = g.width, H = g.height, I = integral(g), m = new Float64Array(64), best = null, bestS = -Infinity;
  var minSide = Math.max(24, Math.round(Math.min(W, H) * 0.2)), maxSide = Math.min(W, H);
  var aspects = [0.92, 1, 1.08];
  for (var w = minSide; w <= maxSide; w += 2) for (var a = 0; a < aspects.length; a++) {
    var h = Math.round(w * aspects[a]); if (h > H || h < minSide) continue;
    var step = Math.max(1, Math.round(w / 32));
    for (var y = 0; y + h <= H; y += step) for (var x = 0; x + w <= W; x += step) {
      var sc = checkerScore(I, W, x, y, w, h, m);
      if (sc.contrast < 12) continue;
      // size bonus: of two equally clean patterns the larger one is the board being photographed
      var s = sc.ncc + 0.15 * Math.log(w / maxSide);
      if (s > bestS) { bestS = s; best = { x: x, y: y, w: w, h: h, ncc: sc.ncc }; }
    }
  }
  return best && best.ncc > 0.5 ? best : null;
}

// points of a cell where pieces rarely reach: near its four corners and the middle of its top edge
var RING = [[0.13, 0.13], [0.87, 0.13], [0.13, 0.87], [0.87, 0.87], [0.5, 0.1], [0.1, 0.5], [0.9, 0.5]];

/**
 * Fine score of a quad: alternation of the cell corners (normalized correlation with the checker
 * pattern) plus the contrast across the cell borders relative to the contrast inside the cells.
 * @param {GrayF} g @param {Quad} q
 */
export function quadScore(g, q) {
  var H = homography(q), s1 = 0, s2 = 0, sp = 0, n = 0, r, c, k, p, v;
  var cells = new Float64Array(64);
  for (r = 0; r < 8; r++) for (c = 0; c < 8; c++) {
    var vals = [];
    for (k = 0; k < RING.length; k++) { p = mapPt(H, (c + RING[k][0]) / 8, (r + RING[k][1]) / 8); vals.push(sample(g, p[0], p[1])); }
    vals.sort(function (a, b) { return a - b; });
    v = vals[vals.length >> 1]; // median: a piece reaching one corner does not spoil the cell
    cells[r * 8 + c] = v; s1 += v; s2 += v * v; sp += (r + c) % 2 ? -v : v; n++;
  }
  var mean = s1 / n, sd = Math.sqrt(Math.max(1e-6, s2 / n - mean * mean)), ncc = sp / n / sd;
  // edges: across every inner cell border, at the quarter points of each border segment
  var across = 0, inside = 0, m = 0, d = 0.06;
  for (var i = 1; i < 8; i++) for (var j = 0; j < 8; j++) for (var t = 0.25; t < 1; t += 0.5) {
    var u = i / 8, vv = (j + t) / 8;
    var a1 = mapPt(H, u - d / 8, vv), b1 = mapPt(H, u + d / 8, vv), a2 = mapPt(H, vv, u - d / 8), b2 = mapPt(H, vv, u + d / 8);
    var c1 = mapPt(H, u - 3 * d / 8, vv), c2 = mapPt(H, u - 5 * d / 8, vv);
    across += Math.abs(sample(g, a1[0], a1[1]) - sample(g, b1[0], b1[1])) + Math.abs(sample(g, a2[0], a2[1]) - sample(g, b2[0], b2[1]));
    inside += Math.abs(sample(g, c1[0], c1[1]) - sample(g, c2[0], c2[1]));
    m++;
  }
  var edge = (across / (2 * m) - inside / m) / (2 * sd);
  return { score: ncc + 0.5 * edge, ncc: ncc, edge: edge };
}

/**
 * Moves the corners one by one while the score grows (pattern search with a shrinking step).
 * @param {GrayF} g @param {Quad} q @param {number} step0 first step in pixels
 */
export function refineQuad(g, q, step0) {
  /** @type {number[]} */ var p = [].concat.apply([], /** @type {any} */ (q));
  var toQ = function (/** @type {number[]} */ a) { return /** @type {Quad} */ ([[a[0], a[1]], [a[2], a[3]], [a[4], a[5]], [a[6], a[7]]]); };
  var best = quadScore(g, toQ(p)).score;
  for (var step = step0; step >= 0.25; step /= 2) {
    var moved = true, guard = 0;
    while (moved && guard++ < 30) {
      moved = false;
      for (var k = 0; k < 8; k++) for (var sgn = -1; sgn <= 1; sgn += 2) {
        var t = p.slice(); t[k] += sgn * step;
        var s = quadScore(g, toQ(t)).score;
        if (s > best + 1e-6) { best = s; p = t; moved = true; }
      }
      // whole-board moves: a shift and a scale (single corners alone get stuck on the frame)
      var cx = (p[0] + p[2] + p[4] + p[6]) / 4, cy = (p[1] + p[3] + p[5] + p[7]) / 4, side = Math.abs(p[2] - p[0]) || 1;
      var moves = [[step, 0, 1], [-step, 0, 1], [0, step, 1], [0, -step, 1], [0, 0, 1 + step / side], [0, 0, 1 - step / side]];
      for (var mv = 0; mv < moves.length; mv++) {
        var u = p.slice();
        for (var e = 0; e < 4; e++) { u[2 * e] = cx + (p[2 * e] - cx) * moves[mv][2] + moves[mv][0]; u[2 * e + 1] = cy + (p[2 * e + 1] - cy) * moves[mv][2] + moves[mv][1]; }
        var su = quadScore(g, toQ(u)).score;
        if (su > best + 1e-6) { best = su; p = u; moved = true; }
      }
    }
  }
  return { quad: toQ(p), score: best };
}

/**
 * Least-squares homography from point pairs (u, v in the unit square -> x, y in pixels).
 * @param {{u:number,v:number,x:number,y:number,w?:number}[]} pts @returns {number[]|null}
 */
export function fitHomography(pts) {
  var A = [], i, j, k;
  for (i = 0; i < 8; i++) { A.push(new Float64Array(9)); }
  var sc = 0; pts.forEach(function (p) { sc = Math.max(sc, Math.abs(p.x), Math.abs(p.y)); }); sc = sc || 1;
  pts.forEach(function (p) {
    var x = p.x / sc, y = p.y / sc, w = p.w === undefined ? 1 : p.w;
    var r1 = [p.u, p.v, 1, 0, 0, 0, -p.u * x, -p.v * x, x], r2 = [0, 0, 0, p.u, p.v, 1, -p.u * y, -p.v * y, y];
    for (i = 0; i < 8; i++) for (j = 0; j < 9; j++) A[i][j] += w * (r1[i] * r1[j] + r2[i] * r2[j]);
  });
  for (i = 0; i < 8; i++) { // Gauss-Jordan with partial pivoting
    var piv = i; for (k = i + 1; k < 8; k++) if (Math.abs(A[k][i]) > Math.abs(A[piv][i])) piv = k;
    if (Math.abs(A[piv][i]) < 1e-12) return null;
    var tmp = A[i]; A[i] = A[piv]; A[piv] = tmp;
    for (k = 0; k < 8; k++) if (k !== i) { var f = A[k][i] / A[i][i]; for (j = i; j < 9; j++) A[k][j] -= f * A[i][j]; }
  }
  var h = []; for (i = 0; i < 8; i++) h.push(A[i][8] / A[i][i]);
  return [h[0] * sc, h[1] * sc, h[2] * sc, h[3] * sc, h[4] * sc, h[5] * sc, h[6], h[7]];
}

/**
 * Fits the grid to the cell borders. On a checkerboard the brightness across an inner border flips
 * its sign from one cell to the next; only the true borders give that alternating pattern (the
 * frame, coordinates and pieces do not). The same sign comes back only two cells away, so each
 * border segment can be searched within +-0.8 of a cell around the current estimate. A homography
 * is fitted to all found points (worst 20% dropped); repeated until the corners stop moving.
 * @param {GrayF} g @param {Quad} q @param {number} [iters] at most
 * @returns {Quad}
 */
export function fitGrid(g, q, iters) {
  iters = iters || 8;
  for (var it = 0; it < iters; it++) {
    var H = homography(q), pts = [];
    var range = [0.8, 0.6, 0.45][it] || 0.3, d = 0.05;
    for (var dir = 0; dir < 2; dir++) for (var i = 1; i < 8; i++) for (var c = 0; c < 8; c++) {
      // dir 0: horizontal line v = i/8, segment over column c; dir 1: vertical line u = i/8, row c
      var sgn = (i + c) % 2 ? -1 : 1, best = -Infinity, bestO = 0, second = -Infinity;
      for (var o = -range; o <= range + 1e-9; o += 0.025) {
        var sum = 0;
        for (var t = 0.2; t < 0.85; t += 0.15) {
          var along = (c + t) / 8, at = (i + o) / 8, a, b;
          if (dir === 0) { a = mapPt(H, along, at - d / 8); b = mapPt(H, along, at + d / 8); }
          else { a = mapPt(H, at - d / 8, along); b = mapPt(H, at + d / 8, along); }
          sum += sample(g, b[0], b[1]) - sample(g, a[0], a[1]);
        }
        sum *= sgn;
        if (sum > best) { second = best; best = sum; bestO = o; } else if (sum > second) second = sum;
      }
      if (best <= 0) continue;
      var u = dir === 0 ? (c + 0.5) / 8 : (i + bestO) / 8, v = dir === 0 ? (i + bestO) / 8 : (c + 0.5) / 8;
      var p = mapPt(H, u, v);
      pts.push({ u: dir === 0 ? (c + 0.5) / 8 : i / 8, v: dir === 0 ? i / 8 : (c + 0.5) / 8, x: p[0], y: p[1], w: best });
    }
    if (pts.length < 30) return q;
    var Hn = fitHomography(pts);
    if (!Hn) return q;
    // drop the worst 20% (a piece over the border) and fit again
    var res = pts.map(function (p) { var m = mapPt(/** @type {number[]} */ (Hn), p.u, p.v); return Math.hypot(m[0] - p.x, m[1] - p.y); });
    var lim = res.slice().sort(function (a, b) { return a - b; })[Math.floor(res.length * 0.8)];
    var keep = pts.filter(function (_, k) { return res[k] <= lim; });
    var H2 = fitHomography(keep) || Hn;
    var nq = /** @type {Quad} */ ([mapPt(H2, 0, 0), mapPt(H2, 1, 0), mapPt(H2, 1, 1), mapPt(H2, 0, 1)]);
    var cell = Math.max(dist(q[0], q[1]), dist(q[0], q[3])) / 8;
    var moved = Math.max(dist(nq[0], q[0]), dist(nq[1], q[1]), dist(nq[2], q[2]), dist(nq[3], q[3]));
    q = nq;
    if (it >= 2 && moved < 0.01 * cell) break;
  }
  return q;
}

/**
 * Local contrast normalization: (v - local mean) / local deviation, scaled to about 0..255. A glare
 * or a shadow over part of the board then does not outweigh the rest.
 * @param {GrayF} g @param {number} r box radius in pixels
 * @returns {GrayF}
 */
export function localContrast(g, r) {
  var w = g.width, h = g.height, W1 = w + 1, I = integral(g), sq = new Float32Array(w * h), k;
  for (k = 0; k < w * h; k++) sq[k] = g.gray[k] * g.gray[k];
  var I2 = integral({ width: w, height: h, gray: sq }), out = new Float32Array(w * h);
  for (var y = 0; y < h; y++) {
    var y0 = Math.max(0, y - r), y1 = Math.min(h, y + r + 1);
    for (var x = 0; x < w; x++) {
      var x0 = Math.max(0, x - r), x1 = Math.min(w, x + r + 1), n = (x1 - x0) * (y1 - y0);
      var s = I[y1 * W1 + x1] - I[y0 * W1 + x1] - I[y1 * W1 + x0] + I[y0 * W1 + x0];
      var s2 = I2[y1 * W1 + x1] - I2[y0 * W1 + x1] - I2[y1 * W1 + x0] + I2[y0 * W1 + x0];
      var m = s / n, sd = Math.sqrt(Math.max(0, s2 / n - m * m));
      out[y * w + x] = 128 + 48 * (g.gray[y * w + x] - m) / (sd + 8);
    }
  }
  return { width: w, height: h, gray: out };
}

/**
 * Snaps a hand-drawn quad (a rectangle around the board, perhaps with its frame) to the cell
 * borders (corners may move by up to 1.5 squares). Returns the hand quad unchanged when no
 * checkerboard is found near it.
 * @param {Rgba} img @param {Quad} q corners in pixels of img
 * @returns {{quad: Quad, snapped: boolean, ncc: number}}
 */
export function snapQuad(img, q) {
  var f2 = Math.max(1, Math.round(Math.max(img.width, img.height) / 800)), mid = grayOf(img, f2);
  /** @type {Quad} */ var qs = /** @type {Quad} */ (q.map(function (p) { return [p[0] / f2, p[1] / f2]; }));
  var side = Math.max(dist(qs[0], qs[1]), dist(qs[1], qs[2]));
  var norm = localContrast(mid, Math.max(2, Math.round(side / 8)));
  var before = quadScore(norm, qs);
  /** @type {{quad: Quad, score: number, ncc: number}|null} */ var best = null;
  // hand frames are usually drawn a little outside the field (around the frame and coordinates):
  // the drawn frame and the same frame shrunk by 5% and 10% are tried, the best fit wins
  var ks = [1, 0.95, 0.9];
  for (var j = 0; j < ks.length; j++) {
    var k = ks[j], cx = (qs[0][0] + qs[1][0] + qs[2][0] + qs[3][0]) / 4, cy = (qs[0][1] + qs[1][1] + qs[2][1] + qs[3][1]) / 4;
    var seed = /** @type {Quad} */ (qs.map(function (p) { return [cx + (p[0] - cx) * k, cy + (p[1] - cy) * k]; }));
    var r = refineQuad(norm, seed, Math.max(2, side / 32));
    var fq = fitGrid(mid, r.quad), after = quadScore(norm, fq);
    var moved = Math.max.apply(null, fq.map(function (p, i) { return dist(p, qs[i]); }));
    if (after.ncc < 0.6 || after.score < before.score || moved > side / 8 * 1.5) continue;
    if (!best || after.score > best.score) best = { quad: fq, score: after.score, ncc: after.ncc };
  }
  if (!best) return { quad: q, snapped: false, ncc: before.ncc };
  return { quad: /** @type {Quad} */ (best.quad.map(function (p) { return [p[0] * f2, p[1] * f2]; })), snapped: true, ncc: best.ncc };
}

/**
 * Finds the field of the largest board on a photo or screenshot.
 * @param {Rgba} img @returns {{quad: Quad, score: number, ncc: number}|null} corners in pixels of img
 */
export function findPhotoBoard(img) {
  var f1 = Math.max(1, Math.round(Math.max(img.width, img.height) / 170));
  var small = grayOf(img, f1), cb = coarseBoard(small);
  if (!cb) return null;
  // refine on a picture of ~800 px: enough for sub-cell precision, fast on a phone
  var f2 = Math.max(1, Math.round(Math.max(img.width, img.height) / 800)), mid = grayOf(img, f2), k = f1 / f2;
  /** @type {Quad} */ var q = [[cb.x * k, cb.y * k], [(cb.x + cb.w) * k, cb.y * k], [(cb.x + cb.w) * k, (cb.y + cb.h) * k], [cb.x * k, (cb.y + cb.h) * k]];
  // glare and uneven light: compare every pixel with its surroundings (about a cell around)
  var norm = localContrast(mid, Math.max(2, Math.round(cb.w * k / 8)));
  var r = refineQuad(norm, q, Math.max(2, cb.w * k / 32));
  var fq = fitGrid(mid, r.quad);
  var sc = quadScore(norm, fq);
  if (sc.ncc < 0.6) return null;
  return { quad: /** @type {Quad} */ (fq.map(function (pt) { return [pt[0] * f2, pt[1] * f2]; })), score: sc.score, ncc: sc.ncc };
}
