// @ts-check
// The better of two readings of a book, per game (12.12, the coach's choice «лучшее из двух»):
//   'text'   the game read from the text first (scan/book-text.js, scan/text-games.js)
//   'links'  the older reading by the diagram links: consecutive diagrams that can follow each
//            other, the moves between them read with the next diagram as the checkpoint
//            (scan/games.js, scan/game-moves.js)
// The two readings may cut the book into games differently, so they are compared over "units":
// the diagrams joined by a game of either reading (a text game, or a group of linked diagrams).
// In a unit the reading wins that reaches more diagrams through its moves (a diagram reached by
// moves read from the text is a checkpoint passed: those moves are confirmed); on a tie the one
// with fewer moves «под вопросом», if it has no fewer sure moves (the links end at the last diagram:
// the rest of the game must not be lost); a reading with no moves at all never wins over one with moves.
// The coach can take the other reading of a unit on the review screen («Другая разборка»):
//   state.rpick[diagram id] = 'text' | 'links' (on every diagram of the unit: units change when
//   the text is read again, the coach's choice stays with the diagrams)
// On the diagrams: r.rd = 'links' when the unit takes the diagram links (scan/games.js groups such
// diagrams by the links even though their page text was read); no r.rd = the text reading.
// A unit whose text reading reaches no diagram has nothing that confirms its moves: all of them
// are «под вопросом» then (a move read sure from the opening may still be an OCR slip; the
// diagram links never give unconfirmed moves, so the better of the two must not either).
// Except a game read from the PDF text layer (no OCR slips) from move 1 to a clear end, with no
// move made up (BookGame.clean, scan/book-text.js): its moves keep the marks of the reading (a
// diagram not found still puts the moves before it «под вопросом»; 13.12, the coach's decision).
import { reachable } from './same-game.js';
import { Core } from '../core/index.js';

/**
 * @typedef {{ linked: number, unsure: number, moves: number }} Score
 * @typedef {{ key: string, ids: string[], games: any[], groups: any[][], text: Score, links: Score|null,
 *   bound: number, auto: 'text'|'links', pick: 'text'|'links', coach: boolean }} Unit
 *   ids: the diagrams (book order); games: text games; groups: groups of linked diagrams (members);
 *   links: the score of the links (null: not read, as it cannot win); bound: the most the links
 *   could reach (every diagram of its groups); auto: the better reading; pick: the one used
 */

/** @param {any} r */
function chainable(r) { return !!r && !!r.valid && r.status !== 'skipped' && !r.task; }
/** @param {any} a @param {any} b */
function byPlace(a, b) { return a.page - b.page || a.index - b.index; }

/**
 * Groups of linked diagrams among those whose page text was read (typeof r.tg === 'string'), as
 * the diagram links would make them: consecutive chainable diagrams in book order, the later one
 * reachable from the earlier (the coach's joins and cuts count). A diagram of a page without text
 * between them breaks the run (it keeps its own reading).
 * @param {any[]} results @returns {any[][]}
 */
export function linkRuns(results) {
  var order = results.filter(chainable).slice().sort(byPlace), out = [], cur = [];
  function flush() { if (cur.length >= 2) out.push(cur); cur = []; }
  for (var i = 0; i < order.length; i++) {
    var r = order[i];
    if (typeof r.tg !== 'string') { flush(); continue; }
    if (cur.length && !follows(cur[cur.length - 1], r)) flush();
    cur.push(r);
  }
  flush();
  return out;
}
/** @param {any} a @param {any} b */
function follows(a, b) {
  if (b.join === 'yes') return true;
  if (b.join === 'no') return false;
  return reachable(a.fen, b.fen).ok;
}

/** Diagrams reached through moves, moves «под вопросом» and all moves of text games. @param {any[]} games @returns {Score} */
export function textScore(games) {
  var s = { linked: 0, unsure: 0, moves: 0 };
  games.forEach(function (g) {
    s.unsure += g.unsure || 0; s.moves += (g.main || 0) + (g.vars || 0);
    (g.lines || []).forEach(function (/** @type {any} */ ln, /** @type {number} */ li) {
      var on = Object.keys(g.keys || {}).filter(function (id) { var k = g.keys[id]; return k.line === li && k.path && k.path.length > 0; }).length;
      // a line the reading restarted at a diagram: that diagram is reached too when the moves go on from it
      s.linked += on + (on && ln.rid ? 1 : 0);
    });
  });
  return s;
}

