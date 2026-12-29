// @ts-check
// Scan results -> library items. Each diagram becomes a 'puzzle' item with its position;
// the page and diagram number go into the source note. Diagrams marked with "?" are tasks.
// Diagrams merged into one game (scan/games.js: by the coach, or by the app when every diagram met
// the moves) become ONE 'game' item instead: its
// key positions (item.keys) in book order, each with its page, so the book page panel follows
// the position shown. With the moves read between them (scan/game-moves.js) it is one line of
// moves with the diagrams as marked half-moves (core/key-lines.js).
// A game read from the book text first (scan/book-text.js) is the whole game with its variations:
// a diagram stands on its node (key.path, also inside a variation), moves «под вопросом» are
// listed in item.doubt, a diagram not found in the moves starts a line of its own.
// The book gets the games by itself when a reading of the scan ends (28.12, updateScanBook): one
// put together by the app has item.byApp until the coach confirms it. What the coach did wins:
// a name or moves he changed stay, a record he deleted (book.gone) does not come back, and the
// separate records of diagrams (a student may have progress on them) stay next to the game.
import { scanGroups, groupOf, pagesLabel, reachedByText, allMet, printedGame, MIN_PLIES } from './games.js';
import { gameLines } from './game-moves.js';
import { toMovetext } from './moves.js';
import { Core } from '../core/index.js';
import { niceBookName } from '../books/book-name.js';

/**
 * @typedef {{ id: string, page: number, index: number, fen: string, side: string, task: boolean,
 *   valid: boolean, number?: string, moves?: string, movesList?: { san: string, sure: boolean }[], status?: string, checked?: boolean }} ScanResult
 */

/** @param {string} file @returns {string} */
export function scanBookName(file) { return (niceBookName(file, 80) || 'Скан') + ' (скан)'; }

/**
 * @param {ScanResult} r
 * @param {string} source book name for the note
 */
export function scanTitle(r, source) {
  var num = r.number ? r.number : 'стр. ' + (r.page + 1) + ', диаграмма ' + (r.index + 1);
  var who = tagsLabel(/** @type {any} */ (r).tags);
  return (r.number ? 'Диаграмма ' + num : 'Диаграмма (' + num + ')') + (who ? ' · ' + who : '') + (r.task ? ' · задание' : '') +
    (r.status === 'confirmed' ? '' : ' · не проверено');
}

/**
 * Only valid (playable), not skipped results become items. Ids are stable (page:index) so saving
 * twice updates instead of duplicating. A position the coach has not confirmed on the review
 * screen is marked "не проверено": a playable position may still have misread pieces.
 * @param {ScanResult[]} results @param {string} source @param {string} [fp] key of the book file (page pictures)
 */
export function scanItemsFrom(results, source, fp) {
  return results.filter(function (r) { return r.valid && r.status !== 'skipped'; }).map(function (r) {
    var it = {
      id: puzzleIdOf(r), type: 'puzzle', title: scanTitle(r, source), startFen: r.fen,
      text: r.moves || '', plies: (r.movesList || []).length, result: '', err: null, warn: 0,
      note: (r.status === 'confirmed' ? '' : 'Распознано автоматически, не проверено. ') + (r.task ? 'Задание. ' : '') + (r.side === 'b' ? 'Ход чёрных.' : 'Ход белых.'),
      unchecked: r.status !== 'confirmed',
      section: 'Стр. ' + (r.page + 1), srcPage: r.page + 1, num: r.index + 1,
      source: source + ', стр. ' + (r.page + 1) + (r.number ? ', диаграмма ' + r.number : '')
    };
    if (r.moves) /** @type {any} */ (it).autoText = r.moves;
    var hd = headersOf(/** @type {any} */ (r).tags); if (hd) /** @type {any} */ (it).headers = hd;
    // the moves this record had when the app put them right by itself (scan/text-games.js)
    if (typeof /** @type {any} */ (r).movesWas === 'string') /** @type {any} */ (it).textWas = /** @type {any} */ (r).movesWas;
    var md = /** @type {any} */ (r).movesDoubt;
    if (r.moves && md && md.length && !(r.status === 'confirmed' && /** @type {any} */ (r).movesSeen)) /** @type {any} */ (it).doubt = md.map(function (/** @type {string[]} */ path) { return { line: -1, path: path }; });
    if (fp) /** @type {any} */ (it).fp = fp;
    return it;
  });
}

/**
 * The records of games printed without a diagram (scan/text-games.js looseGames): moves only.
 * @param {{ page: number, n: number, text: any }[]} loose @param {string} source @param {string} [fp]
 */
