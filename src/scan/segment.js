// @ts-check
// Moves of a book game between two of its diagrams. The text between diagram k and diagram k+1
// holds the main line that leads from one to the other, mixed with variations, prose and OCR noise.
// Diagram k+1 is the checkpoint: of all the ways to read the text (every token is either a legal
// move — ambiguous letters and garbled figurines give several — or skipped), the cheapest move
// sequence that reaches EXACTLY the next diagram's piece placement wins. A bounded beam search
// over the tokens: states are positions, at most BEAM of them are kept per token, so a segment
// takes a few milliseconds per token even on a phone.
// Costs (lower is better): an exact move 0, an approximate one (edit distance 0.5–1) that much,
// a move inside a variation (regular type, parentheses) a little more, a skipped move token of the
// main line 1, of a variation little, prose and junk nothing. A move number that disagrees with the
// line costs 1. An unreadable token can stand for a legal move (SUB_COST) and a move the OCR lost
// entirely can be put in where the move numbers show a gap (INS_COST): a few times per segment,
// one more every 6 half-moves.
// A segment that does not reach the checkpoint reports the furthest reading and where it stopped,
// so the coach fixes just that move (forced prefix, see opts.prefix) and the rest is read again.
import { Chess } from '../core/chess.js';
import { canonToken, moveForms, isNumber, isAnnotation, tokenize, MAIN, VAR } from './moves.js';

/** Diagram place in the page text: «ⓓ2» = the third diagram of the page (scan/ocr.js). */
export var DIAG = 'ⓓ';
export var BEAM = 16, WIDE_BEAM = 40;
var SKIP = { m: 1, '': 0.6, v: 0.3 }, JUNK_SKIP = 0.8, IN_SYNC = 6;
var VAR_MOVE = 0, NUM_COST = 1, INS_COST = 1.5, MAX_REPAIRS = 3, AMBIG = 0.75, REPAIR_TRIES = 6, USED_BONUS = 0.2, GAP_STATES = 8, REPAIR_MS = 1500;

/**
 * @typedef {{ san: string, sure: boolean, ti: number, how?: string, tok?: string, alts?: string[] }} SegMove
 *   how: 'exact' | 'close' (read approximately) | 'sub' (unreadable token, the rules chose the move)
 *   | 'ins' (missing from the text, put in by the rules) | 'coach' (chosen by the coach)
 * @typedef {{ ok: boolean, moves: SegMove[], fen: string, num: number, fail: number, failTok: string,
 *   unsure: number, alt: boolean }} SegResult
 *   ok: the moves reach the target; fen: position after the moves; num: move number of the first
 *   move (0 unknown); fail: index of the first move to check (moves.length = the next move is
 *   missing, -1 none); failTok: the text there; unsure: moves another reading would change
 */

/** @param {string} fen */
function placement(fen) { return String(fen || '').split(' ')[0]; }

/** Squares that differ between two placements (0 = same position). @param {string} a @param {string} b */
export function placementDiff(a, b) {
  /** @param {string} p */
  function cells(p) {
    var out = [];
    p.split('/').forEach(function (row) { for (var i = 0; i < row.length; i++) { var c = row[i]; if (/\d/.test(c)) for (var n = +c; n > 0; n--) out.push('.'); else out.push(c); } });
    return out;
  }
  var x = cells(placement(a)), y = cells(placement(b)), d = 0;
  for (var i = 0; i < 64; i++) if (x[i] !== y[i]) d++;
  return d;
}

/**
 * Tokens with what they are. Move numbers and the main line / variation marks apply to the moves
 * after them; diagram marks are kept as places.
 * @param {string[]} tokens
 */
