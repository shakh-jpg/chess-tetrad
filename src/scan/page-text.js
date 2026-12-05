// @ts-check
// The text of a book page for the «text first» reader (scan/book-text.js), independent of the
// OCR engine (the app plugs in its tesseract.js workers, scan/ocr.js; local checks plug in theirs):
//  1. the page text layer when the PDF has a good one (no OCR at all), else
//  2. clean-up (scan/prep.js: binarise, despeckle, straighten), the diagrams blanked out;
//  3. columns found on the clean page; each column read on its own, line by line (a score table
//     in two columns stays row by row: «1. e2-e4 e7-e5»);
//  4. lines rebuilt from the word boxes (the OCR's own block order does not matter);
//  5. the stretches with moves read again with the alphabet of the book's moves (Latin, German
//     letters, Russian letters — detected from the words), parentheses kept;
//  6. results («1-0», «½-½») and game headers («Ласкер — Тарраш», «Partie 5») become marks.
// Out: the marked text (moves in reading order, ⓓk diagrams, ⓜ/ⓥ, ⓡ results, ⓗ headers).
import { prepare, columns, rotatePoint, regionOf } from './prep.js';
import { moveSpans, boldSpans, MAIN, VAR } from './moves.js';
import { DIAG } from './segment.js';
import { RESULT, HEAD, isResult } from './book-text.js';

/**
 * @typedef {{ text: string, conf?: number, x0: number, y0: number, x1: number, y1: number }} Word
 * @typedef {{ width: number, height: number, gray: Uint8ClampedArray }} Gray
 * @typedef {{ x: number, y: number, w: number, h: number }} Rect
 * @typedef {{ x0: number, x1: number, y0: number, y1: number }} Region
 * @typedef {{
 *   pass1: (img: Gray, r: Rect) => Promise<Word[]>,
 *   pass2: (img: Gray, r: Rect, scale: number, alphabet: string) => Promise<string>,
 *   textLayer?: Word[]|null, alphabet?: string, dpi?: number
 * }} TextIO
 */

/** Characters of the second pass per alphabet (the moves only, parentheses kept). */
export var ALPHABETS = {
  latin: 'abcdefgh12345678.!?:+-x=()KQRBNO0 ',
  german: 'abcdefgh12345678.!?:+-x=()KDTLSO0 ',
  russian: 'abcdefgh12345678.!?:+-x=()КрФЛСO0 '
};

/**
 * The letters of the moves on a page: German (S/L/T/D before a square), Russian (Кр/Ф/Л/С) or
 * Latin (also figurine books). @param {Word[]} words @param {string} [prev] the book's so far
 */
export function detectAlphabet(words, prev) {
  var de = 0, ru = 0, en = 0;
  words.forEach(function (w) {
    var t = w.text;
    if (/^[SLTD][a-h][1-8]/.test(t)) de++;
    else if (/^(Кр|Ф|Л|С)[a-h:]/.test(t) || /^К[a-h][1-8]/.test(t)) ru++;
    else if (/^[NQRB][a-h1-8x]?x?[a-h][1-8]/.test(t)) en++;
  });
  if (de >= 3 && de > ru && de > en) return 'german';
  if (ru >= 3 && ru > en) return 'russian';
  if (en >= 3) return 'latin';
  return prev || 'latin';
}

/** Is the PDF text layer worth using (enough words, some of them moves)? @param {Word[]|null|undefined} words */
export function goodLayer(words) {
  if (!words || words.length < 25) return false;
  var moves = words.filter(function (w) { return /[a-h][1-8]/.test(w.text); }).length;
  var junk = words.filter(function (w) { return /[�]|^[^\wА-Яа-яё♔-♟.,;:!?()«»—–-]+$/.test(w.text); }).length;
  return moves >= 3 && junk < words.length * 0.2;
}

/**
 * Words in reading order: per column, lines top to bottom (words of one line share the middle
 * height), words left to right. @param {Word[]} words @param {Region[]} cols regions in reading order (scan/prep.js columns)
 */
