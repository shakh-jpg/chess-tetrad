// @ts-check
// Books of exercises: numbered diagrams («1» … «12», often anew in every «Тест № 5»), and at the end of
// the book their answers («№ 3 Соколов – Горный, Нижнеозёрск, 1968», then the solution). The page reader
// (scan/page-text.js) marks the headings and the answers with their numbers; before the games are
// read (scan/book-text.js bookStream) every answer is put right after its diagram, as if the
// book printed the solution there: the usual reading takes it from there.
//   ⓣ5  heading of a test: the numbers after it belong to test 5
//   ⓐ3  / ⓐ3{White=..&Black=..}  answer to diagram 3 begins
import { diagramNumber } from './moves.js';

export var TEST = 'ⓣ', ANSWER = 'ⓐ';
// (the marks of scan/segment.js and scan/book-text.js: book-text.js imports this file)
var DIAG = 'ⓓ', HEAD = 'ⓗ', RESULT = 'ⓡ';

/**
 * @typedef {{ text: string, x0: number, y0: number, x1: number, y1: number }} Word
 * @typedef {{ x: number, y: number, w: number, h: number }} Rect
 * @typedef {{ page: number, text: string, layer?: boolean, exercise?: boolean }} PageText
 * exercise: the text begins with a diagram whose answer follows
 */

var NUM = '(?:(?:№|N[oº°])\\s*)';
var TEST_RE = new RegExp('^(?:тест|test|урок|занятие|вариант|задание)\\s*' + NUM + '?(\\d{1,3})\\s*[.:]?$', 'i');
// «№ 3 Name …» or «594. Name …»
var ANSWER_RE = new RegExp('^(' + NUM + '\\s*\\d{1,4}\\.?|\\d{1,4}\\.)\\s*(?=\\S)(.*)$', 'i');
var YEAR_RE = /(?:^|[\s,(])(?:1[5-9]|20)\d\d(?=[\s,.)]|$)/;
var MOVE_RE = /[a-h][1-8]/;

/** The words of a page in lines, in reading order. @param {Word[]} words @returns {{ text: string, x0: number, y0: number, x1: number, y1: number }[]} */
function linesOf(words) {
  /** @type {any[]} */ var out = [];
  var prev = /** @type {Word|null} */ (null);
  words.forEach(function (w) {
    var ln = out[out.length - 1];
    if (!prev || w.x0 < prev.x0 || Math.abs((w.y0 + w.y1) / 2 - (prev.y0 + prev.y1) / 2) > (w.y1 - w.y0) * 0.7) out.push({ text: w.text, x0: w.x0, y0: w.y0, x1: w.x1, y1: w.y1 });
    else { ln.text += ' ' + w.text; ln.x1 = Math.max(ln.x1, w.x1); ln.y0 = Math.min(ln.y0, w.y0); ln.y1 = Math.max(ln.y1, w.y1); }
    prev = w;
  });
  return out;
}

/**
 * The headings of tests and the beginnings of answers among the words of a page. An answer begins with
 * its number and the players or the author with a year («№ 3 A – B, …, 1994», «594. A, 1970.», the
 * year may be on the next line).
 * @param {Word[]} words in reading order
 * @param {Word[]} across the same words with the page as one column: a heading stands in the middle of
 *   a page in two columns, half of it in each
 * @param {(lines: string[]) => string} tagsOf the header's tags as «{White=..}» (scan/page-text.js)
 * @returns {{ x0: number, y0: number, x1: number, y1: number, text: string }[]}
 */
export function answerMarks(words, across, tagsOf) {
  var lines = linesOf(words), out = /** @type {any[]} */ ([]);
  linesOf(across).concat(lines).forEach(function (ln) {
    var t = TEST_RE.exec(ln.text);
    if (t && !out.some(function (m) { return Math.abs(m.y0 - ln.y0) < 3 && m.x0 <= ln.x1 && m.x1 >= ln.x0; })) out.push({ x0: ln.x0, y0: ln.y0, x1: ln.x1, y1: ln.y1, text: TEST + (+t[1]) });
  });
  lines.forEach(function (ln, i) {
    var a = ANSWER_RE.exec(ln.text);
    if (!a || !/^[A-ZА-ЯЁa-zа-яё]/.test(a[2]) || MOVE_RE.test(a[2].split(/\s+/)[0])) return;
    var next = lines[i + 1] ? lines[i + 1].text : '', two = YEAR_RE.test(a[2]) ? [a[2]] : YEAR_RE.test(next) ? [a[2], next] : null;
    // («12. Конь …» of a paragraph has no year; a year far in the text is no heading)
    if (!two || MOVE_RE.test(two.join(' ')) || two.join(' ').length > 110) return;
    out.push({ x0: ln.x0, y0: ln.y0, x1: ln.x1, y1: ln.y1, text: ANSWER + (+a[1].replace(/\D/g, '')) + tagsOf(two) });
  });
  return out;
}