export function looseItems(loose, source, fp) {
  return loose.map(function (x) {
    var tg = x.text, l0 = tg.lines[0], where = 'стр. ' + (x.page + 1), title = looseTitle(x);
    /** @type {any} */ var it = {
      id: looseIdOf(x), type: 'game', title: title, autoTitle: title, startFen: l0.fen, text: l0.text, autoText: l0.text,
      plies: tg.main, result: '', err: null, warn: 0, keys: [],
      doubt: tg.doubt.filter(function (/** @type {any} */ d) { return d.line === 0; }).map(function (/** @type {any} */ d) { return { line: -1, path: d.path }; }),
      note: 'Распознано автоматически, не проверено. Партия прочитана из текста книги, диаграмм в ней нет: сверить ходы было не с чем.' +
        (tg.unsure ? ' Ходов под вопросом: ' + tg.unsure + ' (отмечены «?»).' : ''),
      unchecked: true, section: 'Стр. ' + (x.page + 1), srcPage: x.page + 1, num: 100 + x.n, source: source + ', ' + where
    };
    var hd = headersOf(tg.tags); if (hd) it.headers = hd;
    if (fp) it.fp = fp;
    return it;
  });
}
/** @param {{ page: number, n: number }} x */
export function looseIdOf(x) { return 'scan-text-' + x.page + '-' + x.n; }
/** @param {{ page: number, n: number, text: any }} x */
export function looseTitle(x) { return gameName(x.text.tags) || 'Партия ' + x.n + ', стр. ' + (x.page + 1); }

/** @param {{ page: number, index: number }} r */
export function puzzleIdOf(r) { return 'scan-' + r.page + '-' + r.index; }
/** The game item of a group is named after its first diagram. @param {{ page: number, index: number }} r */
export function gameIdOf(r) { return 'scan-game-' + r.page + '-' + r.index; }

/** @param {ScanResult[]} members @param {any} [tags] the game's header (players, place, year) */
function gameTitle(members, tags) {
  return gameName(tags) || 'Партия, ' + pagesLabel(members);
}

// words before a surname that belong to it («ван Вели», «де Ла Вега»)
var PARTICLE_RE = /^(ван|фон|де|дер|ден|ла|ди|да|van|von|de|der|den|la|di|da)$/i;
/** «Иван Соколов», «И. Соколов», «Соколов И.» -> «Соколов». @param {string} name */
function surname(name) {
  var ws = String(name || '').split(/\s+/).filter(function (w) { return w && !/^([A-ZА-ЯЁ][a-zа-яё]?\.-?)+$/.test(w) && !/^[A-ZА-ЯЁ]$/.test(w) && !/^(мл|ст|jr|sr)\.?$/i.test(w); });
  if (!ws.length) return String(name || '').trim();
  var i = ws.length - 1;
  while (i > 0 && PARTICLE_RE.test(ws[i - 1])) i--;
  return ws.slice(i).join(' ');
}
/** The game's name in the list: «Ласкер-Алехин»; without players «Партия № 72»; '' without a header. @param {any} tags */
export function gameName(tags) {
  if (!tags) return '';
  if (tags.White || tags.Black) return (surname(tags.White) || '?') + '-' + (surname(tags.Black) || '?');
  return tags.No ? 'Партия № ' + tags.No : '';
}
/** «стр. 155–156» of a scanned game ('' for other records). @param {any} it */
export function pagesOf(it) {
  if (!isScanGame(it)) return '';
  var ps = (Array.isArray(it.keys) ? it.keys : []).map(function (/** @type {any} */ k) { return +k.page; }).concat(+it.srcPage).filter(function (/** @type {number} */ n) { return n > 0; });
  if (!ps.length) return '';
  var a = Math.min.apply(null, ps), b = Math.max.apply(null, ps);
  return 'стр. ' + a + (b > a ? '–' + b : '');
}
/** A game read from a scanned book. @param {any} it */
export function isScanGame(it) { return !!it && it.type !== 'puzzle' && /^scan-(game|text)-/.test(String(it.id)); }
/** What the list shows first in a book: the games, when a scanned book has at least as many of them as positions. @param {any} book */
export function firstFilter(book) {
  var items = (book && book.items) || [], games = items.filter(isScanGame).length;
  return games && games * 2 >= items.length ? 'game' : 'all';
}

/**
 * The PGN tags read from the game's header in the book (scan/book-text.js BookGame.tags): kept on the
 * text game of the diagrams (r.tgame), whichever reading (text or diagram links) the game uses.
 * @param {any[]} members @returns {{ White?: string, Black?: string, Site?: string, Event?: string, Date?: string }|null}
 */