export function readingLines(words, cols) {
  var out = [];
  cols.forEach(function (c, ci) {
    var ws = words.filter(function (w) { return regionOf(cols, (w.x0 + w.x1) / 2, (w.y0 + w.y1) / 2) === ci; })
      .sort(function (a, b) { return (a.y0 + a.y1) - (b.y0 + b.y1); });
    /** @type {Word[][]} */ var lines = [];
    ws.forEach(function (w) {
      var cy = (w.y0 + w.y1) / 2, h = Math.max(4, w.y1 - w.y0);
      var ln = lines.find(function (l) { var m = l.my; return Math.abs(m - cy) < h * 0.6; });
      if (ln) { ln.push(w); /** @type {any} */ (ln).my = (/** @type {any} */ (ln).my * (ln.length - 1) + cy) / ln.length; }
      else { var nl = [w]; /** @type {any} */ (nl).my = cy; lines.push(nl); }
    });
    lines.sort(function (a, b) { return /** @type {any} */ (a).my - /** @type {any} */ (b).my; });
    lines.forEach(function (l) { l.sort(function (a, b) { return a.x0 - b.x0; }).forEach(function (w) { out.push(w); }); });
  });
  return out;
}

/**
 * Results and game headers among the words: [{ x0, y0, x1, y1, text: ⓡ|ⓗ }].
 * A header is a short line without moves with two names joined by a dash, or «Партия 5» / «Partie 5» / «Game 5».
 * @param {Word[]} words in reading order
 */
export function structureMarks(words) {
  var out = [], line = /** @type {Word[]} */ ([]);
  function flush() {
    if (!line.length) return;
    var text = line.map(function (w) { return w.text; }).join(' ');
    var moves = line.filter(function (w) { return /[a-h][1-8]/.test(w.text); }).length;
    var b = line.reduce(function (a, w) { return { x0: Math.min(a.x0, w.x0), y0: Math.min(a.y0, w.y0), x1: Math.max(a.x1, w.x1), y1: Math.max(a.y1, w.y1) }; }, { x0: 1e9, y0: 1e9, x1: 0, y1: 0 });
    var names = /(^|\s)[A-ZА-ЯЁ][a-zа-яёäöüß.]+,?(\s[A-ZА-ЯЁ]\.)*\s*[—–-]\s*[A-ZА-ЯЁ][a-zа-яёäöüß]+/.test(text);
    var numbered = /^(Партия|Partie|Game|Spiel|Party|№)\s*(№\s*)?\d+/i.test(text);
    if (!moves && line.length <= 10 && (names || numbered)) out.push(Object.assign(b, { text: HEAD }));
    line = [];
  }
  var prev = null;
  words.forEach(function (w) {
    if (prev && (w.x0 < prev.x0 || Math.abs((w.y0 + w.y1) / 2 - (prev.y0 + prev.y1) / 2) > (w.y1 - w.y0) * 0.7)) flush();
    prev = w; line.push(w);
    var t = w.text.replace(/[,;.]$/, '').replace(/^1\/2-1\/2$/, '½-½');
    if (isResult(t)) out.push({ x0: w.x0, y0: w.y0, x1: w.x1, y1: w.y1, text: RESULT });
  });
  flush();
  return out;
}

/**
 * Moves of a page in reading order with diagram places and marks. Columns by the gutter x.
 * @param {string[]} parts @param {{ x0: number, y0: number, x1: number, y1: number }[]} spans
 * @param {Rect[]} boards @param {{ x0: number, y0: number, x1: number, y1: number, text: string }[]} marks
 * @param {Region[]} cols regions in reading order
 */
export function markedPage(parts, spans, boards, marks, cols) {
  /** @param {number} x0 @param {number} x1 @param {number} y */
  function col(x0, x1, y) { return regionOf(cols, (x0 + x1) / 2, y); }
  var items = spans.map(function (s, i) { return { col: col(s.x0, s.x1, (s.y0 + s.y1) / 2), y: (s.y0 + s.y1) / 2, text: parts[i], o: i }; });
  boards.forEach(function (b, k) { items.push({ col: col(b.x, b.x + b.w, b.y + b.h / 2), y: b.y + b.h / 2, text: DIAG + k, o: -1 }); });
  marks.forEach(function (m) { items.push({ col: col(m.x0, m.x1, (m.y0 + m.y1) / 2), y: (m.y0 + m.y1) / 2, text: m.text, o: m.text === HEAD ? -2 : 1e6 }); });
  items.sort(function (a, b) { return a.col - b.col || a.y - b.y || a.o - b.o; });
  return items.map(function (x) { return x.text; }).join(' ');
}

