// @ts-check
// The main line of a book that prints it as a table in full notation («12. Кg1—f3 0—0») with the
// comments in short notation (scan/book-type.js: contrast). A word of such a table names both squares
// of the move and its row number, so rows the OCR lost or spoiled can be put back from the rows after
// them: a piece that leaves a square later has to get there first. scan/book-text.js reads the game
// this way too and keeps the better of the two readings.
// Moves put back are marked how: 'ins' (they are shown with «?»), never taken for read ones.
import { candidates, play, legal, placementDiff } from './segment.js';
import { canonToken } from './moves.js';
import { isLong, longForm } from './book-type.js';

/** What the reading costs (small whole numbers, not tuned per book). */
export var T = {
  beam: 24, inStep: 8, skipRow: 2, skipLoose: 0.3, skipHole: 2, readLoose: 0.3, numberOff: 1.5, ins: 1, miss: 3, restart: 4,
  // the longest run of lost plies put back; positions kept per ply of it, ways kept, words looked at after it
  gap: 6, wide: 48, ways: 12, ahead: 60, tries: 5, fresh: 2, hopeless: 24, ambig: 0.75,
  // what a piece costs that does not stand as on the next diagram
  diag: 0.5, fit: 0.5,
  // rows are looked for only by readings that are at most this much dearer than one that needs none
  spare: 1.5
};

/**
 * @typedef {import('./book-text.js').Tok} Tok
 * @typedef {import('./book-text.js').Mv} Mv
 * @typedef {{ ti: number, c: Tok, ply: number, diag: any, hint: boolean, piece: string, from: string, to: string, takes: boolean, castle: string }} Item
 *   ply: the half-move by the printed number (0: White's first; -1: no number); hint: a word with one square left of it
 * @typedef {{ m: Mv, prev: Link|null, n: number }} Link
 * @typedef {{ fen: string, ply: number, cost: number, tail: Link|null, n: number, last: number, used: number, paid: number, hits: any[], misses: any[], amb: Object<number, boolean>|null }} State
 */

/** @param {string} fen */
function placementOf(fen) { return fen.split(' ')[0]; }
/** @param {string} fen */
function turnOf(fen) { return fen.split(' ')[1] === 'b' ? 1 : 0; }

/**
 * The words of the table and the diagrams, in the order of the text.
 * @param {Tok[]} cls @param {number} from @param {number} hi @param {(c: Tok) => boolean} usable @returns {Item[]}
 */
export function tableItems(cls, from, hi, usable) {
  /** @type {Item[]} */ var out = [];
  var white = -1, since = 0; // the ply of the white word right before, and the words since it
  for (var i = from; i < hi; i++) {
    var c = cls[i];
    if (c.kind === 'diag') { if (usable(c)) out.push({ ti: i, c: c, ply: -1, diag: c.diag, hint: false, piece: '', from: '', to: '', takes: false, castle: '' }); white = -1; continue; }
    if (c.kind === 'num') { white = -1; continue; }
    if (c.kind === 'prose' && ++since > 1) white = -1;
    if ((c.kind !== 'move' && c.kind !== 'junk') || c.depth > 0) continue;
    // («)Кb1—c3»: a sign of the page's dirt before the word)
    var clean = /^[^\wА-Яа-яЁё♔-♟]+(?=.*[a-h][1-8].*[a-h][1-8])/.test(c.t) ? c.t.replace(/^[^\wА-Яа-яЁё♔-♟]+/, '') : '', again = clean ? longForm(clean, canonToken(clean)) : [];
    if (again.length) c = Object.assign({}, c, { vars: again });
    var castle = /^O-O(-O)?$/.test(c.vars[0] || '') ? c.vars[0] : '', full = /^([KQRBN*]?)@([a-h][1-8])([a-h][1-8])/.exec(c.vars[0] || '');
    var row = !!full || !!castle || (c.kind === 'move' && isLong(c.t)), hint = !row && /[a-h][1-8]?[—–−:-]+[^a-h1-8]*$|[a-h][1-8][—–−:-]|[—–−-][a-h][1-8]/.test(c.t);
    if (!row && !hint) { white = -1; continue; }
    var ply = c.num ? 2 * (c.num - 1) + (c.dots ? 1 : 0) : white >= 0 ? white + 1 : -1;
    // (a spoiled word counts only at its place in a row)
    if (hint && ply < 0) continue;
    out.push({ ti: i, c: c, ply: ply, diag: null, hint: hint, piece: full ? full[1] : '*', from: full ? full[2] : '', to: full ? full[3] : '', takes: /[1-8][:x×]/.test(c.t), castle: castle });
    white = c.num && !c.dots ? ply : -1; since = 0;
  }
  return inOrder(out);
}

