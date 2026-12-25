// Text recognition of scanned pages (stage C): tesseract.js (Apache-2.0) with Russian + English
// data, all served by the app itself from ocr/ (no CDN, nothing leaves the device). Loaded only
// when a scanned book is read with moves; the service worker caches the files on first use, so
// it works offline afterwards. Runs in tesseract's own Web Workers.
// What is read and how (clean-up, columns, the book's alphabet, results and headers) is in
// scan/page-text.js; this file only plugs the workers in.
import { grayToCanvas } from './recognize.js';
import { readPageText, goodLayer, ALPHABETS } from './page-text.js';
import { moveSpans, boldSpans, MAIN, VAR } from './moves.js';
import { markedText } from './segment.js';
import { labelLayer } from './answers.js';

// An engine: the OCR workers of ONE page at a time (their settings and the picture being read belong
// to that page). Pages read at the same time have an engine each; engines are kept for the next
// pages and closed by ocrClose() when the scan ends.
/**
 * @typedef {{ first: Promise<any>|null, chess: Promise<any>|null, latin: Promise<any>|null, russian: Promise<any>|null,
 *   latinList: string, closed: boolean, gone: Promise<never>, kill: (e: Error) => void }} Engine
 */
/** @type {Engine[]} */ var engines = [];
/** @type {Engine[]} */ var idle = [];
/** @type {(() => void)[]} */ var waiting = [];
// the first engine loads the files (≈17 MB) alone; the others start after it and find them on the device
/** @type {Promise<any>|null} */ var lead = null;
// counts ocrClose(): a page that waited for an engine then must not start a new one
var era = 0;
// fewer engines after one of them could not start or broke (not enough memory)
var limit = Infinity;
// our moves model did not load: the stock models read the moves (and need the book's alphabet)
var chessOff = false;
// the book's alphabet so far (Latin, German, Russian letters): the next page starts from it
var bookAlphabet = '';
// the pages in the order they were asked for: each page sets the alphabet after the one before it
var turn = Promise.resolve();

function base() { return new URL((import.meta.env && import.meta.env.BASE_URL || './') + 'ocr/', location.href).href; }

// How long the first load of the OCR files may take (≈17 MB on the first scan; a slow phone
// network included). tesseract.js never answers when its worker script fails to load, so without
// a limit an offline first scan would wait forever.
export var OCR_LOAD_WAIT = 180000;
// Our moves model (1.4 MB) may take this long.
var CHESS_WAIT = 60000;
// A page may take this long to read (loading not counted); then its text is left for later.
export var PAGE_TEXT_WAIT = 240000;

/** @returns {Engine} */
function newEngine() {
  var kill = function (/** @type {Error} */ _e) {};
  var gone = /** @type {Promise<never>} */ (new Promise(function (_, no) { kill = no; }));
  gone.catch(function () { /* only the page that waits cares */ });
  return { first: null, chess: null, latin: null, russian: null, latinList: '', closed: false, gone: gone, kill: kill };
}

/** Stops an engine's workers; the page it was reading fails with this error. @param {Engine} e @param {Error} [why] */
function closeEngine(e, why) {
  e.closed = true;
  engines = engines.filter(function (x) { return x !== e; });
  idle = idle.filter(function (x) { return x !== e; });
  if (!engines.length) lead = null;
  // (the Worker itself, not w.terminate(): that one forgets the Worker, and a picture of a page being read,
  // sent a moment later, would throw on the page; a stopped Worker takes no messages and says nothing)
  [e.first, e.chess, e.latin, e.russian].forEach(function (p) { if (p) p.then(function (w) { return w.worker.terminate(); }).catch(function () { /* never started */ }); });
  e.kill(why || new Error('ocr closed'));
}

/**
 * A tesseract worker, or an error after `wait` ms (or at once when a file does not load).
 * @param {any} T @param {string|string[]} langs @param {any} opts @param {number} wait @param {string} slow
 */
async function startWorker(T, langs, opts, wait, slow) {
  var b = base(), late = false, timer = /** @type {any} */ (null);
  var failed = new Promise(function (_, no) {
    timer = setTimeout(function () { late = true; no(new Error(slow)); }, wait);
    opts = Object.assign({ workerPath: b + 'worker.min.js', corePath: b, langPath: b + 'lang', gzip: true, workerBlobURL: false,
      // without it tesseract.js throws on the page; a failed read is reported by its own promise
      errorHandler: function (/** @type {any} */ err) { no(err instanceof Error ? err : new Error(String(err))); } }, opts);
  });
  failed.catch(function () { /* after the start nobody waits for it */ });
  var make = T.createWorker(langs, T.OEM.LSTM_ONLY, opts);
  make.then(function (/** @type {any} */ x) { if (late) x.terminate(); }, function () { /* the race below reports it */ });
  try { return await Promise.race([make, failed]); } finally { clearTimeout(timer); }
}

