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
  varRead: 0.6, parenRead: 2, numCost: 1, dotsCost: 0.25,
  miss: 3, missVar: 0, resync: 2.5, resyncVar: 3.5, pend: 2,
  insCost: 1.5, maxRepairs: 3, usedBonus: 0.2, ambig: 0.75, steer: 0.1,
  doubtWindow: 8, minGameNum: 6, varBeam: 6, msPerGame: 8000, debug: false,
  // a bare «1.» (no header) cuts a game also in a book with game headers
  bareCut: false
};

/**
 * @typedef {{ id: string, page: number, index: number, fen: string, side?: string, sideKnown?: boolean,
 *   task?: boolean, valid?: boolean, status?: string, join?: string }} Diagram
 * @typedef {{ t: string, kind: string, flag: string, num: number, dots: boolean, vars: string[], raw: string[],
 *   depth: number, page: number, diag: Diagram|null, layer?: boolean, tags?: Object<string, string> }} Tok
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
  var s = String(text || '').replace(/\(\s*([!?]{1,2})\s*\)/g, ' $1 ');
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

/**
 * The token stream of the pages, with the diagrams their marks stand for.
 * @param {{ page: number, text: string, layer?: boolean }[]} pages in book order (layer: the text is the PDF
 *   text layer, not OCR) @param {Diagram[]} diagrams
 * @returns {Tok[]}
 */
export function bookStream(pages, diagrams) {
  /** @type {Object<string, Diagram>} */ var dmap = {};
  diagrams.forEach(function (d) { dmap[d.page + ':' + d.index] = d; });
  var toks = [], where = [];
  pages.forEach(function (pg) {
    splitBook(pg.text).forEach(function (t) {
      var m = /^ⓓ(\d+)$/.exec(t), tags = null;
      // a header with its tags («ⓗ{White=..&Black=..}», scan/page-text.js): the word is the mark alone
      if (t.charAt(0) === HEAD) { tags = parseTags(t.slice(1)); t = HEAD; }
      toks.push(t); where.push({ page: pg.page, layer: !!pg.layer, diag: m ? dmap[pg.page + ':' + m[1]] || null : null, tags: tags });
    });
  });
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
  cls.forEach(function (c, i) {
    c.page = where[i].page; c.diag = where[i].diag; c.layer = where[i].layer;
    if (where[i].tags) c.tags = where[i].tags;
  });
  // a header that no game follows is a reference to another game inside the author's text: not a cut
  cls.forEach(function (c, i) { if (c.t === HEAD && !headStarts(cls, i)) c.t = '·'; });
  cls.forEach(function (c, i) {
    // a «)» the OCR lost: a parenthesis closes by itself at a new page or after P.parenMax words
    if (depth && ((P.parenPage && c.page !== cls[opened].page) || i - opened > P.parenMax)) depth = 0;
    if (c.t === '(') { if (!depth) opened = i; depth++; c.kind = 'open'; }
    else if (c.t === ')') c.kind = 'close';
    else if (c.t === RESULT || isResult(c.t)) c.kind = 'result';
    else if (c.t === HEAD) c.kind = 'head';
    c.depth = depth;
    if (c.t === ')') depth = Math.max(0, depth - 1);
    if (c.kind === 'result' || c.kind === 'head') depth = c.depth = 0;
    if (c.kind === 'diag' && !c.diag) c.kind = 'prose';
  });
  return cls;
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
    if (c.kind === 'diag') { if (c.diag && chainable(c.diag)) return true; continue; }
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
    if (/^(White|Black|Site|Event|Date)$/.test(k) && v) out[k] = v.slice(0, 60);
  });
  return Object.keys(out).length ? out : null;
}

/**
 * Where games begin: after a result, at a header, at «1.» after a long game, at a diagram the coach
 * split off («Отделить отсюда»). A diagram the coach joined to the previous one removes the cuts
 * between them. @param {Tok[]} cls @returns {number[][]} [lo, hi) per segment
 */
