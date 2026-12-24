// E1-7 (24.12): several pages of a scan at once. The result is the same as page by page: page
// order, stop and continue, one bad page, how many at once, the time left. Synthetic data only.
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { Chess } from '../src/core/chess.js';
import { readMoves, readPageMoves, tokenize } from '../src/scan/moves.js';
import { createScanJob, createEta, etaLabel, newScanState, pagesAtOnce, pendingPages } from '../src/scan/scan-job.js';

const img = { width: 1, height: 1, gray: new Uint8ClampedArray(1) };
const noPause = async () => {};
const wait = (ms) => new Promise((ok) => setTimeout(ok, ms));
const source = (n) => ({ pages: n, renderPage: async () => img });
const job = (st, processPage, more) => createScanJob(Object.assign({ source: source(st.pages), state: st, dpi: 200, parallel: 3, pause: noPause, save: () => {}, processPage }, more));

describe('scan job: several pages at once', () => {
  it('keeps the results in page order whatever page is ready first, never more than asked at once', async () => {
    const delay = [40, 5, 20, 1, 30, 2, 9, 1], ready = [], started = [], saves = [];
    let now = 0, most = 0;
    const st = newScanState('fp', 'b', 8);
    const j = job(st, async (im, p) => {
      started.push(p); most = Math.max(most, ++now); await wait(delay[p]); now--;
      return p % 2 ? [{ page: p, index: 0 }, { page: p, index: 1 }] : [{ page: p, index: 0 }];
    }, { save: (s) => saves.push(s.done.length) });
    const r = await j.run(0, 7, (p) => ready.push(p.page + ' ' + p.index + '/' + p.total));
    expect(r).toMatchObject({ finished: true, failed: [] });
    expect(most).toBe(3);
    expect(started).toEqual([0, 1, 2, 3, 4, 5, 6, 7]); // pages start in page order
    expect(ready[0].startsWith('1 1/8')).toBe(true); // but the quick one is ready first
    expect(ready.map((x) => x.split(' ')[1])).toEqual(['1/8', '2/8', '3/8', '4/8', '5/8', '6/8', '7/8', '8/8']);
    expect(st.results.map((x) => x.page + ':' + x.index)).toEqual(['0:0', '1:0', '1:1', '2:0', '3:0', '3:1', '4:0', '5:0', '5:1', '6:0', '7:0', '7:1']);
    expect(st.done.slice().sort()).toEqual([0, 1, 2, 3, 4, 5, 6, 7]);
    expect(saves).toHaveLength(8);
  });

  it('stop: the pages being read are finished and kept; «Продолжить» reads the rest once, in order', async () => {
    const st = newScanState('fp', 'b', 9), read = [];
    let j = null;
    j = job(st, async (im, p) => { read.push(p); if (p === 2) j.cancel(); await wait(p === 0 ? 20 : 2); return [{ page: p }]; });
    expect((await j.run(0, 8)).finished).toBe(false);
    expect(st.done.slice().sort()).toEqual([0, 1, 2]);
    await job(st, async (im, p) => { read.push(p); return [{ page: p }]; }).run(0, 8);
    expect(read).toEqual([0, 1, 2, 3, 4, 5, 6, 7, 8]);
    expect(st.results.map((r) => r.page)).toEqual([0, 1, 2, 3, 4, 5, 6, 7, 8]);
  });

  it('the dialog closed (abort): the pages being read are dropped, not half saved; the next run reads them', async () => {
    const st = newScanState('fp', 'b', 5), saves = [], shown = [];
    let j = null;
    j = job(st, async (im, p) => { await wait(p === 0 ? 1 : 15); return [{ page: p }]; }, { save: (s) => saves.push(s.done.slice()) });
    await j.run(0, 4, (p) => { shown.push(p.page); j.abort(); });
    expect(shown).toEqual([0]);
    expect(st.done).toEqual([0]);
    expect(saves).toEqual([[0]]);
    expect(pendingPages(st, 0, 4)).toEqual([1, 2, 3, 4]);
    await job(st, async (im, p) => [{ page: p }]).run(0, 4);
    expect(st.results.map((r) => r.page)).toEqual([0, 1, 2, 3, 4]);
  });

  it('a page left out earlier goes to its place when it is read later', async () => {
    const st = newScanState('fp', 'b', 4);
    let bad = true;
    const read = async (im, p) => { if (p === 1 && bad) throw new Error('bad page'); return [{ page: p }]; };
    const r = await job(st, read).run(0, 3);
    expect(r.finished).toBe(true);
    expect(r.failed.map((f) => f.page + ' ' + f.error.message)).toEqual(['1 bad page']);
    expect(st.results.map((x) => x.page)).toEqual([0, 2, 3]);
    bad = false;
    expect((await job(st, read).run(1, 1)).failed).toEqual([]);
    expect(st.results.map((x) => x.page)).toEqual([0, 1, 2, 3]);
  });

  it('a page that hangs does not hold the others', async () => {
    const st = newScanState('fp', 'b', 6);
    const r = await job(st, (im, p) => (p === 1 ? new Promise(() => {}) : Promise.resolve([{ page: p }])), { pageWait: 60 }).run(0, 5);
    expect(r.failed.map((f) => f.page)).toEqual([1]);
    expect(st.results.map((x) => x.page)).toEqual([0, 2, 3, 4, 5]);
  });

  it('many failed pages in a row stop the run: the book cannot be read', async () => {
    const st = newScanState('fp', 'b', 40);
    let tried = 0;
    await expect(job(st, async (im, p) => { if (p < 2) return []; tried++; throw new Error('no memory'); }).run(0, 39)).rejects.toThrow('no memory');
    expect(tried).toBeLessThan(10);
    expect(st.done.slice().sort()).toEqual([0, 1]);
  });

  it('the state that cannot be saved stops the run', async () => {
    const st = newScanState('fp', 'b', 9);
    await expect(job(st, async () => [], { save: async () => { throw new Error('disk full'); } }).run(0, 8)).rejects.toThrow('disk full');
  });
});