export function tagsOf(members) {
  for (var i = 0; i < members.length; i++) { var g = members[i] && members[i].tgame; if (g && g.tags && (g.tags.White || g.tags.Black || g.tags.No)) return g.tags; }
  return null;
}
/** «Соколов — Горный, Нижнеозёрск 1968» ('' without players). @param {any} tags */
export function tagsLabel(tags) {
  if (!tags || !(tags.White || tags.Black)) return '';
  var year = /^(\d{4})/.exec(tags.Date || ''), where = [tags.Site, year ? year[1] : ''].filter(Boolean).join(' ');
  return (tags.White || '?') + ' — ' + (tags.Black || '?') + (where ? ', ' + where : '');
}
/** PGN headers of a scanned game (the format of recorded games, ui/record.js, plus Site). @param {any} tags */
function headersOf(tags) {
  if (!tags || !(tags.White || tags.Black)) return null;
  /** @type {any} */ var h = { White: tags.White || '', Black: tags.Black || '', Event: tags.Event || '', Date: /^\d{4}\.\?\?\.\?\?$/.test(tags.Date || '') ? tags.Date : '????.??.??', Result: '*' };
  if (tags.Site) h.Site = tags.Site;
  return h;
}

/**
 * One 'game' item for diagrams merged by the coach. The moves read between the diagrams
 * (scan/game-moves.js) make it one game played move by move: its keys are marked half-moves of
 * the item's line (core/key-lines.js). A diagram the moves did not reach starts a line of its own.
 * @param {{ id: string, members: ScanResult[] }} g @param {string} source @param {string} [fp]
 */
export function gameItemFrom(g, source, fp) {
  var m = g.members, first = m[0], gl = gameLines(/** @type {any[]} */ (m));
  var keys = m.map(function (r, k) {
    /** @type {any} */ var key = { fen: r.fen, page: r.page + 1, num: r.index + 1, rid: r.id, line: gl.keys[k].line, ply: gl.keys[k].ply };
    if (k > 0 && gl.keys[k].line === k) { var ln = gl.lines[String(k)]; key.fen = ln.fen; key.text = key.autoText = toMovetext(ln.fen, ln.sans.map(sanObj)); }
    if (r.status !== 'confirmed') key.unchecked = true;
    if (r.number) key.number = r.number;
    return key;
  });
  var unchecked = m.some(function (r) { return r.status !== 'confirmed'; });
  var l0 = gl.lines['-1'], text = toMovetext(l0.fen, l0.sans.map(sanObj));
  var how = gl.links && gl.linked === gl.links ? (gl.lead ? 'Ходы партии с первого хода прочитаны из книги и сверены с диаграммами.' : 'Ходы между позициями прочитаны из книги и сверены с диаграммами.')
    : gl.linked ? 'Ходы сверены не между всеми позициями: ' + gl.linked + ' из ' + gl.links + '.' : 'Позиции из книги, ходы между ними не прочитаны.';
  /** @type {{ line: number, path: string[] }[]} */ var marks = [];
  Object.keys(gl.lines).forEach(function (/** @type {string} */ k) { var ln = gl.lines[k]; ln.doubt.forEach(function (i) { marks.push({ line: +k, path: ln.sans.slice(0, i + 1) }); }); });
  // moves that reach the diagram but could be read otherwise (or were made up by the rules)
  var doubt = 0, mm = /** @type {any[]} */ (m);
  for (var k = 1; k < mm.length; k++) if (gl.keys[k].line === -1 && mm[k].seg) doubt += mm[k].seg.unsure || 0;
  if (gl.lead && mm[0].lead) doubt += mm[0].lead.unsure || 0;
  if (doubt) how += ' Ходов под вопросом: ' + doubt + ' (отмечены «?», проверьте).';
  var it = {
    id: gameIdOf(first), type: 'game', title: gameTitle(m, tagsOf(m)), startFen: l0.fen, text: text, autoText: text,
    plies: l0.sans.length, result: '', err: null, warn: 0,
    keys: keys, doubt: marks,
    note: (unchecked ? 'Распознано автоматически, не всё проверено. ' : '') + how,
    unchecked: unchecked,
    section: 'Стр. ' + (first.page + 1), srcPage: first.page + 1, num: first.index + 1,
    source: source + ', ' + pagesLabel(m)
  };
  var hd = headersOf(tagsOf(m)); if (hd) /** @type {any} */ (it).headers = hd;
  /** @type {any} */ (it).autoTitle = it.title;
  if (fp) /** @type {any} */ (it).fp = fp;
  return it;
}
/** @param {string} san */
function sanObj(san) { return { san: san }; }