export function segments(cls) {
  var cuts = [0], maxNum = 0, heads = hasHeads(cls);
  for (var i = 0; i < cls.length; i++) {
    var c = cls[i];
    if (c.kind === 'result') { cuts.push(i + 1); maxNum = 0; }
    else if (c.kind === 'head') { cuts.push(i); maxNum = 0; }
    else if (c.kind === 'diag' && c.diag && c.diag.join === 'no' && chainable(c.diag)) { cuts.push(i); maxNum = 0; }
    // in a book with game headers a game starts at its header: a bare «1.» is an example in the text
    else if (c.kind === 'num' && c.depth === 0 && c.flag !== 'v' && !(heads && !P.bareCut)) {
      var n = numOf(c);
      if (n === 1 && !c.dots && maxNum >= P.minGameNum && startsGame(cls, i)) { cuts.push(i); maxNum = 0; }
      if (n > maxNum && n < 200) maxNum = n;
    }
  }
  // joined by the coach: no cut between the previous chainable diagram and this one
  var prev = -1;
  for (i = 0; i < cls.length; i++) {
    if (cls[i].kind !== 'diag' || !chainable(cls[i].diag)) continue;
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
 *   last: number, used: number, amb: Object<number, boolean>|null, pend: any, hits: any[], misses: any[], diff?: number, skipM?: boolean }} State
 */

/** @param {Chain|null} tail @returns {Mv[]} */
function listOf(tail) { var out = []; for (var x = tail; x; x = x.prev) out.push(x.m); return out.reverse(); }

/**
 * The main line of one game: a beam search from the start over tokens [from, hi).
 * @param {Tok[]} cls @param {number} from @param {number} hi @param {string[]} starts @param {number} num first move number (0 unknown)
 * @param {{ prefix?: string[], deadline?: number, startDiag?: Diagram|null, trace?: (t: number, s: State[]) => void }} opts
 */
