// E1-3 (17.12): the page text of a scanned book is always read. Pages processed earlier without
// text are read later («Дочитать текст», or «Продолжить» over them); when the OCR cannot load the
// scan goes on without text. Synthetic data only (typed FENs and moves).
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { createScanJob, newScanState, runPages, textFailReason, pagesShort } from '../src/scan/scan-job.js';

const ocrMock = vi.hoisted(() => ({ page: null }));
vi.mock('../src/scan/ocr.js', () => ({
  ocrPage: (...a) => ocrMock.page(...a),
  ocrPageLinks: async () => ({ marked: '' }),
  ocrClose: async () => {}
}));
const { processScanPage, readScanPageText } = await import('../src/scan/process.js');

const img = { width: 40, height: 40, gray: new Uint8ClampedArray(1600).fill(255) };
const noPause = async () => {};
function fakeSource(n, rendered) { return { pages: n, renderPage: async (i, dpi) => { rendered.push(i + '@' + dpi); return img; } }; }

describe('pages of a run: not done yet, and done without text', () => {
  it('mixes both in page order, only inside the range; «Дочитать текст» takes only the text', () => {
    const st = newScanState('fp', 'b', 10); st.done = [2, 3, 7];
    // page 2 is done and has its text: not in the run
    expect(runPages(st, 0, 4, [3, 7])).toEqual([{ page: 0, text: false }, { page: 1, text: false }, { page: 3, text: true }, { page: 4, text: false }]);
    expect(runPages(st, 0, 9, [3, 7], true)).toEqual([{ page: 3, text: true }, { page: 7, text: true }]);
    // a page not done is processed whole, not «text only»
    expect(runPages(st, 5, 5, [5], true)).toEqual([]);
  });
});

describe('scan job with pages to read the text of', () => {
  it('reads only the text of done pages: no new results, not done twice, sharper picture rendered', async () => {
    const rendered = [], read = [], processed = [], progress = [];
    const st = newScanState('fp', 'b', 4); st.done = [0, 1]; st.results = [{ id: '1:0', page: 1 }];
    const job = createScanJob({ source: fakeSource(4, rendered), state: st, dpi: 200, textDpi: () => 300, pause: noPause, save: () => {},
      textLater: [1],
      processPage: (im, p, text) => { processed.push(p + (text ? '+t' : '')); return [{ id: p + ':0', page: p }]; },
      readText: (im, p, text) => { read.push(p + (text ? '+t' : '')); } });
    const r = await job.run(0, 3, (p) => progress.push(p.page + (p.text ? 't' : '') + ' ' + p.index + '/' + p.total));
    expect(r.finished).toBe(true);
    expect(read).toEqual(['1+t']);
    expect(processed).toEqual(['2+t', '3+t']);
    expect(st.done).toEqual([0, 1, 2, 3]);
    expect(st.results.map((x) => x.id)).toEqual(['1:0', '2:0', '3:0']);
    expect(rendered).toEqual(['1@200', '1@300', '2@200', '2@300', '3@200', '3@300']);
    expect(progress).toEqual(['1t 1/3', '2 2/3', '3 3/3']);
  });

  it('a second run over pages that have their text reads nothing again', async () => {
    const rendered = [];
    const st = newScanState('fp', 'b', 3); st.done = [0, 1, 2];
    const job = createScanJob({ source: fakeSource(3, rendered), state: st, dpi: 200, textDpi: () => 300, pause: noPause, save: () => {},
      textLater: [], processPage: () => [], readText: () => { throw new Error('must not read'); } });
    expect((await job.run(0, 2)).finished).toBe(true);
    expect(rendered).toEqual([]);
  });

  it('cancel while reading the text keeps what was read', async () => {
    const st = newScanState('fp', 'b', 5); st.done = [0, 1, 2, 3, 4];
    const read = [];
    let job = null;
    job = createScanJob({ source: fakeSource(5, []), state: st, dpi: 200, pause: noPause, save: () => {}, textLater: [0, 2, 4],
      processPage: () => [], readText: (im, p) => { read.push(p); if (p === 2) job.cancel(); } });
    const r = await job.run(0, 4, null, true);
    expect(r.finished).toBe(false);
    expect(read).toEqual([0, 2]);
    expect(st.done).toEqual([0, 1, 2, 3, 4]);
  });
});

describe('texts for the coach', () => {
  it('names the reason the text was not read', () => {
    expect(textFailReason(new Error('page text: too slow'))).toBe('страница читалась слишком долго');
    expect(textFailReason(new Error('ocr files: too slow'))).toBe('чтение текста загружалось слишком долго');
    expect(textFailReason(new Error('ocr files'))).toBe('не загрузилось чтение текста');
    vi.stubGlobal('navigator', { onLine: false });
    try { expect(textFailReason(new Error('ocr files'))).toBe('нет интернета, а чтение текста ещё не загружено на это устройство'); }
    finally { vi.unstubAllGlobals(); }
  });
  it('lists pages short', () => {
    expect(pagesShort([14, 15, 16, 20])).toBe('стр. 15–17, 21');
    expect(pagesShort([0, 2, 4, 6, 8])).toBe('стр. 1, 3, 5, 7…');
  });
});