/** The first-pass worker of an engine: Russian + English, one column at a time. @param {Engine} e */
function firstReady(e) {
  if (!e.first) {
    e.first = (async function () {
      var T = await import('tesseract.js');
      // a missing worker script (offline, not cached yet) fails here at once instead of hanging
      var head = await fetch(base() + 'worker.min.js').catch(function () { return null; });
      var type = head ? head.headers.get('content-type') || '' : '';
      if (!head || !head.ok || /text\/html/.test(type)) throw new Error('ocr files');
      var w = await startWorker(T, ['rus', 'eng'], {}, OCR_LOAD_WAIT, 'ocr files: too slow');
      // columns are found before (scan/prep.js): each is read line by line
      await w.setParameters({ tessedit_pageseg_mode: T.PSM.SINGLE_COLUMN, preserve_interword_spaces: '1', user_defined_dpi: '300' });
      return w;
    })();
    e.first.catch(function () { /* the caller reports it */ });
  }
  return e.first;
}

// Second pass over the stretches with moves (stock models, when ours does not load): only the
// characters of moves, one line at a time. Figurines are not in Tesseract's alphabet: they come out as digits or vanish, and the rules
// restore them (scan/moves.js); the squares, though, read much better than in the first pass.
/** @param {Engine} e @param {boolean} russian @returns {Promise<any>} */
function secondReady(e, russian) {
  var make = async function (/** @type {string|string[]} */ langs, /** @type {string} */ list) {
    var T = await import('tesseract.js');
    var w = await startWorker(T, langs, {}, OCR_LOAD_WAIT, 'ocr files: too slow');
    await w.setParameters({ tessedit_pageseg_mode: T.PSM.SINGLE_LINE, tessedit_char_whitelist: list, user_defined_dpi: '400' });
    return w;
  };
  if (russian) {
    if (!e.russian) { e.russian = make(['rus', 'eng'], ALPHABETS.russian); e.russian.catch(function () { e.russian = null; }); }
    return e.russian;
  }
  if (!e.latin) { e.latinList = ALPHABETS.latin; e.latin = make('eng', e.latinList); e.latin.catch(function () { e.latin = null; }); }
  return e.latin;
}

// The second pass reads with our own model when it loads (13.12): tessdata_best rus fine-tuned on
// made-up chess lines (local-e2e/tess-train, only free fonts and generated games, nothing from
// real books). It knows figurines, Latin and Russian piece letters, so no character list is set
// (on held-out made-up lines it reads moves better without one). If it fails to load, the stock
// eng / rus+eng workers are used, as before.
/** @param {Engine} e @returns {Promise<any>} */
function chessReady(e) {
  if (!e.chess) {
    e.chess = (async function () {
      var T = await import('tesseract.js');
      // tesseract never answers on a file that is not a model (a host may send its page instead of
      // a missing file): check it is not a page first (gzip, or unpacked by the host on the way:
      // both are fine), and give up on a load that takes too long
      // ('no-cache': right after an update of the site the browser's own cache may still hold the old
      // model, and the service worker would keep that copy; a copy it already has is served at once)
      var res = await fetch(base() + 'lang/chess.traineddata.gz', { cache: 'no-cache' });
      var head = new Uint8Array(await res.arrayBuffer(), 0, 16);
      var start = String.fromCharCode.apply(null, Array.from(head)).trim().toLowerCase();
      if (!res.ok || head.length < 16 || /text\/html/.test(res.headers.get('content-type') || '') || start.charAt(0) === '<') throw new Error('no moves model');
      // cacheMethod 'none': the service worker keeps the file; tesseract's own cache would keep an old model
      var w = await startWorker(T, 'chess', { cacheMethod: 'none' }, CHESS_WAIT, 'moves model: too slow');
      await w.setParameters({ tessedit_pageseg_mode: T.PSM.SINGLE_LINE, user_defined_dpi: '400' });
      return w;
    })();
    e.chess.catch(function () { /* the caller decides */ });
  }
  return e.chess;
}

/**
 * The first engine, loading: resolves when its files are on the device and it is known whether our
 * moves model works (chessOff). A failed load is marked (e.load): no page can be read then.
 * @param {boolean} [noMoves] the moves model is not needed (the links reading)
 */
