// @ts-check
// Text layers whose fonts give the wrong characters: Russian text stored as cp1251 bytes and shown
// as Latin-1 («Øàõ» for «Шах»), and the piece signs of the figurine fonts («¥:c3» for «♗:c3»; the
// symbol fonts have the same signs at U+F0A1…U+F0A6).

/** @type {Object<string, string>} */
var SIGNS = { '\u00a1': '♔', '\u00a2': '♔', '\u00a3': '♕', '\u00a4': '♘', '\u00a5': '♗', '\u00a6': '♖' };
var SIGN_RE = /[\u00a1-\u00a6\uf0a1-\uf0a6]/g;
// Cyrillic letters that look like the file letters
/** @type {Object<string, string>} */
var FILES = { 'а': 'a', 'с': 'c', 'е': 'e' };

/** cp1251 bytes 0x80…0xBF that Russian text uses (0xC0…0xFF are the letters, А…я). @type {Object<string, string>} */
var LOW = { '\u00a8': 'Ё', '\u00b8': 'ё', '\u00b9': '№' };

/**
 * Is this Russian text shown as Latin-1? Whole words of «accented» letters: no language has them,
 * a German or French word has one or two among plain letters. @param {string[]} strs
 */
export function isShiftedRussian(strs) {
  var words = strs.join(' ').match(/[A-Za-z\u00c0-\u00ff\u00a8\u00b8А-Яа-яЁё]{3,}/g) || [];
  var whole = words.filter(function (w) { return /^[\u00c0-\u00ff\u00a8\u00b8]+$/.test(w); });
  if (whole.length < 5) return whole.some(function (w) { return w.length >= 5; }) && whole.length > words.length * 0.8;
  return whole.length > words.length * 0.5;
}

/** @param {string} s @returns {string} */
export function fromCp1251(s) {
  return s.replace(/[\u00c0-\u00ff]/g, function (c) { return String.fromCharCode(c.charCodeAt(0) - 0xc0 + 0x410); })
    .replace(/[\u00a8\u00b8\u00b9]/g, function (c) { return LOW[c]; });
}

/** A piece sign of a figurine font -> the chess symbol. @param {string} c */
function sign(c) { return SIGNS[c] || SIGNS[String.fromCharCode(c.charCodeAt(0) - 0xf000)] || c; }

/** Is the string a piece sign alone? @param {string} s */
export function isPieceSign(s) { return /^[♔♕♖♗♘]$/.test(s); }

/**
 * The strings of a page put right. A piece sign counts only before a move («¥:c3»), or alone when a
 * move follows in the next string: «£5» in an English book stays money.
 * @param {string[]} strs in the order of the page @returns {string[]}
 */
export function fixStrings(strs) {
  var ru = isShiftedRussian(strs);
  var out = strs.map(function (s) { return ru ? fromCp1251(s) : s; });
  return out.map(function (s, i) {
    if (SIGN_RE.test(s)) {
      SIGN_RE.lastIndex = 0;
      var after = '';
      for (var j = i + 1; j < out.length && !after; j++) after = out[j].trim();
      s = s.replace(SIGN_RE, function (c, at) {
        return /^\s*[a-hасе1-8]?[1-8]?[:x×]?[a-hасе]\s*[1-8]?/.test((s.slice(at + 1).trim() || after)) && /^\s*\S{0,4}[1-8]/.test(s.slice(at + 1).trim() ? s.slice(at + 1) : s.slice(at + 1) + after) ? sign(c) : c;
      });
    }
    SIGN_RE.lastIndex = 0;
    // «:с3» typed with a Russian «с»
    return s.replace(/(^|[^А-Яа-яЁёA-Za-z])([асе])(?=[1-8](?![0-9]))/g, function (_, a, c) { return a + FILES[c]; });
  });
}
