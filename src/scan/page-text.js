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
import { moveSpans, wideSpans, boldSpans, tidyFigurines, MAIN, VAR } from './moves.js';
import { DIAG } from './segment.js';
import { RESULT, HEAD, isResult } from './book-text.js';
import { answerMarks, labelLayer, isFontSign, TEST, ANSWER } from './answers.js';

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

// A name in a header: a capitalised word («Соколов», «Ван», «Sokol»), initials allowed («А.»), or all capitals («СОКОЛОВ»).
var NAME = "[A-ZА-ЯЁ](?:[A-ZА-ЯЁ'’-]{2,}|[a-zа-яёäöüßéè'’.-]*)";
var NAMES = '(' + NAME + '(?:\\s+' + NAME + '){0,3})';
// the dash between the players: a long dash, or a hyphen with spaces (a hyphen inside a word is a compound name)
var DASH = '(?:\\s*[—–−]+\\s*|\\s+-+\\s+)';
// «5.» or «№ 5» may lead the names
var LEAD = '((?:№\\s*)?\\d{1,3}[.)]?\\s+)?';
// «Имя Фамилия – Имя Фамилия» as the whole first line (after the names: a comma, a place, a year)
var NAMES_RE = new RegExp('^' + LEAD + NAMES + ',?' + DASH + NAMES + '(?=[\\s,.;:]|$)');
// the first line ends with the dash: the second player is on the next line
var NAMES_OPEN_RE = new RegExp('^' + LEAD + NAMES + ',?' + '\\s*(?:[—–−]+|-+)\\s*$');
var NUMBERED_RE = /^(Партия|Partie|Game|Spiel|Party|№)\s*(№\s*)?\d+/i;
/** «Партия 5», «№ 46. Испанская партия» (a bare «№ 75» is a diagram's number, not a header). @param {string} t */
function numbered(t) { return NUMBERED_RE.test(t) && !/^№\s*\d+[.)]?\s*$/.test(t); }
// «Ne 72. …», «Me 73. …»: the sign «№» misread; taken for one only over a line of names
var MISREAD_RE = /^[NMМJ][a-zа-я°]{1,2}\s*(?=\d{1,3}\.\s*[A-ZА-ЯЁ])/;
// words of a heading in capitals that are no players («КОРОЛЬ — ЛАДЬЯ», «ГЛАВА 2 — ДЕБЮТ»)
var NOT_NAMES_RE = /^(КОРОЛ|ФЕРЗ|ЛАД|СЛОН|КОН[ЬИЕЯ]|ПЕШ|ФИГУР|ГЛАВ|ЧАСТ|РАЗДЕЛ|УРОК|ТЕСТ|ТЕМА|ДЕБЮТ|НАЧАЛ|МИТТЕЛ|ЭНДШП|ОКОНЧ|ЗАЩИТ|ГАМБИТ|ПАРТИ|СИСТЕМ|ВАРИАНТ|АТАК|БЕЛЫ|ЧЕРНЫ|ЧЁРНЫ|ТУР$|ТУРНИР|ХОД|МАТ$|ШАХ|ЗАДАЧ|ОТВЕТ|РЕШЕН|СОДЕРЖ|ОГЛАВ|ПРЕДИС|KING|QUEEN|ROOK|BISHOP|KNIGHT|PAWN|CHAPTER|PART|GAME|OPENING|DEFEN|GAMBIT|ATTACK|WHITE|BLACK|ENDGAME|ENDING|CHESS|SOLUTION|CONTENT|INTRO|INDEX|TEST|LESSON)/;
// capitals the OCR takes for Latin ones of the same shape («KOPHEB»)
var ALIKE = { A: 'А', B: 'В', C: 'С', E: 'Е', H: 'Н', K: 'К', M: 'М', O: 'О', P: 'Р', T: 'Т', X: 'Х', Y: 'У' };

// countries written by their first letters: they stay in capitals
var COUNTRY_RE = /^(СССР|РСФСР|УССР|БССР|США|ФРГ|ГДР|ЧССР|USSR|RSFSR|USA|FRG|GDR|BRD|DDR|UK)$/;

/**
 * A player's name as it is shown: capitals to «Соколов», Latin look-alikes to Cyrillic in a Russian header.
 * '' when a word in capitals of a Russian header is Latin and has no Cyrillic twin (it was misread).
 * @param {string} name @param {boolean} russian
 */