/**
 * Reads a page. img: the page at text resolution; boards: the diagrams' outer rectangles in its
 * pixels, in the app's order (ⓓk = boards[k]).
 * @param {Gray} img @param {Rect[]} boards @param {TextIO} io
 * @returns {Promise<{ words: Word[], text: string, moves: string, marked: string, alphabet: string, cols: number, deg: number, layer: boolean }>}
 */
export async function readPageText(img, boards, io) {
  var layer = goodLayer(io.textLayer), deg = 0, cols = [{ x0: 0, x1: img.width, y0: 0, y1: img.height }], words, clean = img;
  var bx = boards.map(function (b) { return b; });
  if (layer) {
    words = /** @type {Word[]} */ (io.textLayer).filter(function (w) { return !bx.some(function (b) { return inside(w, b); }); });
  } else {
    var p = prepare(img);
    clean = p.img; deg = p.deg;
    // boards in the straightened page
    bx = boards.map(function (b) {
      var c = rotatePoint(b.x + b.w / 2, b.y + b.h / 2, img.width, img.height, deg);
      return { x: Math.round(c.x - b.w / 2), y: Math.round(c.y - b.h / 2), w: b.w, h: b.h };
    });
    var g = clean.gray, w = clean.width;
    bx.forEach(function (b) {
      for (var y = Math.max(0, b.y - 6); y < Math.min(clean.height, b.y + b.h + 6); y++) for (var x = Math.max(0, b.x - 6); x < Math.min(w, b.x + b.w + 6); x++) g[y * w + x] = 255;
    });
    cols = columns(clean);
    words = [];
    for (var i = 0; i < cols.length; i++) {
      var r = { x: cols[i].x0, y: cols[i].y0, w: cols[i].x1 - cols[i].x0, h: cols[i].y1 - cols[i].y0 };
      var ws = await io.pass1(clean, r);
      ws.forEach(function (wd) { words.push(wd); });
    }
  }
  if (layer && boards.length) {
    // columns of a text-layer page: from the word boxes
    var mid = img.width / 2, across = words.filter(function (wd) { return wd.x0 < mid - 10 && wd.x1 > mid + 10; }).length;
    if (across < words.length * 0.05 && words.some(function (wd) { return wd.x0 > mid; })) cols = [{ x0: 0, x1: mid, y0: 0, y1: img.height }, { x0: mid, x1: img.width, y0: 0, y1: img.height }];
  }
  var ordered = readingLines(words, cols);
  var alphabet = detectAlphabet(ordered, io.alphabet);
  var spans = moveSpans(ordered), parts = [];
  var bold = spans.length ? boldSpans(clean, ordered, spans) : null;
  var scale = Math.max(1, 400 / (io.dpi || 300));
  for (var k = 0; k < spans.length; k++) {
    var s = spans[k], txt;
    var inSpan = ordered.filter(function (wd) { return wd.x0 >= s.x0 && wd.x1 <= s.x1 && wd.y0 >= s.y0 - 2 && wd.y1 <= s.y1 + 2; });
    if (layer) txt = inSpan.map(function (wd) { return wd.text; }).join(' ');
    else {
      var pad = 6, x0 = Math.max(0, s.x0 - pad), y0 = Math.max(0, s.y0 - pad);
      txt = (await io.pass2(clean, { x: x0, y: y0, w: Math.min(clean.width - x0, s.x1 - s.x0 + 2 * pad), h: Math.min(clean.height - y0, s.y1 - s.y0 + 2 * pad) }, scale, alphabet)).trim();
    }
    parts.push((bold ? (bold[k] ? MAIN : VAR) : '') + ' ' + txt);
  }
  var marks = structureMarks(ordered);
  var marked = markedPage(parts, spans, bx, marks, cols);
  return { words: ordered, text: ordered.map(function (wd) { return wd.text; }).join(' '), moves: parts.join(' '), marked: marked, alphabet: alphabet, cols: cols.length, deg: deg, layer: layer };
}

/** @param {Word} w @param {Rect} b */
function inside(w, b) { var cx = (w.x0 + w.x1) / 2, cy = (w.y0 + w.y1) / 2; return cx > b.x && cx < b.x + b.w && cy > b.y && cy < b.y + b.h; }
