// Text recognition of scanned pages (stage C): tesseract.js (Apache-2.0) with Russian + English
// data, all served by the app itself from ocr/ (no CDN, nothing leaves the device). Loaded only
// when a scanned book is read with moves; the service worker caches the files on first use, so
// it works offline afterwards. Runs in tesseract's own Web Workers.
// What is read and how (clean-up, columns, the book's alphabet, results and headers) is in
// scan/page-text.js; this file only plugs the workers in.
import { grayToCanvas } from './recognize.js';
import { readPageText, ALPHABETS } from './page-text.js';

var workerP = null, latinP = null, russianP = null, latinList = '';
// the book's alphabet so far (Latin, German, Russian letters): the next page starts from it
var bookAlphabet = '';

function base() { return new URL((import.meta.env && import.meta.env.BASE_URL || './') + 'ocr/', location.href).href; }

/** The first-pass worker (created once): Russian + English, one column at a time. @param {(m: any) => void} [onLog] */
export function ocrReady(onLog) {
  if (!workerP) {
    workerP = (async function () {
      var T = await import('tesseract.js');
      var b = base();
      var w = await T.createWorker(['rus', 'eng'], T.OEM.LSTM_ONLY, {
        workerPath: b + 'worker.min.js', corePath: b, langPath: b + 'lang', gzip: true, workerBlobURL: false,
        logger: function (m) { if (onLog) onLog(m); }
      });
      // columns are found before (scan/prep.js): each is read line by line
      await w.setParameters({ tessedit_pageseg_mode: T.PSM.SINGLE_COLUMN, preserve_interword_spaces: '1', user_defined_dpi: '300' });
      return w;
    })();
    workerP.catch(function () { workerP = null; });
  }
  return workerP;
}

// Second pass over the stretches with moves: only the characters of moves, one line at a time.
// Figurines are not in Tesseract's alphabet: they come out as digits or vanish, and the rules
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

/** Stops the OCR workers (frees their memory). */
export async function ocrClose() {
  var ps = [workerP, latinP, russianP]; workerP = latinP = russianP = null; bookAlphabet = '';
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
  return { words: words, text: res.text, moves: res.moves, marked: res.marked };
}
