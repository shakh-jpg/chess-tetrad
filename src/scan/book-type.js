// @ts-check
// What kind of book the text comes from, told from the text itself (no settings), and the words
// put right for that kind before they are read (scan/book-text.js):
//   bold      the main line is printed bold: the bold stretches go on one after another by their
//             move numbers. In a book without bold type the scan still calls a stretch bold now and
//             then (a dark line of the print): their numbers jump, and the marks mean nothing;
//   long      the moves are printed in full notation («e2—e4», «Кg1—f3»);
//   contrast  in full notation only the main line, the comments in short notation («Кf3»): the
//             notation tells the main line the way bold type does in other books;
//   letters   the pieces are letters (Кр Ф Л С К, S L T D), so a figurine in the text is noise.
import { MAIN } from './moves.js';

/** @typedef {{ bold: boolean, long: boolean, contrast: boolean, letters: boolean }} BookType */

// the signs between the two squares of a full move, as printed and as the OCR reads them
var SEP = '[—–−‒:×x±+*=!-]';
var SQ = '[a-h][1-8]';
var LONG = new RegExp(SQ + '\\s*[—–−‒:×x-]{1,3}\\s*(?:[ⓜⓥ]\\s*)?' + SQ);
/** Is a word a move in full notation (both squares)? @param {string} t */
export function isLong(t) { return new RegExp(SQ + SEP + '{0,3}' + SQ).test(t); }

/** The share of the bold move numbers that go on from the bold number before them. @param {string} text */
function boldGoesOn(text) {
  var last = 0, on = 0, all = 0, bold = 0, moves = 0, flag = '';
  text.replace(/([ⓜⓥ])|(\d{1,3})\s*[.…]|([a-h][1-8])/g, function (_, mark, num, sq) {
    if (mark) flag = mark;
    else if (sq) { moves++; if (flag === MAIN) bold++; }
    else if (flag === MAIN && +num && +num < 150) { all++; if (+num - last === 0 || +num - last === 1 || +num === 1) on++; last = +num; }
    return '';
  });
  return { on: all ? on / all : 0, off: all - on, share: moves ? bold / moves : 0, moves: moves };
}

/**
 * The type of a book from the texts of its pages (with the marks of scan/page-text.js).
 * @param {string} text @returns {BookType}
 */