/**
 * One 'game' item from a game read from the text (scan/book-text.js BookGame in g.text).
 * Line 0 of the reading is the item's own line; a line where the reading restarted at a diagram,
 * and a diagram not found in the moves, start at their key (core/key-lines.js).
 * @param {{ id: string, members: ScanResult[], text: any }} g @param {string} source @param {string} [fp]
 */
export function gameItemFromText(g, source, fp) {
  var m = g.members, first = m[0], tg = g.text;
  /** @type {Object<number, number>} */ var lineKey = {};
  tg.lines.forEach(function (/** @type {any} */ ln, /** @type {number} */ i) {
    if (i > 0) lineKey[i] = m.findIndex(function (r) { return r.id === ln.rid; });
  });
  var keys = m.map(function (r, k) {
    /** @type {any} */ var key = { fen: r.fen, page: r.page + 1, num: r.index + 1, rid: r.id };
    var at = tg.keys[r.id];
    if (at && at.line === 0) { key.line = -1; key.ply = at.path.length; key.path = at.path.slice(); if (at.off) key.offMain = true; }
    else if (at && lineKey[at.line] === k) { var ln = tg.lines[at.line]; key.line = k; key.ply = 0; key.fen = ln.fen; key.text = key.autoText = ln.text; }
    else if (at && lineKey[at.line] >= 0) { key.line = lineKey[at.line]; key.ply = at.path.length; key.path = at.path.slice(); if (at.off) key.offMain = true; }
    else { key.line = k; key.ply = 0; key.text = key.autoText = ''; }
    if (r.status !== 'confirmed') key.unchecked = true;
    if (r.number) key.number = r.number;
    return key;
  });
  // doubtful moves, on the lines of the item (-1 own, k the key's)
  var doubt = tg.doubt.map(function (/** @type {any} */ d) { return { line: d.line === 0 ? -1 : lineKey[d.line], path: d.path }; })
    .filter(function (/** @type {any} */ d) { return d.line === -1 || d.line >= 0; });
  var unchecked = m.some(function (r) { return r.status !== 'confirmed'; });
  var l0 = tg.lines[0];
  var how = (tg.start === 'start' ? 'Партия прочитана из текста книги с первого хода' : 'Партия прочитана из текста книги') + ', с вариантами. ' +
    'Диаграмм найдено в ходах: ' + (tg.lines.length > 1 ? reachedByText({ members: m, text: tg }) : tg.found) + ' из ' + tg.total + '.' +
    (tg.unsure ? ' Ходов под вопросом: ' + tg.unsure + ' (отмечены «?», проверьте).' : '');
  var it = {
    id: gameIdOf(first), type: 'game', title: gameTitle(m, tg.tags || tagsOf(m)), startFen: l0.fen, text: l0.text, autoText: l0.text,
    plies: l0.ti.length, result: '', err: null, warn: 0,
    keys: keys, doubt: doubt,
    note: (unchecked ? 'Распознано автоматически, не всё проверено. ' : '') + how,
    unchecked: unchecked,
    section: 'Стр. ' + (first.page + 1), srcPage: first.page + 1, num: first.index + 1,
    source: source + ', ' + pagesLabel(m)
  };
  var hd = headersOf(tg.tags || tagsOf(m)); if (hd) /** @type {any} */ (it).headers = hd;
  /** @type {any} */ (it).autoTitle = it.title;
  if (fp) /** @type {any} */ (it).fp = fp;
  return it;
}

/**
 * A game with diagrams its moves did not reach: it.broken says how many, and the moves that lead to
 * such a break (after the last diagram they met) get «?»: no position of the book confirms them.
 * @param {any} it
 */
function markBroken(it) {
  /** @type {number[]} */ var own = [];
  it.keys.forEach(function (/** @type {any} */ k, /** @type {number} */ i) { if (k.line === i && k.ply === 0) own.push(i); });
  if (!own.length) return;
  it.broken = own.length;
  it.note = 'Не хватает ходов: до диаграмм ' + own.map(function (i) { return i + 1; }).join(', ') + ' они не прочитаны. ' + it.note;
  /** @type {Object<string, boolean>} */ var have = {};
  it.doubt.forEach(function (/** @type {any} */ d) { have[d.line + ' ' + d.path.join(' ')] = true; });
  [-1].concat(own.slice(0, -1)).forEach(function (line) { // (the last line ends with the game, not with a break)
    var root = Core.parseMovetext(line < 0 ? it.startFen : it.keys[line].fen, (line < 0 ? it.text : it.keys[line].text) || '').root, from = root, deep = -1;
    it.keys.forEach(function (/** @type {any} */ k) {
      if (k.line !== line || k.offMain || k.ply <= deep) return;
      for (var n = root, i = 0; n && i < k.ply; i++) n = n.kids[0];
      if (n) { from = n; deep = k.ply; }
    });
    /** @param {any} n @param {string[]} path */
    function walk(n, path) {
      n.kids.forEach(function (/** @type {any} */ x) {
        var p = path.concat(x.san), id = line + ' ' + p.join(' ');
        if (!have[id]) { have[id] = true; it.doubt.push({ line: line, path: p }); }
        walk(x, p);
      });
    }
    /** @type {string[]} */ var at = []; for (var n = from; n && n.parent; n = n.parent) at.unshift(n.san);
    walk(from, at);
  });
}