/**
 * The row numbers put right: two rows the page's lines swapped change places, and a number the rows
 * around it contradict («3.» between «21.» and «24.») is the one that fits between them, if only one does.
 * @param {Item[]} items @returns {Item[]}
 */
function inOrder(items) {
  /** The nearest number before (after) place i. @param {number} i @param {number} d */
  var near = function (i, d) { for (i += d; i >= 0 && i < items.length; i += d) if (items[i].ply >= 0) return items[i].ply; return d < 0 ? -1 : Infinity; };
  /** Does the word at i take its number from the one before it? @param {number} i */
  var answers = function (i) { return i > 0 && i < items.length && !items[i].diag && !items[i].c.num && items[i].ply >= 0 && items[i].ply === items[i - 1].ply + 1; };
  for (var i = 0; i < items.length; i++) {
    var w = items[i];
    if (w.ply < 0 || !w.c.num) continue;
    var low = near(i, -1), pair = answers(i + 1), high = near(pair ? i + 1 : i, 1);
    if (w.ply > low) {
      // a black move printed (by the page's lines) before the rows it follows
      if (pair || w.ply <= high) continue;
      for (var j = i, k = i + 1; k < items.length && k <= i + 5 && !items[k].diag; k++) if (items[k].ply >= 0) { if (items[k].ply > w.ply) break; if (items[k].ply > low && items[k].ply < w.ply) j = k; }
      if (j > i && near(j, 1) > w.ply) { items.splice(j + 1, 0, w); items.splice(i, 1); i--; }
      continue;
    }
    /** @type {number[]} */ var fits = [];
    for (var p = low + 1; p < high && fits.length < 2 && high < Infinity; p++) if (p % 2 === w.ply % 2 && (!pair || p + 1 < high)) fits.push(p);
    if (fits.length === 1) { w.ply = fits[0]; if (pair) items[i + 1].ply = fits[0] + 1; }
    // (the number of a comment that goes back: it says nothing)
    else if (w.ply === low && !pair) w.ply = -1;
  }
  return items;
}

/** The moves a spoiled word leaves possible: the square left of it is the one the move leaves or goes to. @param {string} fen @param {Tok} c */
function fromHint(fen, c) {
  var sq = (/[a-h][1-8]/.exec(c.t) || [])[0], v = (c.vars[0] || '')[0] || '', piece = /[KQRBN]/.test(v) ? v : '', left = !!sq && /[a-h][1-8][—–−:-]/.test(c.t);
  if (!sq) return [];
  return legal(fen).filter(function (m) { return (left ? m.from : m.to) === sq && (!piece || m.san[0] === piece); }).map(function (m) { return { san: m.san, d: 1 }; });
}

/** The pieces of a position by square. @param {string} fen @returns {Object<string, string>} */
function squares(fen) {
  /** @type {Object<string, string>} */ var map = {};
  var x = 0, y = 8;
  for (var i = 0; i < fen.length && fen[i] !== ' '; i++) {
    var ch = fen[i];
    if (ch === '/') { x = 0; y--; } else if (ch >= '1' && ch <= '8') x += +ch; else { map['abcdefgh'[x] + y] = ch; x++; }
  }
  return map;
}

var SQUARES = /** @type {string[]} */ ([]);
'abcdefgh'.split('').forEach(function (f) { for (var r = 1; r <= 8; r++) SQUARES.push(f + r); });

