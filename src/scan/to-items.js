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
import { scanGroups, groupOf, pagesLabel } from './games.js';
import { gameLines } from './game-moves.js';
import { toMovetext } from './moves.js';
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
      id: 'scan-text-' + x.page + '-' + x.n, type: 'game', title: title, autoTitle: title, startFen: l0.fen, text: l0.text, autoText: l0.text,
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
    'Диаграмм найдено в ходах: ' + tg.found + ' из ' + tg.total + '.' +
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
 * What saving these diagrams changes in the book, given the grouping of all diagrams of the scan:
 * merged groups -> one game item (built from all its diagrams, once at least one is confirmed),
 * other confirmed diagrams -> puzzles; ids to remove: the separate puzzles of merged diagrams and
 * game items that no longer start at their diagram (the coach split or joined differently).
 * @param {ScanResult[]} touched @param {ScanResult[]} all @param {string} source @param {string} [fp]
 * @returns {{ items: any[], remove: string[] }}
 */
export function scanUpdate(touched, all, source, fp) {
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
        if (mem.some(function (x) { return x.status === 'confirmed'; })) items.push(g.text ? gameItemFromText({ id: g.id, members: mem, text: g.text }, source, fp) : gameItemFrom({ id: g.id, members: mem }, source, fp));
        mem.forEach(function (x) { remove.push(puzzleIdOf(x)); if (x !== mem[0]) remove.push(gameIdOf(x)); });
      }
      return;
    }
    remove.push(gameIdOf(r));
    if (r.status === 'confirmed') items.push.apply(items, scanItemsFrom([r], source, fp));
  });
  var keep = items.map(function (it) { return it.id; });
  remove = remove.filter(function (id, i) { return keep.indexOf(id) < 0 && remove.indexOf(id) === i; });
  return { items: items, remove: remove };
}

/**
 * Adds/updates items of a scan book (by id) keeping the coach's own changes to existing items.
 * A game keeps the coach's moves and comments at every key position that did not change, and a
 * title the coach gave it. Removes (the ids in `remove`) only records the coach did not edit.
 * @param {{ items: any[] }} book @param {any[]} items @param {string[]} [remove]
 * @returns {{ added: number, updated: number, removed: number }}
 */
export function mergeScanItems(book, items, remove) {
  var added = 0, updated = 0, removed = 0;
  items.forEach(function (it) {
    var i = book.items.findIndex(function (x) { return x.id === it.id; });
    if (i < 0) { it = Object.assign({}, it); delete it.textWas; book.items.push(it); added++; return; }
    var old = book.items[i];
    if (old.edited) return;
    if (it.type === 'game' && it.keys) {
      if (old.type !== 'game') return; // the coach turned it into something else
      it = keepGameEdits(old, it);
    } else if (it.type === 'puzzle' && old.type === 'puzzle') {
      var auto = typeof old.autoText === 'string' ? old.autoText : it.textWas;
      // the coach's own moves or comments: the record stays as it is
      if (typeof auto === 'string' && old.text && sansOf(old.text) !== sansOf(auto)) return;
      if (!it.doubt) delete old.doubt;
    }
    it = Object.assign({}, it); delete it.textWas;
    book.items[i] = Object.assign({}, old, it, { stat: old.stat, solved: old.solved });
    updated++;
  });
  (remove || []).forEach(function (id) {
    var i = book.items.findIndex(function (x) { return x.id === id; });
    if (i >= 0 && !book.items[i].edited) { book.items.splice(i, 1); removed++; }
  });
  book.items.sort(function (a, b) { return (a.srcPage || 0) - (b.srcPage || 0) || (a.num || 0) - (b.num || 0); });
  return { added: added, updated: updated, removed: removed };
}

/** A movetext without move numbers and spacing. @param {string} t */
function sansOf(t) { return String(t || '').replace(/\d+\.+/g, ' ').replace(/([()])/g, ' $1 ').replace(/\s+/g, ' ').trim(); }

/** Where the keys stand (lines and half-moves): the coach's moves fit only the same layout. @param {any} it */
function layout(it) { return it.startFen + '|' + (it.keys || []).map(function (/** @type {any} */ k) { return k.rid + ':' + k.fen.split(' ')[0] + ':' + k.line + ':' + k.ply; }).join(','); }

/**
 * The coach's own changes survive a new reading: the title, and moves/comments the coach changed
 * (text differs from what was read, autoText) while the game's layout stayed the same.
 * @param {any} old @param {any} it
 */
function keepGameEdits(old, it) {
  it = Object.assign({}, it, { keys: it.keys.map(function (/** @type {any} */ k) { return Object.assign({}, k); }) });
  if (old.title && old.autoTitle && old.title !== old.autoTitle) it.title = old.title;
  if (layout(old) !== layout(it)) return it;
  /** @param {any} o */
  function edited(o) { return typeof o.text === 'string' && o.text !== '' && typeof o.autoText === 'string' && o.text !== o.autoText; }
  if (edited(old)) { it.text = old.text; it.plies = old.plies; }
  it.keys.forEach(function (/** @type {any} */ k, /** @type {number} */ n) { var o = old.keys[n]; if (n > 0 && o && edited(o)) k.text = o.text; });
  return it;
}