export function readMain(cls, from, hi, starts, num, opts) {
  var B = P.beam;
  // the next chainable diagram ahead of each token: a little steering toward it
  /** @type {string[]} */ var ahead = new Array(hi + 1);
  var nxt = '';
  for (var i = hi - 1; i >= from; i--) { if (cls[i].kind === 'diag' && chainable(cls[i].diag) && cls[i].diag !== opts.startDiag) nxt = placement(/** @type {Diagram} */ (cls[i].diag).fen); ahead[i] = nxt; }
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
  var timedOut = false;
  for (var t = from; t < hi && states.length; t++) {
    if (opts.deadline && Date.now() > opts.deadline) { timedOut = true; break; }
    var c = cls[t];
    if (c.kind === 'diag') { states = checkpoint(states, cls, t); continue; }
    if (c.kind !== 'move' && c.kind !== 'junk') continue;
    /** @type {Map<string, State>} */ var next = new Map();
    var keep = function (/** @type {State} */ s) {
      var key = s.fen.split(' ').slice(0, 2).join(' ') + (s.pend ? '|' + s.pend.d.id : '');
      var old = next.get(key);
      if (!old) { next.set(key, s); return; }
      var win = s.cost < old.cost ? s : old, lose = win === s ? old : s;
      if (lose.cost <= win.cost + P.ambig) win = Object.assign({}, win, { amb: mergeAmb(win, lose) });
      next.set(key, win);
    };
    var paren = c.depth > 0;
    var skip = (paren ? P.parenSkip : P.skip[c.flag]) * (c.kind === 'junk' ? P.junkSkip : 1);
    var readCost = paren ? P.parenRead : c.flag === 'v' ? P.varRead : 0;
    var repaired = 0;
    for (var si = 0; si < states.length; si++) {
      var s = states[si], turn = s.fen.split(' ')[1];
      var canRepair = s.repairs < P.maxRepairs + Math.floor((s.n - s.repBase) / 6) && s.last >= t - 6 && repaired < B && !paren;
      var gap = canRepair && si < 8 && s.mn && c.num &&
        ((turn === 'b' && !c.dots && c.num === s.mn + 1) || (turn === 'w' && c.dots && c.num === s.mn));
      /** @type {State[]} */ var bases = [s];
      if (gap) {
        repaired++;
        legal(s.fen).forEach(function (m) {
          var fi = play(s.fen, m.san);
          if (fi) bases.push(Object.assign(advance(s, { san: m.san, ti: -1, how: 'ins' }, fi, turn, P.insCost, null), { repairs: s.repairs + 1, last: t }));
        });
      }
      for (var bi = 0; bi < bases.length; bi++) {
        var b = bases[bi], bt = b.fen.split(' ')[1];
        keep(Object.assign({}, b, { cost: b.cost + skip, diff: undefined, skipM: b.skipM || (c.kind === 'move' && !paren && c.flag !== 'v') }));
        var cands = c.kind === 'move' ? candidates(b.fen, c.vars, 1) : [];
        cands.forEach(function (cd, ci) {
          var fi2 = play(b.fen, cd.san);
          if (!fi2) return;
          var cost = (cd.d <= 0.5 ? cd.d / 2 : cd.d) + readCost + numCost(b, c, bt);
          /** @type {Mv} */ var mv = { san: cd.san, ti: t, how: cd.d === 0 ? 'exact' : 'close', tok: c.t, d: cd.d, odd: paren || c.flag === 'v' || !!b.skipM, skip: !!b.skipM,
            near: cands.filter(function (x, xi) { return xi !== ci && x.d <= 0.5; }).length };
          if (cands.length > 1) mv.alts = cands.filter(function (x, xi) { return xi !== ci; }).slice(0, 3).map(function (x) { return x.san; });
          keep(advance(b, mv, fi2, bt, cost, c));
        });
        if (bi === 0 && !cands.length && canRepair && !(c.num && c.dots !== (bt === 'b'))) {
          repaired++;
          var subs = c.kind === 'move' ? candidates(b.fen, c.vars, 2.5).filter(function (x) { return x.d > 1; }).slice(0, 6)
            : candidates(b.fen, c.raw, 2.5).slice(0, 6).map(function (x) { return { san: x.san, d: Math.max(x.d, 1.5) }; });
          subs.forEach(function (cd) {
            var fi3 = play(b.fen, cd.san);
            if (fi3) keep(Object.assign(advance(b, { san: cd.san, ti: t, how: 'sub', tok: c.t, d: cd.d, alts: subs.filter(function (x) { return x !== cd; }).slice(0, 3).map(function (x) { return x.san; }) }, fi3, bt, cd.d + numCost(b, c, bt), c), { repairs: b.repairs + 1 }));
          });
        }
      }
    }
    var all = Array.from(next.values());
    all.forEach(function (x) { rank(x, t); });
    all.sort(function (a, b) { return rank(a, t) - rank(b, t); });
    var top = all.slice(0, B), sync = all.slice(B).filter(function (x) { return x.last >= t - 2; })
      .sort(function (a, b) { return b.used - a.used || rank(a, t) - rank(b, t); }).slice(0, P.inSync);
    states = top.concat(sync);
    if (opts.trace) opts.trace(t, states);
  }
  // pending checkpoints at the end of the game are misses
  states = states.map(function (s) { return s.pend ? resolveMiss(s) : s; });
  states.sort(function (a, b) { return (a.cost - P.usedBonus * a.used) - (b.cost - P.usedBonus * b.used); });
  var best = states[0];
  var rivals = states.filter(function (g) { return g !== best && g.cost - P.usedBonus * g.used <= best.cost - P.usedBonus * best.used + P.ambig; });
  var moves = listOf(best.tail), amb = Object.assign({}, best.amb || {});
  rivals.forEach(function (g) {
    var gm = listOf(g.tail);
    for (var k = 0; k < moves.length; k++) if (gm[k] && gm[k].san !== moves[k].san) amb[k] = true;
  });
  return { moves: moves, amb: amb, hits: best.hits, misses: best.misses, fen: best.fen, timedOut: timedOut };
}