/**
 * The game item of a merged group; one the app merged by itself is marked until the coach confirms it.
 * @param {{ id: string, members: any[], text?: any, byApp?: boolean }} g @param {string} source @param {string} [fp]
 */
export function gameItem(g, source, fp) {
  /** @type {any} */ var it = g.text ? gameItemFromText({ id: g.id, members: g.members, text: g.text }, source, fp) : gameItemFrom({ id: g.id, members: g.members }, source, fp);
  if (g.byApp) { it.byApp = it.unchecked = true; it.note = 'Собрана сама, не проверена. ' + it.note.replace(/^Распознано автоматически, не всё проверено\. /, '');
  }
  if (it.unchecked && (g.byApp || printedGame(/** @type {any} */ (g))) && !allMet(/** @type {any} */ (g))) markBroken(it);
  return it;
}

/**
 * What saving these diagrams changes in the book, given the grouping of all diagrams of the scan:
 * merged groups -> one game item (built from all its diagrams, once at least one is confirmed),
 * other confirmed diagrams -> puzzles; ids to remove: the separate puzzles of merged diagrams and
 * game items that no longer start at their diagram (the coach split or joined differently).
 * @param {ScanResult[]} touched @param {ScanResult[]} all @param {string} source @param {string} [fp]
 * @param {{ ready?: boolean, keep?: Object<string, boolean>, split?: Object<string, boolean> }} [opts]
 *   ready: merged groups without a confirmed diagram too; keep: diagrams whose separate records stay
 *   next to the game; split: only these diagrams may have lost a game that started with them
 * @returns {{ items: any[], remove: string[] }}
 */
export function scanUpdate(touched, all, source, fp, opts) {
  var o = opts || {}, kept = o.keep || {};
  var groups = scanGroups(all).filter(function (g) { return g.merged; });
  /** @type {any[]} */ var items = [];
  /** @type {string[]} */ var remove = [];
  /** @type {Object<string, boolean>} */ var done = {};
  touched.forEach(function (r) {
    var g = groupOf(groups, r.id);
    if (g) {
      if (!done[g.id]) {
        done[g.id] = true;
        var mem = /** @type {ScanResult[]} */ (g.members);
        if (o.ready || mem.some(function (x) { return x.status === 'confirmed'; })) items.push(gameItem(g, source, fp));
        mem.forEach(function (x) { if (!kept[x.id]) remove.push(puzzleIdOf(x)); if (x !== mem[0]) remove.push(gameIdOf(x)); });
      }
      return;
    }
    if (!o.split || o.split[r.id]) remove.push(gameIdOf(r));
    if (r.status === 'confirmed') items.push.apply(items, scanItemsFrom([r], source, fp));
  });
  var keep = items.map(function (it) { return it.id; });
  remove = remove.filter(function (id, i) { return keep.indexOf(id) < 0 && remove.indexOf(id) === i; });
  return { items: items, remove: remove };
}

/**
 * Adds/updates items of a scan book (by id) keeping the coach's own changes to existing items.
 * A game keeps the moves and comments the coach changed, and a title the coach gave it. Removes (the
 * ids in `remove`) only records the coach did not edit and nobody solved.
 * @param {{ items: any[], gone?: any[] }} book @param {any[]} items @param {string[]} [remove]
 * @param {{ auto?: boolean, now?: Object<string, boolean>, diagrams?: { page: number, index: number, fen: string }[], hold?: Object<string, boolean> }} [opts]
 *   the scan's own update (updateScanBook). auto: after a reading, not an answer of the coach;
 *   now: ids of all games of the present reading; diagrams: all diagrams of the scan; hold: games
 *   only updated, never added
 * @returns {{ added: number, updated: number, removed: number, games: number }} games: how many of the added are games
 */
