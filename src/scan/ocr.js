// Text recognition of scanned pages (stage C): tesseract.js (Apache-2.0) with Russian + English
// data, all served by the app itself from ocr/ (no CDN, nothing leaves the device). Loaded only
// when a scanned book is read with moves; the service worker caches the files on first use, so
// it works offline afterwards. Runs in tesseract's own Web Workers.
// What is read and how (clean-up, columns, the book's alphabet, results and headers) is in
// scan/page-text.js; this file only plugs the workers in.
import { grayToCanvas } from './recognize.js';
import { readPageText, ALPHABETS } from './page-text.js';
import { moveSpans, boldSpans, MAIN, VAR } from './moves.js';
import { markedText } from './segment.js';

var workerP = null, latinP = null, russianP = null, latinList = '', chessP = null, chessOff = false;
// the book's alphabet so far (Latin, German, Russian letters): the next page starts from it
var bookAlphabet = '';

function base() { return new URL((import.meta.env && import.meta.env.BASE_URL || './') + 'ocr/', location.href).href; }

// How long the first load of the OCR files may take (≈17 MB on the first scan; a slow phone
// network included). tesseract.js never answers when its worker script fails to load, so without
// a limit an offline first scan would wait forever.
export var OCR_LOAD_WAIT = 180000;

/** The first-pass worker (created once): Russian + English, one column at a time. @param {(m: any) => void} [onLog] */
export function ocrReady(onLog) {
  if (!workerP) {
    workerP = (async function () {
      var T = await import('tesseract.js');
      var b = base();
      // a missing worker script (offline, not cached yet) fails here at once instead of hanging
      var head = await fetch(b + 'worker.min.js').catch(function () { return null; });
      var type = head ? head.headers.get('content-type') || '' : '';
      if (!head || !head.ok || /text\/html/.test(type)) throw new Error('ocr files');
      var make = T.createWorker(['rus', 'eng'], T.OEM.LSTM_ONLY, {
        workerPath: b + 'worker.min.js', corePath: b, langPath: b + 'lang', gzip: true, workerBlobURL: false,
        logger: function (m) { if (onLog) onLog(m); }
      });
      var late = false;
      make.then(function (x) { if (late) x.terminate(); }, function () { /* the race below reports it */ });
      var w = await Promise.race([make, new Promise(function (_, fail) { setTimeout(function () { late = true; fail(new Error('ocr files: too slow')); }, OCR_LOAD_WAIT); })]);
      // columns are found before (scan/prep.js): each is read line by line
      await w.setParameters({ tessedit_pageseg_mode: T.PSM.SINGLE_COLUMN, preserve_interword_spaces: '1', user_defined_dpi: '300' });
      return w;
    })();
    workerP.catch(function () { workerP = null; });
  }
  return workerP;
}

// Second pass over the stretches with moves (stock models, when ours does not load): only the
// characters of moves, one line at a time. Figurines are not in Tesseract's alphabet: they come out as digits or vanish, and the rules
// restore them (scan/moves.js); the squares, though, read much better than in the first pass.
function secondReady(russian) {
  var make = async function (langs, list) {
    var T = await import('tesseract.js');
    var b = base();
    var w = await T.createWorker(langs, T.OEM.LSTM_ONLY, { workerPath: b + 'worker.min.js', corePath: b, langPath: b + 'lang', gzip: true, workerBlobURL: false });
    await w.setParameters({ tessedit_pageseg_mode: T.PSM.SINGLE_LINE, tessedit_char_whitelist: list, user_defined_dpi: '400' });
    return w;
  };
  if (russian) {
    if (!russianP) { russianP = make(['rus', 'eng'], ALPHABETS.russian); russianP.catch(function () { russianP = null; }); }
    return russianP;
  }
  if (!latinP) { latinList = ALPHABETS.latin; latinP = make('eng', latinList); latinP.catch(function () { latinP = null; }); }
  return latinP;
}