export function classify(tokens) {
  var flag = '', out = [], lastNum = 0, lastDots = false, numAge = 9;
  for (var i = 0; i < tokens.length; i++) {
    var t = tokens[i], c = { t: t, kind: 'prose', flag: flag, num: 0, dots: false, vars: /** @type {string[]} */ ([]), raw: /** @type {string[]} */ ([]) };
    numAge++;
    if (t === MAIN) { flag = 'm'; c.kind = 'mark'; }
    else if (t === VAR) { flag = 'v'; c.kind = 'mark'; }
    else if (t.indexOf(DIAG) === 0) c.kind = 'diag';
    else if (isNumber(t)) { c.kind = 'num'; var m = /^(\d+)/.exec(t); lastNum = m ? +m[1] : 0; lastDots = /\.{2,}/.test(t); numAge = 0; }
    else if (isAnnotation(t)) c.kind = 'ann';
    else {
      c.vars = canonToken(t);
      // «xd3»: a capture whose piece sign is lost (canonToken reads the x as a garbled sign)
      var cap = /^[x×х:]([a-h][1-8])/.exec(t);
      if (cap) c.vars = c.vars.concat(['*:' + cap[1]]);
      // a word that could be a move the OCR spoiled: letters/digits of moves, 2+ characters
      c.kind = c.vars.length ? 'move' : /[a-h1-8KQRBNЛСФКрx:]/.test(t) && t.length >= 2 && !/[а-яё]{3}/i.test(t) ? 'junk' : 'prose';
      // junk is still compared with the moves as it reads («xed» ~ ♖xe5): «*» for a lost sign
      if (c.kind === 'junk') c.raw = [t.replace(/[x×х]/g, ':').replace(/[^a-h1-8:=QRBNKO-]/g, '')].filter(Boolean).map(function (r) { return /^[a-h:]/.test(r) ? '*' + r : r; });
      if (numAge <= 2) { c.num = lastNum; c.dots = lastDots; }
      numAge = 9;
    }
    if (c.kind === 'ann' || c.kind === 'mark') numAge--; // «17. !» keeps the number
    out.push(c);
  }
  return out;
}

/** @typedef {{ san: string, forms: string[], from: string, to: string, promotion?: string, after?: string }} Legal */
/** @type {Map<string, Legal[]>} */
var formCache = new Map(), /** @type {Map<string, Legal[]>} */ formOld = new Map();
var board = new Chess();
/**
 * Legal moves of a position with their spellings (cached: positions repeat across states). SAN is
 * built here without the check sign (moveForms drops it anyway): chess.js would pay a full move
 * generation per move for it. The real SAN of the moves read is made once at the end (finalSan).
 * @param {string} fen @returns {Legal[]}
 */
export function legal(fen) {
  var hit = formCache.get(fen) || formOld.get(fen);
  if (hit) { if (!formCache.has(fen)) formCache.set(fen, hit); return hit; }
  board.load_raw(fen);
  var raw = board.moves_raw();
  hit = raw.map(function (m) {
    var san;
    if (m.flags.indexOf('k') >= 0) san = 'O-O';
    else if (m.flags.indexOf('q') >= 0) san = 'O-O-O';
    else {
      var cap = m.flags.indexOf('c') >= 0 || m.flags.indexOf('e') >= 0, dis = '';
      if (m.piece !== 'p') {
        // disambiguation: other pieces of the same kind going to the same square
        var others = raw.filter(function (o) { return o !== m && o.piece === m.piece && o.to === m.to && o.from !== m.from; });
        if (others.length) {
          var sameFile = others.some(function (o) { return o.from[0] === m.from[0]; }), sameRank = others.some(function (o) { return o.from[1] === m.from[1]; });
          dis = !sameFile ? m.from[0] : !sameRank ? m.from[1] : m.from;
        }
      }
      san = (m.piece === 'p' ? (cap ? m.from[0] : '') : m.piece.toUpperCase() + dis) + (cap ? 'x' : '') + m.to + (m.promotion ? '=' + m.promotion.toUpperCase() : '');
    }
    // (the ways a book writes the move are made when a word is compared with it: most moves never are)
    var forms = /** @type {string[]|null} */ (null);
    return { san: san, get forms() { return forms || (forms = moveForms(Object.assign({}, m, { san: san }))); }, from: m.from, to: m.to, promotion: m.promotion };
  });
  if (formCache.size > 3000) { formOld = formCache; formCache = new Map(); } // (the older half goes)
  formCache.set(fen, hit);
  return hit;
}

// letters and digits OCR confuses in book type: a swap between them costs half
var LOOKALIKE = { ce: 1, ec: 1, bh: 1, hb: 1, 38: 1, 83: 1, 56: 1, 65: 1, 68: 1, 86: 1, 17: 1, 71: 1, 'b6': 1, '6b': 1, ad: 1, da: 1 };
/** Edit distance of scan/moves.js dist with OCR look-alikes at half cost. @param {string} a @param {string} b */
export function ocrDist(a, b) {
  var m = a.length, n = b.length, d = [];
  for (var i = 0; i <= m; i++) d[i] = [i];
  for (var j = 0; j <= n; j++) d[0][j] = j;
  for (i = 1; i <= m; i++) for (j = 1; j <= n; j++) {
    var x = a[i - 1], y = b[j - 1];
    var sub = x === y ? 0 : x === '*' && /[KQRBN]/.test(y) ? 0.5 : LOOKALIKE[x + y] ? 0.5 : 1;
    d[i][j] = Math.min(d[i - 1][j] + 1, d[i][j - 1] + 1, d[i - 1][j - 1] + sub);
  }
  return d[m][n];
}