export function bookType(text) {
  // (a break or two prove nothing: a number misread or a word of a variation read as bold)
  var g = boldGoesOn(text.replace(/\([^()]{0,300}\)/g, ' '));
  var bold = text.indexOf(MAIN) >= 0 && !(g.off >= 4 && g.on < 0.82) && !(g.moves >= 40 && g.share < 0.12);
  var plain = text.replace(/ⓗ\{[^\s{}]*\}/g, ' '), full = new RegExp(LONG.source, 'g');
  /** Moves in full and in short notation. @param {string} s */
  function count(s) { var l = (s.match(full) || []).length; return { l: l, s: Math.max(0, (s.match(/[a-h][1-8]/g) || []).length - 2 * l) }; }
  var all = count(plain), inner = count((plain.match(/\([^()]{0,80}\)/g) || []).join(' '));
  var long = all.l >= 8 && all.l > 0.25 * (all.l + all.s);
  var letters = (plain.match(/(^|[\s(.])(Кр|Kp|[ФЛС])[a-h:]/g) || []).length + (plain.match(/(^|[\s(.])[SLTD][a-h]?[1-8]?[a-h][1-8]/g) || []).length;
  var figs = (plain.match(/[♔♕♖♗♘][a-h:x]/g) || []).length;
  return { bold: bold, long: long, contrast: long && all.s >= 3 && !(inner.l + inner.s >= 10 && inner.l > inner.s), letters: letters >= 5 && letters > figs };
}

/**
 * The text of a page put right for its book: move numbers with their dots together; in a book with
 * letters the figurines the OCR puts before a letter or a full move taken away; in full notation
 * the two squares of a move together again («Кg1— f3» over a line end, «e4 ± d5» for «e4:d5»).
 * @param {string} text @param {BookType} type
 */
export function tidyText(text, type) {
  var s = String(text || '').replace(/(\d{1,3})\s*(?:\.\s*)?(?:…|\.\.)[.…]*(?:\s+[.…]+(?=\s))*/g, '$1... ').replace(/(\d{1,3})\s*\.\s+\.\s*\.[\s.]*/g, '$1... ')
    // castling with a broken dash, a verdict glued to a move («e4−+»), the number of a game («№ 27.»)
    .replace(/(^|[^\w-])[0OoОо]\s?[—–−-]+\s?[0OoОо](\s?[—–−-]+\s?[0OoОо])?(?![\w])/g, function (_, a, long) { return a + (long ? '0-0-0 ' : '0-0 '); })
    .replace(new RegExp('(' + SQ + '[+#!?]*)(?:[−–—-]\\+|\\+[−–—-]+|[=∓⩲⩱∞±])+(?=[\\s.,;)]|$)', 'g'), '$1 ')
    .replace(/(^|[\sⓜⓥ])(?:№|N)[.\s]{0,3}\d{1,3}(?![\w-])\s*[.,]?\s*\(?/g, '$1 № ');
  // «Л: e1», the square on the next line too; a mate sign after the square
  s = s.replace(/((?:Кр|Kp|[КФЛСKQRBNSTDL♔♕♖♗♘])[a-h1-8]?)\s*([:×])\s*([ⓜⓥ])?\s*(?=[a-h][1-8])/g, function (_, a, x, mark) { return (mark ? ' ' + mark + ' ' : '') + a + x; })
    .replace(/([a-h][1-8][+#!?]*)[×Х](?=[\s.,;)ⓜⓥ]|$)/g, '$1');
  if (type.letters) s = s.replace(/[♔♕♖♗♘]+\s*[—–−-]*\s*(?=(?:Кр|Kp|[КФЛСK])[a-h1-8:]|0-0)/g, '');
  if (!type.long) return s;
  if (type.letters) s = s.replace(new RegExp('[♔♕♖♗♘]+\\s*[—–−-]*\\s*(?=' + SQ + '\\s*' + SEP + ')', 'g'), '')
    .replace(new RegExp('(' + SQ + '\\s*' + SEP + '{1,3}\\s*)([ⓜⓥ]\\s*)?[♔♕♖♗♘]+\\s*(?=' + SQ + ')', 'g'), '$1$2');
  // a dash printed between the two moves of a pair, or before a move («— Кg8—f6», «—e7—e5»)
  s = s.replace(new RegExp('(^|\\s)[—–−=+-]+\\s*(?=[^\\s\\d—–−-]{0,2}' + SQ + '\\s*' + SEP + ')', 'g'), '$1');
  // … over a line end the type mark stands between the squares: it goes before the move
  s = s.replace(new RegExp('([^\\sⓜⓥ]*' + SQ + ')\\s*([—–−‒:×x±-]{1,3})\\s*([ⓜⓥ])\\s*(?=' + SQ + ')', 'g'), ' $3 $1$2');
  // (a check or a mark between two moves is none of it: «Кg1—f3! e7—e5»)
  var before = new RegExp(SQ + '\\s*' + SEP + '{1,3}\\s*$'), after = new RegExp('^' + SQ + '\\s*' + SEP + '{1,3}\\s*' + SQ);
  s = s.replace(new RegExp('(' + SQ + ')(?:\\s*([—–−‒:×x±*=]|-)[—–−‒-]*\\s*|([+!])\\s*)(?=' + SQ + ')', 'g'), function (all, a, sep, odd, at, str) {
    if (odd && (before.test(str.slice(Math.max(0, at - 6), at)) || after.test(str.slice(at + all.length, at + all.length + 9)))) return a + odd + ' ';
    return a + (odd || /[:×x±*=]/.test(sep) ? ':' : '-');
  });
  // two moves, or a move and a number, with no space between them
  return s.replace(new RegExp('(' + SQ + '[-:]' + SQ + '[+#!?×]*)(?=[A-Za-zА-Яа-я♔-♟\\d(])(?![ФЛСКQRBNDTS♕♖♗♘](?![a-h1-8:рp]))', 'g'), '$1 ')
    // the number of a game with its first move right after it: the «1.» between them is lost
    .replace(new RegExp('(№[\\sⓜⓥ]*)(?=[^\\s\\d]{0,2}' + SQ + '[-:]' + SQ + ')', 'g'), '$1 1. ');
}

var PROMO = { 'Ф': 'Q', 'Л': 'R', 'С': 'B', 'К': 'N', D: 'Q', T: 'R', L: 'B', S: 'N', '♕': 'Q', '♖': 'R', '♗': 'B', '♘': 'N' };
/**
 * A move in full notation as scan/segment.js candidates compares it: the piece as read, «@», the two
 * squares and the promotion («N@g1f3», «@b7b8Q»). The squares say which move it is; the piece sign and
 * the sign between the squares are often misread.
 * @param {string} t the word @param {string[]} vars its canonical spellings (scan/moves.js canonToken) @returns {string[]} [] when it is not a full move
 */
export function longForm(t, vars) {
  var pr = /[a-h][1-8]=?([ФЛСКQRBNDTS♕♖♗♘])[+#!?×.,;)]*$/.exec(t), promo = pr ? /** @type {any} */ (PROMO)[pr[1]] || pr[1] : '';
  /** @type {string[]} */ var out = [];
  vars.forEach(function (v) {
    var m = /([KQRBN*]?)([a-h][1-8])[-:=]*([a-h][1-8])/.exec(v), f = m && m[2] !== m[3] ? m[1] + '@' + m[2] + m[3] + promo : '';
    if (f && out.indexOf(f) < 0) out.push(f);
  });
  return out;
}

/** «cd», «c:d», «exd»: a pawn capture by its files alone. @param {string} t @returns {string} «cd» or '' */
export function pawnFiles(t) {
  var m = /^([a-h])[:x×]?([a-h])[+#!?.,;]*$/.exec(t);
  return m && Math.abs(m[1].charCodeAt(0) - m[2].charCodeAt(0)) === 1 ? m[1] + m[2] : '';
}
