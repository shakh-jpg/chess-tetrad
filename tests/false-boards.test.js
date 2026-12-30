// Frames that are no chessboards (28.12): the straight edges of a printed photograph or drawing made
// "diagrams" out of it. Everything here is drawn in the test; no book pages are used.
import { describe, it, expect, vi, beforeAll, afterAll } from 'vitest';
import { boardSigns, findBoards } from '../src/scan/boards.js';
import { frameKind } from '../src/scan/recognize.js';
import { isConfident } from '../src/scan/review.js';
import { setCnnDisabled } from '../src/recognition/cnn.js';

vi.mock('../src/scan/ocr.js', () => ({
  ocrPage: async () => ({ words: [], text: '', moves: '', marked: '', layer: false }), ocrPageLinks: async () => ({ marked: '' })
}));

const S = 48, W = S * 8;
/** the 64 squares of a field drawn by f(x, y) -> 0..255 */
function cut(f) {
  const out = [];
  for (let row = 0; row < 8; row++) for (let col = 0; col < 8; col++) {
    const gray = new Uint8Array(S * S);
    for (let y = 0; y < S; y++) for (let x = 0; x < S; x++) gray[y * S + x] = f(col * S + x, row * S + y);
    out.push({ row, col, gray });
  }
  return out;
}
const isDark = (x, y) => ((x / S | 0) + (y / S | 0)) % 2 === 1;
// a "piece": a black disc on the clean ground books often print under it
const piece = (x, y, ground) => { const dx = x % S - 24, dy = y % S - 24, d = Math.hypot(dx, dy); return d < 13 ? 0 : d < 21 ? 255 : ground; };
let seed = 7; const rnd = () => (seed = seed * 48271 % 2147483647) / 2147483647;

const boards = {
  'hatched dark squares': (x, y) => isDark(x, y) && (x + y) % 6 < 2 ? 0 : 255,
  'grey dark squares': (x, y) => isDark(x, y) ? 190 : 255,
  'solid black squares on a grey page': (x, y) => isDark(x, y) ? 20 : 200,
  'a scan darker to one side': (x, y) => Math.round((isDark(x, y) ? 150 : 235) * (1 - 0.45 * x / W)),
  'faint hatching on grey paper': (x, y) => isDark(x, y) && (x + y) % 6 < 2 ? 140 : 165,
  'a dark corner at a8': (x, y) => isDark(x, y) ? 255 : 190,
  'the caption and the edge got into the frame': (x, y) => { const Y = (y - 44) * W / (W - 44); return y < 14 ? (x * 7 % 13 < 6 ? 0 : 255) : y < 44 ? 255 : isDark(x, Y) ? 170 : 255; },
  'pieces on 32 squares': (x, y) => { const r = y / S | 0, g = isDark(x, y) ? 180 : 255; return r < 2 || r > 5 ? piece(x, y, g) : g; },
  'every dark square under a piece on clean ground': (x, y) => { const g = isDark(x, y) ? ((x + y) % 5 < 2 ? 0 : 255) : 255; return isDark(x, y) ? piece(x, y, g) : g; }
};
// a head and shoulders before a dark wall, printed in dots
const portrait = (x, y) => {
  const head = Math.hypot((x - 200) / 70, (y - 140) / 95) < 1, coat = y > 230 + Math.abs(x - 200) * 0.35;
  const v = head ? 215 - (x - 150) * 0.5 : coat ? 70 : 35;
  return rnd() * 255 < v ? 255 : 0;
};
const pictures = {
  'a portrait printed in dots': portrait,
  'a dark wall': () => 0,
  'an even grey background': (x, y) => (x + y) % 2 ? 255 : 90,
  'a landscape in grey tones': (x, y) => Math.round(120 + 70 * Math.sin(x / 61) * Math.cos(y / 47) + 40 * y / W),
  'lines of text in a frame': (x, y) => y % 26 < 9 && (x * 7 + (y / 26 | 0) * 31) % 17 < 9 ? 0 : 255
};
const nothing = { valid: false, lowCount: 40, pieces: 6 }, position = { valid: true, lowCount: 1, pieces: 12 };

describe('signs of an 8x8 field', () => {
  Object.keys(boards).forEach((name) => it('board: ' + name, () => {
    const s = boardSigns(cut(boards[name]));
    expect(frameKind(s, position)).toBe('board');
    expect(frameKind(s, nothing)).not.toBe('picture'); // badly read is still a diagram
  }));
  it('board without a tint: the lines between the squares show it', () => {
    const s = boardSigns(cut((x, y) => x % S < 2 || y % S < 2 ? 0 : 255));
    expect(s.tint).toBe(0); expect(s.lines).toBe(14);
    expect(frameKind(s, nothing)).toBe('board');
  });
  Object.keys(pictures).forEach((name) => it('picture: ' + name, () => {
    const s = boardSigns(cut(pictures[name]));
    expect(Math.abs(s.tint)).toBeLessThan(0.25);
    expect(frameKind(s, nothing)).toBe('picture');
  }));
});