/** @type {Map<string, { san: string, d: number }[]>} */
var candCache = new Map();
/** Two squares one look-alike or one character apart. @param {string} a @param {string} b */
function nearSquare(a, b) { return a[0] === b[0] || a[1] === b[1] || !!LOOKALIKE[a[0] + b[0]] || !!LOOKALIKE[a[1] + b[1]]; }
/** How far the square read is from another one (0 the same, 0.5 a look-alike letter or digit). @param {string} a @param {string} b */
function squareDist(a, b) {
  return (a[0] === b[0] ? 0 : LOOKALIKE[a[0] + b[0]] ? 0.5 : 1) + (a[1] === b[1] ? 0 : LOOKALIKE[a[1] + b[1]] ? 0.5 : 1);
}
/**
 * How far a move is from a word in full notation («N@g1f3», scan/book-type.js longForm): both squares
 * say which move it is, a piece sign that disagrees costs little. @param {string} v @param {Legal} m
 */
function fullDist(v, m) {
  var i = v.indexOf('@'), p = v.slice(0, i), pm = /^[KQRBN]/.test(m.san) ? m.san[0] : m.san[0] === 'O' ? 'K' : '', promo = v.slice(i + 5);
  return squareDist(v.slice(i + 1, i + 3), m.from) + squareDist(v.slice(i + 3, i + 5), m.to) + (p === pm ? 0 : 0.5) + (m.promotion && (promo || 'Q') !== m.promotion.toUpperCase() ? 0.75 : 0);
}
/**
 * Legal moves a token may mean, closest first: [{ san, d }] with d <= maxD. Only moves to the
 * token's square or a near one are measured (the distance is the slow part); cached per position.
 * @param {string} fen @param {string[]} vars @param {number} maxD
 */
export function candidates(fen, vars, maxD) {
  var key = fen + '|' + vars.join(',') + '|' + maxD, hit = candCache.get(key);
  if (hit) return hit;
  var sqs = vars.map(function (v) { if (v.indexOf('@') >= 0) return v.substr(v.indexOf('@') + 3, 2); var m = v.match(/[a-h][1-8]/g); return m ? m[m.length - 1] : ''; });
  var any = sqs.some(function (q) { return !q; });
  var out = [];
  legal(fen).forEach(function (m) {
    if (!any && !sqs.some(function (q) { return q === m.to || (maxD > 1 && nearSquare(q, m.to)); }) && m.san[0] !== 'O') return;
    var d = Infinity;
    // («cd», a pawn capture by its files: only another such capture is close to it)
    m.forms.forEach(function (f, i) { vars.forEach(function (v) { if (v.indexOf('@') >= 0) { if (!i) d = Math.min(d, fullDist(v, m)); return; } if (Math.abs(v.length - f.length) > maxD) return; if (v.length === 2 && v[1] > '9' && !(f.length === 2 && f[1] > '9')) return; d = Math.min(d, ocrDist(v, f)); }); });
    if (d <= maxD) out.push({ san: m.san, d: d });
  });
  out.sort(function (a, b) { return a.d - b.d; });
  if (candCache.size > 20000) candCache.clear();
  candCache.set(key, out);
  return out;
}

/** Position after a legal move (null if the move is not legal there). @param {string} fen @param {string} san */
export function play(fen, san) {
  var m = legal(fen).find(function (x) { return x.san === san; });
  if (!m) return null;
  if (!m.after) {
    board.load_raw(fen);
    board.play_raw(m.from, m.to, m.promotion);
    m.after = board.fen();
  }
  return m.after;
}

/**
 * @typedef {{ fen: string, cost: number, moves: SegMove[], started: boolean, mn: number, repairs: number, last: number, used: number, amb?: Object<number, boolean> }} State
 *   mn: move number of the next move (0 unknown); last: last token used; used: tokens read as moves;
 *   amb: moves another almost-as-cheap reading of the same position had different
 */

/**
 * The cheapest reading of the tokens that leads from startFen to the target placement.
 * @param {string} startFen
 * @param {string[]} tokens
 * @param {{ placement: string, side?: string }} target side: 'w'/'b' when the diagram shows it
 * @param {{ prefix?: string[], from?: number, num?: number, beam?: number, deadline?: number }} [opts]
 *   prefix: moves fixed by the coach (played first, then the text is read from token `from`);
 *   num: move number of the first move when known (a game from move 1)
 * @returns {SegResult}
 */