describe('how many pages at once', () => {
  const win = { userAgent: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) Chrome/131 Safari/537.36', platform: 'Win32', maxTouchPoints: 0, hardwareConcurrency: 16, deviceMemory: 8 };
  it('three on a computer, one where the memory or the processor is small', () => {
    expect(pagesAtOnce(win)).toBe(3);
    expect(pagesAtOnce({ ...win, maxTouchPoints: 10 })).toBe(3); // a laptop with a touch screen
    expect(pagesAtOnce({ ...win, hardwareConcurrency: 4 })).toBe(1);
    expect(pagesAtOnce({ ...win, deviceMemory: 4 })).toBe(1);
    // Safari and Firefox do not tell the memory
    expect(pagesAtOnce({ userAgent: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) Version/18.0 Safari/605.1.15', platform: 'MacIntel', maxTouchPoints: 0, hardwareConcurrency: 8 })).toBe(3);
    expect(pagesAtOnce({ userAgent: 'x' })).toBe(1);
  });
  it('one on phones and tablets, however strong', () => {
    expect(pagesAtOnce({ userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) Mobile/15E148 Safari/604.1', platform: 'iPhone', maxTouchPoints: 5, hardwareConcurrency: 8 })).toBe(1);
    expect(pagesAtOnce({ userAgent: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) Version/18.0 Safari/605.1.15', platform: 'MacIntel', maxTouchPoints: 5, hardwareConcurrency: 8 })).toBe(1); // iPad
    expect(pagesAtOnce({ userAgent: 'Mozilla/5.0 (Linux; Android 15; Pixel 9) Chrome/131 Mobile Safari/537.36', platform: 'Linux armv81', maxTouchPoints: 5, hardwareConcurrency: 8, deviceMemory: 8 })).toBe(1);
    expect(pagesAtOnce({ ...win, userAgentData: { mobile: true } })).toBe(1);
  });
});

describe('time left', () => {
  // pages ready at these seconds
  function eta(n, secs) { let t = 0; const e = createEta(n, () => t * 1000); return secs.map((s, i) => { t = s; e.page(); return e.left(100 - i - 1); }); }
  it('says nothing on the first pages, then the real pace; the slow start does not count', () => {
    // one at a time: 60 s of loading, then 5 s a page
    const left = eta(1, [65, 70, 75, 80, 85, 90, 95, 100]);
    expect(left.slice(0, 5)).toEqual([null, null, null, null, null]);
    expect(left[5]).toBe(94 * 5000);
    expect(left[7]).toBe(92 * 5000);
  });
  it('three at a time, ready in bunches: no jumps', () => {
    const secs = []; for (let k = 1; k <= 12; k++) secs.push(k * 9, k * 9 + 0.1, k * 9 + 0.2);
    const pace = eta(3, secs).map((ms, i) => (ms === null ? null : ms / (99 - i) / 1000));
    expect(pace.slice(0, 8).every((x) => x === null)).toBe(true);
    pace.slice(8).forEach((x) => { expect(x).toBeGreaterThan(2); expect(x).toBeLessThan(4); }); // 3 s a page
  });
  it('a sleeping computer is not a slow page', () => {
    expect(eta(1, [5, 10, 15, 20, 25, 30, 7230, 7235])[7]).toBe(92 * 5000);
  });
  it('is said in round numbers', () => {
    expect(etaLabel(null)).toBe('');
    expect(etaLabel(20000)).toBe('осталось меньше минуты');
    expect(etaLabel(7.4 * 60000)).toBe('осталось ≈ 7 мин');
    expect(etaLabel(23 * 60000)).toBe('осталось ≈ 25 мин');
    expect(etaLabel(59 * 60000)).toBe('осталось ≈ 1 ч');
    expect(etaLabel(92 * 60000)).toBe('осталось ≈ 1 ч 30 мин');
  });
});

// ---------- scan/ocr.js with a fake tesseract.js: every worker says who it is and what it was given
const T = vi.hoisted(() => ({ made: [], on: null }));
vi.mock('tesseract.js', () => ({
  OEM: { LSTM_ONLY: 1 }, PSM: { SINGLE_COLUMN: '4', SINGLE_LINE: '7', AUTO: '3' },
  createWorker: async (langs, oem, opts) => {
    const w = { id: T.made.length, langs: [].concat(langs).join('+'), busy: 0, dead: false, set: {}, reads: 0 };
    T.made.push(w);
    await T.on.load?.(w, opts);
    return { setParameters: async (p) => { Object.assign(w.set, p); }, worker: { terminate: () => { w.dead = true; } },
      recognize: async () => { if (w.busy) throw new Error('two pages on one worker'); w.busy++; w.reads++; try { return { data: await T.on.read(w) }; } finally { w.busy--; } } };
  }
}));
const alive = () => T.made.filter((w) => !w.dead);

describe('OCR workers of the pages read at once', () => {
  const page = { width: 60, height: 60, gray: new Uint8ClampedArray(3600).fill(255) };
  // one line of moves; the alphabet of the page can be told from three Russian moves
  const line = (words) => ({ text: '', blocks: [{ paragraphs: [{ lines: [{ words: words.map((text, i) => ({ text, confidence: 90, bbox: { x0: 2 + i * 9, y0: 10, x1: 10 + i * 9, y1: 18 } })) }] }] }] });
  let O = null, chessOk = true;
  beforeEach(async () => {
    T.made.length = 0; chessOk = true;
    T.on = { read: async (w) => (w.langs === 'rus+eng' && w.set.tessedit_pageseg_mode === '4' ? line(['1.e4', 'e5']) : { text: '1.e4 e5' }) };
    vi.stubGlobal('location', { href: 'http://localhost/' });
    vi.stubGlobal('fetch', async (u) => (/chess/.test(u) && !chessOk ? new Response('no', { status: 404 }) : new Response(new Uint8Array(32).fill(7))));
    const px = { drawImage() {}, putImageData() {}, fillRect() {}, createImageData: (w, h) => ({ data: new Uint8ClampedArray(w * h * 4) }), getImageData: (x, y, w, h) => ({ data: new Uint8ClampedArray(w * h * 4) }) };
    vi.stubGlobal('document', { createElement: () => ({ width: 1, height: 1, getContext: () => px }) });
    vi.resetModules();
    O = await import('../src/scan/ocr.js');
  });
  afterEach(async () => { await O.ocrClose(); vi.useRealTimers(); vi.unstubAllGlobals(); });

  it('gives every page its own workers and closes them all at the end', async () => {
    T.on.read = ((old) => async (w) => { await wait(5); return old(w); })(T.on.read);
    const out = await Promise.all([1, 2, 3, 4, 5].map(() => O.ocrPage(page, [], null).then((r) => r, (e) => e)));
    expect(out.map((r) => r.moves && r.moves.trim())).toEqual(Array(5).fill('1.e4 e5'));
    expect(T.made.every((w) => w.reads > 0 || w.langs === 'chess')).toBe(true);
    await O.ocrClose(); await wait(0);
    expect(alive()).toEqual([]);
  });

  it('one page after another uses one set of workers', async () => {
    for (let i = 0; i < 4; i++) await O.ocrPage(page, [], null);
    expect(T.made.map((w) => w.langs).sort()).toEqual(['chess', 'rus+eng']);
  });

  it('first scan: the moves model starts to load only when the first worker is ready (slow internet)', async () => {
    let open = () => {}; const asked = [], real = globalThis.fetch;
    vi.stubGlobal('fetch', async (u) => { asked.push(String(u)); return real(u); });
    T.on.load = (w) => (w.langs === 'rus+eng' ? new Promise((ok) => { open = () => ok(undefined); }) : undefined);
    const out = O.ocrPage(page, [], null);
    await wait(20);
    expect(T.made.map((w) => w.langs)).toEqual(['rus+eng']);
    expect(asked.some((u) => /chess/.test(u))).toBe(false);
    open(); await out;
    expect(T.made.map((w) => w.langs)).toEqual(['rus+eng', 'chess']);
  });

  it('the files do not load: every page is told so (load), nothing hangs', async () => {
    T.on.load = async (w, opts) => { opts.errorHandler('no network'); await new Promise(() => {}); };
    const out = await Promise.all([1, 2, 3].map(() => O.ocrPage(page, [], null).catch((e) => e)));
    out.forEach((e) => { expect(e).toBeInstanceOf(Error); expect(e.load).toBe(true); });
  });

  it('a second set of workers that does not start: the pages are read with the first', async () => {
    let n = 0;
    T.on.load = async (w, opts) => { if (w.langs === 'rus+eng' && ++n > 1) { opts.errorHandler('out of memory'); await new Promise(() => {}); } };
    const out = await Promise.all([1, 2, 3, 4].map(() => O.ocrPage(page, [], null)));
    expect(out.map((r) => r.moves.trim())).toEqual(Array(4).fill('1.e4 e5'));
    expect(T.made.filter((w) => w.reads && w.langs === 'rus+eng')).toHaveLength(1);
  });

  it('a page that breaks its worker loses only its own text (not a load error); the workers are replaced', async () => {
    let k = 0; const read = T.on.read;
    T.on.read = async (w) => { if (w.langs === 'rus+eng' && ++k === 2) throw new Error('aborted'); await wait(3); return read(w); };
    const out = await Promise.all([1, 2, 3, 4, 5].map(() => O.ocrPage(page, [], null).catch((e) => e)));
    const bad = out.filter((r) => r instanceof Error);
    expect(bad.map((e) => [e.message, e.load])).toEqual([['aborted', undefined]]);
    expect(alive().length).toBeLessThan(T.made.length); // the broken one is closed
  });

  it('a page that reads too long is left; the next page gets new workers', async () => {
    vi.useFakeTimers();
    const read = T.on.read;
    let hang = true;
    T.on.read = (w) => (hang ? new Promise(() => {}) : read(w));
    const first = O.ocrPage(page, [], null).catch((e) => e);
    await vi.advanceTimersByTimeAsync(O.PAGE_TEXT_WAIT + 1000);
    const e = await first;
    expect(e.message).toBe('page text: too slow'); expect(e.load).toBeUndefined();
    hang = false;
    expect((await O.ocrPage(page, [], null)).moves.trim()).toBe('1.e4 e5');
  });

  it('closed while pages are read: they fail, no new workers start', async () => {
    T.on.read = () => new Promise(() => {});
    const three = [1, 2, 3].map(() => O.ocrPage(page, [], null).catch((e) => e));
    await wait(5); await O.ocrClose();
    (await Promise.all(three)).forEach((e) => expect(e.message).toBe('ocr closed'));
    await wait(5);
    expect(alive()).toEqual([]);
  });

  it('stock models (ours does not load): the alphabet of the book goes from page to page, in page order', async () => {
    chessOk = false;
    // page 1 shows Russian moves and is the slowest; page 2 shows nothing: it is read in the book's (Russian) letters
    const texts = [['Лa1', 'Фb2', 'Лc3', 'Сd4', '1.e4', 'e5'], ['1.e4', 'e5']], second = [];
    let n = 0;
    T.on.read = async (w) => {
      if (w.set.tessedit_pageseg_mode === '4') { const i = n++; await wait(i ? 1 : 25); return line(texts[i]); }
      second.push(w.langs); return { text: '1.e4 e5' };
    };
    await Promise.all([O.ocrPage(page, [], null), O.ocrPage(page, [], null)]);
    expect(second.length).toBeGreaterThanOrEqual(2);
    expect(new Set(second)).toEqual(new Set(['rus+eng'])); // the Russian second pass on both pages
  });
});

describe('faster move reading gives the same moves', () => {
  it('SAN: every legal move has its own name, and the name plays that move (random games)', () => {
    let s = 11; const rnd = (n) => { s = (s * 48271) % 2147483647; return s % n; };
    // two queens' worth of doubles, promotions, castling, a pinned knight
    for (const start of [undefined, 'r3k2r/p1ppqpb1/bn2pnp1/3PN3/1p2P3/2N2Q1p/PPPBBPPP/R3K2R w KQkq - 0 1', 'n1n5/PPPk4/8/8/8/8/4Kppp/5N1N b - - 0 1', '4k3/8/8/1Q3Q2/8/8/1Q3Q2/4K3 w - - 0 1', 'r1bqkbnr/ppp2ppp/2n5/1B1pP3/4P3/8/PPPP2PP/RNBQK1NR b KQkq - 2 4']) {
      const g = new Chess(start);
      for (let k = 0; k < 25; k++) {
        const all = g.moves({ verbose: true }), fen = g.fen();
        if (!all.length) break;
        expect(new Set(all.map((m) => m.san)).size).toBe(all.length);
        expect(g.moves()).toEqual(all.map((m) => m.san));
        for (const m of all) {
          const played = new Chess(fen).move(m.san);
          expect([played.from, played.to, played.promotion]).toEqual([m.from, m.to, m.promotion]);
        }
        const one = all[rnd(all.length)];
        expect(g.moves({ square: one.from, verbose: true })).toEqual(all.filter((m) => m.from === one.from)); // the names do not depend on the square asked
        g.move(one.san);
      }
    }
  });

  it('moves of a page: reading again on the same words gives what the first reading gave', () => {
    const fen = '3r2k1/5ppp/8/8/8/8/5PPP/3R2K1 w - - 0 1';
    const text = '1.h3 h6 2.Kh2 Kh7 3.zz g6 4.Rxd8 Kg7 5.Rd7 text 2.g3 g5 3.Kg2 Kg7 4.Rxd8 f5';
    const words = tokenize(text), first = readPageMoves([fen, fen], words);
    expect(first[0].moves.length).toBeGreaterThan(4);
    expect(readPageMoves([fen, fen], words)).toEqual(first);
    expect(readPageMoves([fen, fen], tokenize(text))).toEqual(first);
    expect(readMoves(fen, words)).toEqual(readMoves(fen, tokenize(text)));
  });
});
