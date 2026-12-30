// @ts-check
// «Text first»: the games of a book read from its text, the diagrams only as checkpoints.
// The page texts of a scan (scan/ocr.js: moves in reading order, «ⓓk» where diagram k stands,
// ⓜ bold / ⓥ regular type, ⓡ a result, ⓗ a game header, parentheses kept) make one stream of
// tokens. It is cut into games (a header, a result, a new «1.» after a long game), and each game
// is read as ONE tree:
//  1. start: the initial position when the game text starts at move 1, else its first diagram;
//  2. the main line: a beam search over the whole game (scan/segment.js costs: every word is a
//     legal move — look-alike letters and garbled figurines give several — or skipped). Every
//     diagram met on the way is a soft checkpoint: readings that do not pass through its position
//     pay; a reading may also restart at the diagram (a break: the moves before it did not reach it);
//  3. the variations: the words the main line did not use (regular type, parentheses), each run
//     from the position its move number points to, read only where the words read well;
//  4. every diagram is looked for anywhere in the tree (main line or variation). Found: the text is
//     confirmed up to there. Not found: the moves read just before it are «под вопросом».
// A move is sure when a diagram after it confirms the line (and it was read, not made up by the
// rules, and no other reading as cheap differs), or, past the last confirmed diagram, when it was
// read exactly and nothing else reads as close. Only moves are kept, never the author's text.
import { classify, candidates, play, legal, placementDiff, DIAG } from './segment.js';
import { Chess } from '../core/chess.js';
import { tokenize, MAIN, VAR } from './moves.js';
import { reachable } from './same-game.js';
import { placeAnswers } from './answers.js';
import { bookType, tidyText, isLong, longForm, pawnFiles } from './book-type.js';
import { readTable, tableItems } from './table-line.js';
import { Core } from '../core/index.js';

export var RESULT = 'ⓡ', HEAD = 'ⓗ';
export var START_FEN = 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1';

/**
 * Parameters. Fixed on generated books (tests/book-text.test.js, tests/synth-book.js) before any
 * real book was read with them; see reports/2026-12-05_book_text_first.md.
 */
export var P = {
  beam: 16, inSync: 6,
  skip: /** @type {Object<string, number>} */ ({ m: 1, '': 0.6, v: 0.3 }), parenSkip: 0.1, junkSkip: 0.8, parenMax: 60, parenPage: false,
  varRead: 0.6, parenRead: 2,
  // a regular-type word that goes on with the reading's own move number (the OCR misreads the type
  // of main-line moves): read at this cost; a diagram after regular type that a reading reaches pays
  // back hitVar (it does not cost the readings that miss it)
  // (in a book whose comments are told by their short notation: skipped at noteSkip, read at noteRead)
  noteSkip: 0.1, noteRead: 1, varReadNum: 0.25, hitVar: 1.5, numCost: 1, dotsCost: 0.25, dotsWhite: 1,
  // (nearHit: paid back of the miss when only one square differs, a piece of the diagram misread)
  miss: 3, nearHit: 2, missVar: 0, resync: 2.5, resyncVar: 3.5, pend: 2,
  insCost: 1.5, maxRepairs: 3, usedBonus: 0.2, ambig: 0.75, steer: 0.1,
  // lost plies: made-up half-moves are kept only if the next insProbe words read as moves (or a
  // diagram is reached) without a main-line word skipped; insStates readings tried per word, at most
  // insKeep made-up sequences per reading; a diagram reached pays back insRefund of their cost
  // (insAhead: words looked at after the lost plies to choose among them; gapKeep: for one ply lost by the numbers)
  insProbe: 3, insStates: 3, insKeep: 6, insAhead: 14, gapKeep: 10, insMargin: 6, insRefund: 1,
  doubtWindow: 8, bareVar: 3, minGameNum: 6,
  // variations: readings kept, moves that must read after a move put in, what a diagram met gives,
  // looks at the words not read, places tried for each way to read the first number, what a place
  // other than the nearest costs, the least a reading with a guessed first number must be worth, the
  // best readings a lost or garbled move is looked for in
  varBeam: 6, varFar: 1.4, varProbe: 2, varHit: 3, varPasses: 4, varFroms: 4, varPlace: 1.5, varGuess: 1, varFixes: 3, msPerGame: 8000, debug: false,
  // a bare «1.» (no header) cuts a game also in a book with game headers
  bareCut: false, signCost: 0.2,
  // the words after a doubtful move that leave no other move there: the fewest of them, how many moves
  // in a row may be any legal one, how many positions are followed,
  // from how many moves before it
  onlyReads: 4, onlyFree: 2, onlyMany: 150, onlyBack: 8,
  // a table of moves in full notation: the fewest numbered moves of one
  tableMin: 16,
  // … and the highest number of its first row after a header for the game to start from move 1
  lateStart: 3,
  // without bold type a bare «1.» starts a game when this many words read on from it (an example
  // of an opening in the text is shorter); a game no diagram is in needs as many main-line moves read
  exampleMax: 8, looseMin: 10,
  // «e» and «c» misread for each other in the first moves: the words looked at, the most letters
  // changed, how many words more must read on with the change, how far a reading is followed
  ecWords: 6, ecMost: 2, ecGain: 4, ecFar: 30
};

/**
 * @typedef {{ id: string, page: number, index: number, fen: string, side?: string, sideKnown?: boolean,
 *   task?: boolean, valid?: boolean, status?: string, join?: string }} Diagram
 * @typedef {{ t: string, kind: string, flag: string, num: number, dots: boolean, vars: string[], raw: string[],
 *   depth: number, page: number, diag: Diagram|null, layer?: boolean, bp?: number, own?: boolean, exercise?: boolean, hole?: boolean, guess?: string, loose?: boolean, side?: boolean, tags?: Object<string, string> }} Tok
 * @typedef {{ san: string, ti: number, how: string, tok?: string, d?: number, near?: number, alts?: string[], brk?: Diagram, fen?: string, sure?: boolean, odd?: boolean, skip?: boolean }} Mv
 *   odd: read from a variation's words, or right after a main-line word was skipped
 * @typedef {{ m: Mv, prev: Chain|null, n: number }} Chain
 */

/** Can this diagram be a position of a game (not a task, playable, not skipped)? @param {Diagram|null|undefined} r */
export function chainable(r) { return !!r && !!r.valid && r.status !== 'skipped' && !r.task; }
/** @param {string} fen */
function placement(fen) { return String(fen || '').split(' ')[0]; }
/** @param {string} fen @param {string} side */
function withSide(fen, side) { var p = String(fen).split(' '); p[1] = side; if (p.length < 6) { p[2] = p[2] || '-'; p[3] = '-'; p[4] = '0'; p[5] = '1'; } p[3] = '-'; return p.join(' '); }
/** @param {string} t */
export function isResult(t) { return /^(1-0|0-1|½-½|1\/2-1\/2|1:0|0:1|½:½|\+:-|-:\+|0,5:0,5)$/.test(t); }

/**
 * Page text -> tokens: the marks are words of their own, parentheses too («(17.Sf3» -> «(», «17.», «Sf3»).
 * @param {string} text
 */