export function readSegment(startFen, tokens, target, opts) {
  opts = opts || {};
  if (opts.beam) return search(startFen, tokens, target, opts, opts.beam);
  // a narrow beam is enough for most segments; a repair (a lost or unreadable move) has many
  // look-alike candidates that need room until the text tells them apart
  var r = search(startFen, tokens, target, opts, BEAM);
  if (r.ok) return r;
  var w = search(startFen, tokens, target, opts, WIDE_BEAM);
  return w.ok ? w : repairSegment(startFen, tokens, target, w.moves.length >= r.moves.length ? w : r, opts);
}

/**
 * A second look at a reading that did not reach the diagram: at the moves where the word could
 * also be another move (SegMove.alts), the other move is tried and the text is read on from there
 * (latest first, at most REPAIR_TRIES). A near-tie early on often decides a dead end much later,
 * when the beam has long dropped the right branch.
 * @param {string} startFen @param {string[]} tokens @param {{ placement: string, side?: string }} target
 * @param {SegResult} partial @param {any} [opts] @returns {SegResult}
 */
export function repairSegment(startFen, tokens, target, partial, opts) {
  opts = opts || {};
  var pre = opts.prefix || [], tries = 0, t0 = Date.now();
  for (var i = partial.moves.length - 1; i >= pre.length && tries < REPAIR_TRIES && Date.now() - t0 < REPAIR_MS && !(opts.deadline && Date.now() > opts.deadline); i--) {
    var m = partial.moves[i];
    if (!m.alts || !m.alts.length || m.ti < 0) continue;
    for (var a = 0; a < m.alts.length && tries < REPAIR_TRIES; a++) {
      tries++;
      var prefix = partial.moves.slice(0, i).map(function (x) { return x.san; }).concat([m.alts[a]]);
      var r = search(startFen, tokens, target, Object.assign({}, opts, { prefix: prefix, from: m.ti + 1, num: partial.num || opts.num || 0 }), BEAM);
      if (r.ok) {
        // the moves before keep how they were read; the changed one is marked for the coach
        r.moves = r.moves.map(function (x, k) {
          if (k < i) return Object.assign({}, partial.moves[k], { san: x.san, sure: partial.moves[k].sure || x.sure });
          if (k === i) return Object.assign({}, x, { how: 'alt', sure: false, ti: m.ti, tok: m.tok });
          return x;
        });
        r.unsure = r.moves.filter(function (x) { return !x.sure; }).length;
        r.fail = r.moves.findIndex(function (x) { return !x.sure; });
        r.failTok = r.fail >= 0 ? r.moves[r.fail].tok || '' : '';
        return r;
      }
    }
  }
  return partial;
}

