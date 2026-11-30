/* global process */
// Renders the assets of the synthetic data generator (ml/synth.py) into ml/data/ (not committed):
//  - pieces-png/<set>/<wK..bP>.png   256x256 RGBA, from the Lichess SVG sets (ml/tools/fetch_pieces.py)
//    and from the chess glyphs of Noto Sans Symbols 2 (OFL, already a dependency of the app);
//  - glyphs/<font>/<char>.png        alpha masks of board coordinates a-h, 1-8 (IBM Plex Sans, Literata).
// Run from the app folder:  node ml/tools/render_assets.mjs
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { Resvg } from '@resvg/resvg-js';
import { createCanvas, GlobalFonts } from '@napi-rs/canvas';

const ml = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const app = path.resolve(ml, '..');
const svgDir = path.join(ml, 'data', 'pieces-svg');
const pngDir = path.join(ml, 'data', 'pieces-png');
const glyphDir = path.join(ml, 'data', 'glyphs');
const SIZE = 256;
const PIECES = ['wK', 'wQ', 'wR', 'wB', 'wN', 'wP', 'bK', 'bQ', 'bR', 'bB', 'bN', 'bP'];

let sets = 0;
for (const set of fs.existsSync(svgDir) ? fs.readdirSync(svgDir) : []) {
  const files = PIECES.map((p) => path.join(svgDir, set, p + '.svg'));
  if (!files.every((f) => fs.existsSync(f))) { console.warn('skip incomplete set', set); continue; }
  fs.mkdirSync(path.join(pngDir, set), { recursive: true });
  PIECES.forEach((p, i) => {
    const svg = fs.readFileSync(files[i], 'utf8');
    const png = new Resvg(svg, { fitTo: { mode: 'width', value: SIZE }, background: 'rgba(0,0,0,0)' }).render().asPng();
    fs.writeFileSync(path.join(pngDir, set, p + '.png'), png);
  });
  sets++;
}

// Unicode chess glyphs (Noto Sans Symbols 2, the font of the app): a white piece is the filled
// glyph in white under the outline glyph; a black piece is the filled glyph.
const fontFiles = path.join(app, 'node_modules', '@fontsource');
function font(dir, re, family) {
  const d = path.join(fontFiles, dir, 'files');
  const f = fs.readdirSync(d).find((x) => re.test(x));
  GlobalFonts.registerFromPath(path.join(d, f), family);
}
font('noto-sans-symbols-2', /symbols-2-symbols-400-normal\.woff2$/, 'NotoChess');
font('ibm-plex-sans', /cyrillic-700-normal\.woff2$|latin-700-normal\.woff2$/, 'PlexBold');
font('ibm-plex-sans', /latin-400-normal\.woff2$/, 'Plex');
font('literata', /latin-400-normal\.woff2$/, 'Literata');

const OUT = { K: '♔', Q: '♕', R: '♖', B: '♗', N: '♘', P: '♙' }, FILLED = { K: '♚', Q: '♛', R: '♜', B: '♝', N: '♞', P: '♟' };
function unicodeSet(name, family, scale) {
  fs.mkdirSync(path.join(pngDir, name), { recursive: true });
  for (const p of PIECES) {
    const cv = createCanvas(SIZE, SIZE), ctx = cv.getContext('2d');
    ctx.textAlign = 'center'; ctx.textBaseline = 'middle'; ctx.font = Math.round(SIZE * scale) + 'px ' + family;
    const t = p[1], y = SIZE * 0.54;
    if (p[0] === 'w') {
      ctx.fillStyle = '#fff'; ctx.fillText(FILLED[t] + '︎', SIZE / 2, y);
      ctx.fillStyle = '#000'; ctx.fillText(OUT[t] + '︎', SIZE / 2, y);
    } else { ctx.fillStyle = '#000'; ctx.fillText(FILLED[t] + '︎', SIZE / 2, y); }
    fs.writeFileSync(path.join(pngDir, name, p + '.png'), cv.toBuffer('image/png'));
  }
  sets++;
}
unicodeSet('noto', 'NotoChess', 0.86);

// Optional (opt-in, 01.12): the chess glyphs of DejaVu Sans (Bitstream Vera licence + public domain
// changes; the font ships with matplotlib). Another drawing of the pieces for books. (The Bold face
// has the same chess glyphs, so it is not rendered.)
//   node ml/tools/render_assets.mjs --dejavu <folder with DejaVuSans.ttf>
const dj = process.argv.indexOf('--dejavu');
if (dj > 0) {
  const dir = process.argv[dj + 1];
  GlobalFonts.registerFromPath(path.join(dir, 'DejaVuSans.ttf'), 'DejaVuChess');
  unicodeSet('dejavu', 'DejaVuChess', 0.82);
}

// coordinates: white glyph on transparent background, cropped to a 64x64 box
let glyphs = 0;
for (const fam of ['PlexBold', 'Plex', 'Literata']) {
  fs.mkdirSync(path.join(glyphDir, fam), { recursive: true });
  for (const ch of 'abcdefgh12345678') {
    const cv = createCanvas(64, 64), ctx = cv.getContext('2d');
    ctx.fillStyle = '#fff'; ctx.textAlign = 'center'; ctx.textBaseline = 'middle'; ctx.font = '52px ' + fam;
    ctx.fillText(ch, 32, 34);
    fs.writeFileSync(path.join(glyphDir, fam, ch + '.png'), cv.toBuffer('image/png'));
    glyphs++;
  }
}
console.log('piece sets rendered:', sets, '| coordinate glyphs:', glyphs);