describe('what happens to the frame', () => {
  it('a position reads well on a field without signs: kept, the coach decides', () => {
    expect(frameKind({ tint: 0, lines: 0, clean: 0 }, position)).toBe('doubt');
  });
  it('a faded board (no tint left, clean paper with pieces) stays even when it reads badly', () => {
    const s = boardSigns(cut((x, y) => (x / S | 0) % 3 === 1 && y / S < 5 ? piece(x, y, 255) : 255));
    expect(s.tint).toBeLessThan(0.3); expect(s.clean).toBeGreaterThan(40);
    expect(frameKind(s, { valid: false, lowCount: 40, pieces: 9 })).toBe('doubt');
    expect(frameKind(s, { valid: false, lowCount: 0, pieces: 0 })).toBe('picture'); // an empty frame
  });
  it('a weak field: a board when it reads, else the coach decides', () => {
    expect(frameKind({ tint: 0.45, lines: 0, clean: 10 }, position)).toBe('board');
    expect(frameKind({ tint: 0.45, lines: 0, clean: 10 }, nothing)).toBe('doubt');
  });
  it('a diagram without kings is a diagram', () => {
    expect(frameKind(boardSigns(cut(boards['grey dark squares'])), { valid: false, lowCount: 0, pieces: 3 })).toBe('board');
  });
  it('the frames of a photograph are found on a page (they have to be told from boards)', () => {
    const g = { width: 1000, height: 1000, gray: new Uint8ClampedArray(1e6).fill(255) };
    for (let y = 0; y < W; y++) for (let x = 0; x < W; x++) g.gray[(300 + y) * 1000 + 300 + x] = x < 6 || y < 6 || x > W - 7 || y > W - 7 ? 0 : portrait(x, y);
    expect(findBoards(g).length).toBeGreaterThan(0);
  });
});

describe('a page with a photograph above a diagram', () => {
  // the smallest canvas the page needs: pixels copied and scaled without smoothing
  const canvas = () => { const cv = { width: 1, height: 1, d: null, toDataURL: () => 'data:,' };
    cv.getContext = () => ({
      fillRect() {}, putImageData(id) { cv.d = id; }, createImageData: (w, h) => ({ width: w, height: h, data: new Uint8ClampedArray(w * h * 4) }),
      drawImage(src, ...a) { const [sx, sy, sw, sh, , , dw, dh] = a.length > 4 ? a : [0, 0, src.width, src.height, ...a];
        const o = { width: dw, height: dh, data: new Uint8ClampedArray(dw * dh * 4).fill(255) }; if (src.d) for (let y = 0; y < dh; y++) for (let x = 0; x < dw; x++) { const v = src.d.data[((sy + (y * sh / dh | 0)) * src.width + sx + (x * sw / dw | 0)) * 4], k = (y * dw + x) * 4; o.data[k] = o.data[k + 1] = o.data[k + 2] = v; } cv.d = o; },
      getImageData: () => cv.d
    }); return cv; };
  beforeAll(() => { setCnnDisabled(true); vi.stubGlobal('document', { createElement: canvas }); });
  afterAll(() => { setCnnDisabled(false); vi.unstubAllGlobals(); });

  it('only the diagram becomes a result and keeps its place number on the page', async () => {
    const { processScanPage } = await import('../src/scan/process.js');
    const g = { width: 1000, height: 1400, gray: new Uint8ClampedArray(1.4e6).fill(255) };
    const draw = (x0, y0, f) => { for (let y = 0; y < W + 8; y++) for (let x = 0; x < W + 8; x++) g.gray[(y0 + y) * 1000 + x0 + x] = x < 4 || y < 4 || x >= W + 4 || y >= W + 4 ? 0 : f(x - 4, y - 4); };
    draw(300, 100, () => 0); draw(300, 800, boards['grey dark squares']);
    expect(findBoards(g)).toHaveLength(2);
    const out = await processScanPage(g, 4, { name: 'b.pdf' }, { ocr: true, onText: () => {} });
    expect(out.map((r) => [r.id, r.index])).toEqual([['4:1', 1]]);
    expect(out[0].drawing).toBeUndefined(); // a real board has no note
    expect(isConfident(out[0])).toBe(false); // no kings on it: the coach looks at it
  });
});