function nameOf(name, russian) {
  var bad = false, out = name.split(' ').map(function (w) {
    if (!/^[A-ZА-ЯЁ][A-ZА-ЯЁ'’-]{2,}$/.test(w) || COUNTRY_RE.test(w)) return w;
    if (russian && /[A-Z]/.test(w)) { w = w.replace(/[A-Z]/g, function (c) { return /** @type {any} */ (ALIKE)[c] || c; }); if (/[A-Z]/.test(w)) bad = true; }
    return w.split('-').map(function (p) { return p.charAt(0) + p.slice(1).toLowerCase(); }).join('-');
  }).join(' ');
  return bad ? '' : out;
}
/** Are the names of a header line words of a chapter's heading? @param {string} t */
function heading(t) { return t.split(/[^A-Za-zА-Яа-яЁё]+/).some(function (w) { return w.length > 2 && w === w.toUpperCase() && NOT_NAMES_RE.test(w); }); }
var YEAR_RE = /(^|[\s,(])((?:1[5-9]|20)\d\d)(?=[\s,.)]|$)/;

/**
 * The PGN tags of a header block (its lines, top to bottom): White and Black from «A – B» on the
 * first line (or «A –» / «B» on two), then the place and the year from the line with a year (an
 * event may stand before the place). Only these facts are kept, never other words of the book.
 * @param {string[]} lines
 * A line «№ 5. …» may stand over the names: its number is kept too (No).
 * @returns {{ White?: string, Black?: string, Site?: string, Event?: string, Date?: string, No?: string }}
 */
export function headerTags(lines) {
  var ls = lines.map(function (l) { return String(l).replace(/\s+/g, ' ').trim(); }).filter(Boolean), out = /** @type {any} */ ({});
  var russian = (ls.join(' ').match(/[А-Яа-яЁё]/g) || []).length >= 3;
  if (ls.length > 1 && MISREAD_RE.test(ls[0]) && (NAMES_RE.test(ls[1]) || NAMES_OPEN_RE.test(ls[1]))) ls[0] = ls[0].replace(MISREAD_RE, '№ ');
  if (ls.length && numbered(ls[0])) {
    out.No = String(+(/\d+/.exec(ls[0]) || [''])[0]);
    if (ls.length > 1 && (NAMES_RE.test(ls[1]) || (ls.length > 2 && NAMES_OPEN_RE.test(ls[1])))) ls.shift();
  }
  var rest = '', m = ls.length ? NAMES_RE.exec(ls[0]) : null, o = ls.length ? NAMES_OPEN_RE.exec(ls[0]) : null;
  /** @param {string} s */
  function clean(s) { return nameOf(s.replace(/[,.;:]+$/, '').trim(), russian); }
  if (m) { out.White = clean(m[2]); out.Black = clean(m[3]); rest = [ls[0].slice(m[0].length)].concat(ls.slice(1)).join(', '); }
  else if (o && ls.length > 1) {
    var b = new RegExp('^' + NAMES + '(?=[\\s,.;:]|$)').exec(ls[1]);
    out.White = clean(o[2]); if (b) out.Black = clean(b[1]);
    rest = [b ? ls[1].slice(b[0].length) : ls[1]].concat(ls.slice(2)).join(', ');
  } else if (ls.length && numbered(ls[0])) rest = [ls[0].replace(NUMBERED_RE, '')].concat(ls.slice(1)).join(', ');
  rest = rest.replace(/^[\s,.;:]+/, '').replace(/(,\s*)+/g, ', ');
  var y = YEAR_RE.exec(rest);
  if (y) {
    out.Date = y[2] + '.??.??';
    // «Город (3) 1971»: the round in parentheses is not part of the place
    var before = rest.slice(0, y.index + y[1].length).replace(/[\s,.(]+$/, '').replace(/\s*\(\s*\d{1,2}\s*\)$/, '').trim();
    // «Кубок озёр, Нижнеозёрск»: the event, then the place (the last part before the year)
    var parts = before.split(/,\s*/).map(clean).filter(Boolean);
    if (parts.length) out.Site = parts.pop();
    if (parts.length) out.Event = parts.join(', ');
  }
  Object.keys(out).forEach(function (k) { out[k] = String(out[k]).slice(0, 60); if (!out[k]) delete out[k]; });
  return out;
}

/** The header mark with its tags: «ⓗ{White=..&Black=..}» (no spaces: one word of the page text). @param {Object<string, string>} tags */
export function headerMark(tags) {
  var keys = Object.keys(tags || {}).filter(function (k) { return tags[k]; });
  return HEAD + (keys.length ? '{' + keys.map(function (k) { return k + '=' + encodeURIComponent(tags[k]); }).join('&') + '}' : '');
}

// a title with a game's number, the sign «№» misread or not («№ 70», «Partie 7. …», «Ne 70»)
var TITLE_RE = /^(?:(?:Партия|Partie|Game|Spiel|Party)\s*(?:№\s*)?|№\s*|[NМM][eе°о]\s*)(\d{1,3})(?=[.,)\s]|$)[.,)]?\s*/;
var ALONE_RE = new RegExp('^(?:[A-ZА-ЯЁ][.]\\s*){0,2}' + NAME + '(?:\\s+' + NAME + ')?$');
/**
 * The two names of a line that holds nothing else, far apart («Соколов.      Горный.»), or null.
 * @param {Word[]} ws the words of the line
 */
function twoNames(ws) {
  if (ws.length < 2 || ws.length > 6) return null;
  var at = 0, wide = 0, next = 0;
  for (var i = 1; i < ws.length; i++) { var gap = ws[i].x0 - ws[i - 1].x1; if (gap > wide) { next = wide; wide = gap; at = i; } else next = Math.max(next, gap); }
  var h = quantile(ws.map(function (w) { return w.y1 - w.y0; }), 0.5);
  if (wide < 2 * h || wide < 3 * next) return null;
  var names = [ws.slice(0, at), ws.slice(at)].map(function (part) { return part.map(function (w) { return w.text; }).join(' ').replace(/[.,:;]+$/, ''); });
  return names.every(function (n) { return ALONE_RE.test(n) && /[A-Za-zА-Яа-яЁё]{3}/.test(n) && !heading(n); }) ? names : null;
}

/** @param {number[]} xs @param {number} q */
function quantile(xs, q) { var s = xs.slice().sort(function (a, b) { return a - b; }); return s.length ? s[Math.min(s.length - 1, Math.floor(q * s.length))] : 0; }

/**
 * Results and game headers among the words: [{ x0, y0, x1, y1, text: ⓡ|ⓗ{tags} }].
 * A header is a block of 1–5 short lines without moves, set apart from the text around it
 * (centred in its column, or with space above it, or first in the column), that starts with two
 * names joined by a dash («Соколов – Горный», the dash may end the line) or with «Партия 5» /
 * «Partie 5» / «Game 5». A reference to another game inside a paragraph («…в партии Иванов –
 * Петров, 1950…») is not one: its line is a full line of the paragraph and other words lead.
 * @param {Word[]} words in reading order @param {{ cols?: Region[] }} [opts] the page's columns
 */
export function structureMarks(words, opts) {
  var cols = opts && opts.cols && opts.cols.length ? opts.cols : null;
  /** @type {{ ws: Word[], text: string, x0: number, x1: number, y0: number, y1: number, col: number, moves: number }[]} */ var lines = [];
  var out = [], line = /** @type {Word[]} */ ([]);
  function flush() {
    if (!line.length) return;
    var b = line.reduce(function (a, w) { return { x0: Math.min(a.x0, w.x0), y0: Math.min(a.y0, w.y0), x1: Math.max(a.x1, w.x1), y1: Math.max(a.y1, w.y1) }; }, { x0: 1e9, y0: 1e9, x1: 0, y1: 0 });
    lines.push({ ws: line, text: line.map(function (w) { return w.text; }).join(' '), x0: b.x0, x1: b.x1, y0: b.y0, y1: b.y1,
      col: cols ? regionOf(cols, (b.x0 + b.x1) / 2, (b.y0 + b.y1) / 2) : 0, moves: line.filter(function (w) { return /[a-h][1-8]/.test(w.text); }).length });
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
  // a dash is a thin word: its middle is off the line's, and it was put on a line of its own
  for (var q = lines.length - 1; q >= 0; q--) {
    var dl = lines[q], my = (dl.y0 + dl.y1) / 2;
    if (dl.ws.length !== 1 || !/^[—–−-]+$/.test(dl.text)) continue;
    var home = lines.slice(Math.max(0, q - 2), q + 3).find(function (ln) {
      return ln !== dl && ln.col === dl.col && my > ln.y0 && my < ln.y1 && !ln.ws.some(function (w) { return w.x0 < dl.x1 && w.x1 > dl.x0; });
    });
    if (!home) continue;
    home.ws = home.ws.concat(dl.ws).sort(function (a, b) { return a.x0 - b.x0; });
    home.text = home.ws.map(function (w) { return w.text; }).join(' '); home.x0 = Math.min(home.x0, dl.x0); home.x1 = Math.max(home.x1, dl.x1);
    lines.splice(q, 1);
  }
  // the text column of each line: its margins and the usual line pitch (from the full lines)
  /** @type {Object<number, { l: number, r: number, pitch: number }>} */ var geo = {};
  lines.forEach(function (ln) { if (!geo[ln.col]) geo[ln.col] = { l: 0, r: 0, pitch: 0 }; });
  Object.keys(geo).forEach(function (k) {
    var ls = lines.filter(function (ln) { return ln.col === +k; });
    var gaps = [];
    for (var i = 1; i < ls.length; i++) { var d = ls[i].y0 - ls[i - 1].y0; if (d > 0) gaps.push(d); }
    geo[+k] = { l: quantile(ls.map(function (ln) { return ln.x0; }), 0.1), r: quantile(ls.map(function (ln) { return ln.x1; }), 0.9), pitch: quantile(gaps, 0.5) };
  });
  /** @param {number} i */
  function setApart(i) {
    var ln = lines[i], g = geo[ln.col], w = Math.max(1, g.r - g.l), pv = i > 0 && lines[i - 1].col === ln.col ? lines[i - 1] : null;
    var centred = ln.x0 - g.l > 0.06 * w && g.r - ln.x1 > 0.06 * w;
    var short = ln.x1 - ln.x0 < 0.85 * w;
    var spaceAbove = !pv || (g.pitch > 0 && ln.y0 - pv.y0 > 1.45 * g.pitch);
    return centred || (short && spaceAbove) || !pv;
  }
  /** A short line without moves; parentheses only below the first line («Город (3) 1971»). @param {number} i @param {boolean} [below] */
  function headish(i, below) { var ln = lines[i]; return !ln.moves && ln.ws.length <= 10 && (below || !/[()]/.test(ln.text)); }
  /** «№ 5. …» with space above it and the names on the next line: a header also when it is as wide as its column. @param {number} i */
  function titled(i) {
    var a = lines[i], b = lines[i + 1], pv = i > 0 && lines[i - 1].col === a.col ? lines[i - 1] : null, g = geo[a.col];
    return !!b && b.col === a.col && (numbered(a.text) || MISREAD_RE.test(a.text)) && NAMES_RE.test(b.text) && !heading(b.text) && headish(i + 1) && (!pv || (g.pitch > 0 && a.y0 - pv.y0 > 1.45 * g.pitch));
  }
  // «Партия 5» over two names set apart, each over its column of moves («Соколов.      Горный.»): no dash between them
  /** @type {Object<number, boolean>} */ var paired = {};
  lines.forEach(function (ln, k) {
    // (the title may stand over the whole page, the names at the top of its first column)
    var b = lines[k + 1], n = TITLE_RE.exec(ln.text), near = !!b && b.y0 > ln.y0 && b.y0 - ln.y0 < 3 * (ln.y1 - ln.y0);
    var names = n && b && (b.col === ln.col || near) && headish(k) && headish(k + 1) ? twoNames(b.ws) : null;
    if (!n || !b || !names) return;
    paired[k] = true;
    b.text = names.join(' — ');
    if (!numbered(ln.text)) ln.text = 'Партия ' + n[1] + '. ' + ln.text.slice(n[0].length);
  });
  for (var i = 0; i < lines.length; i++) {
    if (!headish(i) || !(setApart(i) || titled(i) || paired[i])) continue;
    // the block: the next short lines of the same column, close below, set apart too (centred or short)
    var block = [i];
    for (var j = i + 1; j < lines.length && block.length < 5; j++) {
      var a = lines[j - 1], c = lines[j], g = geo[c.col];
      if ((c.col !== a.col && !(j === i + 1 && paired[i])) || !headish(j, true) || (g.pitch > 0 && c.y0 - a.y0 > (j === i + 1 && paired[i] ? 2.4 : 1.6) * g.pitch)) break;
      // centred (a little space on both sides; a paragraph line touches the right margin)
      var w = Math.max(1, g.r - g.l);
      if (!(c.x0 - g.l > 0.03 * w && g.r - c.x1 > 0.03 * w) && !(j === i + 1 && (titled(i) || paired[i]))) break;
      block.push(j);
    }
    var texts = block.map(function (k) { return lines[k].text; });
    // «Партия 5» may stand over the names; the names are the first words after it: «A – B» on one
    // line, or «A –» and «B» on two
    var lead = numbered(texts[0]) || (texts.length > 1 && MISREAD_RE.test(texts[0]) && NAMES_RE.test(texts[1]) && !heading(texts[1])) ? 1 : 0, at = texts[lead] || '';
    var nm = heading(at) ? 0 : NAMES_RE.test(at) ? 1 : NAMES_OPEN_RE.test(at) && texts.length > lead + 1 && /^[A-ZА-ЯЁ]/.test(texts[lead + 1]) ? 2 : 0;
    var used = lead + nm;
    // then up to two lines that end with the line holding the year (an event, a place and year)
    for (var u = used; u < block.length && u < used + 2; u++) if (YEAR_RE.test(texts[u])) { used = u + 1; break; }
    var tags = headerTags(texts.slice(0, used));
    // a player has a name of 3+ letters (two misread letters around a dash are not players)
    if (nm && !(/[A-Za-zА-Яа-яЁё]{3}/.test(tags.White || (lead ? 'xxx' : '')) && /[A-Za-zА-Яа-яЁё]{3}/.test(tags.Black || ''))) { if (!lead) continue; nm = 0; used = 1; tags = headerTags(texts.slice(0, 1)); }
    if (!lead && !nm) continue;
    block = block.slice(0, used);
    // (a title over the whole page: the mark goes to the column of the names)
    if (block.length > 1 && lines[block[0]].col !== lines[block[1]].col) block.shift();
    var bx = block.reduce(function (acc, k) { var l = lines[k]; return { x0: Math.min(acc.x0, l.x0), y0: Math.min(acc.y0, l.y0), x1: Math.max(acc.x1, l.x1), y1: Math.max(acc.y1, l.y1) }; }, { x0: 1e9, y0: 1e9, x1: 0, y1: 0 });
    out.push(Object.assign(bx, { text: headerMark(tags) }));
    i = block[block.length - 1];
  }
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
  marks.forEach(function (m) { items.push({ col: col(m.x0, m.x1, (m.y0 + m.y1) / 2), y: (m.y0 + m.y1) / 2, text: m.text, o: m.text.charAt(0) === HEAD || m.text.charAt(0) === ANSWER || m.text.charAt(0) === TEST ? -2 : 1e6 }); });
  // the stretches come in reading order: the ones printed on one line keep it (their boxes differ in
  // height by a letter with a tail, and the middle of the box would swap them)
  for (var i = 1; i < spans.length; i++) {
    var p = spans[i - 1], s = spans[i], over = Math.min(p.y1, s.y1) - Math.max(p.y0, s.y0);
    if (items[i].col === items[i - 1].col && s.x0 >= p.x0 && over > 0.5 * Math.min(p.y1 - p.y0, s.y1 - s.y0)) items[i].y = items[i - 1].y;
  }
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
  var layer = goodLayer(io.textLayer) || labelLayer(io.textLayer, boards), deg = 0, cols = [{ x0: 0, x1: img.width, y0: 0, y1: img.height }], words, clean = img;
  var bx = boards.map(function (b) { return b; });
  if (layer) {
    words = /** @type {Word[]} */ (io.textLayer).filter(function (w) { return !isFontSign(w) && !bx.some(function (b) { return inside(w, b); }); });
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
  var spans = layer ? moveSpans(ordered, true) : wideSpans(ordered), parts = [];
  var bold = spans.length ? boldSpans(clean, ordered, spans, !layer) : null;
  var scale = Math.max(1, 400 / (io.dpi || 300));
  for (var k = 0; k < spans.length; k++) {
    var s = spans[k], txt;
    var inSpan = ordered.filter(function (wd) { return wd.x0 >= s.x0 && wd.x1 <= s.x1 && wd.y0 >= s.y0 - 2 && wd.y1 <= s.y1 + 2; });
    if (layer) txt = inSpan.map(function (wd) { return wd.text; }).join(' ');
    else {
      var pad = 6, x0 = Math.max(0, s.x0 - pad), y0 = Math.max(0, s.y0 - pad);
      txt = (await io.pass2(clean, { x: x0, y: y0, w: Math.min(clean.width - x0, s.x1 - s.x0 + 2 * pad), h: Math.min(clean.height - y0, s.y1 - s.y0 + 2 * pad) }, scale, alphabet)).trim();
      txt = tidyFigurines(txt);
    }
    parts.push((bold ? (bold[k] ? MAIN : VAR) : '') + ' ' + txt);
  }
  var marks = structureMarks(ordered, { cols: cols }).concat(answerMarks(ordered, readingLines(words, [{ x0: 0, x1: img.width, y0: 0, y1: img.height }]), function (lines) { return headerMark(/** @type {any} */ (headerTags(lines))).slice(1); }));
  var marked = markedPage(parts, spans, bx, marks, cols);
  return { words: ordered, text: ordered.map(function (wd) { return wd.text; }).join(' '), moves: parts.join(' '), marked: marked, alphabet: alphabet, cols: cols.length, deg: deg, layer: layer };
}

/** @param {Word} w @param {Rect} b */
function inside(w, b) { var cx = (w.x0 + w.x1) / 2, cy = (w.y0 + w.y1) / 2; return cx > b.x && cx < b.x + b.w && cy > b.y && cy < b.y + b.h; }