/**
 * The same for groups of linked diagrams whose links were read (scan/game-moves.js): a link that
 * reaches its diagram joins both diagrams, the opening read from move 1 reaches the first.
 * @param {any[][]} groups @returns {Score}
 */
export function linksScore(groups) {
  var s = { linked: 0, unsure: 0, moves: 0 };
  groups.forEach(function (m) {
    /** @type {Object<number, boolean>} */ var on = {};
    if (m[0].lead && m[0].lead.ok && m[0].lead.sig === leadSig(m[0])) { on[0] = true; s.moves += m[0].lead.moves.length; s.unsure += m[0].lead.unsure || 0; }
    for (var k = 1; k < m.length; k++) {
      var seg = m[k].seg;
      if (!seg || !seg.ok || seg.sig.indexOf(sig(m[k - 1], m[k])) !== 0) continue;
      on[k] = on[k - 1] = true; s.moves += seg.moves.length; s.unsure += seg.unsure || 0;
    }
    s.linked += Object.keys(on).length;
  });
  return s;
}
/**
 * The diagram links of these groups as read now (to read them again on another text of the pages:
 * «Сверить связи диаграмм» reads the pages the older way). @param {any[][]} groups
 */
export function linksSnapshot(groups) {
  return groups.map(function (m) { return { m: m, score: linksScore([m]), seg: m.map(function (r) { return r.seg; }), lead: m[0].lead }; });
}
/**
 * After the links were read again: a group whose earlier reading reached more diagrams (or as many
 * with fewer moves «под вопросом») gets it back. Returns how many groups did.
 * @param {{ m: any[], score: Score, seg: any[], lead: any }[]} saved
 */
export function keepBetterLinks(saved) {
  var n = 0;
  saved.forEach(function (s) {
    var now = linksScore([s.m]), was = s.score;
    if (!(was.linked > now.linked || (was.linked === now.linked && was.unsure < now.unsure))) return;
    s.m.forEach(function (r, k) { if (s.seg[k]) r.seg = s.seg[k]; else delete r.seg; });
    if (s.lead) s.m[0].lead = s.lead; else delete s.m[0].lead;
    n++;
  });
  return n;
}
// the same signatures as scan/game-moves.js (kept here: that module is not needed to compare)
/** @param {string} fen */
function placement(fen) { return String(fen || '').split(' ')[0]; }
/** @param {any} r */
function sideOf(r) { return r.sideKnown === false ? '?' : String(r.fen || '').split(' ')[1]; }
/** @param {any} a @param {any} b */
function sig(a, b) { return placement(a.fen) + ' ' + sideOf(a) + '>' + placement(b.fen) + ' ' + sideOf(b); }
/** @param {any} b */
function leadSig(b) { return 'start>' + placement(b.fen) + ' ' + sideOf(b); }

/**
 * The better reading of two scores. @param {Score} t text @param {Score|null} l links (null: not read)
 * @returns {'text'|'links'}
 */
export function better(t, l) {
  if (!l || !l.moves) return 'text';
  if (!t.moves) return 'links';
  if (t.linked !== l.linked) return t.linked > l.linked ? 'text' : 'links';
  return l.unsure < t.unsure && l.moves - l.unsure >= t.moves - t.unsure ? 'links' : 'text';
}

/**
 * Can the links win in this unit? Only then are they read (reading them costs time): they reach
 * at most every diagram of their groups.
 * @param {Score} t @param {number} bound
 */
export function linksMayWin(t, bound) {
  if (bound < 2) return false;
  if (!t.moves) return true;
  return bound > t.linked || (bound === t.linked && t.unsure > 0);
}

/**
 * The units of the book: text games and groups of linked diagrams that share a diagram are one unit.
 * @param {any[]} results all diagrams @param {any[]} games the text games (BookGame: members = ids)
 * @returns {Unit[]}
 */