/** The window of a missed diagram closes (its cost was paid at the mark). @param {State} s */
function resolveMiss(s) {
  var p = s.pend;
  return Object.assign({}, s, { pend: null, misses: s.misses.concat([{ d: p.d, at: p.at, n: s.n }]) });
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
  var want = placement(d.fen), sides = sidesAt(cls, at), v = inVariation(cls, at);
  // a diagram inside a variation is not on the main line: the variations are read after it
  if (v && !P.missVar) return states;
  var out = states.map(function (s) {
    if (s.pend) s = resolveMiss(s);
    if (placement(s.fen) === want && sides.indexOf(s.fen.split(' ')[1]) >= 0) return hit(s, d, at);
    // the miss costs at once, the same for every reading; a hit in the next moves pays it back
    var cost = v ? P.missVar : P.miss;
    return Object.assign({}, s, { cost: s.cost + cost, diff: undefined, pend: { d: d, at: at, want: want, sides: sides, left: P.pend, v: v, refund: cost } });
  });
  // the restart: from the cheapest reading so far
  var best = out.reduce(function (a, b) { return a.cost - P.usedBonus * a.used <= b.cost - P.usedBonus * b.used ? a : b; });
  sides.forEach(function (sd) {
    var fen = withSide(d.fen, sd);
    if (out.some(function (s) { return s.fen.split(' ').slice(0, 2).join(' ') === fen.split(' ').slice(0, 2).join(' ') && !s.pend; })) return;
    var base = best.pend ? Object.assign({}, best, { pend: null }) : best;
    /** @type {Mv} */ var brk = { san: '', ti: at, how: 'break', brk: d, fen: fen };
    var r = { fen: fen, cost: base.cost - (best.pend ? best.pend.refund : 0) + (v ? P.resyncVar : P.resync), tail: { m: brk, prev: base.tail, n: base.n + 1 }, n: base.n + 1, mn: 0,
      repairs: 0, repBase: base.n + 1, last: at, used: base.used, amb: base.amb, pend: null, hits: base.hits.concat([{ d: d, at: at, n: base.n + 1 }]), misses: base.misses };
    out.push(r);
  });
  return out;
}

/** @param {State} s @param {Diagram} d @param {number} at */
function hit(s, d, at) { return Object.assign({}, s, { pend: null, hits: s.hits.concat([{ d: d, at: at, n: s.n }]), repairs: 0, repBase: s.n }); }