/** What the words after a position ask of its squares: what a piece (or '' for none) on the square costs. @typedef {Object<string, (p: string) => number>} Needs */

/**
 * What the words after a position say about it: a piece stands on the square it leaves, there is something
 * to take, the square a piece goes to is empty. A square an earlier word changed says nothing any more, and
 * the words past the next lost row say less.
 * @param {Item[]} next @param {number} ply of the first word @returns {Needs}
 */
export function needsOf(next, ply) {
  /** @type {Needs} */ var needs = {};
  var weight = 1, /** @type {Object<string, boolean>} */ seen = {};
  /** @param {string} sq @param {(p: string) => number} cost @param {boolean} [loose] the word may be a comment's */
  var ask = function (sq, cost, loose) {
    if (seen[sq]) return;
    var was = needs[sq];
    needs[sq] = was ? function (p) { return was(p) + cost(p); } : cost;
    if (!loose) seen[sq] = true;
  };
  next.forEach(function (w) {
    // a diagram on the way: what stands on the squares no word before it changed
    if (w.diag) {
      var on = squares(w.diag.fen), d = weight * T.diag;
      SQUARES.forEach(function (sq) { ask(sq, function (p) { return p === (on[sq] || '') ? 0 : d; }); });
      return;
    }
    if (w.ply > ply) weight *= 0.5;
    var v = weight;
    // no number, or half a word: some piece leaves the square
    if (w.ply < 0 || w.hint) {
      var from = w.from || (/([a-h][1-8])[—–−:-]/.exec(w.c.t) || [])[1], sign = (w.c.vars[0] || '')[0] || '', piece = w.from ? w.piece : /[KQRBN]/.test(sign) ? sign : '*';
      if (from) ask(from, function (p) { return !p ? v / 2 : piece !== '*' && p.toUpperCase() !== (piece || 'P') ? v / 4 : 0; }, true);
      if (w.to) seen[w.to] = true; // (a piece may have come there)
      if (w.ply >= 0) ply = w.ply + 1;
      return;
    }
    ply = w.ply + 1;
    var white = w.ply % 2 === 0;
    /** @param {string} p */
    var own = function (p) { return !!p && (p === p.toUpperCase()) === white; };
    if (w.castle) {
      var row = white ? '1' : '8', short = w.castle === 'O-O';
      ask('e' + row, function (p) { return p === (white ? 'K' : 'k') ? 0 : v; });
      ask((short ? 'h' : 'a') + row, function (p) { return p === (white ? 'R' : 'r') ? 0 : v; });
      (short ? ['f', 'g'] : ['b', 'c', 'd']).forEach(function (f) { ask(f + row, function (p) { return p ? v : 0; }); });
    } else {
      ask(w.from, function (p) { return !own(p) ? v : w.piece !== '*' && p.toUpperCase() !== (w.piece || 'P') ? v / 2 : 0; });
      ask(w.to, function (p) { return (w.takes ? !p || own(p) : !!p) ? v / 4 : 0; });
    }
    weight *= 0.95;
  });
  // (asked again and again for the same few pieces)
  Object.keys(needs).forEach(function (sq) {
    var cost = needs[sq], /** @type {Object<string, number>} */ known = {};
    needs[sq] = function (p) { var c = known[p]; return c === undefined ? (known[p] = cost(p)) : c; };
  });
  return needs;
}

/** How badly a position goes with the words after it. @param {string} fen @param {Needs} needs */
export function misfit(fen, needs) {
  var at = squares(fen), sum = 0;
  Object.keys(needs).forEach(function (sq) { sum += needs[sq](at[sq] || ''); });
  return sum;
}