/**
 * The printed numbers of a page of exercises: one next to the upper left corner of every diagram,
 * each one more than another. Null when the page is not so (then scan/moves.js diagramNumber guesses
 * for every diagram). The ranks printed along a board («8», «7» … «1») are not numbers.
 * @param {Word[]} words @param {Rect[]} boards outer rectangles, in the pixels of the words
 * @returns {string[]|null}
 */
export function pageNumbers(words, boards) {
  if (boards.length < 2) return null;
  var nums = /** @type {number[]} */ ([]);
  for (var k = 0; k < boards.length; k++) {
    var o = boards[k], side = 0, best = 0, bestD = Infinity;
    words.forEach(function (w) {
      var m = new RegExp('^' + NUM + '?(\\d{1,4})[.)]?$', 'i').exec(w.text);
      if (!m || w.x1 < o.x - o.w * 0.3 || w.x0 > o.x + o.w * 0.3) return;
      var cy = (w.y0 + w.y1) / 2;
      if (w.x1 <= o.x + o.w * 0.03 && cy > o.y + o.h * 0.15 && cy < o.y + o.h && m[1].length === 1) side++;
      if (cy < o.y - o.h * 0.14 || cy > o.y + o.h * 0.15 || (w.x1 > o.x + o.w * 0.03 && cy > o.y)) return;
      var d = Math.abs(cy - o.y) + Math.abs(w.x1 - o.x);
      if (d < bestD) { bestD = d; best = +m[1]; }
    });
    if (!best || side >= 3) return null;
    nums.push(best);
  }
  var s = nums.slice().sort(function (a, b) { return a - b; });
  for (k = 1; k < s.length; k++) if (s[k] !== s[k - 1] + 1) return null;
  return nums.map(String);
}

/** The number printed at each diagram of a page. @param {Word[]} words @param {Rect[]} boards @returns {(string|null)[]} */
export function diagramNumbers(words, boards) {
  return pageNumbers(words, boards) || boards.map(function (b) { return diagramNumber(words, b); });
}

/** Signs of a symbol font alone (a diagram or its frame). @param {Word} w */
export function isFontSign(w) { return /^[\ue000-\uf8ff]+$/.test(w.text); }

/**
 * A page of exercises has few words, so scan/page-text.js goodLayer does not take its text layer;
 * but when that layer has the number of every diagram, it is the page's text.
 * @param {Word[]|null|undefined} words @param {Rect[]} boards
 */
export function labelLayer(words, boards) {
  if (!words) return false;
  // (a diagram may be set in a chess font: its signs, and the frame around it, are not words)
  var out = words.filter(function (w) { var x = (w.x0 + w.x1) / 2, y = (w.y0 + w.y1) / 2; return !boards.some(function (b) { return x > b.x && x < b.x + b.w && y > b.y && y < b.y + b.h; }); });
  return !out.some(function (w) { return /\ufffd/.test(w.text); }) && !!pageNumbers(out.filter(function (w) { return !isFontSign(w); }), boards);
}

// at least so many answers one after another, and so many of them with a diagram
var LEAST = 3;
var SPLIT = /(ⓣ\d+|ⓐ\d+(?:\{[^\s{}]*\})?|ⓓ\d+)/;

/**
 * The pages with every answer moved to its diagram; the marks are taken out. Without answers of
 * the scanned diagrams the text stays as it was.
 * @param {PageText[]} pages in book order @param {{ page: number, index: number, number?: string }[]} diagrams
 * @returns {PageText[]}
 */