/** @param {string} startFen @param {string[]} tokens @param {{ placement: string, side?: string }} target @param {any} opts @param {number} beam @returns {SegResult} */
function search(startFen, tokens, target, opts, beam) {
  var cls = classify(tokens), want = placement(target.placement);
  var side = target.side === 'w' || target.side === 'b' ? target.side : '';
  /** @type {State} */
  var init = { fen: startFen, cost: 0, moves: [], started: false, mn: opts.num || 0, repairs: 0, last: -1, used: 0 };
  // the coach's moves first
  (opts.prefix || []).every(function (san) {
    var c = new Chess(init.fen), mover = c.turn(), m = c.move(san);
    if (!m) return false;
    init = advance(init, { san: m.san, sure: true, ti: -1, how: 'coach' }, c.fen(), mover, 0, null);
    return true;
  });
  if (init.moves.length) init.started = true;
  /** @param {State} s */
  function done(s) { return s.started && s.moves.length > 0 && placement(s.fen) === want && (!side || s.fen.split(' ')[1] === side); }
  /** @param {State} s */
  function rank(s) { return s.cost + 0.1 * diffOf(s) - USED_BONUS * s.used; }
  /** @param {State} s */
  function diffOf(s) { var x = /** @type {any} */ (s); if (x.diff === undefined) x.diff = placementDiff(s.fen, want); return x.diff; }

  /** @type {State[]} */ var goals = [];
  if (done(init)) goals.push(init);
  var bestPart = init, bestPartD = placementDiff(init.fen, want);
  /** @type {State[]} */ var states = goals.length ? [] : [init];
  for (var t = Math.max(0, opts.from || 0); t < cls.length && states.length; t++) {
    // out of time (opts.deadline, ms since 1970): what was read so far is the answer
    if (opts.deadline && Date.now() > opts.deadline) break;
    var c = cls[t];
    /** @type {Map<string, State>} */ var next = new Map();
    var bestGoal = goals.length ? Math.min.apply(null, goals.map(function (g) { return g.cost; })) : Infinity;
    var keep = function (/** @type {State} */ s) {
      if (s.cost > bestGoal + AMBIG) return;
      if (done(s)) { goals.push(s); return; }
      var key = (s.started ? '' : '-') + s.fen.split(' ').slice(0, 2).join(' ');
      var old = next.get(key);
      if (!old) next.set(key, s);
      else {
        var win = s.cost < old.cost ? s : old, lose = win === s ? old : s;
        // two readings meet in the same position: if the dropped one was almost as cheap, the
        // moves where they differ stay unsure (the checkpoint cannot tell them apart)
        if (s.started && old.started && lose.cost <= win.cost + AMBIG) win = Object.assign({}, win, { amb: mergeAmb(win, lose) });
        next.set(key, win);
      }
      if (s.started) {
        var d = diffOf(s);
        if (d < bestPartD || (d === bestPartD && s.cost < bestPart.cost)) { bestPart = s; bestPartD = d; }
      }
    };
    var repaired = 0;
    /** @type {State[]} */ var otherSide = [];
    for (var si = 0; si < states.length; si++) {
      var s = states[si], turn = s.fen.split(' ')[1];
      if (c.kind !== 'move' && c.kind !== 'junk') { keep(s); continue; }
      // every move-like word the reading does not use costs (a variation's little), before the
      // line starts too: a reading that starts late or skips the line's words loses
      var skip = SKIP[c.flag] * (c.kind === 'junk' ? JUNK_SKIP : 1);
      // repairs only for readings in step with the text (they used one of the last few words)
      var canRepair = s.started && s.repairs < MAX_REPAIRS + Math.floor(s.moves.length / 6) && s.last >= t - 4 && repaired < beam;
      // a move the numbers show missing right before this token: the rules put one in
      var gap = canRepair && si < GAP_STATES && s.mn && c.num &&
        ((turn === 'b' && !c.dots && c.num === s.mn + 1) || (turn === 'w' && c.dots && c.num === s.mn));
      /** @type {State[]} */ var bases = [s];
      if (gap) {
        repaired++;
        legal(s.fen).forEach(function (m) {
          var fi = play(s.fen, m.san);
          if (fi) bases.push(Object.assign(advance(s, { san: m.san, sure: false, ti: -1, how: 'ins' }, fi, turn, INS_COST, null), { repairs: s.repairs + 1, last: t }));
        });
      }
      for (var bi = 0; bi < bases.length; bi++) {
        var b = bases[bi], bt = b.fen.split(' ')[1];
        if (bi > 0 && done(b)) { keep(b); continue; }
        var cands = c.kind === 'move' ? candidates(b.fen, c.vars, 1) : [];
        keep(Object.assign({}, b, { cost: b.cost + skip }));
        cands.forEach(function (cd, ci) {
          var fi2 = play(b.fen, cd.san);
          if (!fi2) return;
          // a figurine the OCR could not read (d 0.5) is the usual case in these books: cheap
          var cost = (cd.d <= 0.5 ? cd.d / 2 : cd.d) + (c.flag === 'v' ? VAR_MOVE : 0) + numCost(b, c, bt);
          /** @type {SegMove} */ var mv = { san: cd.san, sure: cd.d === 0, ti: t, how: cd.d === 0 ? 'exact' : 'close', tok: c.t };
          // the other moves the word could be: where an automatic second look starts (repairSegment)
          if (cands.length > 1) mv.alts = cands.filter(function (x, xi) { return xi !== ci; }).slice(0, 3).map(function (x) { return x.san; });
          keep(advance(b, mv, fi2, bt, cost, c));
        });
        // a word read too badly to match any move closely: a legal move further from it (two
        // characters wrong), or for junk the moves closest to what is left of it — a repair
        if (bi === 0 && !cands.length && canRepair && !(c.num && c.dots !== (bt === 'b'))) {
          repaired++;
          var subs = c.kind === 'move' ? candidates(b.fen, c.vars, 2.5).filter(function (x) { return x.d > 1; }).slice(0, 6)
            : candidates(b.fen, c.raw, 2.5).slice(0, 6).map(function (x) { return { san: x.san, d: Math.max(x.d, 1.5) }; });
          subs.forEach(function (cd) {
            var fi3 = play(b.fen, cd.san);
            if (fi3) keep(Object.assign(advance(b, { san: cd.san, sure: false, ti: t, how: 'sub', tok: c.t, alts: subs.filter(function (x) { return x !== cd; }).slice(0, 3).map(function (x) { return x.san; }) }, fi3, bt, cd.d + numCost(b, c, bt), c), { repairs: b.repairs + 1 }));
          });
          if (c.kind === 'move' && c.num && !c.dots && bt === 'w' && otherSide.length < GAP_STATES) otherSide.push(b);
        }
      }
    }
    // «8. ♘a6»: a word after White's number that White cannot play here but Black can after one
    // more move — White's 8th was lost (the numbers show no gap): the rules put one in
    otherSide.forEach(function (b) {
      var bt = b.fen.split(' ')[1];
      legal(b.fen).forEach(function (m) {
        var p4 = play(b.fen, m.san);
        if (!p4) return;
        var fi4 = /** @type {string} */ (p4), ot = fi4.split(' ')[1];
        candidates(fi4, c.vars, 0.5).forEach(function (cd) {
          var fi5 = play(fi4, cd.san);
          if (!fi5) return;
          var ins = Object.assign(advance(b, { san: m.san, sure: false, ti: -1, how: 'ins' }, fi4, bt, INS_COST, null), { repairs: b.repairs + 1 });
          keep(advance(ins, { san: cd.san, sure: cd.d === 0, ti: t, how: cd.d === 0 ? 'exact' : 'close', tok: c.t }, fi5, ot, cd.d / 2 + numCost(ins, c, ot), c));
        });
      });
    });
    var all = Array.from(next.values()).sort(function (a, b) { return rank(a) - rank(b); });
    var started = all.filter(function (x) { return x.started; });
    // the best readings, plus the longest ones in step with the text (a repair costs at once and pays off later)
    var top = started.slice(0, beam), sync = started.slice(beam).filter(function (x) { return x.last >= t - 2; })
      .sort(function (a, b) { return b.used - a.used || rank(a) - rank(b); }).slice(0, IN_SYNC);
    // the state that has not started yet always stays: the line may begin further on
    states = top.concat(sync, all.filter(function (x) { return !x.started; }).slice(0, 1));
    if (opts.onStep) opts.onStep(t, states, all);
  }
  var num = opts.num || 0;
  if (!goals.length) { var f = failure(bestPart, cls, startFen); f.num = num || firstNumber(f, cls, startFen); return f; }
  goals.sort(function (a, b) { return a.cost - b.cost; });
  var best = goals[0], unsure = 0;
  // another reading almost as cheap that differs: its differing moves are not sure
  var rivals = goals.filter(function (g) { return g !== best && g.cost <= best.cost + AMBIG && sansOf(g) !== sansOf(best); });
  var moves = best.moves.map(function (m, i) {
    // moves the rules made up (a lost word, an unreadable one) are for the coach to check even
    // when the diagram is reached: another made-up move may reach it as well
    var sure = m.how === 'coach' || (m.how !== 'ins' && m.how !== 'sub' && !(best.amb && best.amb[i]) &&
      !rivals.some(function (g) { return !g.moves[i] || g.moves[i].san !== m.san; }));
    if (!sure) unsure++;
    return Object.assign({}, m, { sure: sure });
  });
  var firstUnsure = moves.findIndex(function (m) { return !m.sure; });
  /** @type {SegResult} */
  var res = { ok: true, moves: finalSan(startFen, moves), fen: best.fen, num: 0, fail: firstUnsure, failTok: firstUnsure >= 0 ? moves[firstUnsure].tok || '' : '', unsure: unsure, alt: rivals.length > 0 };
  res.num = num || firstNumber(res, cls, startFen);
  return res;
}