/** What a move changes: [square, the piece on it after the move]. @param {Object<string, string>} at @param {any} m a legal move */
function changes(at, m) {
  var p = at[m.from], out = [[m.from, ''], [m.to, m.promotion ? (p === 'P' ? m.promotion.toUpperCase() : m.promotion) : p]], row = m.from[1];
  if (m.san === 'O-O') out.push(['h' + row, ''], ['f' + row, at['h' + row]]);
  else if (m.san === 'O-O-O') out.push(['a' + row, ''], ['d' + row, at['a' + row]]);
  else if ((p === 'P' || p === 'p') && m.from[0] !== m.to[0] && !at[m.to]) out.push([m.to[0] + row, '']);
  return out;
}

/** How many of the words read one after another, up to the next lost row. @param {string} fen @param {Item[]} next @param {number} ply */
function readsOn(fen, next, ply) {
  next = next.filter(function (x) { return x.ply >= 0 && !x.hint; });
  for (var n = 0; n < next.length && next[n].ply === ply; n++, ply++) {
    var cd = candidates(fen, next[n].c.vars, 0.5)[0], f = cd && play(fen, cd.san);
    if (!f) break;
    fen = f;
  }
  return n;
}

/**
 * Lost plies: `count` legal moves after which word w reads, the ones that go best with the words after it.
 * @param {string} fen @param {number} ply @param {number} count @param {Item} w @param {Item[]} next
 * @param {Object<number, Needs>} asked what the words ask, by the half-move w stands on (the same for every reading)
 * @returns {{ sans: string[], extra: number }[]} extra: the ones that go worse with those words cost a little more
 */
function putBack(fen, ply, count, w, next, asked) {
  var words = w.hint ? next : [w].concat(next), needs = asked[w.ply] = asked[w.ply] || needsOf(words, w.ply);
  /** @type {{ fen: string, sans: string[], bad: number, at?: Object<string, string> }[]} */ var level = [{ fen: fen, sans: [], bad: misfit(fen, needs) }];
  for (var k = 1; k <= count; k++) {
    /** @type {{ x: any, m: any, bad: number }[]} */ var tries = [];
    level.forEach(function (x) {
      var at = x.at = squares(x.fen);
      legal(x.fen).forEach(function (m) {
        // (only the squares the move changes are looked at again)
        var bad = x.bad;
        changes(at, m).forEach(function (ch) { var need = needs[ch[0]]; if (need) bad += need(ch[1]) - need(at[ch[0]] || ''); });
        tries.push({ x: x, m: m, bad: bad });
      });
    });
    tries.sort(function (a, b) { return a.bad - b.bad; });
    var last = k === count, /** @type {Object<string, boolean>} */ seen = {};
    level = [];
    // (at the end only the ways after which the word reads)
    for (var i = 0; i < tries.length && i < 4 * T.wide && level.length < T.wide; i++) {
      var y = tries[i];
      if (last && !w.hint && !stands(y.x.at, y.m, w)) continue;
      var f = play(y.x.fen, y.m.san), key = f ? f.split(' ').slice(0, 3).join(' ') : '';
      if (!f || seen[key]) continue;
      seen[key] = true;
      if (last && !(w.hint ? fromHint(f, w.c) : candidates(f, w.c.vars, 0.5)).length) continue;
      level.push({ fen: f, sans: y.x.sans.concat([y.m.san]), bad: y.bad });
    }
  }
  return level.map(function (x) { return { sans: x.sans, bad: x.bad, on: w.hint ? 0 : readsOn(x.fen, words, w.ply) }; })
    .sort(function (a, b) { return b.on - a.on || a.bad - b.bad; }).slice(0, T.ways)
    .map(function (x, _i, all) { return { sans: x.sans, extra: T.fit * Math.max(0, Math.min(1, x.bad - all[0].bad)) }; });
}

/**
 * Can the word's move be there after move m: the piece it names stands on its square, none of its own where it goes?
 * (Cheaper to see than the moves of the position.) @param {Object<string, string>} at before m @param {any} m @param {Item} w
 */
function stands(at, m, w) {
  if (!w.from) return true;
  var p = at[w.from] || '', to = at[w.to] || '', white = at[m.from] === at[m.from].toLowerCase(); // (the side m is not of)
  changes(at, m).forEach(function (ch) { if (ch[0] === w.from) p = ch[1]; if (ch[0] === w.to) to = ch[1]; });
  /** @param {string} x */
  var own = function (x) { return !!x && (x === x.toUpperCase()) === white; };
  return own(p) && !own(to);
}

