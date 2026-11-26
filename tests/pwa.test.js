import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import { selectPrecache } from '../scripts/pwa-plugin.mjs';
import { isIOS } from '../src/pwa/pwa.js';
import { boardSVG, pieceSpriteMarkup, pieceIcon } from '../src/board/svg.js';
import { PIECES } from '../src/board/pieces.js';

describe('offline cache list', () => {
  const files = [
    'index.html', 'sw.js', 'manifest.webmanifest', 'assets/index-a.js', 'assets/index-a.js.map',
    'engine/stockfish-19-lite-single.js', 'engine/stockfish-19-lite-single.wasm', 'engine/COPYING-stockfish.txt',
    'assets/literata-latin-400-normal-x.woff2', 'assets/literata-cyrillic-400-italic-x.woff2',
    'assets/literata-latin-400-normal-x.woff', 'assets/literata-greek-400-normal-x.woff2',
    'assets/ibm-plex-sans-latin-ext-400-normal-x.woff2', 'assets/noto-sans-symbols-2-symbols-400-normal-x.woff2',
    'assets/ibm-plex-sans-cyrillic-ext-400-normal-x.woff2',
    'ocr/worker.min.js', 'ocr/tesseract-core-simd-lstm.wasm.js', 'ocr/lang/rus.traineddata.gz',
    'assets/ort.wasm.bundle.min-x.js', 'assets/ort-wasm-simd-threaded-x.wasm', 'assets/squarenet-x.onnx'
  ];
  it('includes shell, engine and text fonts (Kazakh letters too); skips sw.js, maps, licenses, woff, OCR and other scripts', () => {
    expect(selectPrecache(files)).toEqual([
      'assets/ibm-plex-sans-cyrillic-ext-400-normal-x.woff2', 'assets/index-a.js', 'assets/literata-cyrillic-400-italic-x.woff2', 'assets/literata-latin-400-normal-x.woff2',
      'assets/noto-sans-symbols-2-symbols-400-normal-x.woff2',
      'engine/stockfish-19-lite-single.js', 'engine/stockfish-19-lite-single.wasm',
      'index.html', 'manifest.webmanifest'
    ]);
  });
});

describe('web app manifest', () => {
  const m = JSON.parse(fs.readFileSync(new URL('../public/manifest.webmanifest', import.meta.url), 'utf8'));
  it('has the fields browsers need for installation', () => {
    expect(m.name).toBe('Шахматная тетрадь');
    expect(m.display).toBe('standalone');
    expect(m.start_url).toBe('./');
    const sizes = m.icons.map((i) => i.sizes + ':' + i.purpose);
    expect(sizes).toEqual(['192x192:any', '512x512:any', '512x512:maskable']);
    for (const i of m.icons) expect(fs.existsSync(new URL('../public/' + i.src, import.meta.url))).toBe(true);
  });
});