/** The moves with their real SAN (check signs). @param {string} fen @param {SegMove[]} moves */
function finalSan(fen, moves) {
  var c = new Chess(fen);
  return moves.map(function (m) { var r = c.move(m.san, { sloppy: true }); return r ? Object.assign({}, m, { san: r.san }) : m; });
}

/**
 * Move indices where two readings of the same position differ (plus what each already had).
 * @param {State} a @param {State} b @returns {Object<number, boolean>}
 */
function mergeAmb(a, b) {
  /** @type {Object<number, boolean>} */ var out = Object.assign({}, a.amb || {}, b.amb || {});
  // same length: the moves at the same place that differ (a transposition); else all from the
  // first difference on
  var same = a.moves.length === b.moves.length, diverged = false;
  for (var i = 0; i < a.moves.length; i++) {
    var eq = !!b.moves[i] && a.moves[i].san === b.moves[i].san;
    if (!eq) diverged = true;
    if ((same ? !eq : diverged) && a.moves[i].how !== 'coach') out[i] = true;
  }
  return out;
}

/** @param {State} s */
function sansOf(s) { return s.moves.map(function (m) { return m.san; }).join(' '); }

/** Move number cost: a number in the text that disagrees with the line. */
function numCost(/** @type {State} */ s, /** @type {any} */ c, /** @type {string} */ mover) {
  if (!c.num) return 0;
  var cost = 0;
  if (s.mn && c.num !== s.mn) cost += NUM_COST;
  if (c.dots !== (mover === 'b')) cost += 0.25; // «17.» before a Black move, «17...» before a White one
  return cost;
}