/**
 * The shortest way (1 to `most` plies) from a position to a diagram, or null.
 * @param {string} fen @param {string} want placement @param {number} most @param {string[]} sides who may be to move there
 * @returns {string[]|null}
 */
export function wayTo(fen, want, most, sides) {
  /** @type {{ fen: string, sans: string[] }[]} */ var level = [{ fen: fen, sans: [] }];
  for (var k = 1; k <= most; k++) {
    /** @type {Map<string, { fen: string, sans: string[] }>} */ var to = new Map();
    for (var i = 0; i < level.length; i++) {
      var ms = legal(level[i].fen);
      for (var j = 0; j < ms.length; j++) {
        var f = play(level[i].fen, ms[j].san);
        if (!f) continue;
        var left = placementDiff(f, want);
        if (!left && sides.indexOf(f.split(' ')[1]) >= 0) return level[i].sans.concat([ms[j].san]);
        // (a move changes two squares, castling four)
        if (left > 2 * (most - k) + 2) continue;
        var key = f.split(' ').slice(0, 2).join(' ');
        if (!to.has(key)) to.set(key, { fen: f, sans: level[i].sans.concat([ms[j].san]) });
      }
    }
    level = Array.from(to.values()).sort(function (a, b) { return placementDiff(a.fen, want) - placementDiff(b.fen, want); }).slice(0, 4 * T.wide);
  }
  return null;
}

/** @param {Link|null} tail @returns {Mv[]} */
function listOf(tail) { var out = []; for (var x = tail; x; x = x.prev) out.push(x.m); return out.reverse(); }

/** Marks the moves two readings of one position disagree about. @param {State} win @param {State} lose */
function disagree(win, lose) {
  var a = listOf(win.tail), b = listOf(lose.tail), out = Object.assign({}, win.amb || {});
  for (var i = 0; i < a.length; i++) if ((!b[i] || a[i].san !== b[i].san) && a[i].how !== 'coach' && a[i].how !== 'break') out[i] = true;
  return Object.assign({}, win, { amb: out });
}

/**
 * Reads the table. Same result as readMain of scan/book-text.js, and how many of the rows' words were read.
 * @param {Tok[]} cls @param {number} from @param {number} hi @param {string[]} starts @param {number} num first move number (0 unknown)
 * @param {{ prefix?: string[], deadline?: number, startDiag?: any, usable: (c: Tok) => boolean, sidesAt: (at: number) => string[], hitSides: (at: number) => string[], withSide: (fen: string, side: string) => string }} opts
 */