describe('install hint', () => {
  it('detects iPhone, iPad (desktop UA) and not Android', () => {
    expect(isIOS({ userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X)', platform: 'iPhone', maxTouchPoints: 5 })).toBe(true);
    expect(isIOS({ userAgent: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7)', platform: 'MacIntel', maxTouchPoints: 5 })).toBe(true);
    expect(isIOS({ userAgent: 'Mozilla/5.0 (Linux; Android 15)', platform: 'Linux armv8l', maxTouchPoints: 5 })).toBe(false);
  });
});

describe('SVG pieces', () => {
  it('has all 12 cburnett pieces, with no scripts or event handlers', () => {
    expect(Object.keys(PIECES).sort()).toEqual(['bB', 'bK', 'bN', 'bP', 'bQ', 'bR', 'wB', 'wK', 'wN', 'wP', 'wQ', 'wR']);
    const all = Object.values(PIECES).join('');
    expect(all).not.toMatch(/<script|\son\w+=/i);
    expect((pieceSpriteMarkup().match(/<symbol /g) || []).length).toBe(12);
  });
  it('the board references sprite symbols instead of font glyphs', () => {
    const s = boardSVG({ e1: 'wK', e8: 'bK' }, {});
    expect(s).toContain('<use href="#pc-wK" x="406" y="706"');
    expect(s).toContain('<use href="#pc-bK" x="406" y="6"');
    expect(s).not.toMatch(/♚|♔/);
    expect(boardSVG({ e1: 'wK' }, { flipped: true })).toContain('<use href="#pc-wK" x="306" y="6"');
    expect(pieceIcon('wQ')).toContain('#pc-wQ');
  });
});

// internal audit 2026-11-26: files cached on first use (OCR, pdf.js decoders) were kept in one cache
// forever: after an update of pdf.js or OCR the old copies with the same names were still served
describe('service worker: the runtime cache follows the build', async () => {
  const os = await import('node:os');
  const path = await import('node:path');
  const vm = await import('node:vm');
  const { buildServiceWorker } = await import('../scripts/pwa-plugin.mjs');
  const tpl = new URL('../scripts/sw-template.js', import.meta.url);
  function dist(files) {
    const d = fs.mkdtempSync(path.join(os.tmpdir(), 'tetrad-sw-'));
    for (const [f, c] of Object.entries(files)) { fs.mkdirSync(path.dirname(path.join(d, f)), { recursive: true }); fs.writeFileSync(path.join(d, f), c); }
    buildServiceWorker(d, tpl);
    return fs.readFileSync(path.join(d, 'sw.js'), 'utf8');
  }
  const base = { 'index.html': '<!doctype html>', 'assets/index-a1.js': 'app', 'assets/ort-b2.wasm': 'ort', 'ocr/worker.min.js': 'ocr v7', 'pdfjs/wasm/openjpeg.wasm': 'jpx v6' };
  const runtimeName = (sw) => /var RUNTIME = '([^']+)'/.exec(sw)[1];

  it('a new OCR or pdf.js file gets a new runtime cache; a new hashed chunk does not', () => {
    const a = runtimeName(dist(base));
    expect(a).toMatch(/^tetrad-runtime-[0-9a-f]{12}$/);
    expect(runtimeName(dist({ ...base, 'assets/ort-c3.wasm': 'ort 2' }))).toBe(a);
    expect(runtimeName(dist({ ...base, 'ocr/worker.min.js': 'ocr v8' }))).not.toBe(a);
  });

  it('activation drops older runtime caches and files of older builds', async () => {
    const sw = dist(base);
    const store = new Map();
    const cacheOf = (name) => {
      if (!store.has(name)) store.set(name, new Map());
      const m = store.get(name);
      return { keys: async () => [...m.keys()].map((url) => ({ url })), delete: async (r) => m.delete(r.url), put: async (r, v) => m.set(r.url, v) };
    };
    const scope = 'https://example.org/app/';
    const old = cacheOf('tetrad-runtime'); await old.put({ url: scope + 'ocr/worker.min.js' }, 'ocr v6');
    const cur = cacheOf(runtimeName(sw));
    await cur.put({ url: scope + 'ocr/worker.min.js' }, 'ocr v7');
    await cur.put({ url: scope + 'assets/ort-OLD.wasm' }, 'old chunk');
    const handlers = {};
    const self = {
      addEventListener: (t, f) => { handlers[t] = f; }, registration: { scope }, location: { origin: 'https://example.org' },
      clients: { claim: async () => {} }, skipWaiting: () => {}
    };
    const caches = { keys: async () => [...store.keys()], delete: async (k) => store.delete(k), open: async (k) => cacheOf(k) };
    vm.runInNewContext(sw, { self, caches, URL, Request: function (u) { return { url: u }; }, fetch: () => Promise.reject(new Error('offline')) });
    let done;
    handlers.activate({ waitUntil: (p) => { done = p; } });
    await done;
    expect([...store.keys()]).toEqual([runtimeName(sw)]);
    expect([...store.get(runtimeName(sw)).keys()]).toEqual([scope + 'ocr/worker.min.js']);
  });
});