export function mergeScanItems(book, items, remove, opts) {
  var added = 0, updated = 0, removed = 0, games = 0, o = opts || {};
  /** @type {any[]} */ var was = opts ? sameRecords(book, items, o.now || {}, o.diagrams || []) : [];
  items.forEach(function (it, n) {
    var i = opts ? (was[n] ? book.items.indexOf(was[n]) : -1) : book.items.findIndex(function (x) { return x.id === it.id; });
    if (i < 0) {
      if (o.hold && o.hold[it.id]) return;
      // deleted by the coach: comes back only when the coach asks for it
      if (opts && book.gone) {
        if (o.auto && book.gone.some(function (x) { return sameGame(x, it); })) return;
        recallGame(book, it);
      }
      it = Object.assign({}, it); delete it.textWas;
      if (opts) freeId(book, it);
      book.items.push(it); added++; if (it.type === 'game') games++; return;
    }
    var old = book.items[i];
    if (old.edited) return;
    if (it.type === 'game' && it.keys) {
      if (old.type !== 'game') return; // the coach turned it into something else
      it = keepGameEdits(old, it, !!opts);
      if (!it) return;
    } else if (it.type === 'puzzle' && old.type === 'puzzle') {
      var auto = typeof old.autoText === 'string' ? old.autoText : it.textWas;
      // the coach's own moves or comments: the record stays as it is
      if (typeof auto === 'string' && old.text && sansOf(old.text) !== sansOf(auto)) return;
      if (!it.doubt) delete old.doubt;
      // a solution the coach put in where nothing was read
      if (opts && old.text && typeof auto !== 'string' && !it.text) it = Object.assign({}, it, { text: old.text, plies: old.plies });
      if (renamed(old)) it = Object.assign({}, it, { title: old.title });
    }
    it = Object.assign({}, it); delete it.textWas;
    var next = book.items[i] = Object.assign({}, old, it, { id: old.id, stat: old.stat, solved: old.solved });
    if (!it.byApp) delete next.byApp;
    if (!it.broken) delete next.broken;
    updated++;
  });
  (remove || []).forEach(function (id) {
    var i = book.items.findIndex(function (x) { return spotOf(x) === id; }), x = book.items[i];
    if (!x || x.edited || solvedOnce(x) || (touched(x) && (o.auto || x.type === 'puzzle'))) return;
    book.items.splice(i, 1); removed++;
  });
  book.items.sort(function (a, b) { return (a.srcPage || 0) - (b.srcPage || 0) || (a.num || 0) - (b.num || 0); });
  return opts ? { added: added, updated: updated, removed: removed, games: games } : /** @type {any} */ ({ added: added, updated: updated, removed: removed });
}

/**
 * Brings the scan's book up to date. After a reading (auto) the games it found go in by themselves:
 * those of scan/games.js autoMerge and those printed without a diagram.
 * @param {{ items: any[], gone?: any[] }} book
 * @param {{ touched: any[], all: any[], loose?: { page: number, n: number, text: any }[], addLoose?: boolean, source: string, fp?: string,
 *   keep?: Object<string, boolean>, split?: Object<string, boolean>, auto?: boolean }} o
 *   touched: diagrams whose records may change; loose: all games of the reading without a diagram
 *   (addLoose: put them into the book too); keep, split: see scanUpdate
 * @returns {{ added: number, updated: number, removed: number, games: number, items: any[] }}
 */
export function updateScanBook(book, o) {
  var up = scanUpdate(o.touched, o.all, o.source, o.fp, { ready: true, keep: o.keep, split: o.split || {} });
  /** @type {Object<string, boolean>} */ var now = {}, /** @type {Object<string, boolean>} */ hold = {};
  scanGroups(o.all).forEach(function (g) { if (g.merged) now[gameIdOf(g.members[0])] = true; });
  var loose = looseItems(o.loose || [], o.source, o.fp);
  loose.forEach(function (it, i) {
    now[it.id] = true;
    // by itself: no scraps, and no game on the pages of a diagram the coach passed over («Пропустить»)
    if (o.auto && !readyLoose(/** @type {any[]} */ (o.loose)[i], o.all)) hold[it.id] = true;
  });
  var items = o.addLoose ? up.items.concat(loose) : up.items;
  var res = mergeScanItems(book, items, up.remove, { auto: o.auto, now: now, diagrams: o.all, hold: hold });
  return Object.assign(res, { items: items.filter(function (it) { return book.items.some(function (x) { return spotOf(x) === it.id; }); }) });
}

/** @param {{ page: number, text: any }} x @param {any[]} all */
function readyLoose(x, all) {
  var ps = x.text.pages || [x.page], lo = ps[0], hi = ps[ps.length - 1];
  return x.text.main >= MIN_PLIES && !all.some(function (r) { return r.status === 'skipped' && r.page >= lo && r.page <= hi; });
}