function leadReady(noMoves) {
  if (!lead) {
    var e = newEngine();
    engines.push(e);
    // One after the other: both workers need the same 4 MB engine file, and on a slow line the
    // moves model, loading beside the rest, would run out of its time and be given up.
    var up = Promise.race([firstReady(e), e.gone]).then(function () {
      if (chessOff || noMoves) return undefined;
      return Promise.race([chessReady(e).then(function () {}, function () { if (!e.closed) chessOff = true; }), e.gone]);
    }).then(function () { put(e); });
    lead = up.catch(function (/** @type {any} */ err) {
      if (!e.closed) closeEngine(e, err);
      throw Object.assign(new Error(String(err && err.message || err)), { load: true });
    });
    lead.catch(function () { /* the pages report it */ });
  }
  return lead;
}

/** An engine is free again. @param {Engine} e */
function put(e) { if (!e.closed) idle.push(e); waiting.splice(0).forEach(function (go) { go(); }); }

/** An engine for one page: a free one, a new one, or the next that gets free. @param {boolean} [noMoves] @returns {Promise<Engine>} */
async function take(noMoves) {
  var born = era;
  for (;;) {
    if (born === era) await leadReady(noMoves);
    if (born !== era) throw new Error('ocr closed');
    var e = idle.pop();
    if (e) return e;
    if (engines.length < limit) {
      e = newEngine(); engines.push(e);
      try {
        await Promise.race([Promise.all([firstReady(e), chessOff || noMoves ? null : chessReady(e)]), e.gone]);
        return e;
      } catch (err) {
        // no room for one more engine: the pages go on with those that work
        if (e.closed) throw err; // the scan was closed
        closeEngine(e); limit = Math.max(1, engines.length);
      }
    } else await new Promise(function (go) { waiting.push(/** @type {any} */ (go)); });
  }
}

/**
 * Reads one page with an engine of its own. A page that breaks the engine or takes too long loses
 * only its own text: the engine is replaced, the other pages go on.
 * @template R @param {(e: Engine) => Promise<R>} read @param {number} [wait] @param {boolean} [noMoves] @returns {Promise<R>}
 */
async function withEngine(read, wait, noMoves) {
  var e = await take(noMoves), timer = /** @type {any} */ (null), slow = false;
  try {
    var race = [read(e), e.gone];
    if (wait) race.push(new Promise(function (_, no) { timer = setTimeout(function () { slow = true; no(new Error('page text: too slow')); }, wait); }));
    var out = await Promise.race(race);
    put(e);
    return /** @type {R} */ (out);
  } catch (err) {
    if (!e.closed) { closeEngine(e); if (!slow) limit = Math.max(1, engines.length); }
    put(e); // a page waiting for an engine may start a new one now
    throw err;
  } finally { clearTimeout(timer); }
}

/** Stops the OCR workers (frees their memory); pages being read fail with «ocr closed». */
export async function ocrClose() {
  era++;
  engines.slice().forEach(function (e) { closeEngine(e); });
  lead = null; limit = Infinity; bookAlphabet = ''; turn = Promise.resolve();
  waiting.splice(0).forEach(function (go) { go(); });
}

/**
 * A piece of the page as a PGM file (raw gray pixels), z times larger. Tesseract reads the same
 * pixels as from a PNG, without packing every stretch of moves into a PNG and unpacking it.
 * @param {{ width: number, height: number, gray: Uint8ClampedArray }} img @param {{ x: number, y: number, w: number, h: number }} r @param {number} z
 */
function pictureOf(img, r, z) {
  if (z === 1) {
    var plain = new Uint8Array(r.w * r.h);
    for (var y = 0; y < r.h; y++) { var at = (r.y + y) * img.width + r.x; plain.set(img.gray.subarray(at, at + r.w), y * r.w); }
    return pgm(plain, r.w, r.h);
  }
  // enlarged by the canvas, as before
  var src = grayToCanvas(img, r), cv = document.createElement('canvas');
  cv.width = Math.round(r.w * z); cv.height = Math.round(r.h * z);
  var ctx = /** @type {CanvasRenderingContext2D} */ (cv.getContext('2d', { willReadFrequently: true }));
  ctx.imageSmoothingEnabled = false; ctx.drawImage(src, 0, 0, cv.width, cv.height);
  var d = ctx.getImageData(0, 0, cv.width, cv.height).data, g = new Uint8Array(cv.width * cv.height);
  for (var i = 0; i < g.length; i++) g[i] = d[i * 4];
  var out = pgm(g, cv.width, cv.height);
  src.width = src.height = cv.width = cv.height = 0;
  return out;
}
/** @param {Uint8Array<ArrayBuffer>} g @param {number} w @param {number} h */
function pgm(g, w, h) { return new Blob(['P5\n' + w + ' ' + h + '\n255\n', g]); }