export function readingUnits(results, games) {
  /** @type {Object<string, string>} */ var parent = {};
  /** @param {string} x @returns {string} */
  function find(x) { while (parent[x] !== x) { parent[x] = parent[parent[x]]; x = parent[x]; } return x; }
  /** @param {string[]} ids */
  function join(ids) { ids.forEach(function (id) { if (!parent[id]) parent[id] = id; }); for (var i = 1; i < ids.length; i++) parent[find(ids[i])] = find(ids[0]); }
  /** @type {Object<string, any>} */ var byId = {};
  results.forEach(function (r) { byId[r.id] = r; });
  var tgames = games.filter(function (g) { return g.members && g.members.some(function (/** @type {string} */ id) { return byId[id]; }); });
  var runs = linkRuns(results);
  tgames.forEach(function (g) { join(g.members.filter(function (/** @type {string} */ id) { return byId[id]; })); });
  runs.forEach(function (m) { join(m.map(function (r) { return r.id; })); });
  /** @type {Object<string, Unit>} */ var by = {};
  Object.keys(parent).forEach(function (id) {
    var root = find(id);
    if (!by[root]) by[root] = { key: '', ids: [], games: [], groups: [], text: { linked: 0, unsure: 0, moves: 0 }, links: null, bound: 0, auto: 'text', pick: 'text', coach: false };
    by[root].ids.push(id);
  });
  tgames.forEach(function (g) { var id = g.members.find(function (/** @type {string} */ x) { return byId[x]; }); by[find(id)].games.push(g); });
  runs.forEach(function (m) { by[find(m[0].id)].groups.push(m); });
  return Object.keys(by).map(function (k) {
    var u = by[k];
    u.ids.sort(function (a, b) { return byPlace(byId[a], byId[b]); });
    u.key = u.ids[0] + '~' + u.ids[u.ids.length - 1] + '~' + u.ids.length;
    u.text = textScore(u.games);
    u.bound = u.groups.reduce(function (a, m) { return a + m.length; }, 0);
    return u;
  }).sort(function (a, b) { return byPlace(byId[a.ids[0]], byId[b.ids[0]]); });
}

/**
 * Scores the links of the units where they were read and picks the reading of every unit (the
 * coach's pick first: the one on the unit's first diagram that has one).
 * @param {Unit[]} units @param {Object<string, string>} [picks] state.rpick
 */
export function decide(units, picks) {
  units.forEach(function (u) {
    if (u.games.length && !u.text.linked && u.text.unsure < u.text.moves) { u.games.forEach(function (g) { if (!g.clean || g.timedOut) allDoubtful(g); }); u.text = textScore(u.games); }
    var read = u.groups.length && u.groups.every(function (m) { return m.slice(1).every(function (r) { return !!r.seg; }) && !!m[0].lead; });
    u.links = read ? linksScore(u.groups) : null;
    u.auto = better(u.text, u.links);
    var p = '';
    if (picks) for (var i = 0; i < u.ids.length && !p; i++) p = picks[u.ids[i]] || '';
    u.coach = (p === 'text' || p === 'links') && p !== u.auto;
    u.pick = u.coach ? /** @type {'text'|'links'} */ (p) : u.auto;
    // nothing to take from the other reading
    if (u.pick === 'links' && !u.groups.length) u.pick = 'text';
  });
  return units;
}

/**
 * Every move of a text game «под вопросом» (a game no diagram confirms). @param {any} g
 */
export function allDoubtful(g) {
  /** @type {{ line: number, path: string[] }[]} */ var doubt = [];
  (g.lines || []).forEach(function (/** @type {any} */ ln, /** @type {number} */ li) {
    var root;
    try { root = Core.parseMovetext(ln.fen, ln.text || '').root; } catch (e) { return; }
    /** @param {any} n @param {string[]} path */
    (function walk(n, path) {
      n.kids.forEach(function (/** @type {any} */ k) { var p = path.concat(k.san); doubt.push({ line: li, path: p }); walk(k, p); });
    })(root, []);
  });
  g.doubt = doubt; g.unsure = doubt.length;
}

/** Puts the picks on the diagrams (r.rd). @param {any[]} results @param {Unit[]} units */
export function applyPicks(results, units) {
  /** @type {Object<string, boolean>} */ var links = {};
  units.forEach(function (u) { if (u.pick === 'links') u.ids.forEach(function (id) { links[id] = true; }); });
  results.forEach(function (r) { if (links[r.id]) r.rd = 'links'; else delete r.rd; });
}

/** The unit of a diagram. @param {Unit[]} units @param {string} id */
export function unitOf(units, id) {
  for (var i = 0; i < units.length; i++) if (units[i].ids.indexOf(id) >= 0) return units[i];
  return null;
}

/**
 * «Другая разборка»: the coach takes the other reading of the unit (kept on its diagrams).
 * @param {Unit} u @param {Object<string, string>} picks state.rpick (changed)
 */
export function pickOther(u, picks) {
  var want = u.pick === 'text' ? 'links' : 'text';
  u.ids.forEach(function (id) { picks[id] = want; });
  return want;
}

/** Is the other reading worth offering here? @param {Unit} u */
export function hasOther(u) { return u.pick === 'text' ? u.groups.length > 0 : u.games.length > 0; }