export function readTable(cls, from, hi, starts, num, opts) {
  var items = tableItems(cls, from, hi, opts.usable), timedOut = false;
  var rows = items.filter(function (x) { return !x.diag && !x.hint && x.ply >= 0; });
  /** @type {State[]} */
  var states = starts.map(function (f) { return { fen: f, ply: num ? 2 * (num - 1) + turnOf(f) : -1, cost: 0, tail: null, n: 0, last: -1, used: 0, paid: 0, hits: [], misses: [], amb: null }; });
  /** @param {State} s @param {Mv} m @param {number} cost @returns {State|null} */
  function step(s, m, cost) {
    var f = play(s.fen, m.san);
    return f ? { fen: f, ply: s.ply < 0 ? -1 : s.ply + 1, cost: s.cost + cost, tail: { m: m, prev: s.tail, n: s.n + 1 }, n: s.n + 1, last: s.last, used: s.used + (m.ti >= 0 ? 1 : 0), paid: s.paid, hits: s.hits, misses: s.misses, amb: s.amb } : null;
  }
  /** @param {State|null} s @param {string[]} sans @param {number} [extra] @returns {State|null} */
  function made(s, sans, extra) {
    for (var i = 0; s && i < sans.length; i++) { s = step(s, { san: sans[i], ti: -1, how: 'ins' }, T.ins); if (s) s.paid += T.ins; }
    if (s && extra) s.cost += extra;
    return s;
  }
  if (opts.prefix) states = /** @type {State[]} */ (states.map(function (s) {
    return /** @type {string[]} */ (opts.prefix).reduce(function (/** @type {State|null} */ x, san) { return x && step(x, { san: san, ti: -1, how: 'coach' }, 0); }, s);
  }).filter(Boolean));
  if (!states.length || !items.length) return null;

  /** @type {Map<string, { sans: string[], extra: number }[]>} */ var lost = new Map();
  var seenRows = 0;
  for (var t = 0; t < items.length; t++) {
    if (opts.deadline && Date.now() > opts.deadline) { timedOut = true; break; }
    var w = items[t], next = /** @type {State[]} */ ([]);
    // (most rows do not read: it is no such table, or its reading is lost for good)
    if (!w.diag && !w.hint && w.ply >= 0 && ++seenRows >= T.hopeless && states.every(function (s) { return s.used < 0.5 * seenRows; })) return null;
    if (w.diag) {
      var want = placementOf(w.diag.fen), sides = opts.hitSides(w.ti), after = items.slice(t + 1).find(function (x) { return !x.diag && x.ply >= 0; }), met = false;
      /** @param {State} s @param {number} back what the diagram pays back */
      var hit = function (s, back) { return Object.assign({}, s, { cost: s.cost - back, paid: 0, hits: s.hits.concat([{ d: w.diag, at: w.ti, n: s.n }]) }); };
      states.forEach(function (s, k) {
        if (placementOf(s.fen) === want && sides.indexOf(s.fen.split(' ')[1]) >= 0) { met = true; next.push(hit(s, s.paid)); return; }
        next.push(Object.assign({}, s, { cost: s.cost + T.miss, misses: s.misses.concat([{ d: w.diag, at: w.ti, n: s.n }]) }));
        // the last moves before the diagram are lost
        var room = Math.min(4, after && s.ply >= 0 ? after.ply - s.ply : 2);
        if (k >= T.tries || room < 1 || placementDiff(s.fen, want) > 2 * room + 2) return;
        var way = wayTo(s.fen, want, room, sides), b = way && made(s, way);
        if (b) { met = true; next.push(hit(b, 0)); }
      });
      // no reading is in it: one starts here again
      if (!met) {
        var best = states[0];
        opts.sidesAt(w.ti).forEach(function (side) {
          var f = opts.withSide(w.diag.fen, side);
          next.push({ fen: f, ply: -1, cost: best.cost + T.restart, tail: { m: { san: '', ti: w.ti, how: 'break', brk: w.diag, fen: f }, prev: best.tail, n: best.n + 1 }, n: best.n + 1, last: t,
            used: best.used, paid: 0, hits: best.hits.concat([{ d: w.diag, at: w.ti, n: best.n + 1 }]), misses: best.misses, amb: best.amb });
        });
      }
    } else {
      // (the words a lost row is looked for with: numbered ones in full, on from this one)
      var ahead = /** @type {Item[]} */ ([]);
      for (var q = t + 1, last = w.ply; q < items.length && ahead.length < T.ahead; q++) { var x = items[q]; if (x.ply >= 0 && x.ply <= last) continue; ahead.push(x); if (x.ply >= 0) last = x.ply; }
      var hole = ahead.find(function (x) { return x.ply >= 0; });
      var fresh = 0, /** @type {Object<number, Needs>} */ asked = {};
      // the cheapest reading that reads the word right here: rows are not looked for where that costs clearly more
      var plain = Infinity;
      if (w.ply >= 0 && !w.hint) states.forEach(function (s) { if (s.ply === w.ply && s.cost < plain && candidates(s.fen, w.c.vars, 0.5).length) plain = s.cost; });
      states.forEach(function (s, k) {
        // lost rows are looked for from the best readings and the best of those that read the last word
        var tried = k < T.tries || (s.last === t - 1 && ++fresh <= T.fresh);
        // (a full move without a number where rows are lost is most likely one of them, unless a comma of
        // the author's sentence follows it)
        var inHole = w.ply < 0 && !!w.from && !/[,;.]$/.test(w.c.t) && s.ply >= 0 && !!hole && hole.ply - s.ply >= 2;
        next.push(Object.assign({}, s, { cost: s.cost + (inHole ? T.skipHole : w.hint || w.ply < 0 ? T.skipLoose : T.skipRow) }));
        /** Reads the word right here. @param {State|null} b @param {number} extra */
        var read = function (b, extra) {
          if (!b) return;
          var cds = w.hint ? fromHint(b.fen, w.c) : candidates(b.fen, w.c.vars, 1);
          cds.slice(0, w.hint ? 8 : 3).forEach(function (cd, ci) {
            var takes = cd.san.indexOf('x') >= 0, sign = !w.hint && !w.castle && takes !== w.takes ? 0.2 : 0;
            var r = step(b, { san: cd.san, ti: w.ti, how: w.hint ? 'sub' : cd.d === 0 ? 'exact' : 'close', tok: w.c.t, d: cd.d, near: cds.filter(function (y, yi) { return yi !== ci && y.d <= 0.5; }).length }, cd.d + sign + extra);
            if (r) r.last = t;
            if (r && r.ply < 0 && w.ply >= 0) r.ply = w.ply + 1;
            if (r) next.push(r);
          });
        };
        if (w.ply < 0) {
          read(s, T.readLoose);
          // a word without a number where rows are lost: one of them, with the move before it lost; the last
          // word before the next number is the move right before that number
          if (tried && inHole && hole) {
            var room = hole.ply - s.ply - 1, counts = [1];
            if (items[t + 1] === hole && room > 1 && room <= T.gap) counts.push(room);
            counts.forEach(function (n) {
              var one = s.fen + '|' + n + '|' + w.ti, before = lost.get(one);
              if (!before) { before = putBack(s.fen, s.ply, n, Object.assign({}, w, { ply: s.ply + n }), ahead, asked); lost.set(one, before); }
              before.forEach(function (x) { read(made(s, x.sans, x.extra), T.readLoose); });
            });
          }
          return;
        }
        var gap = s.ply < 0 ? (w.ply % 2 === turnOf(s.fen) ? 0 : 1) : w.ply - s.ply;
        if (!gap) { read(s, 0); return; }
        if (gap < 0 || gap > T.gap) { if (w.ply % 2 === turnOf(s.fen)) read(s, T.numberOff); return; }
        if (gap % 2 === 0) read(s, T.numberOff);
        if (!tried || s.cost + gap * T.ins > plain + T.spare) return;
        var key = s.fen + '|' + gap + '|' + w.ti, ways = lost.get(key);
        if (!ways) { ways = putBack(s.fen, s.ply, gap, w, ahead, asked); lost.set(key, ways); }
        ways.forEach(function (x) { read(made(s, x.sans, x.extra), 0); });
      });
    }
    /** @type {Map<string, State>} */ var by = new Map();
    next.sort(function (a, b) { return a.cost - b.cost; }).forEach(function (s) {
      var id = s.fen.split(' ').slice(0, 2).join(' ') + '|' + s.ply, old = by.get(id);
      if (!old) by.set(id, s); else if (s.cost <= old.cost + T.ambig) by.set(id, disagree(old, s));
    });
    // (the cheapest, and a few in step with the words: a start at a diagram has to read on before it pays)
    var all = Array.from(by.values());
    states = all.slice(0, T.beam).concat(all.slice(T.beam).filter(function (s) { return !!s.tail && s.last >= t - 1; }).slice(0, T.inStep));
  }
  var win = states[0];
  for (var r = 1; r < states.length && states[r].cost <= win.cost + T.ambig; r++) win = disagree(win, states[r]);
  var moves = listOf(win.tail);
  return { moves: moves, amb: win.amb || {}, hits: win.hits, misses: win.misses, fen: win.fen, timedOut: timedOut, guessed: false, rows: rows.length };
}