/** @param {{ width: number, height: number, gray: Uint8ClampedArray }} img @param {{ x: number, y: number, w: number, h: number }} r @param {number} z */
function canvasOf(img, r, z) {
  var src = grayToCanvas(img, r);
  if (z === 1) return src;
  var cv = document.createElement('canvas');
  cv.width = Math.round(r.w * z); cv.height = Math.round(r.h * z);
  var ctx = cv.getContext('2d'); ctx.imageSmoothingEnabled = false; ctx.drawImage(src, 0, 0, cv.width, cv.height);
  src.width = src.height = 0;
  return cv;
}

/** What scan/page-text.js reads a page with. @param {Engine} e */
function ioOf(e) { return {
  pass1: async function (img, r) {
    var w = await firstReady(e);
    var res = await w.recognize(pictureOf(img, r, 1), {}, { text: true, blocks: true });
    var words = [];
    (res.data.blocks || []).forEach(function (bl) {
      (bl.paragraphs || []).forEach(function (pa) {
        (pa.lines || []).forEach(function (li) {
          (li.words || []).forEach(function (wd) { words.push({ text: wd.text, conf: wd.confidence, x0: wd.bbox.x0 + r.x, y0: wd.bbox.y0 + r.y, x1: wd.bbox.x1 + r.x, y1: wd.bbox.y1 + r.y }); });
        });
      });
    });
    return words;
  },
  pass2: async function (img, r, scale, alphabet) {
    var pic = pictureOf(img, r, scale), w = null;
    if (!chessOff) try { w = await chessReady(e); } catch (err) { chessOff = true; }
    if (!w) {
      w = await secondReady(e, alphabet === 'russian');
      var list = ALPHABETS[alphabet] || ALPHABETS.latin;
      if (alphabet !== 'russian' && list !== e.latinList) { await w.setParameters({ tessedit_char_whitelist: list }); e.latinList = list; }
    }
    return (await w.recognize(pic)).data.text || '';
  }
}; }

// ---------- the older reading of a page (before 05.12: the whole page at 200 dpi, Tesseract's
// own layout, moves read again in English letters). The reading by the diagram links
// (scan/game-moves.js) was tuned on this text and links diagrams better with it than with the
// text above, so both are kept (scan/best-of.js takes the better reading per game). The same
// workers are used with their old settings for the time of the call.
// the alphabet of a page that does not show it itself (scan/page-text.js detectAlphabet gives back what it got)
var UNKNOWN = '?';
var NO_OCR = { pass1: async function () { return []; }, pass2: async function () { return ''; } };

var LINKS_WHITELIST = 'abcdefgh12345678.!?:+-x=KQRBNO0 ';

/**
 * The page's moves with the diagram places, read the older way.
 * @param {{ width: number, height: number, gray: Uint8ClampedArray }} img the page at 200 dpi
 * @param {{ outer: { x: number, y: number, w: number, h: number } }[]} boards
 * @returns {Promise<{ moves: string, marked: string }>}
 */