// The second pass reads with our own model when it loads (13.12): tessdata_best rus fine-tuned on
// made-up chess lines (local-e2e/tess-train, only free fonts and generated games, nothing from
// real books). It knows figurines, Latin and Russian piece letters, so no character list is set
// (on held-out made-up lines it reads moves better without one). If it fails to load, the stock
// eng / rus+eng workers below are used, as before.
var CHESS_WAIT = 60000;
function chessReady() {
  if (!chessP) {
    chessP = (async function () {
      var T = await import('tesseract.js');
      var b = base();
      // tesseract never answers on a file that is not a model (a host may send its page instead of
      // a missing file): check it is not a page first (gzip, or unpacked by the host on the way:
      // both are fine), and give up on a load that takes too long
      var res = await fetch(b + 'lang/chess.traineddata.gz');
      var head = new Uint8Array(await res.arrayBuffer(), 0, 16);
      var start = String.fromCharCode.apply(null, Array.from(head)).trim().toLowerCase();
      if (!res.ok || head.length < 16 || /text\/html/.test(res.headers.get('content-type') || '') || start.charAt(0) === '<') throw new Error('no moves model');
      // cacheMethod 'none': the service worker keeps the file; tesseract's own cache would keep an old model
      var make = T.createWorker('chess', T.OEM.LSTM_ONLY, { workerPath: b + 'worker.min.js', corePath: b, langPath: b + 'lang', gzip: true, workerBlobURL: false, cacheMethod: 'none' });
      var late = new Promise(function (_, fail) { setTimeout(function () { fail(new Error('moves model: too slow')); }, CHESS_WAIT); });
      make.then(function (w) { if (chessOff) w.terminate(); }, function () { /* the race below reports it */ });
      var w = await Promise.race([make, late]);
      await w.setParameters({ tessedit_pageseg_mode: T.PSM.SINGLE_LINE, user_defined_dpi: '400' });
      return w;
    })();
    chessP.catch(function () { chessP = null; chessOff = true; });
  }
  return chessP;
}

/** Stops the OCR workers (frees their memory). */
export async function ocrClose() {
  var ps = [workerP, latinP, russianP, chessP]; workerP = latinP = russianP = chessP = null; bookAlphabet = '';
  for (var i = 0; i < ps.length; i++) { if (ps[i]) { try { (await ps[i]).terminate(); } catch (e) { /* already gone */ } } }
}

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

var io = {
  pass1: async function (img, r) {
    var w = await ocrReady(), cv = canvasOf(img, r, 1);
    var res = await w.recognize(cv, {}, { text: true, blocks: true });
    cv.width = cv.height = 0;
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
    if (!chessOff) {
      var wc = null;
      try { wc = await chessReady(); } catch (e) { chessOff = true; }
      if (wc) {
        var cc = canvasOf(img, r, scale);
        var rc = await wc.recognize(cc);
        cc.width = cc.height = 0;
        return rc.data.text || '';
      }
    }
    var w = await secondReady(alphabet === 'russian');
    if (alphabet !== 'russian') {
      var list = ALPHABETS[alphabet] || ALPHABETS.latin;
      if (list !== latinList) { await w.setParameters({ tessedit_char_whitelist: list }); latinList = list; }
    }
    var cv = canvasOf(img, r, scale);
    var res = await w.recognize(cv);
    cv.width = cv.height = 0;
    return res.data.text || '';
  }
};

// ---------- the older reading of a page (before 05.12: the whole page at 200 dpi, Tesseract's
// own layout, moves read again in English letters). The reading by the diagram links
// (scan/game-moves.js) was tuned on this text and links diagrams better with it than with the
// text above, so both are kept (scan/best-of.js takes the better reading per game). The same
// workers are used with their old settings for the time of the call.
var LINKS_WHITELIST = 'abcdefgh12345678.!?:+-x=KQRBNO0 ';

/**
 * The page's moves with the diagram places, read the older way.
 * @param {{ width: number, height: number, gray: Uint8ClampedArray }} img the page at 200 dpi
 * @param {{ outer: { x: number, y: number, w: number, h: number } }[]} boards
 * @returns {Promise<{ moves: string, marked: string }>}
 */
export async function ocrPageLinks(img, boards) {
  var T = await import('tesseract.js');
  var w = await ocrReady();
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
  var w2 = await secondReady(false), parts = [];
  if (latinList !== LINKS_WHITELIST) { await w2.setParameters({ tessedit_char_whitelist: LINKS_WHITELIST }); latinList = LINKS_WHITELIST; }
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
 * @param {{ hi: any, k: number, layer: any[]|null }|null} [text] a sharper picture of the page (k times) and its text layer
 */
export async function ocrPage(img, boards, text) {
  var hi = text && text.hi ? text.hi : img, k = text && text.hi ? text.k : 1;
  var rects = boards.map(function (b) { var o = b.outer; return { x: Math.round(o.x * k), y: Math.round(o.y * k), w: Math.round(o.w * k), h: Math.round(o.h * k) }; });
  var res = await readPageText(hi, rects, Object.assign({}, io, { textLayer: text ? text.layer : null, alphabet: bookAlphabet, dpi: Math.round(200 * k) }));
  bookAlphabet = res.alphabet;
  // words back in the pixels of the page the diagrams were found on (diagram numbers)
  var words = res.words.map(function (w) { return { text: w.text, conf: w.conf, x0: w.x0 / k, y0: w.y0 / k, x1: w.x1 / k, y1: w.y1 / k }; });
  return { words: words, text: res.text, moves: res.moves, marked: res.marked, layer: !!res.layer };
}