/**
 * @param {State} s @param {SegMove} m @param {string} fen @param {string} mover side that moved
 * @param {number} cost @param {any} c the token (its move number teaches the line's numbers)
 * @returns {State}
 */
function advance(s, m, fen, mover, cost, c) {
  var mn = s.mn;
  if (!mn && c && c.num && c.dots === (mover === 'b')) mn = c.num;
  if (mn && mover === 'b') mn++;
  return { fen: fen, cost: s.cost + cost, moves: s.moves.concat([m]), started: true, mn: mn, repairs: s.repairs, last: m.ti >= 0 ? m.ti : s.last, used: s.used + (m.ti >= 0 ? 1 : 0), amb: s.amb };
}

/** @param {State} s @param {any[]} cls @param {string} startFen @returns {SegResult} */
function failure(s, cls, startFen) {
  // the place to look at: the first move the rules made up, else the move after the last one read
  // (approximate readings of figurines are usually right and would only bury the real problem)
  var moves = s.moves.map(function (m) { return Object.assign({}, m, { sure: m.how === 'coach' || m.how === 'exact' }); });
  var i = moves.findIndex(function (m) { return m.how === 'sub' || m.how === 'ins'; });
  // else a move taken from a variation (the book's main line probably went on elsewhere there)
  if (i < 0) i = moves.findIndex(function (m) { return m.how !== 'coach' && m.ti >= 0 && cls[m.ti].flag === 'v'; });
  var failTok = '';
  if (i >= 0) failTok = moves[i].tok || '';
  else {
    i = moves.length;
    for (var t = s.last + 1; t < cls.length; t++) if (cls[t].kind === 'move' || cls[t].kind === 'junk') { failTok = cls[t].t; break; }
  }
  return { ok: false, moves: finalSan(startFen, moves), fen: s.moves.length ? s.fen : startFen, num: 0, fail: i, failTok: failTok, unsure: moves.length - i, alt: false };
}

/**
 * Move number of the first move, from the numbers printed before the moves read (0 if none).
 * @param {SegResult} r @param {any[]} cls classified tokens @param {string} startFen
 */
function firstNumber(r, cls, startFen) {
  var white = startFen.split(' ')[1] === 'w';
  for (var i = 0; i < r.moves.length; i++) {
    var m = r.moves[i], c = m.ti >= 0 ? cls[m.ti] : null;
    if (!c || !c.num) continue;
    var isWhite = (i % 2 === 0) === white;
    if (isWhite === c.dots) continue; // the number does not belong to this move
    var full = Math.floor((i + (white ? 0 : 1)) / 2); // full moves completed before move i
    return Math.max(1, c.num - full);
  }
  return 0;
}

/**
 * The tokens of a stretch of pages between two diagrams: from right after diagram `a` on its page
 * to right before diagram `b` on its page (the «ⓓ» marks of scan/ocr.js). Pages without marks
 * (older scans) are taken whole.
 * @param {{ page: number, text: string }[]} pages in book order
 * @param {{ page: number, index: number }|null} a null: from the start of the first page
 * @param {{ page: number, index: number }} b
 * @param {boolean} [whole] ignore the marks (the second try when the marks are misplaced)
 * @returns {string[]}
 */
export function stretchTokens(pages, a, b, whole) {
  var out = [];
  pages.forEach(function (pg) {
    if (a && pg.page < a.page) return;
    if (pg.page > b.page) return;
    var toks = splitText(pg.text);
    var lo = 0, hi = toks.length;
    if (!whole) {
      if (a && pg.page === a.page) { var ia = toks.indexOf(DIAG + a.index); if (ia >= 0) lo = ia + 1; }
      if (pg.page === b.page) { var ib = toks.indexOf(DIAG + b.index); if (ib >= 0) hi = ib; }
    }
    for (var i = lo; i < hi; i++) out.push(toks[i]);
  });
  return out;
}

/**
 * The words right after diagram b's mark, up to the first word that is not a move, a number or a
 * sign (at most 6): many books print the move that led to the diagram under it («43.g6 hxg6»).
 * @param {{ page: number, text: string }[]} pages @param {{ page: number, index: number }} b
 */