export function ocrPageLinks(img, boards) { return withEngine(function (e) { return readLinksPage(e, img, boards); }, 0, true); }
/** @param {Engine} e @param {any} img @param {any[]} boards */
async function readLinksPage(e, img, boards) {
  var T = await import('tesseract.js');
  var w = await firstReady(e);
  await w.setParameters({ tessedit_pageseg_mode: T.PSM.AUTO, user_defined_dpi: '200' });
  var words = [];
  try {
    var cv = grayToCanvas(img, { x: 0, y: 0, w: img.width, h: img.height }), ctx = cv.getContext('2d');
    ctx.fillStyle = '#fff';
    boards.forEach(function (b) { var o = b.outer; ctx.fillRect(o.x - 4, o.y - 4, o.w + 8, o.h + 8); });
    var res = await w.recognize(cv, {}, { text: true, blocks: true });
    cv.width = cv.height = 0;
    (res.data.blocks || []).forEach(function (bl) {
      (bl.paragraphs || []).forEach(function (pa) {
        (pa.lines || []).forEach(function (li) {
          (li.words || []).forEach(function (wd) { words.push({ text: wd.text, conf: wd.confidence, x0: wd.bbox.x0, y0: wd.bbox.y0, x1: wd.bbox.x1, y1: wd.bbox.y1 }); });
        });
      });
    });
  } finally {
    await w.setParameters({ tessedit_pageseg_mode: T.PSM.SINGLE_COLUMN, user_defined_dpi: '300' });
  }
  var spans = moveSpans(words), outer = boards.map(function (b) { return b.outer; });
  if (!spans.length) return { moves: '', marked: markedText([], [], outer, img.width) };
  var bold = boldSpans(img, words, spans);
  var w2 = await secondReady(e, false), parts = [];
  if (e.latinList !== LINKS_WHITELIST) { await w2.setParameters({ tessedit_char_whitelist: LINKS_WHITELIST }); e.latinList = LINKS_WHITELIST; }
  for (var i = 0; i < spans.length; i++) {
    var s = spans[i], pad = 6, x = Math.max(0, s.x0 - pad), y = Math.max(0, s.y0 - pad);
    var r = { x: x, y: y, w: Math.min(img.width - x, s.x1 - s.x0 + 2 * pad), h: Math.min(img.height - y, s.y1 - s.y0 + 2 * pad) };
    var c2 = canvasOf(img, r, 2);
    var rr = await w2.recognize(c2);
    c2.width = c2.height = 0;
    var inSpan = words.filter(function (wd) { return wd.x0 >= s.x0 && wd.x1 <= s.x1 && wd.y0 >= s.y0 - 2 && wd.y1 <= s.y1 + 2; });
    var paren = inSpan.some(function (wd) { return wd.text.indexOf('(') >= 0; });
    parts.push((paren || (bold && !bold[i]) ? VAR : bold ? MAIN : '') + ' ' + (rr.data.text || '').trim());
  }
  return { moves: parts.join(' '), marked: markedText(parts, spans, outer, img.width) };
}

/**
 * Words of a page with the diagrams blanked out ([{ text, conf, x0, y0, x1, y1 }] in the pixels of
 * img), the page text in reading order, the text of its moves, and the moves with the diagram
 * places and marks (scan/page-text.js).
 * @param {{ width: number, height: number, gray: Uint8ClampedArray }} img the page as scanned for the diagrams
 * @param {{ outer: { x: number, y: number, w: number, h: number } }[]} boards
 * Several pages may be read at once, each with an engine of its own. The result of a page does not
 * depend on the others: only the stock models need the alphabet of the pages before, and with them
 * the pages are read one after another, in the order they were asked for.
 * @param {{ hi: any, k: number, layer: any[]|null }|null} [text] a sharper picture of the page (k times) and its text layer
 */
export async function ocrPage(img, boards, text) {
  var hi = text && text.hi ? text.hi : img, k = text && text.hi ? text.k : 1;
  var rects = boards.map(function (b) { var o = b.outer; return { x: Math.round(o.x * k), y: Math.round(o.y * k), w: Math.round(o.w * k), h: Math.round(o.h * k) }; });
  var before = turn, done = function () {}, res;
  turn = new Promise(function (ok) { done = function () { ok(undefined); }; });
  /** @param {Engine|null} e @param {string} alphabet */
  function read(e, alphabet) { return readPageText(hi, rects, Object.assign({}, e ? ioOf(e) : NO_OCR, { textLayer: text ? text.layer : null, alphabet: alphabet, dpi: Math.round(200 * k) })); }
  try {
    // a page with a good text layer needs no OCR (and no OCR files)
    if (goodLayer(text && text.layer) || labelLayer(text && text.layer, rects)) res = await read(null, UNKNOWN);
    else {
      await leadReady();
      if (chessOff) { await before; res = await withEngine(function (e) { return read(e, bookAlphabet); }, PAGE_TEXT_WAIT); }
      else res = await withEngine(function (e) { return read(e, UNKNOWN); }, PAGE_TEXT_WAIT);
    }
    // the alphabet goes on in page order, whatever page was ready first
    var found = res.alphabet;
    before.then(function () { if (found !== UNKNOWN) bookAlphabet = found; done(); });
  } catch (err) { before.then(done); throw err; }
  // words back in the pixels of the page the diagrams were found on (diagram numbers)
  var words = res.words.map(function (w) { return { text: w.text, conf: w.conf, x0: w.x0 / k, y0: w.y0 / k, x1: w.x1 / k, y1: w.y1 / k }; });
  return { words: words, text: res.text, moves: res.moves, marked: res.marked, layer: !!res.layer };
}
