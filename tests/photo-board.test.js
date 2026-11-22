// Board on a photo (scan/photo-board.js): homography, straightening, the automatic search of the
// largest board (not the small previews below it, not the frame with coordinates), snapping a hand
// frame, and the board read by the network. The "photo" is drawn (e2e/photo-fixture.js), no real
// photos are used.
import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import { FEN, SQ, photo, expectedQuad } from '../e2e/photo-fixture.js';
import { homography, mapPt, fitHomography, warpGray, grayOf, findPhotoBoard, snapQuad, squaresOfWarp } from '../src/scan/photo-board.js';
import { recognizeSquaresCnn, flatSquares, innerRange, squaresFromCnn } from '../src/scan/recognize.js';
import { CNN_CLASSES } from '../src/recognition/cnn.js';
import { setCnnModel, setCnnDisabled } from '../src/recognition/cnn.js';
import { mapToFen } from '../src/board/position.js';

const err = (q, e) => Math.max(...q.map((p, i) => Math.hypot(p[0] - e[i][0], p[1] - e[i][1]))) / SQ;

describe('geometry', () => {
  it('the homography maps the unit square onto the quad and back through a least-squares fit', () => {
    const q = [[10, 20], [410, 35], [395, 430], [5, 400]], H = homography(q);
    [[0, 0], [1, 0], [1, 1], [0, 1]].forEach(([u, v], i) => { const p = mapPt(H, u, v); expect(p[0]).toBeCloseTo(q[i][0], 6); expect(p[1]).toBeCloseTo(q[i][1], 6); });
    const pts = []; for (let i = 0; i <= 4; i++) for (let j = 0; j <= 4; j++) { const p = mapPt(H, i / 4, j / 4); pts.push({ u: i / 4, v: j / 4, x: p[0], y: p[1] }); }
    const H2 = fitHomography(pts), m = mapPt(H2, 0.3, 0.7), m0 = mapPt(H, 0.3, 0.7);
    expect(m[0]).toBeCloseTo(m0[0], 3); expect(m[1]).toBeCloseTo(m0[1], 3);
  });

  it('straightening an axis-aligned square returns its pixels', () => {
    const w = 64, h = 64, data = new Uint8ClampedArray(w * h * 4);
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) { const v = ((x >> 3) + (y >> 3)) % 2 ? 40 : 220, o = (y * w + x) * 4; data[o] = data[o + 1] = data[o + 2] = v; data[o + 3] = 255; }
    const b = warpGray(grayOf({ width: w, height: h, data }), [[0, 0], [64, 0], [64, 64], [0, 64]], 64);
    expect(b[3 * 64 + 3]).toBe(220); expect(b[3 * 64 + 11]).toBe(40);
    expect(squaresOfWarp(warpGray(grayOf({ width: w, height: h, data }), [[0, 0], [64, 0], [64, 64], [0, 64]], 384))).toHaveLength(64);
  });
});

describe('search on a drawn photo', () => {
  const img = photo(), want = expectedQuad();

  it('finds the big board, not the previews, with the field inside the frame', () => {
    const f = findPhotoBoard(img);
    expect(f).not.toBeNull();
    expect(err(f.quad, want)).toBeLessThan(0.12);
  });

  it('snaps a hand frame drawn around the frame and coordinates to the cells', () => {
    const xs = want.map((p) => p[0]), ys = want.map((p) => p[1]);
    const x0 = Math.min(...xs) - 16, y0 = Math.min(...ys) - 16, s = Math.max(Math.max(...xs) - x0, Math.max(...ys) - y0) + 16;
    const hand = [[x0, y0], [x0 + s, y0], [x0 + s, y0 + s], [x0, y0 + s]];
    expect(err(hand, want)).toBeGreaterThan(0.3);
    const r = snapQuad(img, hand);
    expect(r.snapped).toBe(true);
    expect(err(r.quad, want)).toBeLessThan(0.12);
  });

  it('gives up on a picture without a board', () => {
    const w = 300, h = 400, data = new Uint8ClampedArray(w * h * 4);
    for (let i = 0; i < w * h; i++) { const v = 30 + (i % w) / 10; data[4 * i] = data[4 * i + 1] = data[4 * i + 2] = v; data[4 * i + 3] = 255; }
    expect(findPhotoBoard({ width: w, height: h, data })).toBeNull();
  });

  it('the found board straightened and read by the network gives the position', async () => {
    setCnnDisabled(false); setCnnModel(new Uint8Array(fs.readFileSync('src/recognition/model/squarenet.onnx')));
    const f = findPhotoBoard(img);
    const rs = await recognizeSquaresCnn(squaresOfWarp(warpGray(grayOf(img), f.quad, 384)), null, false);
    expect(rs).not.toBeNull();
    const cells = {}; rs.squares.forEach((x) => { if (x.p) cells[x.sq] = x.p; });
    expect(mapToFen(cells, 'w', '-').split(' ')[0]).toBe(FEN);
  });
});


describe('empty squares of a photo', () => {
  // a textured empty square (wood streaks, noise) and a square with a dark round piece
  const textured = (seed) => { const g = new Uint8Array(48 * 48); for (let i = 0; i < g.length; i++) g[i] = 130 + 12 * Math.sin((i % 48) / 2 + seed) + ((i * 7919 + seed) % 9); return g; };
  const piece = () => { const g = new Uint8Array(48 * 48).fill(225); for (let y = 0; y < 48; y++) for (let x = 0; x < 48; x++) if ((x - 24) ** 2 + (y - 26) ** 2 < 14 ** 2) g[y * 48 + x] = 25; return g; };

  it('a square without the contrast of a piece is flat, a piece is not', () => {
    expect(innerRange(textured(1))).toBeLessThan(45);
    expect(innerRange(piece())).toBeGreaterThan(150);
    const squares = [];
    for (let i = 0; i < 64; i++) squares.push({ row: i >> 3, col: i & 7, gray: i < 10 ? piece() : textured(i) });
    const flat = flatSquares(squares);
    expect(flat.slice(0, 10).every((f) => !f)).toBe(true);
    expect(flat.slice(10).every((f) => f)).toBe(true);
  });

  it('a piece read by the network on a flat square is dropped before the chess rules', () => {
    const probs = (label) => { const a = new Float32Array(13).fill(0.01); a[CNN_CLASSES.indexOf(label)] = 0.88; return a; };
    const squares = [], res = [], flat = [];
    for (let i = 0; i < 64; i++) {
      squares.push({ row: i >> 3, col: i & 7, gray: new Uint8Array(48 * 48) });
      const lab = i === 4 ? 'bK' : i === 60 ? 'wK' : i === 20 ? 'wQ' : 'empty';
      res.push({ probs: probs(lab), emb: new Float32Array(96).fill(0.1) });
      flat.push(i === 20);
    }
    const out = squaresFromCnn(squares, res, null, false, flat);
    expect(out[20].p).toBe(null); expect(out[20].flat).toBe('wQ');
    expect(out[4].p).toBe('bK'); expect(out[60].p).toBe('wK');
    expect(squaresFromCnn(squares, res, null, false)[20].p).toBe('wQ');
  });
});