export function placeAnswers(pages, diagrams) {
  if (!pages.some(function (p) { return p.text.indexOf(ANSWER) >= 0; })) return pages.some(function (p) { return p.text.indexOf(TEST) >= 0; }) ? pages.map(function (p) { return Object.assign({}, p, { text: unmark(p.text) }); }) : pages;
  /** @type {Object<string, string>} */ var numbers = {};
  diagrams.forEach(function (d) { if (d.number) numbers[d.page + ':' + d.index] = d.number; });
  // the diagrams by «test:number» (null: two of them), and the runs of answers with no diagram between
  /** @type {Object<string, string|null>} */ var at = {};
  /** @type {{ key: string, tags: string, page: number, text: { text: string, layer: boolean }[] }[][]} */ var runs = [];
  var test = '', run = /** @type {any[]|null} */ (null), parts = pages.map(function (p) { return p.text.split(SPLIT); });
  /** where the text of an answer was: page:part @type {Object<string, any>} */ var from = {};
  pages.forEach(function (p, pi) {
    var heads = parts[pi].filter(function (x) { return x.charAt(0) === TEST; }), boards = parts[pi].some(function (x) { return x.charAt(0) === DIAG; });
    // a heading in the middle of a page in two columns comes after the diagrams of the left one
    if (boards && heads.length === 1) test = heads[0].slice(1);
    parts[pi].forEach(function (x, k) {
      var c = x.charAt(0);
      if (c === TEST) { test = x.slice(1); if (run && !run.length) run = null; if (run) run.push(null); }
      else if (c === DIAG && k % 2) {
        run = null;
        var id = p.page + ':' + x.slice(1), n = numbers[id];
        if (n) { var key = test + ':' + n; at[key] = key in at ? null : id; }
      } else if (c === ANSWER) {
        var m = /** @type {RegExpExecArray} */ (/^ⓐ(\d+)(.*)$/.exec(x));
        if (!run) { run = []; runs.push(run); }
        run.push({ key: test + ':' + m[1], tags: m[2], page: p.page, text: [] });
        from[pi + ':' + k] = run;
      } else if (run && run.length && x) {
        var a = run[run.length - 1];
        if (a) a.text.push({ text: x, layer: !!p.layer });
        from[pi + ':' + k] = run;
      }
    });
  });
  /** @type {Object<string, any>} */ var put = {};
  var good = runs.filter(function (r) {
    var list = r.filter(Boolean), met = list.filter(function (a) { return at[a.key]; });
    if (list.length < LEAST || met.length < LEAST) return false;
    met.forEach(function (a) { var id = /** @type {string} */ (at[a.key]); put[id] = put[id] || a; });
    return true;
  });
  if (!good.length) return pages.map(function (p) { return Object.assign({}, p, { text: unmark(p.text) }); });
  var out = /** @type {PageText[]} */ ([]);
  pages.forEach(function (p, pi) {
    var text = '';
    /** @param {string} s @param {boolean} [layer] */
    function add(s, layer) { if (s) out.push({ page: p.page, text: s, layer: layer === undefined ? !!p.layer : layer }); }
    parts[pi].forEach(function (x, k) {
      if (from[pi + ':' + k] && good.indexOf(from[pi + ':' + k]) >= 0) return;
      var c = x.charAt(0), a = c === DIAG && k % 2 ? put[p.page + ':' + x.slice(1)] : null;
      if (c === TEST || c === ANSWER) return;
      if (!a) { text += x; return; }
      // «ⓓ3 1. … ?», the answer, the end: a game of its own
      add(text); text = '';
      var tail = String(parts[pi][k + 1] || '');
      out.push({ page: p.page, text: HEAD + a.tags + ' ' + x + ' ' + (/^[^ⓗⓡ]*/.exec(tail) || [''])[0], layer: !!p.layer, exercise: true });
      // the solution is in bold type with the author's lines in regular type, or all of it is in one
      // type (it differs from answer to answer): then all of it counts as the main type
      var bold = /ⓜ[^ⓜⓥ]*(^|[^\d])1\s*\./.test(a.text.map(function (/** @type {any} */ t) { return t.text; }).join(' '));
      a.text.forEach(function (/** @type {any} */ t) { add((bold ? '' : 'ⓜ ') + t.text.replace(/ⓗ(\{[^\s{}]*\})?|ⓡ/g, ' ').replace(/[ⓜⓥ]/g, bold ? '$&' : ' '), t.layer); });
      add(RESULT);
      parts[pi][k + 1] = tail.replace(/^[^ⓗⓡ]*/, '');
    });
    if (text || !out.length || out[out.length - 1].page !== p.page) out.push({ page: p.page, text: text, layer: !!p.layer });
  });
  return out;
}

/** @param {string} t */
function unmark(t) { return t.replace(/ⓣ\d+|ⓐ\d+(\{[^\s{}]*\})?/g, ' '); }
