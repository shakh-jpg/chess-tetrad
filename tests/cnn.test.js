// The square classifier network (SquareNet, ml/): loading the bundled ONNX model with
// onnxruntime-web in Node, classifying squares drawn in the test (the app's cburnett pieces),
// post-processing (confidence, alternatives, chess rules, book samples, orientation) and the
// fallback to the old classifier. No book pages are used.
import { describe, it, expect, beforeAll } from 'vitest';
import fs from 'node:fs';
import { Resvg } from '@resvg/resvg-js';
import { PIECES } from '../src/board/pieces.js';
import { CNN_CLASSES, cnnClassify, loadCnn, setCnnModel, setCnnDisabled, softmax } from '../src/recognition/cnn.js';
import { squareFromProbs, blendWithSamples, detectFlip, confFromMargin, unit, LOW_MARGIN } from '../src/scan/cnn-post.js';
import { squaresFromCnn, recognizeSquaresCnn } from '../src/scan/recognize.js';
import { altsFrom } from '../src/scan/review.js';

const MODEL = 'src/recognition/model/squarenet.onnx';

// a 48x48 gray square: light or hatched background with a piece of the app's set
function square(piece, dark) {
  const bg = dark ? '<rect width="48" height="48" fill="#fff"/>' + Array.from({ length: 24 }, (_, i) => `<path d="M${i * 4 - 48} 48 L${i * 4} 0" stroke="#000" stroke-width="1.3"/>`).join('') : '<rect width="48" height="48" fill="#fff"/>';
  const halo = dark && piece ? '<circle cx="24" cy="25" r="19" fill="#fff"/>' : '';
  const pc = piece ? `<svg x="4" y="4" width="40" height="40" viewBox="0 0 45 45">${PIECES[piece]}</svg>` : '';
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="48" height="48">${bg}${halo}${pc}</svg>`;
  const img = new Resvg(svg, { font: { loadSystemFonts: false } }).render(), px = img.pixels, g = new Uint8Array(48 * 48);
  for (let i = 0; i < g.length; i++) g[i] = Math.round(0.299 * px[i * 4] + 0.587 * px[i * 4 + 1] + 0.114 * px[i * 4 + 2]);
  return g;
}

describe('SquareNet model', () => {
  beforeAll(() => { setCnnDisabled(false); setCnnModel(new Uint8Array(fs.readFileSync(MODEL))); });

  it('is small enough to ship and loads with onnxruntime-web (WASM)', async () => {
    expect(fs.statSync(MODEL).size).toBeLessThan(2 * 1024 * 1024);
    expect(await loadCnn()).toBe(true);
  });

  it('reads the 12 pieces and empty squares, on light and hatched squares', async () => {
    const pieces = Object.keys(PIECES).sort();
    const grays = [], want = [];
    for (const dark of [false, true]) {
      for (const p of pieces) { grays.push(square(p, dark)); want.push(p); }
      grays.push(square(null, dark)); want.push('empty');
    }
    const out = await cnnClassify(grays);
    expect(out).toHaveLength(grays.length);
    const got = out.map((o) => CNN_CLASSES[o.probs.indexOf(Math.max(...o.probs))]);
    const ok = got.filter((g, i) => g === want[i]).length;
    expect(ok).toBeGreaterThanOrEqual(grays.length - 1); // at most one miss of 26
    out.forEach((o) => {
      expect(o.probs.reduce((a, b) => a + b, 0)).toBeCloseTo(1, 4);
      expect(o.emb.length).toBe(96);
    });
  });
});

describe('post-processing', () => {
  const probsOf = (label, p = 0.9) => { const a = new Float32Array(13).fill((1 - p) / 12); a[CNN_CLASSES.indexOf(label)] = p; return a; };

  it('softmax sums to one and keeps the order', () => {
    const s = softmax([1, 3, 2]);
    expect(s[0] + s[1] + s[2]).toBeCloseTo(1, 6);
    expect(s[1]).toBeGreaterThan(s[2]);
  });

  it('a square: piece, margin, per-type scores, empty squares are sure', () => {
    const x = squareFromProbs('e4', probsOf('wN'));
    expect(x.p).toBe('wN');
    expect(x.margin).toBeCloseTo(0.9 - 0.1 / 12, 4);
    expect(Object.keys(x.scores).sort()).toEqual(['B', 'K', 'N', 'P', 'Q', 'R']);
    expect(squareFromProbs('e4', probsOf('empty')).p).toBe(null);
    expect(squareFromProbs('e4', probsOf('empty')).conf).toBe(1);
  });

  it('confidence on the old scale: unsure (orange) below the margin', () => {
    expect(confFromMargin(LOW_MARGIN - 0.01)).toBeLessThan(0.1);
    expect(confFromMargin(LOW_MARGIN + 0.01)).toBeGreaterThanOrEqual(0.1);
    expect(confFromMargin(1)).toBeCloseTo(1, 6);
  });

  it('chess rules still apply: one king per side, no pawns on the first rank', () => {
    const squares = [], res = [];
    for (let row = 0; row < 8; row++) for (let col = 0; col < 8; col++) {
      squares.push({ row, col, gray: null });
      const sq = 'abcdefgh'[col] + (8 - row);
      let p = probsOf('empty', 0.95);
      if (sq === 'e1') p = probsOf('wK', 0.9);                     // two white kings: e1 is surer
      if (sq === 'd1') { p = probsOf('wK', 0.5); p[CNN_CLASSES.indexOf('wQ')] = 0.45; }
      if (sq === 'e8') p = probsOf('bK');
      if (sq === 'a1') { p = probsOf('wP', 0.5); p[CNN_CLASSES.indexOf('wR')] = 0.4; } // a pawn on rank 1
      res.push({ probs: p, emb: new Float32Array(96).fill(0.1) });
    }
    const out = squaresFromCnn(squares, res, null, false);
    const at = (sq) => out.find((x) => x.sq === sq);
    expect(out.filter((x) => x.p === 'wK').map((x) => x.sq)).toEqual(['e1']);
    expect(at('d1').p).toBe('wQ');
    expect(at('a1').p).toBe('wR');
    expect(at('a1').conf).toBe(0); // changed by a rule: orange
    expect(altsFrom(out).a1[0]).toBe('w');
    // Black at the bottom: the top-left square is h1
    const flipped = squaresFromCnn(squares, res, null, true);
    expect(flipped[0].sq).toBe('h1');
  });

  it('book samples: a close corrected square pulls the answer, a far one does not', () => {
    const emb = unit(Array.from({ length: 96 }, (_, i) => (i % 7) / 7));
    const p = probsOf('wB', 0.7);
    const near = blendWithSamples(p, emb, [{ p: 'wN', e: Array.from(emb) }]);
    expect(CNN_CLASSES[near.indexOf(Math.max(...near))]).toBe('wN');
    const other = unit(Array.from({ length: 96 }, (_, i) => (i % 5 === 0 ? 1 : 0)));
    const far = blendWithSamples(p, emb, [{ p: 'wN', e: Array.from(other) }]);
    expect(Array.from(far)).toEqual(Array.from(p));
    expect(blendWithSamples(p, emb, [])).toBe(p);
  });

  it('orientation from the pawns; unknown without enough pawns', () => {
    const pos = (w, b) => w.map((r) => ({ row: r, p: 'wP' })).concat(b.map((r) => ({ row: r, p: 'bP' })));
    expect(detectFlip(pos([6, 6, 6, 5], [1, 1, 2]))).toBe(false);
    expect(detectFlip(pos([1, 1, 2], [6, 6, 5]))).toBe(true);
    expect(detectFlip(pos([3, 4], [4, 3]))).toBe(null);
    expect(detectFlip(pos([1], [6, 6]))).toBe(null);
  });
});

describe('fallback', () => {
  it('without the network the recognizer says so (callers use the old classifier)', async () => {
    setCnnDisabled(true);
    expect(await loadCnn()).toBe(false);
    expect(await recognizeSquaresCnn([{ row: 0, col: 0, gray: new Uint8Array(48 * 48) }], null, false)).toBe(null);
    setCnnDisabled(false);
  });
  it('a broken model file does not throw, it reports "unavailable"', async () => {
    setCnnModel(new Uint8Array([1, 2, 3, 4]));
    const warn = console.warn; console.warn = () => {};
    try { expect(await loadCnn()).toBe(false); } finally { console.warn = warn; }
    setCnnModel(new Uint8Array(fs.readFileSync(MODEL)));
    expect(await loadCnn()).toBe(true);
  });
});