// ---------- the same game or position in the book under another id
// A new scan or a new reading may find one diagram more on the page or begin a game a diagram
// earlier: the place (page and number) moves, the records must not double. The id of a record never
// changes once it is in the book: «Темы», the last opened record and the repetition queue refer to it.
// A game found at another place keeps the place in it.spot.

/** Where the present reading finds this record (the id a new record would get). @param {any} it @returns {string} */
export function spotOf(it) { return it.spot || it.id; }
/** A new record whose id another record has already gets a free one. @param {{ items: any[] }} book @param {any} it */
function freeId(book, it) {
  var spot = it.id;
  for (var k = 2; book.items.some(function (x) { return x.id === it.id; }); k++) it.id = spot + '-' + k;
  if (it.id !== spot) it.spot = spot;
}
/** @param {any} x @param {string} spot */
function setSpot(x, spot) { if (x.id === spot) delete x.spot; else x.spot = spot; }

/** @param {string} fen */
function placement(fen) { return String(fen || '').split(' ')[0]; }
/** @param {any} it «page placement» of its diagrams */
function diagramsOf(it) { return (Array.isArray(it.keys) ? it.keys : []).map(function (/** @type {any} */ k) { return k.page + ' ' + placement(k.fen); }); }
/** The main-line moves of a movetext, without signs. @param {string} text @returns {string[]} */
function mainSans(text) {
  var depth = 0, out = /** @type {string[]} */ ([]);
  String(text || '').replace(/\{[^}]*\}/g, ' ').replace(/\d+\.+/g, ' ').replace(/([()])/g, ' $1 ').split(/\s+/).forEach(function (t) {
    if (t === '(') depth++; else if (t === ')') depth--;
    else if (!depth && /^[KQRBNOa-h]/.test(t)) out.push(t.replace(/[+#!?]+$/, ''));
  });
  return out;
}
/**
 * Is it one printed game read twice? They share a diagram of the book, or begin at the same place
 * with mostly the same moves (one misread move does not matter). @param {any} a @param {any} b
 */
export function sameGame(a, b) {
  if (a.fp && b.fp && a.fp !== b.fp) return false;
  var da = diagramsOf(a);
  if (diagramsOf(b).some(function (/** @type {string} */ d) { return da.indexOf(d) >= 0; })) return true;
  if (Math.abs((a.srcPage || 0) - (b.srcPage || 0)) > 2 || placement(a.startFen) !== placement(b.startFen)) return false;
  var ma = mainSans(typeof a.autoText === 'string' ? a.autoText : a.text), mb = mainSans(typeof b.autoText === 'string' ? b.autoText : b.text);
  var least = Math.min(ma.length, mb.length), eq = 0;
  for (var i = 0; i < least; i++) if (ma[i] === mb[i]) eq++;
  return (eq >= 12 && eq >= 0.6 * least) || (least >= MIN_PLIES && eq === Math.max(ma.length, mb.length));
}

/**
 * The record of the book every item stands for (undefined: none). A game record found at another
 * place gets the item's place, its id stays. @param {{ items: any[] }} book @param {any[]} items
 * @param {Object<string, boolean>} now @param {any[]} diagrams
 */
function sameRecords(book, items, now, diagrams) {
  /** @type {any[]} */ var out = items.map(function () { return undefined; });
  /** @type {any[]} */ var taken = [];
  /** @param {number} n @param {any} x */
  function take(n, x) { out[n] = x; taken.push(x); }
  /** @param {string} id */
  function at(id) { return book.items.find(function (x) { return spotOf(x) === id; }); }
  /** @type {Object<string, boolean>} */ var mine = {};
  items.forEach(function (it, n) {
    var x = at(it.id);
    if (it.type === 'game') { mine[it.id] = true; if (x && (!isScanGame(x) || sameGame(x, it))) take(n, x); return; }
    // a position: the number on the page may have moved
    if (!x || placement(x.startFen) !== placement(it.startFen)) {
      var other = book.items.find(function (y) {
        return y.type === 'puzzle' && /^scan-\d+-\d+$/.test(String(y.id)) && y.id !== it.id && y.srcPage === it.srcPage && (!y.fp || !it.fp || y.fp === it.fp) && placement(y.startFen) === placement(it.startFen) &&
          !diagrams.some(function (r) { return puzzleIdOf(r) === y.id && placement(r.fen) === placement(y.startFen); });
      });
      if (other) { it = items[n] = Object.assign({}, it, { id: other.id }); x = other; }
    }
    if (x) take(n, x);
  });
  // a record of another game of this reading is not looked at, unless that game is in the items too
  items.forEach(function (it, n) {
    if (it.type !== 'game' || out[n]) return;
    var x = book.items.find(function (y) { return isScanGame(y) && taken.indexOf(y) < 0 && (!now[spotOf(y)] || mine[spotOf(y)]) && sameGame(y, it); });
    if (x) take(n, x);
  });
  items.forEach(function (it, n) {
    if (it.type !== 'game') return;
    var x = at(it.id);
    if (!out[n] && x && taken.indexOf(x) < 0 && !touched(x)) { take(n, x); return; } // the same place read quite differently
    // a record of another game stands at this place (it gets its new place below, or was changed by the coach)
    if (x && x !== out[n]) { var id = it.id + '-old'; while (at(id)) id += '-old'; setSpot(x, id); }
    if (out[n]) setSpot(out[n], it.id);
  });
  return out;
}

/** The coach deleted this record: a reading does not bring it back. @param {{ gone?: any[] }} book @param {any} it */
export function forgetGame(book, it) {
  if (!isScanGame(it)) return;
  book.gone = (book.gone || []).concat([{ id: it.id, fp: it.fp, srcPage: it.srcPage, startFen: it.startFen, autoText: typeof it.autoText === 'string' ? it.autoText : it.text,
    keys: (it.keys || []).map(function (/** @type {any} */ k) { return { page: k.page, fen: k.fen }; }) }]);
}
/** ...and it is wanted again. @param {{ gone?: any[] }} book @param {any} it */
export function recallGame(book, it) {
  if (!book.gone) return;
  book.gone = book.gone.filter(function (x) { return !sameGame(x, it); });
  if (!book.gone.length) delete book.gone;
}

// ---------- the coach's changes to a record

/** A movetext without move numbers and spacing. @param {string} t */
function sansOf(t) { return String(t || '').replace(/\d+\.+/g, ' ').replace(/([()])/g, ' $1 ').replace(/\s+/g, ' ').trim(); }
/** Moves or comments changed since they were read. @param {any} o an item or a key */
function movesChanged(o) { return typeof o.text === 'string' && o.text !== '' && typeof o.autoText === 'string' && sansOf(o.text) !== sansOf(o.autoText); }
/** @param {any} it */
function renamed(it) { return !!it.title && (it.type === 'puzzle' ? /^scan-/.test(String(it.id)) && !/^Диаграмма /.test(it.title) : !!it.autoTitle && it.title !== it.autoTitle); }
/** Did the coach change anything in this record? @param {any} it */
function touched(it) {
  return renamed(it) || movesChanged(it) || (it.type === 'puzzle' && !!it.text && typeof it.autoText !== 'string') ||
    (Array.isArray(it.keys) && it.keys.some(movesChanged));
}
/** Is there progress on it? @param {any} it */
function solvedOnce(it) { return !!it.solved || !!(it.stat && it.stat.n); }

/** Where the keys stand (lines and half-moves). @param {any} it */
function layout(it) { return it.startFen + '|' + (it.keys || []).map(function (/** @type {any} */ k) { return k.rid + ':' + placement(k.fen) + ':' + k.line + ':' + k.ply; }).join(','); }

/**
 * The coach's own changes survive a new reading: the title, and moves/comments the coach changed
 * (text differs from what was read, autoText) while the game begins at the same position; the
 * diagrams find their places in his moves (core/key-lines.js keyNode).
 * always: also when the diagrams stand elsewhere now (updateScanBook); else the moves read now win then.
 * @param {any} old @param {any} it @param {boolean} [always] @returns {any} null: his moves do not fit the new reading, the record stays as it is
 */
function keepGameEdits(old, it, always) {
  it = Object.assign({}, it, { keys: it.keys.map(function (/** @type {any} */ k) { return Object.assign({}, k); }) });
  if (renamed(old)) it.title = old.title;
  if (!always && layout(old) !== layout(it)) return it;
  if (movesChanged(old)) {
    if (String(old.startFen).split(' ').slice(0, 2).join(' ') !== String(it.startFen).split(' ').slice(0, 2).join(' ')) return null;
    it.text = old.text; it.plies = old.plies;
  }
  // a line of its own that begins at a diagram
  var fits = (old.keys || []).every(function (/** @type {any} */ o, /** @type {number} */ n) {
    if (n === 0 || !movesChanged(o)) return true;
    var k = it.keys.findIndex(function (/** @type {any} */ x) { return x.rid === o.rid && placement(x.fen) === placement(o.fen); });
    if (k < 0) return true; // the diagram was corrected or left out: its old moves do not fit
    if (it.keys[k].line !== k) return false;
    it.keys[k].text = o.text;
    return true;
  });
  return fits ? it : null;
}