export function splitBook(text) {
  var s = String(text || '').replace(/\(\s*([!?]{1,2})\s*\)/g, ' $1 ')
    // a black move's number with an ellipsis sign glued to the move («15…h6», «21….Nd5»), an ellipsis
    // alone («…e5»: the number is in the sentence) and a square glued to the next number («a613.»)
    .replace(/(\d+)\s*\.?…[.…]*/g, '$1... ').replace(/…[.…]*/g, ' ').replace(/([a-h][1-8])(\d{1,3}\.)(?=\S)/g, '$1 $2 ')
    // a dash before a move number («—5...»), the sign of a novelty («exf4!N 8.»), two moves glued
    // together («Rxe8Rxe8» with piece signs; «e8Q» is a promotion)
    .replace(/(^|\s)[—–-]+(?=\d{1,3}\.)/g, '$1').replace(/([a-h][2-7][+#!?]*)N(?=[\s\d.,;)]|$)/g, '$1 ')
    .replace(/([a-h][1-8][+#!?]*)(?=(?:Кр|Kp|[♔♕♖♗♘ЛСФК])[a-h1-8]?[x×:]?[a-h][1-8])/g, '$1 ');
  var out = [];
  s.split(/([ⓜⓥⓡ]|ⓗ(?:\{[^\s{}]*\})?|ⓓ\d+)/).forEach(function (part) {
    if (/^([ⓜⓥⓡ]|ⓗ(\{[^\s{}]*\})?|ⓓ\d+)$/.test(part)) { out.push(part); return; }
    tokenize(part).forEach(function (t) {
      var lead = /^[([]+/.exec(t), tail = /[)\]]+[,;.]?$/.exec(t), core = t;
      if (lead) { for (var i = 0; i < lead[0].length; i++) out.push('('); core = core.slice(lead[0].length); }
      var close = 0;
      if (tail && core.length > tail[0].length) { close = (tail[0].match(/[)\]]/g) || []).length; core = core.slice(0, core.length - tail[0].length); }
      else if (tail && core === tail[0]) { close = (tail[0].match(/[)\]]/g) || []).length; core = ''; }
      if (core) out.push(core);
      for (var j = 0; j < close; j++) out.push(')');
    });
  });
  return out;
}

// letters the OCR takes for one another in a name
var LOOKS = ['бв', 'ийнп', 'шщ', 'ос', 'еэё', 'гтп', 'лдп', 'иы', 'ao', 'ec', 'rn', 'il'];
/**
 * A player of many games of the book, misread by one letter in a header («Соволев» among many
 * «Соболев»), gets the usual spelling. Changes the tags. @param {any[]} tags
 */
export function sameNames(tags) {
  /** @type {Object<string, number>} */ var n = {};
  tags.forEach(function (t) { ['White', 'Black'].forEach(function (k) { if (t[k]) n[t[k]] = (n[t[k]] || 0) + 1; }); });
  var all = Object.keys(n);
  tags.forEach(function (t) {
    ['White', 'Black'].forEach(function (k) {
      var a = t[k];
      if (!a || a.length < 5) return;
      var to = all.filter(function (b) {
        if (n[b] < 3 * n[a] || b.length !== a.length) return false;
        for (var i = 0, d = -1; i < a.length; i++) if (a[i] !== b[i]) { if (d >= 0) return false; d = i; }
        var x = a[d] && a[d].toLowerCase(), y = b[d] && b[d].toLowerCase();
        return d >= 0 && LOOKS.some(function (s) { return s.indexOf(x) >= 0 && s.indexOf(y) >= 0; });
      });
      if (to.length === 1) t[k] = to[0];
    });
  });
}

/**
 * The token stream of the pages, with the diagrams their marks stand for.
 * @param {{ page: number, text: string, layer?: boolean }[]} pages in book order (layer: the text is the PDF
 *   text layer, not OCR) @param {Diagram[]} diagrams
 * @returns {Tok[]}
 */
export function bookStream(pages, diagrams) {
  pages = placeAnswers(pages, diagrams);
  /** @type {Object<string, Diagram>} */ var dmap = {};
  diagrams.forEach(function (d) { dmap[d.page + ':' + d.index] = d; });
  var toks = [], where = [], type = bookType(pages.map(function (pg) { return pg.text; }).join('\n'));
  pages.forEach(function (pg) {
    splitBook(tidyText(pg.text, type)).forEach(function (t) {
      var m = /^ⓓ(\d+)$/.exec(t), tags = null;
      // a header with its tags («ⓗ{White=..&Black=..}», scan/page-text.js): the word is the mark alone
      if (t.charAt(0) === HEAD) { tags = parseTags(t.slice(1)); t = HEAD; }
      toks.push(t); where.push({ page: pg.page, layer: !!pg.layer, diag: m ? dmap[pg.page + ':' + m[1]] || null : null, tags: tags, exercise: !!(/** @type {any} */ (pg).exercise) && !!m });
    });
  });
  sameNames(where.map(function (w) { return w.tags; }).filter(Boolean));
  var cls = /** @type {Tok[]} */ (/** @type {any} */ (classify(toks))), depth = 0, opened = -1;
  // a word of prose that the OCR's look-alike letters turn into a square («позиция» -> «h3»)
  cls.forEach(function (c) { if ((c.kind === 'move' || c.kind === 'junk') && /[а-яё]{3}/i.test(c.t.replace(/^(Кр|Kp)/, ''))) c.kind = 'prose'; });
  // the book's letters: «Кр» for the king (Russian: a Latin K is a misread К, a knight) or English
  // letters (N Q R: K is the king)
  var ru = 0, en = 0;
  cls.forEach(function (c) { if (c.kind !== 'move') return; if (/^[КK][рpP][a-h]/.test(c.t)) ru++; else if (/^[NQR][a-h1-8x:]/.test(c.t)) en++; });
  var letters = ru >= 3 && ru > en ? 'ru' : en >= 3 && en > ru ? 'en' : '';
  if (letters) cls.forEach(function (c) {
    if (c.kind !== 'move' || !/^K[a-h1-8x:]/.test(c.t)) return;
    c.vars = c.vars.filter(function (v) { return letters === 'en' ? v[0] !== 'N' : v[0] !== 'K'; });
    if (!c.vars.length) c.kind = 'junk';
  });
  typeWords(cls, type);
  cls.forEach(function (c, i) {
    c.page = where[i].page; c.diag = where[i].diag; c.layer = where[i].layer;
    if (where[i].tags) c.tags = where[i].tags;
    if (where[i].exercise) c.exercise = true;
  });
  // «8... 9.Кf3»: the move between the two numbers is lost, so the one after them may stand on
  // another move than the last one read
  var bare = 0, holed = false;
  cls.forEach(function (c) {
    if (c.kind === 'num') { var p = 2 * numOf(c) + (/\.{2,}|…/.test(c.t) ? 1 : 0); c.hole = bare > 0 && p === bare + 1; bare = p; }
    else if (c.kind === 'move') { if (c.num && holed) c.hole = true; bare = 0; }
    else if (c.kind === 'diag' || c.kind === 'junk') bare = 0;
    if (c.kind === 'num' || c.kind === 'move') holed = c.kind === 'num' && !!c.hole;
  });
  // a header that no game follows is a reference to another game inside the author's text: not a cut
  cls.forEach(function (c, i) { if (c.t === HEAD && !headStarts(cls, i)) c.t = '·'; });
  mendBrackets(cls, type.bold);
  cls.forEach(function (c, i) {
    // a «)» the OCR lost: a parenthesis closes by itself at a new page or after P.parenMax words
    if (depth && ((P.parenPage && c.page !== cls[opened].page) || i - opened > P.parenMax)) depth = 0;
    // (where the notation tells the main line, a main-line move closes the comment before it)
    if (depth && type.contrast && c.flag === 'm' && (c.kind === 'num' || isLong(c.t))) depth = 0;
    if (c.t === '(') { if (!depth) opened = i; depth++; c.kind = 'open'; }
    else if (c.t === ')') c.kind = 'close';
    else if (c.t === RESULT || isResult(c.t)) c.kind = 'result';
    else if (c.t === HEAD) c.kind = 'head';
    c.depth = depth;
    if (c.t === ')') depth = Math.max(0, depth - 1);
    if (c.kind === 'result' || c.kind === 'head') depth = c.depth = 0;
    if (c.kind === 'diag' && !c.diag) c.kind = 'prose';
  });
  sideWords(cls);
  mendFirstMoves(cls);
  return cls;
}

/**
 * The OCR takes «e» for «c» and back («1. e4 e5» -> «1. c4 c5»), and a game from move 1 breaks off at
 * the first move the wrong pawn does not allow. Where the printed first moves soon lead nowhere and
 * with the other letter in one or two of them many more words read on, the other letter is taken.
 * Such a move is a guess (c.guess): «под вопросом» until a diagram confirms it; when other letters
 * read as far ('amb'), the moves after it are doubtful too. @param {Tok[]} cls
 */
function mendFirstMoves(cls) {
  cls.forEach(function (one, i) {
    if (one.kind !== 'num' || numOf(one) !== 1 || one.dots || /\.{2,}/.test(one.t) || one.depth || one.layer) return;
    /** @type {Tok[]} */ var pawns = [];
    for (var j = i + 1, n = 0; j < cls.length && n < P.ecWords; j++) {
      var c = cls[j];
      if (c.kind === 'diag' || c.kind === 'head' || c.kind === 'result') break;
      if (c.kind !== 'move' || c.depth) continue;
      n++;
      if (/^[ce][1-8]$/.test(c.vars[0])) pawns.push(c);
    }
    if (!pawns.length) return;
    var need = Math.max(P.exampleMax, runFrom(cls, i, START_FEN, P.ecFar) + P.ecGain);
    if (need > P.ecFar) return;
    var most = 0, tie = false, /** @type {Tok[]} */ best = [];
    /** @param {Tok[]} set */
    var flip = function (set) { set.forEach(function (w) { w.vars = w.vars.map(function (v) { return v.replace(/[ce](?=[1-8]$)/, function (f) { return f === 'c' ? 'e' : 'c'; }); }); }); };
    /** @param {Tok[]} set @param {number} from */
    (function tryFrom(set, from) {
      if (set.length) {
        flip(set);
        var far = runFrom(cls, i, START_FEN, P.ecFar);
        flip(set);
        // (as far as another one: the one that changes fewer letters)
        if (far > most) { most = far; best = set; tie = false; }
        else if (far === most) { tie = true; if (set.length < best.length) best = set; }
      }
      if (set.length < P.ecMost) for (var k = from; k < pawns.length; k++) tryFrom(set.concat([pawns[k]]), k + 1);
    })([], 0);
    if (most < need) return;
    flip(best);
    best.forEach(function (w) { w.guess = tie ? 'amb' : 'swap'; });
  });
}

/**
 * Words of a variation printed in regular type without brackets: the move numbers go back from the
 * main line's («20...h5 20...g6 21.a3 h6»), and the words after them go on with the variation's own
 * numbers. Where both could go on with the next number (21.a3), the words belong to the variation
 * they stand in. A stretch the bold type goes on after with the next number was the main line itself.
 * @param {Tok[]} cls
 */
function sideWords(cls) {
  // the half-move that comes next in the main line, and in the variation (0 none)
  var main = 0, side = 0, words = /** @type {Tok[]} */ ([]);
  cls.forEach(function (c, i) {
    if (c.kind === 'head' || c.kind === 'result' || (c.kind === 'diag' && startsAtDiagram(cls, i) >= 0)) { main = side = 0; words = []; return; }
    if (c.kind !== 'move' || c.depth) return;
    var p = c.num ? plyOf(c.num, c.dots) : -1;
    if (c.flag !== 'v') {
      if (side && p > main + 1 && Math.abs(p - side) <= 1) words.forEach(function (w) { w.side = false; });
      side = 0; words = [];
      main = p >= 0 ? p + 1 : main && main + 1;
      return;
    }
    if (side && p >= 0 && p !== side && (p === main || p > side + 1)) { side = 0; words = []; }
    if (side || (p >= 0 && p < main)) { c.side = true; words.push(c); side = (p >= 0 ? p : side) + 1; }
    else if (p === main || p < 0) main = main && main + 1;
  });
}

/**
 * Without bold type the brackets are what tells a variation, and one lost sign turns the rest of the
 * game into it. The move numbers show the loss: a variation goes on from its first number, so a
 * number that goes back while no «)» follows is the text around the bracket again; a «)» without its
 * «(» closes the variation that began where the numbers went back. The lost sign is put in.
 * With bold type a bold move number is the sign that the main line goes on after a lost «)».
 * @param {Tok[]} cls @param {boolean} bold
 */
function mendBrackets(cls, bold) {
  /** @param {Tok} c */
  var ply = function (c) { var n = c.kind === 'num' && !/^\d+\.\d/.test(c.t) ? numOf(c) : 0; return n > 0 && n < 200 ? 2 * n + (/\.{2,}|…/.test(c.t) ? 1 : 0) : 0; };
  /** @type {Tok[]} */ var out = [], /** @type {number[]} */ last = [0];
  /** @param {string} t @param {Tok} by @returns {Tok} */
  var sign = function (t, by) { return Object.assign({}, by, { t: t, raw: [], vars: [], kind: 'prose', num: 0, dots: false, diag: null, tags: undefined }); };
  // the «(» that have their «)»
  /** @type {number[]} */ var wait = [];
  /** @type {Object<number, boolean>} */ var pair = {};
  /** @type {{ lost: boolean, first: number }[]} */ var open = [];
  cls.forEach(function (c, i) {
    if (c.t === HEAD || c.t === RESULT) wait = [];
    else if (c.t === '(') wait.push(i);
    else if (c.t === ')' && wait.length && i - wait[wait.length - 1] <= P.parenMax) pair[/** @type {number} */ (wait.pop())] = true;
  });
  cls.forEach(function (c, i) {
    var p = ply(c), top = last.length - 1;
    if (c.t === HEAD || c.t === RESULT) { last = [0]; open = []; }
    else if (c.t === '(') { last.push(0); open.push({ lost: !pair[i], first: 0 }); }
    else if (c.t === ')') {
      if (top) { last.pop(); open.pop(); }
      else if (!bold) {
        // where the numbers went back last
        var seen = 0, at = -1;
        for (var j = out.length - 1; j >= 0 && out.length - j < P.parenMax && at < 0; j--) {
          if (out[j].t === '(' || out[j].t === ')' || out[j].t === HEAD || out[j].t === RESULT || out[j].kind === 'diag') break;
          var q = ply(out[j]);
          if (!q) continue;
          if (seen && q >= out[seen].bp) at = seen;
          out[j].bp = q; seen = j;
        }
        if (at > 0) { last[0] = ply(out[at]); out.splice(at, 0, sign('(', out[at])); }
      }
    } else if (p) {
      // … or a black move with a number of its own right after the white one («(5. Кf3 5... Кf6»)
      while (top && open[top - 1].lost && last[top] && (bold ? c.flag === 'm' && p > last[0] && p <= last[0] + 2 : p <= last[top] || (p % 2 && last[top] === p - 1 && open[top - 1].first === p - 1))) { out.push(sign(')', c)); last.pop(); open.pop(); top--; if (p > last[top]) break; }
      last[top] = p;
      if (top && !open[top - 1].first) open[top - 1].first = p;
    }
    // where the variation ends is not known: nothing in it is sure
    if (!bold && open.some(function (o) { return o.lost; })) c.loose = true;
    out.push(c);
  });
  cls.length = 0;
  out.forEach(function (c) { delete c.bp; cls.push(c); });
}

/**
 * What the type of the book says about its words: a full move is read by its two squares; «cd» is a
 * pawn capture; a capture may have lost its sign; and which words are the main line — in a book
 * where only the main line is in full notation, the notation says it; without bold type and without
 * that, nothing does: the brackets and the move numbers have to.
 * @param {Tok[]} cls @param {import('./book-type.js').BookType} type
 */
function typeWords(cls, type) {
  /** @type {any} */ (cls)._type = type;
  cls.forEach(function (c, i) {
    if (c.kind !== 'move' && c.kind !== 'junk' && c.kind !== 'prose') return;
    var pf = pawnFiles(c.t), a = i - 1, b = i + 1;
    while (pf && a > 0 && cls[a].kind === 'mark') a--;
    while (pf && b < cls.length - 1 && cls[b].kind === 'mark') b++;
    if (pf && (c.num || (cls[a] && cls[a].kind === 'move') || (cls[b] && cls[b].kind === 'num'))) { c.kind = 'move'; c.vars = [pf]; return; }
    if (c.kind !== 'move') return;
    var lf = isLong(c.t) ? longForm(c.t, c.vars) : [];
    if (lf.length) { c.vars = lf; return; }
    c.vars.slice().forEach(function (v) { var m = /^([KQRBN*][a-h1-8]?)([a-h][1-8])$/.exec(v); if (m) c.vars.push(m[1] + ':' + m[2]); });
  });
  if (type.bold && !type.contrast) return;
  // a full move with one of its squares damaged («К1—f3», «e24e4»)
  var half = /[a-h1-8][—–−-][a-h][1-8]|[a-h][1-8][—–−-][a-h1-8]|[a-h]\d+[a-h][1-8]/;
  cls.forEach(function (c) {
    if (c.kind === 'mark') return;
    var was = type.bold ? c.flag : 'v', castle = c.vars[0] && c.vars[0][0] === 'O';
    c.flag = !type.contrast ? '' : c.kind !== 'move' ? was : isLong(c.t) ? 'm' : castle || half.test(c.t) ? (type.bold ? c.flag : '') : was;
  });
  // a number is of the kind of its move
  cls.forEach(function (c, i) {
    if (c.kind !== 'num') return;
    for (var j = i + 1; j < cls.length && j <= i + 3; j++) if (cls[j].kind === 'move') { c.flag = cls[j].flag; return; } else if (cls[j].kind === 'num') return;
  });
}

/**
 * A result that ends a variation, not the game: closed by a «)» right after it, or printed in
 * regular type (the book's main line is bold) with the game's moves going on right after it (a
 * move number other than «1.»; a game that ends goes on with the author's words or a new game).
 * @param {Tok[]} cls @param {number} i
 */
function innerResult(cls, i) {
  for (var j = i + 1; j < cls.length && j <= i + 3; j++) {
    var c = cls[j];
    if (c.kind === 'close') return true;
    if (c.kind === 'num') return cls[i].flag === 'v' && numOf(c) !== 1;
    if (c.kind !== 'mark' && c.kind !== 'ann') break;
  }
  return false;
}

/** Does a game start at token i («1.» and a first move)? @param {Tok[]} cls @param {number} i */
function startsGame(cls, i) {
  for (var j = i + 1; j < cls.length && j <= i + 3; j++) {
    var c = cls[j];
    if (c.kind === 'move') return candidates(START_FEN, c.vars, 0.5).length > 0;
    if (c.kind === 'junk') return candidates(START_FEN, c.raw, 0.5).length > 0;
    if (c.kind !== 'mark' && c.kind !== 'ann') return false;
  }
  return false;
}
/**
 * How many words from token i on read one after another from a position (at most `most`), numbers,
 * marks and brackets skipped. @param {Tok[]} cls @param {number} i @param {string} fen @param {number} most
 */
function runFrom(cls, i, fen, most) {
  var fens = [fen], n = 0;
  for (var j = i; j < cls.length && n < most; j++) {
    var c = cls[j];
    if (c.kind === 'diag' || c.kind === 'head' || c.kind === 'result') break;
    if (c.kind !== 'move' || (c.depth > 0 && n)) continue;
    /** @type {string[]} */ var next = [];
    for (var k = 0; k < fens.length && next.length < 6; k++) candidates(fens[k], c.vars, 0.5).forEach(function (cd) { var f = play(fens[k], cd.san); if (f && next.indexOf(f) < 0) next.push(f); });
    if (!next.length) break;
    fens = next; n++;
  }
  return n;
}

/**
 * Does the text after the diagram at i begin a game or an ending in its position? Its first move
 * number is «1.» (or «1...») and the moves read from the diagram, better than from the start.
 * A label («5.12») is no move number. @param {Tok[]} cls @param {number} i @returns {number} the place of that number, -1 none
 */
function startsAtDiagram(cls, i) {
  var d = cls[i].diag;
  if (!d || !d.valid || d.status === 'skipped') return -1;
  for (var j = i + 1; j < cls.length && j <= i + 40; j++) {
    var c = cls[j];
    if (c.kind === 'diag' || c.kind === 'head' || c.kind === 'result') return -1;
    if (c.kind !== 'num') continue;
    if (cls[j + 1] && /^\d+$/.test(cls[j + 1].t)) { j++; continue; }
    if (numOf(c) !== 1) return -1;
    var n = 0, side = c.dots || /\.{2,}/.test(c.t) ? 'b' : 'w';
    hitSides(cls, i).forEach(function (s) { if (s === side) n = runFrom(cls, j, withSide(/** @type {Diagram} */ (d).fen, s), 4); });
    return n > 0 && n >= runFrom(cls, j, START_FEN, 4) ? j : -1;
  }
  return -1;
}

/** May the reading stand on this diagram mark? @param {Tok} c */
function usable(c) { return chainable(c.diag) || !!c.own; }

/**
 * Is the diagram at i an exercise («?») whose solution is printed right after it, numbered from
 * «1.»? It is read as an ending of its own. (Not when the numbers of the game around it go on after it.)
 * @param {Tok[]} cls @param {number} i @param {number} num the last move number of the game before it, 0 none
 */
function taskGame(cls, i, num) {
  var d = cls[i].diag;
  if (!d || !d.task || !d.valid || startsAtDiagram(cls, i) < 0) return false;
  for (var j = i + 1, last = 0; num && j < cls.length; j++) {
    var c = cls[j];
    if (c.kind === 'diag' || c.kind === 'head' || c.kind === 'result') break;
    if (c.kind !== 'num' || c.depth) continue;
    var n = numOf(c);
    if (n >= num && n <= num + 2 && n > last + 2) return false;
    last = n;
  }
  return true;
}

/** Is the «1.» at i printed after the number of a game («№ 27. 1. …»)? @param {Tok[]} cls @param {number} i */
function labelled(cls, i) {
  for (var j = i - 1; j >= 0 && j >= i - 6; j--) { if (cls[j].t === '№') return true; if (cls[j].kind === 'move' || cls[j].kind === 'num') return false; }
  return false;
}

/** Does a part reach move P.minGameNum (outside parentheses)? @param {Tok[]} cls @param {number} lo @param {number} hi */
function longPart(cls, lo, hi) {
  for (var i = lo; i < hi; i++) if (cls[i].kind === 'num' && cls[i].depth === 0 && numOf(cls[i]) >= P.minGameNum && numOf(cls[i]) < 200) return true;
  return false;
}
/** @param {Tok} c */
function numOf(c) { var m = /^(\d+)/.exec(c.t); return m ? +m[1] : 0; }

/**
 * Does a game follow the header at i? Its first move number is «1.» or «2.» (a game from the start,
 * a lost or misread «1.» allowed) or a diagram comes first (a game or an ending from a position). A
 * header followed by later moves of the game being read («…в партии Иванов – Петров… 12…Кf6») is a
 * reference inside the text, not a header. Diagram numbers («5.12») are not move numbers. The end
 * of the pages proves nothing: the header stays. @param {Tok[]} cls @param {number} i
 */
function headStarts(cls, i) {
  var loose = 0;
  for (var j = i + 1; j < cls.length && j <= i + 60; j++) {
    var c = cls[j];
    if (c.t === HEAD || c.t === RESULT || isResult(c.t)) return false;
    if (c.kind === 'diag') { if (c.diag && usable(c)) return true; continue; }
    if (c.kind === 'num') { if (/^\d+\.\d/.test(c.t) || (cls[j + 1] && /^\d+$/.test(cls[j + 1].t))) { j++; continue; } return numOf(c) <= 2; }
    if ((c.kind === 'move' || c.kind === 'junk') && ++loose > 3) return false;
  }
  return true;
}

/** Are there game headers in the pages read? @param {Tok[]} cls */
function hasHeads(cls) {
  var a = /** @type {any} */ (cls);
  if (a._heads === undefined) a._heads = cls.some(function (c) { return c.kind === 'head'; });
  return a._heads;
}

/** @param {string} s «{White=..&Black=..}» @returns {Object<string, string>|null} */
function parseTags(s) {
  var m = /^\{([^\s{}]*)\}$/.exec(s || '');
  if (!m) return null;
  /** @type {Object<string, string>} */ var out = {};
  m[1].split('&').forEach(function (kv) {
    var i = kv.indexOf('='), k = kv.slice(0, i), v;
    try { v = decodeURIComponent(kv.slice(i + 1)); } catch (e) { v = ''; }
    if (/^(White|Black|Site|Event|Date|No)$/.test(k) && v) out[k] = v.slice(0, 60);
  });
  return Object.keys(out).length ? out : null;
}

/**
 * Where games begin: after a result, at a header, at «1.» after a long game, at a diagram the coach
 * split off («Отделить отсюда»). A diagram the coach joined to the previous one removes the cuts
 * between them. @param {Tok[]} cls @returns {number[][]} [lo, hi) per segment
 */
export function segments(cls) {
  var cuts = [0], maxNum = 0, heads = hasHeads(cls), type = /** @type {any} */ (cls)._type || {}, seenDiag = false, own = false;
  // where the notation tells the main line, a «1.» in full notation is a game's, never an example's
  var sure = !!type.contrast;
  for (var i = 0; i < cls.length; i++) {
    var c = cls[i];
    if (c.kind === 'result') { if (!innerResult(cls, i)) { cuts.push(i + 1); maxNum = 0; } }
    else if (c.kind === 'head') { cuts.push(i); maxNum = 0; }
    else if (c.kind === 'diag' && c.diag && c.diag.join === 'no' && usable(c)) { cuts.push(i); maxNum = 0; }
    // an exercise and its answer (scan/answers.js): the header before the diagram is the cut
    else if (c.kind === 'diag' && c.exercise && c.diag && c.diag.valid && c.diag.status !== 'skipped') { c.own = seenDiag = own = true; maxNum = 0; }
    // an ending printed from its diagram on, the moves numbered from 1 again
    else if (c.kind === 'diag' && taskGame(cls, i, maxNum)) { c.own = true; cuts.push(i); maxNum = 0; seenDiag = own = true; }
    else if (c.kind === 'diag' && usable(c)) {
      // (own: the numbers of this part count from its diagram)
      if (startsAtDiagram(cls, i) >= 0) { if (maxNum || seenDiag) { cuts.push(i); maxNum = 0; } own = true; }
      seenDiag = true;
    }
    // in a book with game headers a game starts at its header: a bare «1.» is an example in the text
    else if (c.kind === 'num' && c.depth === 0 && c.flag !== 'v' && !(heads && !P.bareCut && !sure)) {
      var n = numOf(c);
      if (n === 1 && !c.dots && (maxNum >= (sure ? 3 : P.minGameNum) || (maxNum && labelled(cls, i))) && startsGame(cls, i) && (type.bold || sure || runFrom(cls, i, START_FEN, P.exampleMax) >= P.exampleMax)) { cuts.push(i); maxNum = 0; }
      // after a position numbered from its diagram: a game from move 1, of which this many words read
      else if (n === 1 && !c.dots && own && maxNum && startsGame(cls, i) && runFrom(cls, i, START_FEN, P.exampleMax) >= (type.bold ? P.exampleMax / 2 : P.exampleMax)) { cuts.push(i); maxNum = 0; own = false; }
      if (n > maxNum && n < 200) maxNum = n;
    }
  }
  // joined by the coach: no cut between the previous chainable diagram and this one
  var prev = -1;
  for (i = 0; i < cls.length; i++) {
    if (cls[i].kind !== 'diag' || !usable(cls[i])) continue;
    var d = /** @type {Diagram} */ (cls[i].diag);
    if (d.join === 'yes' && prev >= 0) { var a = prev, b = i; cuts = cuts.filter(function (x) { return x <= a || x > b; }); }
    prev = i;
  }
  cuts.push(cls.length);
  cuts = cuts.filter(function (x, k) { return cuts.indexOf(x) === k; }).sort(function (a, b) { return a - b; });
  var out = [];
  for (var k = 0; k + 1 < cuts.length; k++) if (cuts[k + 1] > cuts[k]) out.push([cuts[k], cuts[k + 1]]);
  return out;
}

/** The side to move a diagram shows: its □/■, else the move number printed after it. @param {Tok[]} cls @param {number} at @returns {string[]} */
function sidesAt(cls, at) {
  var d = /** @type {Diagram} */ (cls[at].diag);
  if (d.sideKnown !== false) return [String(d.fen).split(' ')[1] === 'b' ? 'b' : 'w'];
  for (var j = at + 1; j < cls.length && j <= at + 4; j++) {
    var c = cls[j];
    if (c.kind === 'num') return [/\.{2,}|…/.test(c.t) ? 'b' : 'w'];
    if (c.kind === 'move' || c.kind === 'junk' || c.kind === 'prose' || c.kind === 'open' || c.kind === 'close' || c.kind === 'diag') break;
  }
  return ['w', 'b'];
}

/**
 * The sides a reading may have to move when it stands in a diagram's position: the □/■ when the
 * scan saw it; else either (the same placement with the other side to move hardly happens in a
 * game, while the move number printed after a diagram is often misread: «12.» for «12...»).
 * @param {Tok[]} cls @param {number} at @returns {string[]}
 */
function hitSides(cls, at) {
  var d = /** @type {Diagram} */ (cls[at].diag);
  return d.sideKnown !== false ? sidesAt(cls, at) : ['w', 'b'];
}

/** Is diagram mark `at` inside a variation (regular type or parentheses around it)? @param {Tok[]} cls @param {number} at */
function inVariation(cls, at) {
  /** @param {number} step */
  function near(step) {
    for (var j = at + step; j >= 0 && j < cls.length && Math.abs(j - at) <= 12; j += step) {
      var c = cls[j];
      if (c.kind === 'move' || c.kind === 'junk' || c.kind === 'num') return c.flag === 'v' || c.depth > 0;
    }
    return false;
  }
  // the text right before it is a variation: the diagram shows the variation's position (a
  // main-line diagram after variations is still found in the tree, it just does not steer)
  return cls[at].depth > 0 || near(-1);
}

/**
 * @typedef {{ fen: string, cost: number, tail: Chain|null, n: number, mn: number, repairs: number, repBase: number,
 *   last: number, used: number, amb: Object<number, boolean>|null, pend: any, hits: any[], misses: any[], diff?: number, skipM?: boolean,
 *   probe?: number, insRun?: number, insPaid?: number, dead?: boolean, vc?: boolean, vx?: boolean, vm?: boolean, vmAt?: number, pfen?: string }} State
 *   probe: words still to read before the plies made up last are trusted (0: nothing on trial);
 *   insRun: plies made up and still on trial; insPaid: their cost since the last diagram reached;
 *   dead: a reading whose made-up plies failed their trial;
 *   vc: the last word read was a regular-type word on with the reading's move numbers;
 *   vx: the last word read was a regular-type word that was not;
 *   vm: the reading skips a variation printed without brackets (its words cost little to skip),
 *   since word vmAt; pfen: the position before the last move
 */

var lostBoard = new Chess();
/** @type {Map<string, { sans: string[], fen: string, d: number, ahead: number, san: string, gd?: number }[]>} */
var lostCache = new Map();

/**
 * Plies the OCR lost before a word: sequences of `plies` (1 or 2) legal moves from `fen` after which
 * the word reads as a move (distance <= maxD). Two plies: the word's own side moved first and the
 * other side answered — the first move must make the word possible (or the answer lands on the
 * square the word captures on).
 * @param {string} fen @param {Tok} c @param {Tok[]} next the main-line words after it (lookahead) @param {number} plies @param {number} maxD
 * @param {number} cap at most this many (the old number gap keeps them all)
 * @param {string} goal the placement of the next diagram ('' none): the sequences closer to it first
 * @param {boolean} [whole] a whole move is missing by the numbers though the word reads: any two plies
 */
function lostPlies(fen, c, next, plies, maxD, cap, goal, whole) {
  var key = fen + '|' + c.vars.join(',') + '|' + next.map(function (x) { return x.vars[0]; }).join(',') + '|' + plies + '|' + maxD + '|' + cap + '|' + goal + (whole ? '|w' : '');
  var hit = lostCache.get(key);
  if (hit) return hit;
  /** @type {{ sans: string[], fen: string, d: number, ahead: number, san: string, gd?: number }[]} */ var out = [];
  /** @param {string[]} sans @param {string} f */
  var tryWord = function (sans, f) {
    var cd = candidates(f, c.vars, maxD);
    if (cd.length) out.push({ sans: sans, fen: f, d: cd[0].d, ahead: 0, san: cd[0].san });
  };
  // the squares the word goes to (as scan/segment.js candidates reads them): a cheap filter first
  // (read closely, the piece too: «N» a knight, a file letter a pawn, «*» an unreadable sign)
  var byPiece = maxD < 1, sqs = /** @type {Object<string, boolean>|null} */ ({});
  c.vars.forEach(function (v) {
    // full notation: the square it comes from too
    var full = /^([KQRBN*]?)@([a-h][1-8])([a-h][1-8])/.exec(v);
    if (full && sqs) { sqs[(byPiece ? '*' + full[2] : '') + full[3]] = true; return; }
    var m = v.match(/[a-h][1-8]/g);
    if (!m) { sqs = null; return; }
    var pc = /^[KQRBN]/.test(v) ? v[0].toLowerCase() : /^[a-h]/.test(v) ? 'p' : '*';
    // long notation («Ng1-f3», «e2-e4»): the square it comes from too
    var fr = /^[KQRBN*]?([a-h][1-8])[-:x][a-h][1-8]/.exec(v);
    if (sqs) sqs[(byPiece ? pc + (fr ? fr[1] : '') : '') + m[m.length - 1]] = true;
  });
  var sq = (/[x:]([a-h][1-8])/.exec(c.vars.join(' ')) || [])[1] || '';
  lostBoard.load_raw(fen);
  /** @type {{ moves: { from: string, to: string, promotion?: string }[], fen: string }[]} */
  var seqs = /** @type {any} */ (lostBoard).lost_raw(plies, sqs, sq, byPiece, !!whole);
  // a capped search checks only the sequences closest to the next diagram
  if (cap < Infinity && seqs.length > 3 * cap) {
    if (goal) {
      seqs.forEach(function (x) { /** @type {any} */ (x).gd = placementDiff(x.fen, goal); });
      seqs.sort(function (x, y) { return /** @type {any} */ (x).gd - /** @type {any} */ (y).gd; });
    }
    // no diagram ahead: the first move by what the text reads on after it, then the best of them with every answer
    else if (whole) {
      /** @type {Object<string, any[]>} */ var by = {};
      seqs.forEach(function (x) { var k = x.moves[0].from + x.moves[0].to; (by[k] = by[k] || []).push(x); });
      /** @param {any} x */
      var far = function (x) { if (x.far === undefined) x.far = readsAhead(x.fen, [c].concat(next)); return x.far; };
      var firsts = Object.keys(by).map(function (k) { var l = by[k]; return { l: l, n: Math.max(far(l[0]), far(l[l.length >> 1])) }; }).sort(function (x, y) { return y.n - x.n; }).slice(0, 5);
      seqs = [].concat.apply([], /** @type {any} */ (firsts.map(function (x) { return x.l; }))).sort(function (/** @type {any} */ x, /** @type {any} */ y) { return far(y) - far(x); });
    }
    seqs = seqs.slice(0, 3 * cap);
  }
  seqs.forEach(function (seq) {
    var f = fen, sans = [];
    for (var i = 0; i < seq.moves.length; i++) {
      var m = seq.moves[i], lm = legal(f).find(function (x) { return x.from === m.from && x.to === m.to && (!x.promotion || x.promotion === m.promotion); });
      var nf = lm ? play(f, lm.san) : null;
      if (!lm || !nf) return;
      sans.push(lm.san); f = nf;
    }
    tryWord(sans, f);
  });
  // a capped search: the ones after which the most words read on first (the square a piece comes from
  // or goes to later tells the lost move), then the closest to the next diagram
  if (cap < Infinity) {
    out.forEach(function (x) { var after = play(x.fen, x.san); x.ahead = after ? readsAhead(after, next) : 0; x.gd = goal && after ? placementDiff(after, goal) : 0; });
    out.sort(function (x, y) { return y.ahead - x.ahead || x.gd - y.gd || x.d - y.d; });
    out = out.slice(0, cap);
  }
  if (lostCache.size > 2000) lostCache.clear();
  lostCache.set(key, out);
  return out;
}

/** @type {Map<string, boolean>} */ var checkCache = new Map();
/** Is the side to move in check? @param {string} fen */
function inCheck(fen) {
  var hit = checkCache.get(fen);
  if (hit === undefined) { lostBoard.load_raw(fen); hit = lostBoard.in_check(); if (checkCache.size > 4000) checkCache.clear(); checkCache.set(fen, hit); }
  return hit;
}
/**
 * What the signs of a word say against a move: a check printed where the move gives none, a capture
 * sign in a full move that takes nothing (or a dash in one that takes). Little, enough to choose between two
 * moves the word fits equally. @param {Tok} c @param {string} san @param {string} after the position after the move
 */
function signCost(c, san, after) {
  var cost = /[1-8O0]\+/.test(c.t) && !inCheck(after) ? P.signCost : 0;
  if (/[1-8]-[a-h]/.test(c.t) ? san.indexOf('x') >= 0 : /[1-8]:[a-h]/.test(c.t) && san.indexOf('x') < 0) cost += P.signCost;
  return cost;
}

/**
 * How many of the words read one after another from a position (a little less where a sign disagrees).
 * @param {string} fen @param {Tok[]} next
 */
function readsAhead(fen, next) {
  var at = [{ f: fen, c: 0 }], off = 0;
  for (var n = 0; n < next.length; n++) {
    /** @type {{ f: string, c: number }[]} */ var to = [];
    for (var k = 0; k < at.length && to.length < 3; k++) {
      var cds = candidates(at[k].f, next[n].vars, 0.5);
      for (var i = 0; i < cds.length && i < 2; i++) { var f = play(at[k].f, cds[i].san); if (f) to.push({ f: f, c: at[k].c + signCost(next[n], cds[i].san, f) }); }
    }
    if (!to.length) break;
    at = to; off = to.reduce(function (a, x) { return Math.min(a, x.c); }, Infinity);
  }
  return n - off;
}

/**
 * How many plies the OCR lost before word c for reading s (0: none to look for). The move number
 * printed with the word says it when the line knows its number; a word without a number is a black
 * move (a white move lost its number with it). Only a word that does not read is looked at, except
 * the old number gap of one ply («7.Bg5 8.f3»: a black move lost; «7...Bb7 8...h6»: a white one).
 * A whole move lost («5…Кf6 7.Кf3») is believed though the word reads, when the next number agrees.
 * @param {State} s @param {Tok} c @param {boolean} reads @param {() => boolean} agreed does the next main-line number go on from this one?
 */
function lostCount(s, c, reads, agreed) {
  var turn = s.fen.split(' ')[1];
  if (c.num && s.mn) {
    if ((turn === 'b' && !c.dots && c.num === s.mn + 1) || (turn === 'w' && c.dots && c.num === s.mn)) return 1;
    // the number stands before the black move, the white one between them is lost («5. … Кg8—f6»)
    if (!reads && turn === 'w' && !c.dots && c.num === s.mn) return 1;
    if (((turn === 'w' && !c.dots) || (turn === 'b' && c.dots)) && c.num === s.mn + 1 && (!reads || (c.flag !== 'v' && !c.depth && agreed()))) return 2;
    return 0;
  }
  if (reads) return 0;
  var mover = c.num ? (c.dots ? 'b' : 'w') : 'b';
  return mover === turn ? 2 : 1;
}

/** The main-line words from token t on (at most `most`, up to the next diagram that starts a line). @param {Tok[]} cls @param {number} t @param {number} hi @param {number} most */
function mainAhead(cls, t, hi, most) {
  /** @type {Tok[]} */ var out = [];
  for (; t < hi && out.length < most; t++) if (cls[t].kind === 'move' && !cls[t].depth && cls[t].flag !== 'v') out.push(cls[t]);
  return out;
}

/** @param {Chain|null} tail @returns {Mv[]} */
function listOf(tail) { var out = []; for (var x = tail; x; x = x.prev) out.push(x.m); return out.reverse(); }

/**
 * The main line of one game: a beam search from the start over tokens [from, hi).
 * @param {Tok[]} cls @param {number} from @param {number} hi @param {string[]} starts @param {number} num first move number (0 unknown)
 * @param {{ prefix?: string[], deadline?: number, startDiag?: Diagram|null, trace?: (t: number, s: State[]) => void, byType?: boolean }} opts
 *   byType: regular type is read by its numbers alone (without sideWords and `answer`, see readGame)
 */
export function readMain(cls, from, hi, starts, num, opts) {
  var B = P.beam, type = /** @type {any} */ (cls)._type || {}, sureNotes = !!type.contrast && !type.bold;
  // the next chainable diagram ahead of each token: a little steering toward it
  /** @type {string[]} */ var ahead = new Array(hi + 1);
  var nxt = '';
  for (var i = hi - 1; i >= from; i--) { if (cls[i].kind === 'diag' && usable(cls[i]) && cls[i].diag !== opts.startDiag) nxt = placement(/** @type {Diagram} */ (cls[i].diag).fen); ahead[i] = nxt; }
  /** @type {State[]} */
  var states = starts.map(function (f) { return { fen: f, cost: 0, tail: null, n: 0, mn: num || 0, repairs: 0, repBase: 0, last: from, used: 0, amb: null, pend: null, hits: [], misses: [] }; });
  // the coach's moves first
  if (opts.prefix && opts.prefix.length) {
    states = states.map(function (s) {
      for (var k = 0; k < /** @type {string[]} */ (opts.prefix).length; k++) {
        var fi = play(s.fen, /** @type {string[]} */ (opts.prefix)[k]);
        if (!fi) return null;
        s = advance(s, { san: /** @type {string[]} */ (opts.prefix)[k], ti: -1, how: 'coach' }, fi, s.fen.split(' ')[1], 0, null);
      }
      return s;
    }).filter(Boolean);
    if (!states.length) states = [{ fen: starts[0], cost: 0, tail: null, n: 0, mn: num || 0, repairs: 0, repBase: 0, last: from, used: 0, amb: null, pend: null, hits: [], misses: [] }];
  }
  /** @param {State} s @param {number} t */
  function rank(s, t) {
    if (s.diff === undefined) s.diff = ahead[t] ? placementDiff(s.fen, ahead[t]) : 0;
    return s.cost + P.steer * s.diff - P.usedBonus * s.used;
  }
  // guessed: a word was read as cheap or as dear for sideWords or `answer` alone
  var timedOut = false, guessed = false;
  for (var t = from; t < hi && states.length; t++) {
    if (opts.deadline && Date.now() > opts.deadline) { timedOut = true; break; }
    var c = cls[t];
    if (c.kind === 'diag') { states = checkpoint(states, cls, t); continue; }
    if (c.kind !== 'move' && c.kind !== 'junk') continue;
    /** @type {Map<string, State>} */ var next = new Map();
    var keep = function (/** @type {State} */ s) {
      var key = s.fen.split(' ').slice(0, 2).join(' ') + (s.pend ? '|' + s.pend.d.id : '');
      if (s.dead) return;
      var old = next.get(key);
      if (!old) { next.set(key, s); return; }
      var win = s.cost < old.cost ? s : old, lose = win === s ? old : s;
      if (lose.cost <= win.cost + P.ambig) win = Object.assign({}, win, { amb: mergeAmb(win, lose) });
      next.set(key, win);
    };
    var paren = c.depth > 0;
    // (the notation is a surer sign of a comment than regular type)
    var note = sureNotes && c.flag === 'v', skip = (paren ? P.parenSkip : note ? P.noteSkip : P.skip[c.flag]) * (c.kind === 'junk' ? P.junkSkip : 1);
    var vword = !paren && c.flag === 'v';
    // a main-line word: skipping it fails the trial of made-up plies
    var mainWord = c.kind === 'move' && !paren && c.flag !== 'v';
    var wordPly = c.num ? 2 * (c.num - 1) + (c.dots ? 1 : 0) : -1;
    var repaired = 0, tried = 0, triedNew = 0;
    // the previous and the next move word (a reading in step read the previous one)
    var prevMv = -1, prevMv2 = -1, prevMain = -1, nextToks = /** @type {Tok[]|null} */ (null);
    for (var pj = t - 1; pj >= from; pj--) if (cls[pj].kind === 'move' || cls[pj].kind === 'junk') { if (prevMv < 0) prevMv = pj; else { prevMv2 = pj; break; } }
    // (after a variation: the main-line word before it)
    for (pj = t - 1; pj >= from && t - pj < 200; pj--) if (cls[pj].kind === 'move' && !cls[pj].depth && cls[pj].flag !== 'v') { prevMain = pj; break; }
    var mostUsed = states.reduce(function (m, x) { return Math.max(m, x.used); }, 0), stepReads = -1;
    /** Did the reading read the word before, or (after a variation) the main-line word before it? @param {State} x */
    var inStep = function (x) { return x.last === prevMv || (prevMain >= 0 && x.last >= prevMain); };
    var answer = !c.num && vword && prevMv >= 0 && cls[prevMv].num > 0 && !cls[prevMv].dots && !cls[prevMv].side && cls.slice(prevMv + 1, t).every(function (x) { return x.kind === 'mark' || x.kind === 'ann'; });
    var agreed = function () {
      for (var j = t + 1, n = 0; j < hi && n < 6; j++) if (cls[j].kind === 'move' && !cls[j].depth && cls[j].flag !== 'v') { n++; if (cls[j].num === c.num + 1 || (cls[j].num === c.num && cls[j].dots && !c.dots)) return true; }
      return false;
    };
    /** One reading of this word from b (first: b is a reading of the beam, not made-up plies). @param {State} b @param {boolean} first @param {boolean} canRepair */
    var readFrom = function (b, first, canRepair) {
      var bt = b.fen.split(' ')[1];
      // a variation the OCR lost the brackets of: regular type whose move number goes back from the
      // reading's; it lasts until a main-type word with a number not far from the reading's (at
      // most P.parenMax words, as a «(» without its «)»); its regular-type words (and a main-type
      // one far off by number) are skipped as cheaply as words in brackets, a main-type word without
      // a number at the usual price (it may be the variation's last move, its type misread)
      var vm = !!b.vm && t - (b.vmAt || 0) <= P.parenMax, vmAt = b.vmAt || 0;
      var np = b.mn ? 2 * (b.mn - 1) + (bt === 'b' ? 1 : 0) : -1, far = !!c.num && np >= 0 && Math.abs(wordPly - np) > 2;
      if (!paren && np >= 0) {
        if (c.flag === 'v') { if (!vm && c.num && wordPly < np) { vm = true; vmAt = t; } }
        else if (c.flag === 'm' && vm && c.num && !far) vm = false;
      }
      // made-up plies are there for this word: not skipped right after them, nor a main-line word on trial
      if (first && !(b.probe && mainWord && !vm)) keep(Object.assign({}, b, { cost: b.cost + (vm && (c.flag === 'v' || far) ? P.parenSkip * (c.kind === 'junk' ? P.junkSkip : 1) : skip), diff: undefined, vm: vm, vmAt: vmAt, skipM: b.skipM || (c.kind === 'move' && !paren && c.flag !== 'v' && !vm) }));
      var cands = c.kind === 'move' ? candidates(b.fen, c.vars, 1) : [];
      cands.forEach(function (cd, ci) {
        var fi2 = play(b.fen, cd.san);
        if (!fi2) return;
        // a regular-type word on with the reading's numbers: its own number is the next move, or it
        // follows such a word read just before (not right after a main-type word skipped: that is
        // a variation replacing the move printed before it, nor after a regular-type word read
        // without that: the rest of a variation)
        // (an answer printed right after the white move just read is on with it whatever its type)
        var goesOn = c.num ? !!b.mn && c.num === b.mn && c.dots === (bt === 'b') : b.last === prevMv && !!b.vc;
        var maybe = vword && !b.skipM && !b.vx, corr = maybe && goesOn;
        if (maybe && (goesOn ? !!c.side : !c.side && !c.num && b.last === prevMv && bt === 'b' && !!answer)) { guessed = true; if (!opts.byType) corr = !corr; }
        var readCost = paren ? P.parenRead : note ? P.noteRead : vword ? (corr ? P.varReadNum : P.varRead) : 0;
        var cost = (cd.d <= 0.5 ? cd.d / 2 : cd.d) + readCost + numCost(b, c, bt) + signCost(c, cd.san, fi2);
        /** @type {Mv} */ var mv = { san: cd.san, ti: t, how: cd.d === 0 ? 'exact' : 'close', tok: c.t, d: cd.d, odd: paren || c.flag === 'v' || !!b.skipM, skip: !!b.skipM,
          near: cands.filter(function (x, xi) { return xi !== ci && x.d <= 0.5; }).length };
        if (cands.length > 1) mv.alts = cands.filter(function (x, xi) { return xi !== ci; }).slice(0, 3).map(function (x) { return x.san; });
        var r = advance(b, mv, fi2, bt, cost, c);
        if (corr) r.vc = cd.d <= 0.5; else if (vword) r.vx = true;
        if (r.probe && cd.d <= 0.5 && !--r.probe) r.insRun = 0;
        keep(r);
      });
      if (first && !cands.length && canRepair && !b.probe && !(c.num && c.dots !== (bt === 'b'))) {
        repaired++;
        var subs = c.kind === 'move' ? candidates(b.fen, c.vars, 2.5).filter(function (x) { return x.d > 1; }).slice(0, 6)
          : candidates(b.fen, c.raw, 2.5).slice(0, 6).map(function (x) { return { san: x.san, d: Math.max(x.d, 1.5) }; });
        subs.forEach(function (cd) {
          var fi3 = play(b.fen, cd.san);
          if (fi3) keep(Object.assign(advance(b, { san: cd.san, ti: t, how: 'sub', tok: c.t, d: cd.d, alts: subs.filter(function (x) { return x !== cd; }).slice(0, 3).map(function (x) { return x.san; }) }, fi3, bt, cd.d + numCost(b, c, bt), c), { repairs: b.repairs + 1 }));
        });
      }
    };
    /** @param {State} s @param {{ sans: string[] }} x */
    var madeUp = function (s, x) {
      var b = s;
      x.sans.forEach(function (san) {
        var mover = b.fen.split(' ')[1], fi = /** @type {string} */ (play(b.fen, san));
        b = advance(b, { san: san, ti: -1, how: 'ins' }, fi, mover, P.insCost, null);
      });
      return Object.assign(b, { repairs: s.repairs + 1, last: t, probe: P.insProbe, insRun: (s.insRun || 0) + x.sans.length, insPaid: (s.insPaid || 0) + P.insCost * x.sans.length });
    };
    // made-up plies beyond the old number gap, of all readings: only the best insKeep are read
    /** @type {{ b: State, ahead: number, gd: number }[]} */ var pool = [];
    for (var si = 0; si < states.length; si++) {
      var s = states[si];
      // a reading that read about as many words as any is in step when it read the last word or the
      // one before (a stray word skipped), however far back in the text that was
      var high = s.used >= mostUsed - 2;
      var canRepair = s.repairs < P.maxRepairs + Math.floor((s.n - s.repBase) / 6) && (s.last >= t - 6 || (high && (s.last === prevMv || s.last === prevMv2 || (prevMain >= 0 && s.last >= prevMain)))) && repaired < B && !paren && !note;
      /** @type {State[]} */ var bases = [s];
      // lost plies: the best readings and the ones in step with the words (a reading the beam ranks
      // low may be the one that read every word so far)
      if (canRepair && c.kind === 'move' && tried < P.insStates && (si < 8 || (high && inStep(s)))) {
        var reads = candidates(s.fen, c.vars, 0.5).length > 0;
        var k = lostCount(s, c, reads, agreed), gap1 = k === 1 && !!c.num && !!s.mn;
        // at most 2 made-up plies on trial at a time (two gaps of one ply each, or one of two)
        if ((s.insRun || 0) + k > 2) k = 0;
        // beyond the old one-ply number gap: one reading per word, in step with the words, that read
        // about as many as any, not far behind the best, and without a number gap only on the main line
        if (k && !gap1 && !(!triedNew && high && inStep(s) && s.cost <= states[0].cost + P.insMargin && (c.num && s.mn || c.flag !== 'v'))) k = 0;
        // (a whole move is missing by the numbers only if no reading in step has this number next)
        if (k && reads && !gap1 && states.some(function (x) { return inStep(x) && x.mn === c.num && (x.fen.split(' ')[1] === 'b') === c.dots; })) k = 0;
        // … and only where no reading in step reads the word (a clean text never makes plies up)
        if (k && !gap1 && !reads) {
          if (stepReads < 0) stepReads = states.some(function (x) { return inStep(x) && candidates(x.fen, c.vars, 0.5).length > 0; }) ? 1 : 0;
          if (stepReads) k = 0;
        }
        if (k) {
          tried++; repaired++; if (!gap1) triedNew++;
          if (!nextToks) nextToks = mainAhead(cls, t + 1, hi, P.insAhead);
          var found = lostPlies(s.fen, c, nextToks, k, gap1 ? 1 : 0.5, gap1 ? P.gapKeep : P.insKeep, ahead[t] || '', reads && !gap1);
          if (gap1) found.forEach(function (x) { bases.push(madeUp(s, x)); });
          else found.forEach(function (x) { pool.push({ b: madeUp(/** @type {State} */ (s), x), ahead: x.ahead, gd: x.gd || 0 }); });
        }
      }
      for (var bi = 0; bi < bases.length; bi++) readFrom(bases[bi], bi === 0, canRepair);
    }
    // the closest to the next diagram first (then the cheapest)
    pool.sort(function (x, y) { return y.ahead - x.ahead || x.gd - y.gd || x.b.cost - y.b.cost; });
    pool.slice(0, P.insKeep).forEach(function (x) { readFrom(x.b, false, false); });
    // every reading was on trial and failed it at this word: they go on without the word
    if (!next.size) { states = states.map(function (s) { return Object.assign({}, s, { cost: s.cost + skip, dead: false, probe: 0, insRun: 0, diff: undefined }); }); continue; }
    var all = Array.from(next.values());
    all.forEach(function (x) { rank(x, t); });
    all.sort(function (a, b) { return rank(a, t) - rank(b, t); });
    var top = all.slice(0, B), sync = all.slice(B).filter(function (x) { return x.last >= t - 2; })
      .sort(function (a, b) { return b.used - a.used || rank(a, t) - rank(b, t); }).slice(0, P.inSync);
    // readings in step with made-up plies no diagram has confirmed yet keep a few places of their own
    // (they paid for the plies; a diagram reached pays it back)
    var most = all.reduce(function (m, x) { return Math.max(m, x.used); }, 0);
    var trial = all.slice(B).filter(function (x) { return x.insPaid && x.last >= t - 2 && x.used >= most - 2 && sync.indexOf(x) < 0; }).slice(0, P.insKeep);
    // the cheapest reading skipping a variation without brackets keeps a place too (the readings
    // through the variation's words rank above it while it lasts)
    var vmBest = all.filter(function (x) { return x.vm; }).sort(function (a, b) { return a.cost - b.cost; })[0];
    states = top.concat(sync, trial);
    if (vmBest && states.indexOf(vmBest) < 0) states.push(vmBest);
    if (opts.trace) opts.trace(t, states);
  }
  // pending checkpoints at the end of the game are misses; made-up plies still on trial are not
  // trusted (another reading, if any, wins)
  var ended = states.map(function (s) { return s.pend ? resolveMiss(s) : s; });
  var trusted = ended.filter(function (s) { return !s.dead && !s.probe; });
  states = trusted.length ? trusted : ended.filter(function (s) { return !s.dead; });
  if (!states.length) states = ended;
  states.sort(function (a, b) { return (a.cost - P.usedBonus * a.used) - (b.cost - P.usedBonus * b.used); });
  var best = states[0];
  var rivals = states.filter(function (g) { return g !== best && g.cost - P.usedBonus * g.used <= best.cost - P.usedBonus * best.used + P.ambig; });
  var moves = listOf(best.tail), amb = Object.assign({}, best.amb || {});
  rivals.forEach(function (g) {
    var gm = listOf(g.tail);
    for (var k = 0; k < moves.length; k++) if (gm[k] && gm[k].san !== moves[k].san) amb[k] = true;
  });
  return { moves: moves, amb: amb, hits: best.hits, misses: best.misses, fen: best.fen, timedOut: timedOut, guessed: guessed };
}

/** The window of a missed diagram closes (its cost was paid at the mark). @param {State} s */
function resolveMiss(s) {
  var p = s.pend;
  // made-up plies on trial that miss the diagram fail it
  // (a diagram after regular type missed is no miss: it may show a variation)
  if (p.soft) return Object.assign({}, s, { pend: null });
  return Object.assign({}, s, { pend: null, misses: s.misses.concat([{ d: p.d, at: p.at, n: s.n }]), dead: s.dead || !!s.probe });
}

/** Two placements one square apart: does a piece of the same colour stand there in both? @param {string} a @param {string} b */
function otherPiece(a, b) {
  var i = 0;
  while (a[i] === b[i]) i++;
  return /[a-z]/.test(a[i]) ? /[a-z]/.test(b[i]) : /[A-Z]/.test(a[i]) && /[A-Z]/.test(b[i]);
}

/**
 * The position differs from the diagram in one square alone, where another piece of the same colour
 * stands: no move does that, the piece of the diagram is misread. It confirms nothing (the coach is
 * asked), but it is no other position either. @param {State} s
 */
function nearHit(s) {
  var p = s.pend;
  if (p.soft || p.sides.indexOf(s.fen.split(' ')[1]) < 0 || placementDiff(s.fen, p.want) !== 1 || !otherPiece(placement(s.fen), p.want)) return null;
  return Object.assign({}, s, { cost: s.cost - P.nearHit, diff: undefined, pend: null, misses: s.misses.concat([{ d: p.d, at: p.at, n: s.n }]) });
}

/**
 * A diagram on the way: readings in its position now (or within P.pend moves: the move printed
 * under a diagram often led to it) hit it; the others will pay when the window closes. A reading
 * may also restart at the diagram (a break), at a price.
 * @param {State[]} states @param {Tok[]} cls @param {number} at
 */
function checkpoint(states, cls, at) {
  var d = /** @type {Diagram} */ (cls[at].diag);
  if (!chainable(d) || !states.length) return states;
  var want = placement(d.fen), sides = sidesAt(cls, at), hs = hitSides(cls, at), v = inVariation(cls, at);
  // the reading was in the diagram's position before its last move, read from the sentence right
  // before the diagram («…after 6.Nc2 there is nothing special [diagram] 6.Nc2»)
  /** @param {State} s */
  var before = function (s) {
    if (!s.pfen || s.last >= at || at - s.last > 8 || placement(s.pfen) !== want || hs.indexOf(s.pfen.split(' ')[1]) < 0) return false;
    for (var j = s.last + 1; j < at; j++) if (cls[j].kind === 'move' || cls[j].kind === 'junk' || cls[j].kind === 'num') return false;
    return !!s.tail && s.tail.m.ti === s.last;
  };
  // a diagram after regular type may show a variation's position (read after the main line) or a
  // main-line position whose moves the OCR read as regular type: the readings in it (or reaching
  // it within P.pend moves) gain, the others pay nothing, no reading restarts there
  if (v && !P.missVar) {
    if (!P.hitVar) return states;
    return states.map(function (s) {
      if (s.pend) s = resolveMiss(s);
      if (s.dead) return s;
      if (placement(s.fen) === want && hs.indexOf(s.fen.split(' ')[1]) >= 0) { var h = hit(s, d, at); h.cost -= P.hitVar; return h; }
      if (before(s)) { var hb = hit(s, d, at, s.n - 1); hb.cost -= P.hitVar; return hb; }
      return Object.assign({}, s, { pend: { d: d, at: at, want: want, sides: hs, left: P.pend, v: true, refund: P.hitVar, soft: true } });
    });
  }
  var out = states.map(function (s) {
    if (s.pend) s = resolveMiss(s);
    if (s.dead) return s;
    if (placement(s.fen) === want && hs.indexOf(s.fen.split(' ')[1]) >= 0) return hit(s, d, at);
    if (before(s)) return hit(s, d, at, s.n - 1);
    // the miss costs at once, the same for every reading; a hit in the next moves pays it back
    var cost = v ? P.missVar : P.miss;
    s = Object.assign({}, s, { cost: s.cost + cost, diff: undefined, pend: { d: d, at: at, want: want, sides: hs, left: P.pend, v: v, refund: cost } });
    return nearHit(s) || s;
  });
  var live = out.filter(function (s) { return !s.dead; });
  out = live.length ? live : out.map(function (s) { return Object.assign({}, s, { dead: false, probe: 0, insRun: 0 }); });
  // the restart: from the cheapest reading so far (not from plies made up on trial)
  var calm = out.filter(function (s) { return !s.probe; });
  var best = (calm.length ? calm : out).reduce(function (a, b) { return a.cost - P.usedBonus * a.used <= b.cost - P.usedBonus * b.used ? a : b; });
  // (the cheapest reading skips a variation without brackets: the diagram is likely the
  // variation's, a restart there costs as one in a variation)
  var rv = v || !!best.vm;
  sides.forEach(function (sd) {
    var fen = withSide(d.fen, sd);
    if (out.some(function (s) { return s.fen.split(' ').slice(0, 2).join(' ') === fen.split(' ').slice(0, 2).join(' ') && !s.pend; })) return;
    var base = best.pend ? Object.assign({}, best, { pend: null }) : best;
    /** @type {Mv} */ var brk = { san: '', ti: at, how: 'break', brk: d, fen: fen };
    var r = { fen: fen, cost: base.cost - (best.pend ? best.pend.refund : 0) + (rv ? P.resyncVar : P.resync), tail: { m: brk, prev: base.tail, n: base.n + 1 }, n: base.n + 1, mn: 0,
      repairs: 0, repBase: base.n + 1, last: at, used: base.used, amb: base.amb, pend: null, hits: base.hits.concat([{ d: d, at: at, n: base.n + 1 }]), misses: base.misses };
    out.push(r);
  });
  return out;
}

/** @param {State} s @param {Diagram} d @param {number} at */
function hit(s, d, at, n) {
  // the diagram confirms the plies made up on the way: their cost is paid back
  return Object.assign({}, s, { pend: null, hits: s.hits.concat([{ d: d, at: at, n: n === undefined ? s.n : n }]), repairs: 0, repBase: s.n, probe: 0, insRun: 0,
    cost: s.cost - P.insRefund * (s.insPaid || 0), insPaid: 0, diff: undefined });
}

/** Move number cost: a number in the text that disagrees with the line. @param {State} s @param {Tok} c @param {string} mover */
function numCost(s, c, mover) {
  if (!c.num) return 0;
  var cost = 0;
  if (s.mn && c.num !== s.mn) cost += P.numCost;
  // («12.» for «12...» is a common slip, the other way round it is not)
  if (c.dots !== (mover === 'b')) cost += c.dots ? P.dotsWhite : P.dotsCost;
  return cost;
}

/**
 * @param {State} s @param {Mv} m @param {string} fen @param {string} mover side that moved
 * @param {number} cost @param {Tok|null} c @returns {State}
 */
function advance(s, m, fen, mover, cost, c) {
  var mn = s.mn;
  if (!mn && c && c.num && c.dots === (mover === 'b')) mn = c.num;
  if (mn && mover === 'b') mn++;
  /** @type {State} */
  var r = { fen: fen, cost: s.cost + cost, tail: { m: m, prev: s.tail, n: s.n + 1 }, n: s.n + 1, mn: mn, repairs: s.repairs, repBase: s.repBase,
    last: m.ti >= 0 ? m.ti : s.last, used: s.used + (m.ti >= 0 ? 1 : 0), amb: s.amb, pend: s.pend, hits: s.hits, misses: s.misses, skipM: false, probe: s.probe || 0, insRun: s.insRun || 0, insPaid: s.insPaid || 0, pfen: s.fen };
  if (r.pend) {
    var p = r.pend, near = /** @type {State|null} */ (null);
    if (placement(fen) === p.want && p.sides.indexOf(fen.split(' ')[1]) >= 0) { r = hit(r, p.d, p.at); r.cost -= p.refund; }
    else if ((near = nearHit(r))) r = near;
    else if (p.left <= 1) r = resolveMiss(r);
    else r.pend = Object.assign({}, p, { left: p.left - 1 });
  }
  return r;
}

/** @param {State} a @param {State} b */
function mergeAmb(a, b) {
  /** @type {Object<number, boolean>} */ var out = Object.assign({}, a.amb || {}, b.amb || {});
  var x = listOf(a.tail), y = listOf(b.tail), same = x.length === y.length, diverged = false;
  for (var i = 0; i < x.length; i++) {
    var eq = !!y[i] && x[i].san === y[i].san;
    if (!eq) diverged = true;
    if ((same ? !eq : diverged) && x[i].how !== 'coach' && x[i].how !== 'break') out[i] = true;
  }
  return out;
}

// ---------- the tree

/**
 * @typedef {{ san: string, fen: string, parent: TNode|null, kids: TNode[], ti: number, how: string, sure: boolean,
 *   main: boolean, line: number, d?: number, near?: number, tok?: string }} TNode
 */

/** @param {string} fen @param {number} line @returns {TNode} */
function rootNode(fen, line) { return { san: '', fen: fen, parent: null, kids: [], ti: -1, how: 'root', sure: true, main: true, line: line }; }

/** Move number and side of the move made from a node. @param {TNode} n */
function nextMove(n) { var p = n.fen.split(' '); return { num: parseInt(p[5], 10) || 1, side: p[1] }; }

/** @param {TNode} root @param {(n: TNode) => void} fn */
function walk(root, fn) { fn(root); root.kids.forEach(function (k) { walk(k, fn); }); }

/** Path of SAN moves from the line's root. @param {TNode} n */
export function pathOf(n) { var out = []; for (var x = n; x && x.parent; x = x.parent) out.push(x.san); return out.reverse(); }

/**
 * The move number of a line's first move, from the numbers printed with the moves read (the
 * diagram's FEN does not know it). @param {Mv[]} moves @param {Tok[]} cls @param {string} fen
 */
function firstNumber(moves, cls, fen) {
  var white = fen.split(' ')[1] === 'w';
  for (var i = 0; i < moves.length; i++) {
    var c = moves[i].ti >= 0 ? cls[moves[i].ti] : null;
    if (!c || !c.num) continue;
    var isWhite = (i % 2 === 0) === white;
    if (isWhite === c.dots) continue;
    return Math.max(1, c.num - Math.floor((i + (white ? 0 : 1)) / 2));
  }
  return 0;
}
/** @param {string} fen @param {number} num */
function numbered(fen, num) { if (!num) return fen; var p = fen.split(' '); p[5] = String(num); return p.join(' '); }

/** Half-moves from move 1: white's move n is 2n-2, black's 2n-1. @param {number} num @param {boolean} black */
function plyOf(num, black) { return 2 * (num - 1) + (black ? 1 : 0); }
/** @param {TNode} n */
function plyAfter(n) { var x = nextMove(n); return plyOf(x.num, x.side === 'b'); }

/**
 * Variation runs: words the main line did not use, cut at parentheses, results, headers, prose, «или»
 * and where the move numbers start another variation (they go back, jump far ahead, or name a move
 * already read: «9.Kg1 Qf6 9...Qh4»). @param {Tok[]} cls @param {number} lo @param {number} hi
 * @param {Object<number, boolean>} used @param {Object<number, boolean>} [gone] words inside a variation already read
 * @returns {Run[]}
 */
function varRuns(cls, lo, hi, used, gone) {
  /** @type {Run[]} */ var runs = [];
  /** @type {any} */ var cur = null, gap = 0, since = 0, or = false;
  function open() { if (!cur) { cur = { toks: [], lastNum: 0, lastDots: false, moves: 0, or: or }; since = 0; } or = false; }
  function close() { if (cur && cur.moves) runs.push(cur); cur = null; gap = 0; }
  for (var t = lo; t < hi; t++) {
    var c = cls[t];
    if (gone && gone[t]) continue;
    if (used[t] || c.kind === 'open' || c.kind === 'close' || c.kind === 'result' || c.kind === 'head') { close(); or = false; continue; }
    if (c.kind === 'prose') {
      if (/^(или|либо|or|oder)$/i.test(c.t)) { or = (!!cur && !!cur.moves) || lastWordUsed(t); close(); }
      else if (cur && ++gap > 2) close();
      continue;
    }
    if (c.kind === 'mark' || c.kind === 'ann' || c.kind === 'diag') continue;
    if (c.kind === 'num') {
      var n = numOf(c), dots = /\.{2,}|…/.test(c.t);
      if (cur && cur.moves && (n < cur.lastNum || (n === cur.lastNum && (dots === cur.lastDots || !dots || since > 1)) || (cur.lastNum && n > cur.lastNum + 2 + (since >> 1)))) close();
      open();
      cur.lastNum = n; cur.lastDots = dots; cur.toks.push(t); gap = 0; since = 0;
      continue;
    }
    open();
    cur.toks.push(t); cur.moves++; gap = 0; since++;
  }
  close();
  return runs;
  /** Is the last move word before t read already? @param {number} t */
  function lastWordUsed(t) { for (var j = t - 1; j >= lo && j > t - 4; j--) if (cls[j].kind === 'move') return !!used[j]; return false; }
}

/**
 * @typedef {{ toks: number[], lastNum: number, lastDots: boolean, moves: number, or: boolean }} Run
 *   or: printed after «или»: another move instead of the last one read before it
 * @typedef {{ want: string, sides: string[], at: number }} Goal a diagram printed in or right after the run
 * @typedef {{ fen: string, from: string, cost: number, moves: Mv[], mn: number, started: boolean, last: number, fixes: number, fixAt: number, hits: number, hitAt: number }} RunState
 *   fen: '' until worked out from the position before (from); last: index of the last word read; fixes: moves put in or read from a garbled word; fixAt / hitAt:
 *   how many moves there were at the last of them / at the last diagram met
 */

/**
 * Reads one variation run from a position: a small beam, only words that read well become moves.
 * The first move must be read. The printed numbers are trusted: a number ahead of the line means that
 * plies were lost before it, the reading stops there unless one ply explains the gap — the garbled
 * word right before («Bb8» for «Bb3»), or the only legal move after which the text reads on. Such a move
 * is never sure and it is kept only if P.varProbe moves after it read (or a diagram confirms it).
 * @param {Tok[]} cls @param {number[]} toks @param {string} fen @param {number} num expected move number of the first move (0 any)
 * @param {{ strict: boolean, goals: Goal[] }} o strict: as said; else a number that disagrees only costs
 * @returns {{ moves: Mv[], score: number, hits: number }|null}
 */
function readRun(cls, toks, fen, num, o) {
  var ws = toks.filter(function (t) { return cls[t].kind === 'move' || cls[t].kind === 'junk'; });
  /** @type {RunState[]} */
  var st = [{ fen: fen, from: '', cost: 0, moves: [], mn: num, started: false, last: -1, fixes: 0, fixAt: 0, hits: 0, hitAt: 0 }];
  /** @param {RunState} a @param {RunState} b */
  function cheaper(a, b) { return (a.cost - a.moves.length) - (b.cost - b.moves.length); }
  /** @param {RunState} s */
  function havePly(s) { return s.mn ? plyOf(s.mn, s.fen.split(' ')[1] === 'b') : -1; }
  /** Does the next printed number after word k agree with a line that has ply `ply` at word k? @param {number} k @param {number} ply */
  function agreed(k, ply) {
    for (var j = k + 1; j < ws.length; j++) { var c = cls[ws[j]]; if (c.num) { var d = plyOf(c.num, c.dots) - (ply + j - k); return d === 0 || (d === -1 && !c.dots); } }
    return false;
  }
  /** @param {RunState} s @param {number} k @param {{ san: string, d: number }} cd @param {string} how @param {number} cost @param {{ san: string, d: number }[]} cands @returns {RunState|null} */
  function step(s, k, cd, how, cost, cands) {
    var c = k >= 0 ? cls[ws[k]] : null, mover = s.fen.split(' ')[1];
    var mn = s.mn || (c && c.num && c.dots === (mover === 'b') ? c.num : 0);
    if (mn && mover === 'b') mn++;
    /** @type {Mv} */ var m = { san: cd.san, ti: c ? ws[k] : -1, how: how, tok: c ? c.t : undefined, d: cd.d };
    if (how === 'exact' || how === 'close') {
      m.near = cands.filter(function (x) { return x !== cd && x.d <= 0.5; }).length;
      if (cands.length > 1) m.alts = cands.filter(function (x) { return x !== cd; }).map(function (x) { return x.san; });
    }
    var fix = how === 'sub' || how === 'ins', n = s.moves.length + 1;
    var r = { fen: '', from: s.fen, cost: s.cost + cost, moves: s.moves.concat([m]), mn: mn, started: true, last: k >= 0 ? k : s.last, fixes: s.fixes + (fix ? 1 : 0), fixAt: fix ? n : s.fixAt, hits: s.hits, hitAt: s.hitAt };
    var from = k >= 0 ? ws[k] : -1, till = k >= 0 && k + 2 < ws.length ? ws[k + 2] : Infinity;
    var shown = from < 0 ? [] : o.goals.filter(function (g) { return g.at > from && g.at < till; });
    // the position is worked out only when it is needed: most readings fall out of the beam
    if ((fix || shown.length) && !placed(r)) return null;
    if (shown.some(function (g) { return g.want === placement(r.fen) && g.sides.indexOf(r.fen.split(' ')[1]) >= 0; })) { r.hits++; r.hitAt = n; r.cost -= P.varHit; }
    return r;
  }
  /** The position of a reading (false: its last move is not legal). @param {RunState} s */
  function placed(s) { if (!s.fen) s.fen = play(s.from, s.moves[s.moves.length - 1].san) || ''; return !!s.fen; }
  /** How many words from k on read one after another (at most `most`). @param {string} f @param {number} k @param {number} most */
  function readsOn(f, k, most) {
    for (var n = 0; n < most && k + n < ws.length; n++) {
      var c = cls[ws[k + n]], cd = c.kind === 'move' ? candidates(f, c.vars, 0.5)[0] : null;
      if (!cd || (c.num && c.dots && f.split(' ')[1] === 'w')) return n;
      f = /** @type {string} */ (play(f, cd.san));
    }
    return n;
  }
  for (var k = 0; k < ws.length; k++) {
    var c = cls[ws[k]];
    /** @type {RunState[]} */ var nx = [];
    /** @param {RunState|null} s */ var push = function (s) { if (s) nx.push(s); };
    st.forEach(function (s, si) {
      if (s.started) nx.push(Object.assign({}, s, { cost: s.cost + 0.3 }));
      if (c.kind !== 'move') return;
      var mover = s.fen.split(' ')[1], have = havePly(s), off = c.num && have >= 0 ? plyOf(c.num, c.dots) - have : 0;
      var cands = candidates(s.fen, c.vars, 1), nc = 0, stop = false;
      if (c.num) { if (s.mn && c.num !== s.mn) nc += 1.5; if (c.dots !== (mover === 'b')) nc += 0.5; }
      if (!s.started && nc >= 1.5) return; // the run's number points elsewhere
      // a number that is not the line's («12.» for «12...» is a common slip) and no later number says it is misread
      if (o.strict && s.started && off && !(off === -1 && !c.dots) && !agreed(k, have)) stop = true;
      if (!stop) cands.forEach(function (cd) {
        if (!s.started && cd.d > 0.5) return;
        push(step(s, k, cd, cd.d === 0 ? 'exact' : 'close', (cd.d === 0 ? 0 : cd.d <= 0.5 ? 0.25 : P.varFar) + nc, cands));
      });
      // one ply is missing before this word (a slow search: only for the best readings; a number that
      // agrees with the line says that nothing is missing)
      if (!o.strict || !s.started || si >= P.varFixes || s.fixes > s.moves.length / 6 || (off ? off !== 1 : c.num || (cands.length && cands[0].d <= 0.5))) return;
      var prev = k > 0 && s.last === k - 2 ? cls[ws[k - 1]] : null;
      if (prev) {
        // (candidates reads near squares only past distance 1)
        candidates(s.fen, prev.kind === 'move' ? prev.vars : prev.raw, 2.01).slice(0, 6).forEach(function (cd) {
          var b = step(s, k - 1, cd, 'sub', 0.7 + cd.d, []);
          if (b && readsOn(b.fen, k, 1)) { var w = candidates(b.fen, c.vars, 0.5); push(step(b, k, w[0], w[0].d === 0 ? 'exact' : 'close', w[0].d / 2, w)); }
        });
      } else if (s.last === k - 1 && k + 1 < ws.length && cls[ws[k + 1]].kind === 'move') {
        var best = 0, only = /** @type {any} */ (null);
        lostPlies(s.fen, c, [], 1, 0.5, Infinity, '').forEach(function (x) {
          var n = readsOn(x.fen, k, 6);
          if (n > best) { best = n; only = x; } else if (n === best) only = null;
        });
        if (only && best >= P.varProbe) {
          var bi = step(s, -1, { san: only.sans[0], d: 2 }, 'ins', P.insCost, []), wi = bi ? candidates(bi.fen, c.vars, 0.5) : [];
          if (bi) push(step(bi, k, wi[0], wi[0].d === 0 ? 'exact' : 'close', wi[0].d / 2, wi));
        }
      }
    });
    if (!nx.length) break;
    nx.sort(cheaper);
    // the same position read in several ways: the cheapest stays
    /** @type {Object<string, boolean>} */ var seen = {};
    st = [];
    for (var ni = 0; ni < nx.length && st.length < P.varBeam; ni++) {
      if (!placed(nx[ni])) continue;
      var id = nx[ni].fen + '|' + nx[ni].mn + '|' + (nx[ni].last === k);
      if (!seen[id]) { seen[id] = true; st.push(nx[ni]); }
    }
    if (!st.some(function (s) { return s.started; })) return null;
  }
  var best = st.filter(function (s) { return s.started; }).sort(cheaper)[0];
  if (!best) return null;
  var ms = best.moves;
  // a move put in needs moves after it (or a diagram)
  if (best.fixes && best.hitAt < best.fixAt && ms.slice(best.fixAt).filter(function (m) { return m.d === 0; }).length < P.varProbe) ms = ms.slice(0, best.fixAt - 1);
  // the next number is ahead of the line: the words between the last number and it may stand on either
  // side of the plies lost, they are read on their own later
  if (o.strict && best.last >= 0 && best.hits === 0) {
    var j = best.last + 1, ply = havePly(best);
    while (j < ws.length && !cls[ws[j]].num) j++;
    if (j < ws.length && ply >= 0 && plyOf(cls[ws[j]].num, cls[ws[j]].dots) - ply > j - best.last - 1) while (ms.length > 1 && ms[ms.length - 1].ti >= 0 && !cls[ms[ms.length - 1].ti].num) ms = ms.slice(0, -1);
  }
  // the moves after the last well-read one are dropped (a variation ends in prose)
  while (ms.length && (ms[ms.length - 1].how === 'sub' || ms[ms.length - 1].how === 'ins' || /** @type {number} */ (ms[ms.length - 1].d) > 0.5)) ms = ms.slice(0, -1);
  if (!ms.length) return null;
  return { moves: ms, score: ms.reduce(function (a, m) { return a + (m.d === 0 ? 2 : 1); }, 0) - best.cost, hits: best.hits };
}

/**
 * A move nothing confirms is sure when its word reads as this move and no other: exactly, or with
 * an unreadable piece sign (a figurine read as a digit) when no other legal move is that close.
 * @param {Mv} m
 */
function alone(m) { return (m.d === 0 && !m.near) || (m.d !== undefined && m.d <= 0.5 && !m.near && !(m.alts && m.alts.length)); }
/** Is a variation move sure (nothing checks it)? @param {Mv} m */
function varSure(m) { return m.how !== 'sub' && m.how !== 'ins' && alone(m); }

/**
 * Adds the variations of the run tokens to the tree. A variation may stand on another one that is
 * printed later, or be read only in part (the rest starts a variation of its own): the words not
 * read are looked at again while the tree grows (P.varPasses); the numbers count strictly then. The
 * last pass takes what is left more freely, as moves near the place in the text.
 * @param {Tok[]} cls @param {TNode[]} roots @param {number} lo @param {number} hi @param {Object<number, boolean>} used
 */
function addVariations(cls, roots, lo, hi, used) {
  var added = 0;
  /** @type {Object<number, boolean>} */ var gone = {};
  /** @type {Map<string, any>} the readings of the passes before: the same words from the same position */ var seen = new Map();
  for (var pass = 0; pass < P.varPasses; pass++) {
    var n = variationPass(cls, roots, lo, hi, used, gone, seen, true, pass > 0);
    added += n;
    if (!n) break;
  }
  var free = variationPass(cls, roots, lo, hi, used, gone, seen, false, true);
  if (free) added += variationPass(cls, roots, lo, hi, used, gone, seen, true, true);
  return added + free;
}

/**
 * @typedef {{ first: number, from: TNode[], cost: number, num: number, least: number }} Way
 *   one way to place a run: read from word `first` on, from one of the positions `from`, at `cost`;
 *   num: the number of its first move (0 any); least: how many moves must read
 */

/**
 * @param {Tok[]} cls @param {TNode[]} roots @param {number} lo @param {number} hi @param {Object<number, boolean>} used
 * @param {Object<number, boolean>} gone @param {Map<string, any>} seen @param {boolean} strict @param {boolean} again a later look: what it finds is not sure by itself
 */
function variationPass(cls, roots, lo, hi, used, gone, seen, strict, again) {
  var added = 0;
  varRuns(cls, lo, hi, used, gone).forEach(function (run) {
    var words = run.toks.filter(function (t) { return cls[t].kind === 'move' || cls[t].kind === 'junk'; });
    var fc = cls[words[0]], start = run.toks[0], end = words[words.length - 1];
    /** @type {TNode[]} */ var nodes = [];
    roots.forEach(function (r) { walk(r, function (n) { nodes.push(n); }); });
    /** @type {TNode|null} */ var last = null;
    nodes.forEach(function (n) { if (n.ti >= 0 && n.ti < start && (!last || n.ti > last.ti)) last = n; });
    var lastRead = /** @type {TNode|null} */ (/** @type {any} */ (last));
    // where the variation may start: by its first number; «12.» may be a «12...» with its dots lost;
    // a first word without a number: counted back from the next number
    /** @type {Way[]} */ var ways = [], late = 0;
    /** @param {number} ply @param {number} cost @param {number} least @param {number} [first] the first word read */
    function way(ply, cost, least, first) { ways.push({ first: first || start, from: nearest(nodes.filter(function (n) { return plyAfter(n) === ply; })), cost: cost, num: Math.floor(ply / 2) + 1, least: least }); }
    var next = words.findIndex(function (t, i) { return i > 0 && !!cls[t].num; });
    var back = next > 0 && next < 5 ? plyOf(cls[words[next]].num, cls[words[next]].dots) - next : -1;
    if (fc.num) {
      var ply = plyOf(fc.num, fc.dots);
      way(ply, 0, 1);
      if (strict && !fc.dots) way(ply + 1, 0.5, 1);
      if (strict && back >= 0 && back !== ply && back !== ply + 1) way(back, 1, 3);
    } else if (strict) {
      if (run.or && lastRead) ways.push({ first: start, from: [lastRead.parent || lastRead], cost: 0, num: 0, least: 1 });
      if (back >= 0) way(back, 0.5, 2);
      // … or the words before the number are no moves («the square f7 7...Ng4»)
      if (next > 0) { late = words[next]; way(plyOf(cls[late].num, cls[late].dots), 0.3 * next, 1, late); if (!cls[late].dots) way(plyOf(cls[late].num, true), 0.5 + 0.3 * next, 1, late); }
    } else if (lastRead) {
      // no number: another move instead of the last one read before the run, or the move after it
      ways.push({ first: start, from: nearest([lastRead.parent || lastRead, lastRead]), cost: 0, num: 0, least: 1 });
    }
    /** The places closest before the run first. @param {TNode[]} list */
    function nearest(list) { return list.map(function (n) { return { n: n, d: dist(n) }; }).sort(function (a, b) { return a.d - b.d; }).slice(0, P.varFroms).map(function (x) { return x.n; }); }
    /** @param {TNode} n */
    function dist(n) {
      var ti = n.kids.length && n.kids[0].ti >= 0 ? n.kids[0].ti : n.ti;
      return (ti < 0 ? 9999 : ti <= start ? start - ti : 2 * (ti - start) + 50) + (n.kids.length && n.kids[0].main ? 0 : 30) + (n.ti >= 0 && n.ti < start && cls[n.ti].depth > cls[start].depth ? 30 : 0);
    }
    var near = nearDiagrams(cls, lo, hi, words[0], end);
    /** @type {any} */ var best = null;
    /** @param {Way} w */
    var tryWay = function (w) {
      var toks = w.first === start ? run.toks : run.toks.filter(function (t) { return t >= w.first; });
      // the most a reading from here can give: every word read exactly, every diagram met
      var most = 2 * toks.filter(function (t) { return cls[t].kind === 'move'; }).length - w.cost + P.varHit * (near.goals.length + (near.before.length ? 1 : 0));
      w.from.forEach(function (n, i) {
        if (best && most - (i ? P.varPlace : 0) <= best.score) return;
        var key = n.fen + '|' + w.num + '|' + strict + '|' + toks.join(','), r = seen.get(key);
        if (r === undefined) { r = readRun(cls, toks, n.fen, w.num, { strict: strict, goals: near.goals }); seen.set(key, r); }
        if (!r || r.moves.length < w.least) return;
        var at = near.before.some(function (g) { return g.want === placement(n.fen) && g.sides.indexOf(n.fen.split(' ')[1]) >= 0; });
        var score = r.score - w.cost + (at ? P.varHit : 0) - (i ? P.varPlace : 0);
        // a guess at the first number needs a reading that is worth it
        if (w.cost > 0 && score < P.varGuess) return;
        if (!best || score > best.score) best = { r: r, n: n, score: score, doubt: w.cost > 0 && !(w.first === late && cls[late].dots) };
      });
    };
    ways.forEach(tryWay);
    // a diagram printed after the words that this reading does not reach: one from a later number on may
    // («8...Ng4 9.Kg1 ...»: 9.Kg1 goes on from the move printed before 8...Ng4)
    if (strict && near.goals.length && (!best || !best.r.hits)) {
      var was = best;
      words.forEach(function (t, i) {
        var c = cls[t];
        if (!i || !c.num || (best && best.r.hits)) return;
        ways = []; best = null;
        way(plyOf(c.num, c.dots), 0, 1, t);
        if (!c.dots) way(plyOf(c.num, true), 0.5, 1, t);
        ways.forEach(tryWay);
        if (!best || !best.r.hits) best = was;
      });
    }
    if (!best) return;
    var at = /** @type {TNode} */ (best.n), read = /** @type {number[]} */ ([]);
    best.r.moves.forEach(function (/** @type {Mv} */ m, /** @type {number} */ i) {
      var k = at.kids.find(function (x) { return x.san === m.san; });
      if (!k) {
        var fi = play(at.fen, m.san);
        if (!fi) return;
        // text outside the brackets does not go on from a move inside them: the place is a guess
        var out = i === 0 && at.ti >= 0 && !at.main && m.ti > at.ti && cls[at.ti].depth > cls[m.ti].depth;
        // a few bare moves do not go on from a variation once the game itself has gone on after it
        var stale = i === 0 && at.ti >= 0 && !at.main && best.r.moves.length <= P.bareVar && nodes.some(function (n) { return n.main && n.ti > at.ti && n.ti < m.ti; });
        var sure = varSure(m) && !out && !cls[m.ti].loose && !(i === 0 && cls[m.ti].hole) && !stale && !(i === 0 && (best.doubt || again));
        k = { san: m.san, fen: fi, parent: at, kids: [], ti: m.ti, how: m.how, sure: sure, main: false, line: at.line, d: m.d, near: m.near, tok: m.tok };
        at.kids.push(k); added++;
      } else if (!k.main && k.ti < 0 && m.ti >= 0) { k.ti = m.ti; k.how = m.how; k.tok = m.tok; k.d = m.d; k.near = m.near; } // put in before, printed here
      if (m.ti >= 0) { used[m.ti] = true; read.push(m.ti); }
      at = k;
    });
    // the words the reading left out between its moves are no variation of their own
    for (var t = read[0]; t < read[read.length - 1]; t++) if (!used[t]) gone[t] = true;
  });
  return added;
}

/**
 * The diagrams printed with a run of words: right before it (the variation starts in their position)
 * and inside or right after it (it leads there).
 * @param {Tok[]} cls @param {number} lo @param {number} hi @param {number} first @param {number} end
 */
function nearDiagrams(cls, lo, hi, first, end) {
  /** @type {Goal[]} */ var before = [], goals = [];
  /** @param {number} j @param {Goal[]} list */
  function add(j, list) { var d = cls[j].diag; if (cls[j].kind === 'diag' && d && chainable(d)) list.push({ want: placement(d.fen), sides: hitSides(cls, j), at: j }); }
  for (var j = first - 1; j >= lo && cls[j].kind !== 'move' && cls[j].kind !== 'head'; j--) add(j, before);
  for (j = first; j < hi && (j <= end || (cls[j].kind !== 'move' && cls[j].kind !== 'head')); j++) add(j, goals);
  return { before: before, goals: goals };
}

/**
 * @typedef {{ id: string, members: string[], start: string, lines: { fen: string, text: string, rid: string|null, ti: number[] }[],
 *   keys: Object<string, { line: number, path: string[], off?: boolean }>, missing: string[], doubt: { line: number, path: string[] }[],
 *   main: number, vars: number, unsure: number, found: number, total: number, pages: number[], timedOut: boolean, ms: number,
 *   clean?: boolean, dbg?: any[], tags?: Object<string, string> }} BookGame
 *   tags: White, Black, Site, Event, Date (YYYY.??.??), No (its number in the book) from the game's header (scan/page-text.js headerTags)
 *   clean: read from the PDF text layer only (no OCR), from move 1 to a clear end (a result, a header,
 *   a new game), with no move made up by the rules (scan/best-of.js)
 *   lines: line 0 from the start, a new line where the reading restarted at a diagram (rid);
 *   keys: where each diagram stands (line and path of SAN from the line's start; off: in a variation);
 *   missing: diagrams of the game not found in the tree; doubt: moves «под вопросом»;
 *   lines[].ti: the word each main-line move was read from (-1 made up / the coach's), for the coach's fixes
 */

/**
 * The games of a book from its page texts.
 * @param {{ page: number, text: string, layer?: boolean }[]} pages in book order (pages without text are skipped)
 * @param {Diagram[]} diagrams all diagrams of the scan
 * @param {{ fixes?: Object<string, { sans: string[], from: number }>, deadline?: number }} [opts] fixes: the coach's main-line moves per game id (read on from token `from`)
 * @returns {BookGame[]}
 */
export function readBookGames(pages, diagrams, opts) {
  var plan = bookPlan(pages, diagrams), out = [];
  for (var i = 0; i < plan.segs.length; i++) {
    var g = readTextSegment(plan, i, opts);
    for (var j = 0; j < g.length; j++) out.push(g[j]);
  }
  return out;
}

// The version of the reading rules: raise it when a release changes them, or the review of a scan
// saved earlier goes on showing the readings made by the old rules (no version: before 2026-12-24).
export var READING = 5;

/**
 * The stream and its game segments, each with a key of everything its reading depends on (the
 * rules, the words, its diagrams and the coach's decisions about them): a segment whose key did not change
 * need not be read again (the review screen keeps the readings).
 * @param {{ page: number, text: string }[]} pages @param {Diagram[]} diagrams
 */
export function bookPlan(pages, diagrams) {
  var cls = bookStream(pages, diagrams), segs = segments(cls);
  var keys = segs.map(function (sg) {
    var parts = [];
    for (var t = sg[0]; t < sg[1]; t++) {
      var c = cls[t], d = c.diag;
      // (a side the scan only guessed says nothing: the reading may put it right, scan/text-games.js)
      parts.push(d ? DIAG + d.id + ':' + (d.sideKnown === false ? withSide(d.fen, 'w') + ':?' : d.fen + ':') + (chainable(d) ? 'c' : 'x') + (d.join || '') : c.t + (c.tags ? JSON.stringify(c.tags) : '') + (c.layer ? '\u00b9' : ''));
    }
    return READING + '.' + hash(parts.join(' '));
  });
  return { cls: cls, segs: segs, keys: keys };
}
/** @param {string} s */
function hash(s) { var h = 2166136261; for (var i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619); } return (h >>> 0).toString(36) + ':' + s.length; }

/**
 * Reads segment i of a plan. @param {{ cls: Tok[], segs: number[][] }} plan @param {number} i
 * @param {{ fixes?: Object<string, { sans: string[], from: number }>, deadline?: number }} [opts]
 * @returns {BookGame[]}
 */
export function readTextSegment(plan, i, opts) {
  return readGame(plan.cls, plan.segs[i][0], plan.segs[i][1], opts || {});
}

/**
 * The start of a game in [lo, hi): «1.» and a first move before the first diagram (or after
 * diagrams the initial position can reach), else the first chainable diagram.
 * @param {Tok[]} cls @param {number} lo @param {number} hi
 */
export function gameStart(cls, lo, hi) {
  /** @type {number[]} */ var diags = [];
  for (var i = lo; i < hi; i++) if (cls[i].kind === 'diag' && usable(cls[i])) diags.push(i);
  // in a book with game headers a game from move 1 begins at its header; a «1.» in a part without
  // one is an example in the author's text (except the first part: its header may be on a page
  // before the scanned ones)
  // (a part right after the result of a game, long enough to be a game, is not without one: a game
  // without a header follows; a short example of an opening is still no game)
  var afterResult = lo > 0 && cls[lo - 1].kind === 'result' && longPart(cls, lo, hi);
  var type = /** @type {any} */ (cls)._type || {};
  var bare = lo > 0 && cls[lo].kind !== 'head' && !afterResult && hasHeads(cls) && !type.contrast;
  // the moves numbered from 1 start in the position of the part's first diagram
  if (diags.length && (cls[diags[0]].exercise || startsAtDiagram(cls, diags[0]) >= 0)) bare = true;
  for (i = lo; i < hi && !bare; i++) {
    var c = cls[i];
    if (c.kind !== 'num' || numOf(c) !== 1 || c.dots || c.depth > 0 || c.flag === 'v' || !startsGame(cls, i)) continue;
    if (!type.bold && !type.contrast && cls[lo].kind !== 'head' && longPart(cls, lo, i) && runFrom(cls, i, START_FEN, P.exampleMax) < P.exampleMax) continue;
    var before = diags.filter(function (x) { return x < i; });
    if (before.every(function (x) { return reachable(START_FEN, /** @type {Diagram} */ (cls[x].diag).fen).ok; })) return { kind: 'start', at: i, from: i, fens: [START_FEN], diag: null };
    break;
  }
  // the «1.» right after the header, its type misread as regular (no main-line «1.» in the game)
  if (i >= hi && cls[lo].kind === 'head') {
    for (i = lo + 1; i < hi; i++) {
      var s = cls[i];
      if (s.kind === 'num' && numOf(s) === 1 && !s.dots && s.depth === 0 && startsGame(cls, i)) return { kind: 'start', at: i, from: i, fens: [START_FEN], diag: null };
      if (s.kind !== 'mark' && s.kind !== 'ann' && s.kind !== 'prose') break;
    }
  }
  // the game text begins with «1.» in regular type (misread, or the book prints the opening so):
  // the first move number of a part after a header or a result, before any diagram
  if (!bare && (cls[lo].kind === 'head' || afterResult)) {
    for (i = lo; i < hi; i++) {
      var v = cls[i];
      if (v.kind === 'diag' && usable(v)) break;
      if (v.kind !== 'num') continue;
      if (numOf(v) === 1 && !v.dots && v.depth === 0 && startsGame(cls, i)) return { kind: 'start', at: i, from: i, fens: [START_FEN], diag: null };
      break;
    }
  }
  // the first row or two of the table after a header are lost: the game still starts from move 1, and the
  // rows are put back (scan/table-line.js)
  if (!bare && type.contrast && !type.bold && cls[lo].kind === 'head') {
    for (i = lo; i < hi && !(cls[i].kind === 'diag' && usable(cls[i])); i++) {
      var w = cls[i];
      if (w.kind !== 'move' || !w.num || w.depth || !isLong(w.t)) continue;
      if (w.num <= P.lateStart) return { kind: 'start', at: i, from: i, fens: [START_FEN], diag: null };
      break;
    }
  }
  if (!diags.length) return null;
  var at = diags[0], d = /** @type {Diagram} */ (cls[at].diag);
  return { kind: 'diagram', at: at, from: at + 1, fens: sidesAt(cls, at).map(function (s) { return withSide(d.fen, s); }), diag: d };
}

/**
 * Reads one segment: its main line, variations and checkpoints. A restart at a diagram the game's
 * positions cannot reach (another game) makes a game of its own.
 * @param {Tok[]} cls @param {number} lo @param {number} hi @param {{ fixes?: Object<string, { sans: string[], from: number }>, deadline?: number }} opts
 * @returns {BookGame[]}
 */
function readGame(cls, lo, hi, opts) {
  var dl = Math.min(opts.deadline || Infinity, Date.now() + P.msPerGame), a = readOnce(cls, lo, hi, opts, dl, false);
  if (!a.guessed || a.timedOut || !a.games.some(function (g) { return g.missing.length || g.lines.length > 1; })) return a.games;
  // A diagram is missed, and the reading had to guess what a stretch of regular type is (sideWords,
  // an answer in the other type) while the type mark itself may be misread: once more without the
  // guess. The second reading wins only when its moves reach more diagrams.
  var b = readOnce(cls, lo, hi, opts, dl, true);
  /** @param {BookGame[]} gs */
  var met = function (gs) { return gs.reduce(function (n, g) { return n + Object.keys(g.keys).filter(function (k) { return g.keys[k].path.length; }).length; }, 0); };
  return !b.timedOut && met(b.games) > met(a.games) ? b.games : a.games;
}

/**
 * The main line. In a book that prints it as a table in full notation a reading that broke off, missed
 * a diagram, made moves up or left rows out is compared with the table's own reading (scan/table-line.js),
 * which puts lost rows back from the rows after them.
 * @param {Tok[]} cls @param {number} from @param {number} hi @param {string[]} fens @param {number} num @param {any} opts as in readMain
 */
function readLine(cls, from, hi, fens, num, opts) {
  var main = readMain(cls, from, hi, fens, num, opts), type = /** @type {any} */ (cls)._type || {};
  if (!type.contrast || type.bold || opts.byType) return main;
  /** @param {any} r @param {(m: Mv) => boolean} f */
  var count = function (r, f) { return r.moves.filter(f).length; };
  /** @param {Mv} m */
  var read = function (m) { return m.how === 'exact' || m.how === 'close'; };
  /** @param {Mv} m */
  var made = function (m) { return m.how === 'ins' || m.how === 'sub'; };
  /** @param {Mv} m */
  var broken = function (m) { return m.how === 'break'; };
  var rows = tableItems(cls, from, hi, usable).filter(function (x) { return x.ply >= 0 && !x.hint; }).length;
  if (rows < P.tableMin || (!main.misses.length && !count(main, broken) && !count(main, made) && count(main, read) >= rows)) return main;
  // (half of the time left: the variations are still to read)
  var now = Date.now(), dl = opts.deadline ? now + (opts.deadline - now) / 2 : undefined;
  var table = readTable(cls, from, hi, fens, num, { prefix: opts.prefix, deadline: dl, usable: usable, withSide: withSide,
    sidesAt: function (at) { return sidesAt(cls, at); }, hitSides: function (at) { return hitSides(cls, at); } });
  if (!table || table.timedOut) return main;
  /** What a reading is worth: words read, diagrams met by moves; rows left out, new starts and moves made up count against it. @param {any} r */
  var worth = function (r) { var breaks = count(r, broken), got = count(r, read); return got - Math.max(0, rows - got) - count(r, made) - 8 * breaks + 5 * (r.hits.length - breaks); };
  // (a table reading that lost its way misses the diagrams after it and reads few words)
  return table.misses.length <= main.misses.length && count(table, read) >= count(main, read) - 2 && worth(table) > worth(main) + 1 ? table : main;
}

/** The main moves of a line, the start of the line first. @param {TNode} root @returns {any[]} */
function mainLine(root) {
  /** @type {any[]} */ var line = [];
  for (var at = root; at; at = /** @type {any} */ (at.kids.find(function (k) { return k.main; }))) line.push(at);
  return line;
}

/**
 * The printed numbers of the main moves run ahead of the moves read, or fall behind them, and stay so: a
 * row was lost (or a comment's moves taken in) without a sign of it, and the first move after the last one
 * in step is doubtful. One number off alone is a misread number, unless moves put back made up for it. A
 * move a diagram confirms stays.
 * @param {TNode} root @param {Tok[]} cls
 */
function outOfStep(root, cls) {
  var line = mainLine(root), /** @type {{ i: number, off: number }[]} */ seen = root.fen === START_FEN ? [{ i: 0, off: 0 }] : [];
  line.forEach(function (n, i) {
    var c = i && n.ti >= 0 ? cls[n.ti] : null;
    if (!c || !c.num) return;
    var f = line[i - 1].fen.split(' ');
    if (!!c.dots === (f[1] === 'b')) seen.push({ i: i, off: c.num - +f[5] });
  });
  for (var k = 1; k + 1 < seen.length; k++) {
    if (seen[k].off === seen[k - 1].off) continue;
    if (seen[k + 1].off !== seen[k].off && !line.slice(seen[k].i + 1, seen[k + 1].i).some(function (n) { return n.ti < 0; })) { seen.splice(k--, 1); continue; }
    var n = line[seen[k - 1].i + 1];
    if (!n.ver) { n.sure = false; n.why = 'num'; }
  }
}

/**
 * The text itself as a checkpoint of the main line. From a doubtful move on, every position the text allows
 * is followed: any legal move for one put back or taken from a word of the wrong type, every move a word may
 * mean, look-alike letters and digits included, for one read. Where the words to the end leave one position
 * only, it is known again and the doubt does not go on (`only` true); elsewhere the moves after the doubtful
 * one stay «?» (`only` false) up to a diagram that confirms them. The doubtful move itself keeps its «?».
 * @param {TNode} root @param {Tok[]} cls
 */
function onlyWay(root, cls) {
  var line = mainLine(root);
  /** @param {string} fen */
  var pos = function (fen) { return fen.split(' ').slice(0, 2).join(' '); };
  /** @param {any} n */
  var spreads = function (n) { return !n.sure && ['ins', 'sub', 'amb', 'odd', 'num'].indexOf(n.why) >= 0; };
  for (var i = 1; i < line.length; i++) {
    if (!spreads(line[i]) || line[i].ver) continue;
    // the positions after each move, each with the ones it comes from; from a few moves before the
    // doubtful one (or a diagram there): a letter misread right before it counts too
    var first = i;
    while (first > 1 && first > i - P.onlyBack && !line[first - 1].ver) first--;
    var may = new Map([[pos(line[first - 1].fen), line[first - 1].fen]]), /** @type {Map<string, Set<string>>[]} */ steps = [], free = 0, end = first;
    for (; end < line.length; end++) {
      var n = line[end];
      if (n.why === 'num') break; // (rows are missing there, not one move)
      var any = n.ti < 0 || (!n.sure && (n.how === 'ins' || n.how === 'sub' || n.why === 'odd'));
      // (a look-alike must keep the sign of the word: a capture, or a dash between the squares)
      var t = any ? '' : cls[n.ti].t, sign = /[:×x]/.test(t) ? ':' : /[a-h][1-8]\s*[—–−-]+\s*[a-h][1-8]/.test(t) ? '-' : '';
      if (may.size === 1) free = 0;
      if (any && ++free > P.onlyFree) break;
      /** @type {Map<string, string>} */ var next = new Map();
      /** @type {Map<string, Set<string>>} */ var from = new Map();
      may.forEach(function (fen, was) {
        (any ? legal(fen) : candidates(fen, cls[n.ti].vars, 1.5).filter(function (c) { return !c.d || (c.d <= (n.sure ? 0.5 : 1) && (!sign || (sign === ':') === (c.san.indexOf('x') >= 0))); })).forEach(function (m) {
          var f = play(fen, m.san), key = f && pos(f), back = key && from.get(key);
          if (!f || !key) return;
          next.set(key, f);
          if (back) back.add(was); else from.set(key, new Set([was]));
        });
      });
      // (the word was read some other way, or too many moves go on with the text: nothing to say)
      if (!next.has(pos(n.fen)) || (!any && next.size > P.onlyMany) || next.size > 10 * P.onlyMany) break;
      may = next; steps.push(from);
      if (n.ver && end >= i) { end++; break; }
    }
    // back from the last position: only the ones that lead there count
    var live = new Set(may.keys()), reads = 0, enough = false;
    for (var k = steps.length - 1; k >= 0; k--) {
      var at = line[first + k], one = live.size === 1 && live.has(pos(at.fen));
      if (!at.sure) reads = 0; else if (!reads) { for (var r = k; r >= 0 && line[first + r].sure; r--) reads++; }
      if (at.sure) enough = reads >= P.onlyReads;
      if (first + k >= i) at.only = one && enough;
      if (!at.sure) enough = false;
      /** @type {Set<string>} */ var before = new Set();
      live.forEach(function (key) { /** @type {Set<string>} */ (steps[k].get(key)).forEach(function (w) { before.add(w); }); });
      live = before;
    }
    for (end = Math.max(end, i); end < line.length && !line[end].ver; end++) line[end].only = false;
    i = end;
  }
}

/**
 * One reading of a segment (see readGame). @param {Tok[]} cls @param {number} lo @param {number} hi
 * @param {{ fixes?: Object<string, { sans: string[], from: number }> }} opts @param {number} dl deadline @param {boolean} byType as in readMain
 * @returns {{ games: BookGame[], guessed: boolean, timedOut: boolean }}
 */
function readOnce(cls, lo, hi, opts, dl, byType) {
  var st = gameStart(cls, lo, hi);
  if (!st) return { games: [], guessed: false, timedOut: false };
  var id = gameId(cls, st), t0 = Date.now();
  var fix = opts.fixes && opts.fixes[id];
  if (fix && !(fix.from > st.from && fix.from <= hi)) fix = undefined;
  var main = readLine(cls, fix ? fix.from : st.from, hi, st.fens, st.kind === 'start' ? 1 : 0, { prefix: fix ? fix.sans : undefined, deadline: dl, startDiag: st.diag, byType: byType });
  // lines: a new one where the reading restarted at a diagram
  /** @type {Line[]} */ var lines = [];
  var curLine = { fen: pickStart(st.fens, main.moves), rid: st.diag ? st.diag.id : null, moves: /** @type {Mv[]} */ ([]), idx: /** @type {number[]} */ ([]), from: st.kind === 'start' ? st.at : lo };
  lines.push(curLine);
  main.moves.forEach(function (m, k) {
    if (m.how === 'break') { curLine = { fen: /** @type {string} */ (m.fen), rid: /** @type {Diagram} */ (m.brk).id, moves: [], idx: [], from: m.ti }; lines.push(curLine); return; }
    curLine.moves.push(m); curLine.idx.push(k);
  });
  // verified: the moves of a line up to the last diagram the reading passed through
  /** @type {Object<number, boolean>} */ var verified = {};
  lines.forEach(function (ln) {
    var lastHit = -1;
    main.hits.forEach(function (h) { var j = ln.idx.indexOf(h.n - 1); if (j > lastHit) lastHit = j; });
    for (var j = 0; j <= lastHit; j++) verified[ln.idx[j]] = true;
  });
  /** @type {Object<number, boolean>} */ var used = {};
  main.moves.forEach(function (m) { if (m.ti >= 0) used[m.ti] = true; });
  // lines the earlier positions cannot reach start another game
  /** @type {Line[][]} */ var groups = [[lines[0]]];
  for (var i = 1; i < lines.length; i++) {
    var g = groups[groups.length - 1];
    if (reachable(g[g.length - 1].fen, lines[i].fen).ok) g.push(lines[i]); else groups.push([lines[i]]);
  }
  var out = [];
  for (var gi = 0; gi < groups.length; gi++) {
    var glo = groups[gi][0].from, ghi = gi + 1 < groups.length ? groups[gi + 1][0].from : hi;
    var game = buildGame(cls, gi === 0 ? Math.min(lo, glo) : glo, ghi, groups[gi], gi === 0 ? st.kind : 'diagram', main, verified, used, gi === 0 ? id : /** @type {string} */ (groups[gi][0].rid));
    if (game) {
      game.timedOut = main.timedOut; game.ms = Date.now() - t0;
      // the PGN tags of the game's header (players, place, year)
      if (gi === 0 && cls[lo].kind === 'head' && cls[lo].tags) game.tags = Object.assign({}, cls[lo].tags);
      out.push(game);
    }
  }
  return { games: out, guessed: main.guessed, timedOut: main.timedOut };
}

/** A stable id: the first diagram, or the place of «1.». @param {Tok[]} cls @param {any} st */
function gameId(cls, st) { return st.diag ? st.diag.id : 'start@' + cls[st.at].page + ':' + st.at; }

/**
 * @typedef {{ fen: string, rid: string|null, moves: Mv[], idx: number[], from: number }} Line
 */

/**
 * One game from its lines: the trees, the variations, the checkpoints.
 * @param {Tok[]} cls @param {number} lo @param {number} hi @param {Line[]} lines @param {string} kind
 * @param {any} main @param {Object<number, boolean>} verified @param {Object<number, boolean>} used @param {string} id
 * @returns {BookGame|null}
 */
function buildGame(cls, lo, hi, lines, kind, main, verified, used, id) {
  /** @type {TNode[]} */ var roots = [];
  var type = /** @type {any} */ (cls)._type || {};
  lines.forEach(function (ln, li) {
    var num = kind === 'start' && li === 0 ? 1 : firstNumber(ln.moves, cls, ln.fen) || 1;
    var root = rootNode(numbered(ln.fen, num), li), at = root;
    ln.moves.forEach(function (m, j) {
      var fi = play(at.fen, m.san);
      if (!fi) return;
      var k = ln.idx[j];
      // unconfirmed: only a word read exactly, that nothing else reads as, in the main text right after the last move
      // (a word of a comment in another notation is no sure move of the main line)
      var note = !!type.contrast && !type.bold && m.ti >= 0 && cls[m.ti].flag === 'v';
      var guess = m.ti >= 0 ? cls[m.ti].guess : '';
      var sure = m.how === 'coach' || (!note && m.how !== 'ins' && m.how !== 'sub' && !main.amb[k] && (verified[k] ? true : !guess && alone(m) && !m.odd && !m.skip && !(li > 0 && kind !== 'fresh')));
      /** @type {TNode} */ var node = { san: m.san, fen: fi, parent: at, kids: [], ti: m.ti, how: m.how, sure: sure, main: true, line: li, d: m.d, near: m.near, tok: m.tok };
      /** @type {any} */ (node).amb = !!main.amb[k] || note; // (a diagram does not make a word of the comments sure)
      /** @type {any} */ (node).ver = !!verified[k] && sure;
      /** @type {any} */ (node).why = sure ? '' : m.how === 'ins' || m.how === 'sub' ? m.how : note ? 'odd' : guess ? guess : main.amb[k] ? 'amb' : m.how !== 'exact' ? 'close' : m.near ? 'near' : m.odd ? 'odd' : m.skip ? 'skip' : '?';
      at.kids.push(node); at = node;
    });
    roots.push(root);
  });
  addVariations(cls, roots, lo, hi, used);
  // checkpoints: every chainable diagram of the range, anywhere in the tree
  /** @type {Object<string, { line: number, path: string[], off?: boolean }>} */ var keys = {};
  /** @type {string[]} */ var missing = [];
  /** @type {Diagram[]} */ var members = [];
  /** @type {number[]} */ var missAt = [];
  for (var t = lo; t < hi; t++) {
    var c = cls[t];
    if (c.kind !== 'diag' || !usable(c)) continue;
    var d = /** @type {Diagram} */ (c.diag);
    if (members.indexOf(d) >= 0) continue;
    var ln = lines.findIndex(function (x) { return x.rid === d.id; });
    if (ln >= 0) { keys[d.id] = { line: ln, path: [] }; members.push(d); continue; }
    var sides = hitSides(cls, t), want = placement(d.fen);
    /** @type {TNode|null} */ var found = null;
    var foundD = Infinity;
    roots.forEach(function (r) {
      walk(r, function (n) {
        if (n === r || placement(n.fen) !== want || sides.indexOf(n.fen.split(' ')[1]) < 0) return;
        var dd = n.ti < 0 ? 500 : n.ti <= t ? t - n.ti : 3 * (n.ti - t);
        if (dd < foundD) { found = n; foundD = dd; }
      });
    });
    if (found) {
      var fn = /** @type {TNode} */ (found);
      keys[d.id] = { line: fn.line, path: pathOf(fn), off: !fn.main };
      members.push(d);
      // the diagram confirms the moves of its branch up to it
      for (var x = /** @type {TNode|null} */ (fn); x && x.parent; x = x.parent) if (x.how !== 'ins' && x.how !== 'sub' && !/** @type {any} */ (x).amb) { x.sure = true; /** @type {any} */ (x).ver = true; }
      continue;
    }
    // not found: is it a position of this game at all? (else it stays a diagram of its own)
    var prev = members.length ? members[members.length - 1].fen : roots[0].fen;
    if (!reachable(prev, d.fen).ok) continue;
    missing.push(d.id); members.push(d); missAt.push(t);
  }
  // the moves read right before a diagram not found are «под вопросом» (unless a diagram confirms them)
  missAt.forEach(function (t) {
    /** @type {TNode[]} */ var before = [];
    roots.forEach(function (r) { walk(r, function (n) { if (n.ti >= 0 && n.ti < t && t - n.ti < 120 && !/** @type {any} */ (n).ver) before.push(n); }); });
    before.sort(function (a, b) { return b.ti - a.ti; }).slice(0, P.doubtWindow).forEach(function (n) { if (n.sure) { /** @type {any} */ (n).win = true; /** @type {any} */ (n).why = 'window'; } n.sure = false; });
  });
  // a move read from a doubtful position is doubtful too, unless a diagram after it confirms it or the
  // words after the doubtful move leave no other move there
  roots.forEach(function (r) {
    outOfStep(r, cls);
    onlyWay(r, cls);
    /** @param {TNode} n @param {boolean} bad */
    (function down(n, bad) {
      if (n !== r && (bad || /** @type {any} */ (n).only === false) && !/** @type {any} */ (n).ver && n.sure) { n.sure = false; /** @type {any} */ (n).why = 'prop'; }
      var why = /** @type {any} */ (n).why;
      var nb = n !== r && !/** @type {any} */ (n).ver && !/** @type {any} */ (n).only && (bad || (!n.sure && (!n.main || why === 'ins' || why === 'sub' || why === 'amb' || why === 'odd' || why === 'num')));
      // (the main line itself goes on: its later moves were read against its diagrams)
      n.kids.forEach(function (k) { down(k, nb || (n !== r && n.main && !k.main && !n.sure && !/** @type {any} */ (n).only)); });
    })(r, false);
  });
  // a few bare moves named in the comments («with the threat 8...Be6») easily lands at the wrong
  // place of the game: in a variation, a run of so few sure moves that no diagram confirms is
  // «под вопросом» (a whole short variation, a short tail past its diagram, a short start)
  /** @param {TNode} n @param {string} why */
  function doubtful(n, why) { if (n.sure) { n.sure = false; /** @type {any} */ (n).why = why; } }
  roots.forEach(function (r) {
    /** @param {TNode} n @param {TNode[]} run the sure unconfirmed moves right before it */
    (function down(n, run) {
      var open = n !== r && !n.main && n.sure && !/** @type {any} */ (n).ver;
      var here = open ? run.concat([n]) : [];
      var next = n.kids.filter(function (k) { return !k.main && k.sure && !/** @type {any} */ (k).ver; });
      n.kids.slice().forEach(function (k) { down(k, k.main ? [] : here); });
      if (open && !next.length && here.length <= P.bareVar) here.forEach(function (x) { doubtful(x, 'bare'); });
    })(r, []);
  });
  var mainCount = 0, varMoves = 0, unsure = 0;
  /** @type {{ line: number, path: string[] }[]} */ var doubt = [];
  roots.forEach(function (r) { walk(r, function (n) { if (n === r) return; if (n.main) mainCount++; else varMoves++; if (!n.sure) { unsure++; doubt.push({ line: n.line, path: pathOf(n) }); } }); });
  // a game needs a diagram, and moves from move 1 or several positions (one diagram with its
  // moves stays a position with moves, as before)
  // (a game from move 1 in the text alone: enough moves read, hardly any made up)
  if (!members.length) { if (kind !== 'start' || !looseGame(lines[0].moves)) return null; }
  else if (!mainCount) return null;
  // (a few first moves that no diagram confirms are an example of an opening, not a game)
  else if (kind === 'start' && mainCount < P.exampleMax && !Object.keys(keys).some(function (id) { return keys[id].path.length; })) return null;
  /** @type {any[]} */ var dbg = [];
  if (P.debug) roots.forEach(function (r) { walk(r, function (n) { if (n !== r) dbg.push({ line: n.line, path: pathOf(n).join(' '), san: n.san, sure: n.sure, how: n.how, main: n.main, ver: !!/** @type {any} */ (n).ver, ti: n.ti, tok: n.tok, d: n.d, near: n.near, why: /** @type {any} */ (n).why || (n.main ? '' : 'var') }); }); });
  members.sort(function (a, b) { return a.page - b.page || a.index - b.index; });
  var repaired = false;
  roots.forEach(function (r) { walk(r, function (n) { if (n.how === 'ins' || n.how === 'sub') repaired = true; }); });
  var layer = true;
  for (t = lo; t < hi; t++) if (!cls[t].layer) { layer = false; break; }
  var endsClear = cls[hi - 1].kind === 'result' || (hi < cls.length && (cls[hi].kind === 'head' || (cls[hi].kind === 'num' && numOf(cls[hi]) === 1)));
  return {
    id: id, members: members.map(function (m) { return m.id; }), start: kind,
    lines: roots.map(function (r, li) {
      var ti = []; for (var n = r; n.kids.length; n = n.kids[0]) ti.push(n.kids[0].ti);
      return { fen: r.fen, text: movetext(r), rid: lines[li].rid, ti: ti };
    }),
    keys: keys, missing: missing, doubt: doubt, main: mainCount, vars: varMoves, unsure: unsure,
    found: members.length - missing.length, total: members.length, pages: [cls[lo].page, cls[Math.max(lo, hi - 1)].page], timedOut: false, ms: 0,
    clean: layer && kind === 'start' && endsClear && !repaired,
    dbg: P.debug ? dbg : undefined
  };
}

/** Is a reading no diagram checks a game and not an example in the text? @param {Mv[]} moves */
function looseGame(moves) {
  var read = moves.filter(function (m) { return m.ti >= 0 && m.how !== 'sub' && (m.d || 0) <= 0.5; }).length;
  return read >= P.looseMin && read >= 0.8 * moves.length;
}

/** @param {string[]} fens @param {Mv[]} moves */
function pickStart(fens, moves) {
  if (fens.length === 1) return fens[0];
  for (var i = 0; i < fens.length; i++) {
    var f = fens[i], ok = true;
    for (var k = 0; k < moves.length && moves[k].how !== 'break'; k++) { var fi = play(f, moves[k].san); if (!fi) { ok = false; break; } f = fi; }
    if (ok) return fens[i];
  }
  return fens[0];
}

/** Movetext of a tree (variations in parentheses) through the app's move tree. @param {TNode} root */
function movetext(root) {
  var croot = Core.makeRoot(root.fen);
  /** @param {TNode} n @param {any} cn */
  function copy(n, cn) {
    n.kids.forEach(function (k) { var mv = new Chess(n.fen).move(k.san, { sloppy: true }); copy(k, Core.addChild(cn, mv ? mv.san : k.san, k.fen)); });
  }
  copy(root, croot);
  return Core.toMovetext(croot);
}

/** Splits a game id list from the stream position of a diagram mark (for tests). @param {Tok[]} cls @param {string} id */
export function markOf(cls, id) { return cls.findIndex(function (c) { return c.kind === 'diag' && !!c.diag && c.diag.id === id; }); }

export { DIAG, MAIN, VAR };