/** Move number cost: a number in the text that disagrees with the line. @param {State} s @param {Tok} c @param {string} mover */
function numCost(s, c, mover) {
  if (!c.num) return 0;
  var cost = 0;
  if (s.mn && c.num !== s.mn) cost += P.numCost;
  if (c.dots !== (mover === 'b')) cost += P.dotsCost;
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
    last: m.ti >= 0 ? m.ti : s.last, used: s.used + (m.ti >= 0 ? 1 : 0), amb: s.amb, pend: s.pend, hits: s.hits, misses: s.misses, skipM: false };
  if (r.pend) {
    var p = r.pend;
    if (placement(fen) === p.want && p.sides.indexOf(fen.split(' ')[1]) >= 0) { r = hit(r, p.d, p.at); r.cost -= p.refund; }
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

/**
 * Variation runs: words the main line did not use, cut at parentheses, results, headers, prose and
 * where the move numbers go back (a new variation). @param {Tok[]} cls @param {number} lo @param {number} hi @param {Object<number, boolean>} used
 */
function varRuns(cls, lo, hi, used) {
  /** @type {{ toks: number[], lastNum: number, lastDots: boolean, moves: number }[]} */ var runs = [];
  /** @type {any} */ var cur = null, gap = 0;
  function close() { if (cur && cur.moves) runs.push(cur); cur = null; gap = 0; }
  for (var t = lo; t < hi; t++) {
    var c = cls[t];
    if (used[t] || c.kind === 'open' || c.kind === 'close' || c.kind === 'result' || c.kind === 'head') { close(); continue; }
    if (c.kind === 'prose') { if (cur && ++gap > 2) close(); continue; }
    if (c.kind === 'mark' || c.kind === 'ann' || c.kind === 'diag') continue;
    if (c.kind === 'num') {
      var n = numOf(c), dots = /\.{2,}|…/.test(c.t);
      if (cur && cur.moves && (n < cur.lastNum || (n === cur.lastNum && (dots === cur.lastDots || !dots)))) close();
      if (!cur) cur = { toks: [], lastNum: 0, lastDots: false, moves: 0 };
      cur.lastNum = n; cur.lastDots = dots; cur.toks.push(t); gap = 0;
      continue;
    }
    if (!cur) cur = { toks: [], lastNum: 0, lastDots: false, moves: 0 };
    cur.toks.push(t); cur.moves++; gap = 0;
  }
  close();
  return runs;
}

/**
 * Reads one variation run from a position: a small beam, no repairs (nothing checks a variation,
 * so only words that read well become moves). The first move must be read.
 * @param {Tok[]} cls @param {number[]} toks @param {string} fen @param {number} num expected move number of the first move (0 any)
 * @returns {{ moves: Mv[], score: number }|null}
 */
function readRun(cls, toks, fen, num) {
  /** @type {{ fen: string, cost: number, moves: Mv[], mn: number, started: boolean }[]} */
  var st = [{ fen: fen, cost: 0, moves: [], mn: num, started: false }];
  for (var k = 0; k < toks.length; k++) {
    var c = cls[toks[k]];
    if (c.kind !== 'move' && c.kind !== 'junk') continue;
    /** @type {typeof st} */ var nx = [];
    st.forEach(function (s) {
      if (s.started) nx.push(Object.assign({}, s, { cost: s.cost + 0.3 }));
      if (c.kind !== 'move') return;
      var mover = s.fen.split(' ')[1], cands = candidates(s.fen, c.vars, 1);
      cands.forEach(function (cd, ci) {
        if (!s.started && cd.d > 0.5) return;
        var fi = play(s.fen, cd.san);
        if (!fi) return;
        var nc = 0;
        if (c.num) { if (s.mn && c.num !== s.mn) nc += 1.5; if (c.dots !== (mover === 'b')) nc += 0.5; }
        if (!s.started && nc >= 1.5) return; // the run's number points elsewhere
        var mn = s.mn || (c.num && c.dots === (mover === 'b') ? c.num : 0);
        if (mn && mover === 'b') mn++;
        nx.push({ fen: fi, cost: s.cost + (cd.d === 0 ? 0 : cd.d <= 0.5 ? 0.25 : 1) + nc, started: true, mn: mn,
          moves: s.moves.concat([{ san: cd.san, ti: toks[k], how: cd.d === 0 ? 'exact' : 'close', tok: c.t, d: cd.d, near: cands.filter(function (x, xi) { return xi !== ci && x.d <= 0.5; }).length,
            alts: cands.length > 1 ? cands.filter(function (x, xi) { return xi !== ci; }).map(function (x) { return x.san; }) : undefined }]) });
      });
    });
    if (!nx.length) break;
    nx.sort(function (a, b) { return (a.cost - 0.5 * a.moves.length) - (b.cost - 0.5 * b.moves.length); });
    st = nx.slice(0, P.varBeam);
    if (!st.some(function (s) { return s.started; })) return null;
  }
  var best = st.filter(function (s) { return s.started; }).sort(function (a, b) { return (a.cost - 0.5 * a.moves.length) - (b.cost - 0.5 * b.moves.length); })[0];
  if (!best) return null;
  // the moves after the last well-read one are dropped (a variation ends in prose)
  var ms = best.moves;
  while (ms.length && ms[ms.length - 1].d !== undefined && /** @type {number} */ (ms[ms.length - 1].d) > 0.5) ms = ms.slice(0, -1);
  if (!ms.length) return null;
  return { moves: ms, score: ms.reduce(function (a, m) { return a + (m.d === 0 ? 2 : 1); }, 0) - best.cost };
}

/**
 * A move nothing confirms is sure when its word reads as this move and no other: exactly, or with
 * an unreadable piece sign (a figurine read as a digit) when no other legal move is that close.
 * @param {Mv} m
 */
function alone(m) { return (m.d === 0 && !m.near) || (m.d !== undefined && m.d <= 0.5 && !m.near && !(m.alts && m.alts.length)); }
/** Is a variation move sure (nothing checks it)? @param {Mv} m */
function varSure(m) { return alone(m); }

/**
 * Adds the variations of the run tokens to the tree.
 * @param {Tok[]} cls @param {TNode[]} roots @param {number} lo @param {number} hi @param {Object<number, boolean>} used
 */
function addVariations(cls, roots, lo, hi, used) {
  var runs = varRuns(cls, lo, hi, used), added = 0;
  runs.forEach(function (run) {
    var first = run.toks.find(function (t) { return cls[t].kind === 'move' || cls[t].kind === 'junk'; });
    if (first === undefined) return;
    var fc = cls[first], start = run.toks[0];
    /** @type {TNode[]} */ var nodes = [];
    roots.forEach(function (r) { walk(r, function (n) { nodes.push(n); }); });
    /** @type {TNode[]} */ var froms = [];
    if (fc.num) {
      var side = fc.dots ? 'b' : 'w';
      froms = nodes.filter(function (n) { var x = nextMove(n); return x.num === fc.num && x.side === side; });
    } else {
      // no number: another move instead of the last one read before the run, or the move after it
      var last = null;
      nodes.forEach(function (n) { if (n.ti >= 0 && n.ti < start && (!last || n.ti > last.ti)) last = n; });
      if (last) { froms = [last.parent || last, last]; }
    }
    // the place closest before the run first
    froms = froms.filter(Boolean).sort(function (a, b) { return dist(a) - dist(b); }).slice(0, 4);
    /** @param {TNode} n */
    function dist(n) {
      var ti = n.kids.length ? n.kids[0].ti : n.ti;
      return (ti < 0 ? 9999 : ti <= start ? start - ti : 2 * (ti - start) + 50) + (n.kids.length && n.kids[0].main ? 0 : 30);
    }
    /** @type {any} */ var best = null;
    froms.forEach(function (n) {
      var r = readRun(cls, run.toks, n.fen, fc.num || 0);
      if (r && (!best || r.score > best.r.score)) best = { r: r, n: n };
    });
    if (!best) return;
    var at = /** @type {TNode} */ (best.n);
    best.r.moves.forEach(function (/** @type {Mv} */ m) {
      var k = at.kids.find(function (x) { return x.san === m.san; });
      if (!k) {
        var fi = play(at.fen, m.san);
        if (!fi) return;
        k = { san: m.san, fen: fi, parent: at, kids: [], ti: m.ti, how: m.how, sure: varSure(m), main: false, line: at.line, d: m.d, near: m.near, tok: m.tok };
        at.kids.push(k); added++;
      }
      used[m.ti] = true;
      at = k;
    });
  });
  return added;
}

/**
 * @typedef {{ id: string, members: string[], start: string, lines: { fen: string, text: string, rid: string|null, ti: number[] }[],
 *   keys: Object<string, { line: number, path: string[], off?: boolean }>, missing: string[], doubt: { line: number, path: string[] }[],
 *   main: number, vars: number, unsure: number, found: number, total: number, pages: number[], timedOut: boolean, ms: number,
 *   clean?: boolean, dbg?: any[], tags?: Object<string, string> }} BookGame
 *   tags: White, Black, Site, Event, Date (YYYY.??.??) from the game's header (scan/page-text.js headerTags)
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

/**
 * The stream and its game segments, each with a key of everything its reading depends on (the
 * words, its diagrams and the coach's decisions about them): a segment whose key did not change
 * need not be read again (the review screen keeps the readings).
 * @param {{ page: number, text: string }[]} pages @param {Diagram[]} diagrams
 */
export function bookPlan(pages, diagrams) {
  var cls = bookStream(pages, diagrams), segs = segments(cls);
  var keys = segs.map(function (sg) {
    var parts = [];
    for (var t = sg[0]; t < sg[1]; t++) {
      var c = cls[t], d = c.diag;
      parts.push(d ? DIAG + d.id + ':' + d.fen + ':' + (d.sideKnown === false ? '?' : '') + (chainable(d) ? 'c' : 'x') + (d.join || '') : c.t + (c.tags ? JSON.stringify(c.tags) : '') + (c.layer ? '\u00b9' : ''));
    }
    return hash(parts.join(' '));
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
  for (var i = lo; i < hi; i++) if (cls[i].kind === 'diag' && chainable(cls[i].diag)) diags.push(i);
  // in a book with game headers a game from move 1 begins at its header; a «1.» in a part without
  // one is an example in the author's text (except the first part: its header may be on a page
  // before the scanned ones)
  var bare = lo > 0 && cls[lo].kind !== 'head' && hasHeads(cls);
  for (i = lo; i < hi && !bare; i++) {
    var c = cls[i];
    if (c.kind !== 'num' || numOf(c) !== 1 || c.dots || c.depth > 0 || c.flag === 'v' || !startsGame(cls, i)) continue;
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
  var st = gameStart(cls, lo, hi);
  if (!st) return [];
  var id = gameId(cls, st);
  var t0 = Date.now(), dl = Math.min(opts.deadline || Infinity, t0 + P.msPerGame);
  var fix = opts.fixes && opts.fixes[id];
  if (fix && !(fix.from > st.from && fix.from <= hi)) fix = undefined;
  var main = readMain(cls, fix ? fix.from : st.from, hi, st.fens, st.kind === 'start' ? 1 : 0, { prefix: fix ? fix.sans : undefined, deadline: dl, startDiag: st.diag });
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
  return out;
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
  lines.forEach(function (ln, li) {
    var num = kind === 'start' && li === 0 ? 1 : firstNumber(ln.moves, cls, ln.fen) || 1;
    var root = rootNode(numbered(ln.fen, num), li), at = root;
    ln.moves.forEach(function (m, j) {
      var fi = play(at.fen, m.san);
      if (!fi) return;
      var k = ln.idx[j];
      // unconfirmed: only a word read exactly, that nothing else reads as, in the main text right after the last move
      var sure = m.how === 'coach' || (m.how !== 'ins' && m.how !== 'sub' && !main.amb[k] && (verified[k] ? true : alone(m) && !m.odd && !m.skip && !(li > 0 && kind !== 'fresh')));
      /** @type {TNode} */ var node = { san: m.san, fen: fi, parent: at, kids: [], ti: m.ti, how: m.how, sure: sure, main: true, line: li, d: m.d, near: m.near, tok: m.tok };
      /** @type {any} */ (node).amb = !!main.amb[k];
      /** @type {any} */ (node).ver = !!verified[k] && sure;
      /** @type {any} */ (node).why = sure ? '' : m.how === 'ins' || m.how === 'sub' ? m.how : main.amb[k] ? 'amb' : m.how !== 'exact' ? 'close' : m.near ? 'near' : m.odd ? 'odd' : m.skip ? 'skip' : '?';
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
    if (c.kind !== 'diag' || !chainable(c.diag)) continue;
    var d = /** @type {Diagram} */ (c.diag);
    if (members.indexOf(d) >= 0) continue;
    var ln = lines.findIndex(function (x) { return x.rid === d.id; });
    if (ln >= 0) { keys[d.id] = { line: ln, path: [] }; members.push(d); continue; }
    var sides = sidesAt(cls, t), want = placement(d.fen);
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
  // a move read from a doubtful position is doubtful too, unless a diagram after it confirms it
  roots.forEach(function (r) {
    /** @param {TNode} n @param {boolean} bad */
    (function down(n, bad) {
      if (n !== r && bad && !/** @type {any} */ (n).ver && n.sure) { n.sure = false; /** @type {any} */ (n).why = 'prop'; }
      var why = /** @type {any} */ (n).why;
      var nb = n !== r && !/** @type {any} */ (n).ver && (bad || (!n.sure && (!n.main || why === 'ins' || why === 'sub' || why === 'amb' || why === 'odd')));
      n.kids.forEach(function (k) { down(k, nb); });
    })(r, false);
  });
  var mainCount = 0, varMoves = 0, unsure = 0;
  /** @type {{ line: number, path: string[] }[]} */ var doubt = [];
  roots.forEach(function (r) { walk(r, function (n) { if (n === r) return; if (n.main) mainCount++; else varMoves++; if (!n.sure) { unsure++; doubt.push({ line: n.line, path: pathOf(n) }); } }); });
  // a game needs a diagram, and moves from move 1 or several positions (one diagram with its
  // moves stays a position with moves, as before)
  if (!members.length || (members.length < 2 && !(kind === 'start' && mainCount))) return null;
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