describe('page text: the fallback and «Дочитать текст»', () => {
  // white: Kg1 Rd1 f2 g2 h2, black: Kg8 Rd8 f7 g7 h7
  const FEN = '3r2k1/5ppp/8/8/8/8/5PPP/3R2K1 w - - 0 1';
  const res = (id, extra) => Object.assign({ id, page: 3, index: +id.split(':')[1], fen: FEN, side: 'w', sideKnown: true, valid: true, status: 'new' }, extra);
  beforeEach(() => { ocrMock.page = null; });

  it('OCR does not load: the page is processed without text, no error, the failure is reported', async () => {
    ocrMock.page = async () => { throw new Error('ocr files'); };
    const fails = [], texts = [];
    const out = await processScanPage(img, 0, { name: 'b.pdf' }, { ocr: true, onText: (p, t) => texts.push(t), onTextFail: (e) => fails.push(e.message) });
    expect(out).toEqual([]);
    expect(fails).toEqual(['ocr files']);
    expect(texts).toEqual([]); // no text kept: the page stays «without text» for later
  });

  it('reads the moves of a page done without text; keeps the coach\'s work', async () => {
    ocrMock.page = async () => ({ words: [], text: '', moves: '1. Kf1 Kf8 2. Ke2 Ke7', marked: 'ⓓ0 1. Kf1 Kf8 2. Ke2 Ke7', layer: false });
    const R = [res('3:0'), res('3:1', { status: 'confirmed' }), res('3:2', { noMoves: true }), res('5:0', { page: 5 })];
    const images = { '3:0': { view: 'v', board: 'b', text: '' } }, texts = [];
    const ok = await readScanPageText(img, 3, R, {
      ocr: true, onText: (p, t) => texts.push(p + ':' + t),
      getImages: async (id) => images[id] || null, putImages: async (id, im) => { images[id] = im; }
    });
    expect(ok).toBe(true);
    expect(texts).toEqual(['3:ⓓ0 1. Kf1 Kf8 2. Ke2 Ke7']);
    expect(images['3:0']).toEqual({ view: 'v', board: 'b', text: '1. Kf1 Kf8 2. Ke2 Ke7' });
    expect(R[0].movesList.map((m) => m.san)).toEqual(['Kf1', 'Kf8', 'Ke2', 'Ke7']);
    expect(R[1].movesList).toBeUndefined(); // confirmed: not changed
    expect(R[2].movesList).toBeUndefined(); // the coach removed the moves
    expect(R[3].movesList).toBeUndefined(); // another page
    expect(R.some((r) => 'text' in r)).toBe(false); // the text stays with the images only
  });

  it('«Перечитать текст»: the moves read before give way to the new ones, the coach\'s work stays', async () => {
    ocrMock.page = async () => ({ words: [], text: '', moves: '1. Kf1 Kf8 2. Ke2 Ke7', marked: 'ⓓ0 1. Kf1 Kf8 2. Ke2 Ke7', layer: false });
    const old = () => ({ moves: '1. h3', movesList: [{ san: 'h3', sure: true }] });
    const R = [res('3:0', old()), res('3:1', Object.assign({ status: 'confirmed' }, old())), res('3:2', { noMoves: true })], texts = [];
    const opts = { ocr: true, onText: (p, t) => texts.push(t) };
    // «Дочитать текст» keeps the moves a diagram has
    expect(await readScanPageText(img, 3, R, opts)).toBe(true);
    expect(R[0].movesList.map((m) => m.san)).toEqual(['h3']);
    expect(await readScanPageText(img, 3, R, Object.assign({ reread: true }, opts))).toBe(true);
    expect(R[0].movesList.map((m) => m.san)).toEqual(['Kf1', 'Kf8', 'Ke2', 'Ke7']);
    expect(R[1]).toMatchObject(Object.assign({ status: 'confirmed', fen: FEN }, old()));
    expect(R[2].movesList).toBeUndefined();
    // nothing found this time: the moves read before stay
    ocrMock.page = async () => ({ words: [], text: '', moves: '', marked: 'ⓓ0', layer: false });
    expect(await readScanPageText(img, 3, R, Object.assign({ reread: true }, opts))).toBe(true);
    expect(R[0].movesList.map((m) => m.san)).toEqual(['Kf1', 'Kf8', 'Ke2', 'Ke7']);
  });

  it('«Дочитать текст» without OCR: nothing changes, the failure is reported', async () => {
    ocrMock.page = async () => { throw new Error('ocr files: too slow'); };
    const R = [res('3:0')], fails = [];
    expect(await readScanPageText(img, 3, R, { ocr: true, onTextFail: (e) => fails.push(e.message) })).toBe(false);
    expect(R[0].movesList).toBeUndefined();
    expect(fails).toEqual(['ocr files: too slow']);
  });
});

describe('scan store: done pages without text', () => {
  it('lists the pages that keep no text record', async () => {
    const { IDBFactory } = await import('fake-indexeddb');
    const S = await import('../src/scan/scan-store.js');
    S.useScanStore({ indexedDB: new IDBFactory(), storage: null });
    await S.putPageText('fp', 1, 'ⓓ0 1. e4');
    await S.putPageText('fp', 2, ''); // read, nothing found: has its text
    expect(await S.pagesWithoutText('fp', [3, 0, 1, 2])).toEqual([0, 3]);
  });
});