export function underMark(pages, b) {
  var pg = pages.find(function (x) { return x.page === b.page; });
  if (!pg) return [];
  var toks = splitText(pg.text), i = toks.indexOf(DIAG + b.index), out = [];
  if (i < 0) return [];
  var cls = classify(toks.slice(i + 1, i + 9));
  for (var j = 0; j < cls.length && out.length < 6; j++) {
    var k = cls[j].kind;
    if (k === 'mark') continue;
    if (k !== 'num' && k !== 'move' && k !== 'ann' && k !== 'junk') break;
    out.push(cls[j].t);
  }
  return out;
}

/**
 * The side to move at diagram b, from the move number printed right after its mark («17.» White,
 * «17...» Black) — when the move after the number can be played there by that side (else the
 * words are the caption of the move that led to the diagram); '' when the text does not say.
 * For diagrams without the □/■ sign.
 * @param {{ page: number, text: string }[]} pages @param {{ page: number, index: number, fen?: string }} b
 */
export function sideAfter(pages, b) {
  var w = underMark(pages, b);
  if (!w.length || !isNumber(w[0])) return '';
  var side = /\.{2,}|…/.test(w[0]) ? 'b' : 'w';
  if (!b.fen || w.length < 2) return side;
  var c = classify([w[1]])[0];
  if (c.kind !== 'move') return '';
  var p = b.fen.split(' '); p[1] = side; p[3] = '-';
  return candidates(p.join(' '), c.vars, 0.5).length ? side : '';
}

/**
 * Page text -> tokens (scan/moves.js tokenize). The marks are words of their own: tokenize would
 * glue a one-character mark to the square after it as if it were a piece sign.
 * @param {string} text
 */
export function splitText(text) {
  var out = [];
  String(text || '').split(/([ⓜⓥ]|ⓓ\d+)/).forEach(function (part) {
    if (part === MAIN || part === VAR || /^ⓓ\d+$/.test(part)) out.push(part);
    else out.push.apply(out, tokenize(part));
  });
  return out;
}

/** Column of a box on a page: 0 left (or across the middle), 1 right. @param {number} width */
function columnOf(width) {
  var mid = width / 2;
  return function (/** @type {number} */ x0, /** @type {number} */ x1) { return x0 >= mid - width * 0.03 && x1 > mid ? 1 : 0; };
}

/**
 * Boards of a page in reading order: left column top to bottom, then the right column. (Found
 * boards come top to bottom across the page, which mixes the columns of a two-column book.)
 * @template {{ outer: { x: number, y: number, w: number, h: number } }} B
 * @param {B[]} boards @param {number} width @returns {B[]}
 */
export function readingOrder(boards, width) {
  var col = columnOf(width);
  return boards.map(function (b, i) { return { b: b, c: col(b.outer.x, b.outer.x + b.outer.w), y: b.outer.y, i: i }; })
    .sort(function (a, b) { return a.c - b.c || a.y - b.y || a.i - b.i; }).map(function (x) { return x.b; });
}

/**
 * The moves of a page in reading order with the places of its diagrams («ⓓ0»): book pages often
 * have two columns, and the OCR's own order of blocks does not always follow them (a page number
 * at the top right comes first). Stretches and boards are ordered by column (left, then right;
 * a stretch across the middle counts as left) and by height within it; a board goes before the
 * first stretch below its middle.
 * @param {string[]} parts text of each stretch @param {{ x0: number, y0: number, x1: number, y1: number }[]} spans
 * @param {{ x: number, y: number, w: number, h: number }[]} boards outer rectangles @param {number} width page width
 */
export function markedText(parts, spans, boards, width) {
  var col = columnOf(width);
  var items = spans.map(function (s, i) { return { col: col(s.x0, s.x1), y: (s.y0 + s.y1) / 2, text: parts[i], o: i }; });
  boards.forEach(function (b, k) { items.push({ col: col(b.x, b.x + b.w), y: b.y + b.h / 2, text: DIAG + k, o: -1 }); });
  items.sort(function (a, b) { return a.col - b.col || a.y - b.y || a.o - b.o; });
  return items.map(function (x) { return x.text; }).join(' ');
}

/**
 * Legal moves of a position for the coach to pick from, the ones closest to what the text shows
 * first. @param {string} fen @param {string} [tok] @returns {string[]}
 */
export function movesToPick(fen, tok) {
  var c = new Chess(fen), all = c.moves();
  var vars = tok ? canonToken(tok) : [];
  if (!vars.length) return all;
  var near = candidates(fen, vars, 2.5).map(function (x) { return x.san; });
  var nearSan = near.map(function (s) { var cc = new Chess(fen), m = cc.move(s, { sloppy: true }); return m ? m.san : s; });
  return nearSan.concat(all.filter(function (s) { return nearSan.indexOf(s) < 0; }));
}
