// A drawn "phone photo of a screen" for the tests (no real photos): a dark page, a red-orange
// board with a wide frame and coordinates, turned and skewed, a glare, and a row of small boards
// cut by the bottom edge. Used by tests/photo-board.test.js and e2e/diagram-photo.spec.js.
import { Resvg } from '@resvg/resvg-js';
import { PIECES } from '../src/board/pieces.js';

export const FEN = '3r2k1/1p3pp1/pNp2nrp/2N2b2/3Pp2q/4P2P/PPQ2PPK/5RR1';

function cellsOf(fen) {
  const cells = {};
  fen.split('/').forEach((row, r) => { let f = 0; for (const ch of row) { if (/\d/.test(ch)) f += +ch; else { cells['abcdefgh'[f] + (8 - r)] = (ch === ch.toUpperCase() ? 'w' : 'b') + ch.toUpperCase(); f++; } } });
  return cells;
}
function boardSvg(fen, sq, frame) {
  const cells = cellsOf(fen), parts = [];
  if (frame) {
    parts.push(`<rect x="${-frame}" y="${-frame}" width="${8 * sq + 2 * frame}" height="${8 * sq + 2 * frame}" fill="#7a1a1f"/>`);
    for (let i = 0; i < 8; i++) {
      parts.push(`<text x="${-frame / 2}" y="${(i + 0.6) * sq}" font-family="sans-serif" font-size="${frame * 0.5}" fill="#eee" text-anchor="middle">${8 - i}</text>`);
      parts.push(`<text x="${(i + 0.5) * sq}" y="${8 * sq + frame * 0.7}" font-family="sans-serif" font-size="${frame * 0.5}" fill="#eee" text-anchor="middle">${'ABCDEFGH'[i]}</text>`);
    }
  }
  for (let r = 0; r < 8; r++) for (let c = 0; c < 8; c++) {
    parts.push(`<rect x="${c * sq}" y="${r * sq}" width="${sq}" height="${sq}" fill="${(r + c) % 2 ? '#d6702f' : '#ece2d2'}"/>`);
    const p = cells['abcdefgh'[c] + (8 - r)];
    if (p) parts.push(`<svg x="${c * sq + sq * 0.06}" y="${r * sq + sq * 0.06}" width="${sq * 0.88}" height="${sq * 0.88}" viewBox="0 0 45 45">${PIECES[p]}</svg>`);
  }
  return parts.join('');
}
// the board's field corners after the transform (a8, h8, h1, a1)
export const SQ = 70, X0 = 140, Y0 = 210, ROT = 2.5, SKX = 3;
export function photo() {
  const t = `translate(${X0} ${Y0}) rotate(${ROT}) skewX(${SKX})`;
  const minis = [0, 1, 2].map((i) => `<g transform="translate(${30 + i * 300} 1080) scale(0.5)">${boardSvg('8/8/8/8/8/8/8/8', 60, 20)}</g>`).join('');
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="900" height="1200"><defs><radialGradient id="g"><stop offset="0" stop-color="#fff" stop-opacity=".55"/><stop offset="1" stop-color="#fff" stop-opacity="0"/></radialGradient></defs>` +
    `<rect width="900" height="1200" fill="#141824"/><rect x="40" y="120" width="500" height="40" rx="10" fill="#2a3350"/>` +
    `<g transform="${t}">${boardSvg(FEN, SQ, 34)}</g>${minis}<circle cx="760" cy="200" r="260" fill="url(#g)"/></svg>`;
  const r = new Resvg(svg, { font: { loadSystemFonts: true } }).render();
  return { width: r.width, height: r.height, data: r.pixels, png: r.asPng() };
}
export function expectedQuad() {
  const a = ROT * Math.PI / 180, k = Math.tan(SKX * Math.PI / 180);
  return [[0, 0], [8 * SQ, 0], [8 * SQ, 8 * SQ], [0, 8 * SQ]].map(([x, y]) => {
    const xs = x + k * y; // skewX first (inner transform), then rotate, then translate
    return [X0 + xs * Math.cos(a) - y * Math.sin(a), Y0 + xs * Math.sin(a) + y * Math.cos(a)];
  });
}

/** The photo as a PNG file. */
export function photoPng() {
  const r = photo();
  return r.png;
}
