// Review of a scanned book (stage D): the diagram from the book next to the recognized board.
// The coach fixes pieces (one click cycles through the likely pieces of a square, or the palette
// puts any piece), sets the side to move, then confirms or skips. Confident boards can be looked
// over as a grid and confirmed together. Every few corrected boards the app learns the pieces of
// this book and recognizes the unchecked boards again. Everything stays on the device.
// Consecutive diagrams that can be one game (scan/games.js): a game whose every diagram met the
// moves of the book is merged without asking (23.12); else the coach is asked and merges them
// («Объединить») or refuses («Не объединять»). He can always split and join by hand, his answers
// win; a merged game is one record in the book. The games go into the book by themselves when a
// reading ends (28.12: createReading below, also without this screen, at the end of a scan); what the
// app put together is marked until the coach confirms it.
// The moves between its diagrams are read from the page text with the
// next diagram as the checkpoint (scan/game-moves.js); a link that does not reach its diagram shows
// the move where reading stopped, and the coach picks that move from the legal ones.
// Text first (05.12): where the page text was read, the whole game comes from the text — main line
// and variations, the diagrams are checkpoints anywhere in it (scan/book-text.js, text-games.js).
// The screen shows the game with its doubtful moves («под вопросом»), the diagrams not found in
// the moves («Отделить отсюда» starts a new game there) and the first doubtful main-line move to
// check; the diagram links above stay for pages without text.
// The better of the two (12.12, scan/best-of.js): per game the reading that confirms more diagrams
// with its moves is used; «Другая разборка» takes the other one.
import { $, $$, esc } from './util.js';
import { openModal, toast } from './dialogs.js';
import { boardSVG, sqFromEvent, pieceIcon } from '../board/svg.js';
import { countLabel } from './plural.js';
import {
  isConfident, reviewCounts, matchesFilter, cellsOf, editResult, nextChoice,
  confirmResult, skipResult, toLearn, LEARN_EVERY
} from '../scan/review.js';
import { toMovetext } from '../scan/moves.js';
import { movesFor } from '../scan/page-moves.js';
import {
  scanGroups, groupOf, previousOf, chainable, mergeGroup, splitGroup, splitAt, joinPrevious,
  changedDiagrams, pagesLabel, unrefuse, autoMerge, settleMerged, carryMerged, keptGames, allMet, reachedByText, acceptGroup
} from '../scan/games.js';
import { linkSig, current, fixMove, clearFix } from '../scan/game-moves.js';
import { movesToPick } from '../scan/segment.js';
import { Chess } from '../core/chess.js';
import { readTextGames, applyTextGames, looseGames, fixTextMove, clearTextFix } from '../scan/text-games.js';
import { Core } from '../core/index.js';
import { movesHTML } from './moves-view.js';
import { pathNode } from '../core/key-lines.js';
import { readingUnits, linksMayWin, decide, applyPicks, unitOf, hasOther, pickOther, linksSnapshot, keepBetterLinks } from '../scan/best-of.js';
import { readLinks } from '../scan/links-run.js';
import { createEta, etaLabel } from '../scan/scan-job.js';
import { workerReader, lanesAtOnce } from '../scan/games-run.js';
import { tagsOf, tagsLabel, gameName, looseTitle, looseIdOf } from '../scan/to-items.js';

var ACCEPT = '<button class="btn primary" data-g="accept">Партия верна</button>';
var FILTERS = [['todo', 'Не проверенные'], ['bad', 'С ошибками'], ['done', 'Подтверждённые'], ['skipped', 'Пропущенные'], ['games', 'Партии'], ['all', 'Все']];

// what scan/text-games.js changes when it puts the printed moves on a confirmed diagram
var MOVES_OF = ['fen', 'side', 'moves', 'movesList', 'movesDoubt', 'movesWas', 'movesSeen'];
/** @param {any} r */
function movesOf(r) { /** @type {any} */ var out = {}; MOVES_OF.forEach(function (k) { if (k in r) out[k] = r[k]; }); return out; }
/** @param {any} r @param {any} m */
function putMoves(r, m) { MOVES_OF.forEach(function (k) { if (k in m) r[k] = m[k]; else delete r[k]; }); }

/**
 * The reading of the games of a scan and its book: the screen below uses it, and at the end of a scan
 * it runs without the screen (ui/app.js), so the games are in the book with no click. One at a time.
 * o: state, save, pageText, pageLayer, linksText, savedAlone, inBook, addToBook (see openScanReview).
 * ui (may be null): what the screen does at each step.
 * @param {any} o
 */
export function createReading(o) {
  var R = o.state.results;
  var V = /** @type {any} */ ({ synced: scanGroups(R), saved: {}, stopped: false });
  // diagrams in the book as records of their own before this visit: they stay there next to the game
  // (a student may have progress on them); one confirmed while the text is still being read does not
  R.forEach(function (r) { if (o.savedAlone ? o.savedAlone(r) : r.status === 'confirmed') V.saved[r.id] = true; });
  var me = /** @type {any} */ ({ V: V, ui: null, read: read, sync: syncBook, compareReadings: compareReadings, linksTodo: linksTodo,
    asks: function () { return scanGroups(R).filter(function (g) { return !g.merged && !kept(g); }).length; }, stop: function () { V.stopped = true; if (V.reader) V.reader.close(); } });
  /** @param {string} step @param {any} [x] */
  function show(step, x) { return me.ui && me.ui[step] ? me.ui[step](x) : undefined; }
  // its game is in the book from an earlier reading
  /** @param {any} g */
  function kept(g) { return V.synced.some(function (/** @type {any} */ x) { return x.merged && g.members.every(function (/** @type {any} */ r) { return x.members.indexOf(r) >= 0; }); }); }
  function check() { if (V.stopped) throw STOPPED; }
  // what was read is saved on the way too: the app may be closed before the whole book is read
  function saveOnTheWay() { if (Date.now() - V.savedAt > SAVE_EVERY) { V.savedAt = Date.now(); o.save(o.state); } }

  // the whole book's text, read again where something changed (the coach's edits, cuts, fixes)
  async function read() {
    if (!o.pageText || V.stopped) return;
    if (V.textBusy) { V.textAgain = true; show('start'); return; }
    V.textBusy = true;
    show('start');
    var end = /** @type {any} */ ({ games: 0, mended: 0, name: '', error: '' });
    try {
      do {
        V.textAgain = false;
        var res = await readOnce();
        end.games += res.games; end.mended += res.mended; end.name = res.name || end.name;
      } while (V.textAgain);
    } catch (e) { if (e === STOPPED || V.stopped) end = null; else end.error = String(e && /** @type {any} */ (e).message || e); }
    V.textBusy = false; V.textProgress = V.compare = null;
    if (!end) return;
    V.end = end;
    await show('end', end);
    return end;
  }
  async function readOnce() {
    var hi = R.reduce(function (a, x) { return Math.max(a, x.page); }, -1) + 1, pages = [], have = [], mended = [], again = [];
    // (the text goes on after the last diagram: games may be printed without one)
    var last = (o.state.done || []).reduce(function (a, x) { return Math.max(a, x); }, hi);
    for (var p = 0; p <= last; p++) { var t = await o.pageText(p); if (t) { pages.push({ page: p, text: t, layer: o.pageLayer ? await o.pageLayer(p) : false }); have.push(p); } }
    check();
    if (pages.length) {
      V.savedAt = Date.now();
      V.reader = workerReader();
      var res = await readTextGames(pages, R, o.state, {
        reader: V.reader, kept: saveOnTheWay,
        pause: function () { return new Promise(function (ok) { setTimeout(ok, 0); }).then(check); },
        progress: function (i, n) { V.textProgress = [i, n]; show('progress'); }
      });
      check();
      // without the review screen nobody would see that the moves of a confirmed diagram changed: they
      // wait on the diagram (r.mend) and go in when it opens
      var was = R.filter(function (r) { return r.status === 'confirmed'; }).map(function (r) { return [r, movesOf(r)]; });
      mended = applyTextGames(R, res.games, have);
      if (!V.screen) {
        was.forEach(function (x) { if (mended.indexOf(x[0]) >= 0) { x[0].mend = movesOf(x[0]); putMoves(x[0], x[1]); } });
        mended = [];
      } else R.forEach(function (r) {
        var m = r.mend; delete r.mend;
        // (only while the text still says so)
        if (m && r.status === 'confirmed' && !r.noMoves && mended.indexOf(r) < 0 && res.games.some(function (g) { return g.members.length === 1 && g.members[0] === r.id && g.lines[0].text === m.moves; })) { putMoves(r, m); mended.push(r); }
      });
      V.games = res.games; V.hi = hi; V.loose = looseGames(res.games); show('loose');
      await compareReadings(res.games, hi);
      check();
    }
    autoMerge(R);
    // into the book: every game of the reading (a record that is there gets the names and moves read now)
    scanGroups(R).forEach(function (g) { if (g.merged) again.push.apply(again, g.members); });
    // (mended: records of the book whose moves were another game's)
    var put = syncBook(again.concat(mended), true);
    o.save(o.state);
    return { games: (put && put.games) || 0, name: put ? put.name : '', mended: mended.length };
  }

  // the page texts for the diagram links: read the older way when the scan has them
  async function linksPages(lo, hi) {
    var out = [];
    for (var p = Math.max(0, lo); p <= hi; p++) {
      var t = o.linksText ? await o.linksText(p) : null;
      if (t == null && o.pageText) t = await o.pageText(p);
      if (t != null) out.push({ page: p, text: t });
    }
    return out;
  }
  // the units whose diagram links are read: where they may win (or the coach took them)
  function linksTodo(units, held) {
    var picks = Object.assign({}, held, o.state.rpick);
    return units.filter(function (u) { return u.groups.length && (linksMayWin(u.text, u.bound) || u.ids.some(function (id) { return picks[id] === 'links'; })); });
  }
  // the links are read in a worker, on the older reading of the pages where the coach asked for
  // it («Сверить связи диаграмм»), else on the page text read for the text games
  // a game the coach confirmed keeps the reading it was saved with (free: he asked to compare)
  function heldReadings() {
    var held = {};
    scanGroups(R).forEach(function (g) { if (g.merged && !g.byApp) g.members.forEach(function (x) { held[x.id] = g.text ? 'text' : 'links'; }); });
    return held;
  }
  async function compareReadings(games, hi, free) {
    var held = free ? {} : heldReadings();
    var units = readingUnits(R, games), picks = Object.assign({}, held, o.state.rpick), all = /** @type {any[]} */ ([]), n = 0, ready = 0;
    var todo = linksTodo(units, held);
    // (the groups have no diagram in common: they are read side by side)
    var jobs = /** @type {any[][]} */ ([]).concat.apply([], todo.map(function (u) { return u.groups; }));
    V.textProgress = null;
    if (jobs.length) all = await linksPages(0, hi);
    var lane = async function () {
      while (n < jobs.length) {
        var m = jobs[n++];
        await readLinks(m, all.filter(function (p) { return p.page >= m[0].page - 2 && p.page <= m[m.length - 1].page; }));
        check();
        V.compare = [++ready, jobs.length]; show('progress'); saveOnTheWay();
      }
    }, lanes = [];
    if (jobs.length) { V.compare = [0, jobs.length]; show('progress'); }
    for (var k = 0; k < Math.min(lanesAtOnce(), jobs.length); k++) lanes.push(lane());
    await Promise.all(lanes);
    V.compare = null;
    decide(units, picks);
    applyPicks(R, units);
    V.units = units;
    return n;
  }
  // the book follows the grouping: the diagrams whose game changed since the last update are saved
  // again (with `extra`). Returns what addToBook said, or null if nothing was saved.
  // auto: after a reading, not an answer of the coach (the games without a diagram go in then too).
  // A game of the book a reading took apart stays there until the coach answers.
  // split: diagrams the coach just refused to merge
  function syncBook(extra, auto, split) {
    var after = scanGroups(R), gone = {};
    after = after.concat(keptGames(V.synced, after));
    changedDiagrams(V.synced, after).forEach(function (id) { gone[id] = true; });
    V.synced = after;
    var list = R.filter(function (x) { return extra.indexOf(x) >= 0 || gone[x.id]; });
    (split || []).forEach(function (x) { gone[x.id] = true; });
    var loose = V.loose || [], add = !!auto && loose.length > 0;
    if (!list.length && !add) return null;
    return o.addToBook(list, { auto: !!auto, loose: loose, addLoose: add, keep: V.saved, split: gone });
  }
  return me;
}
var STOPPED = {}, SAVE_EVERY = 15000;

/**
 * How far the reading of the games is and how long its step takes, for the line under a finished scan.
 * @param {() => number} [now] @returns {(V: { textProgress?: number[]|null, compare?: number[]|null }) => string}
 */
export function readingProgress(now) {
  var step = 0, ready = 0, eta = /** @type {any} */ (null);
  return function (V) {
    var p = V.textProgress || V.compare, at = V.textProgress ? 1 : 2;
    if (!p) return 'Собираю партии книги…';
    if (at !== step || p[0] < ready) { step = at; ready = 0; eta = createEta(lanesAtOnce(), now); }
    for (; ready < p[0]; ready++) eta.page();
    var left = etaLabel(p[0] < p[1] ? eta.left(p[1] - p[0]) : null);
    return 'Собираю партии книги. Шаг ' + at + ' из 2: ' + (at === 1 ? 'читаю партии' : 'сверяю партии с диаграммами') + ', готово ' + p[0] + ' из ' + p[1] + (left ? ', ' + left : '') + '.';
  };
}

/**
 * @param {{
 *   state: { results: any[], name: string }, profile: string,
 *   save: (state: any) => any,
 *   getImages: (id: string) => Promise<{ view: string, board: string, text?: string }|null>,
 *   pageText?: (page: number) => Promise<string|null>,
 *   pageLayer?: (page: number) => Promise<boolean>,
 *   linksText?: (page: number) => Promise<string|null>,
 *   linksScan?: (pages: number[], progress?: (done: number, all: number) => void) => Promise<void>,
 *   savedAlone?: (result: any) => boolean,
 *   addToBook: (results: any[], opts?: any) => { added: number, updated: number, removed?: number, games?: number, name: string }|null,
 *   inBook?: (id: string) => boolean,
 *   reading?: any, a reading of this scan already going on (createReading, started at the end of the scan)
 *   learn: (boardUrl: string, cells: Object<string, string>) => Promise<number>,
 *   again: (result: any, boardUrl: string) => Promise<any>,
 *   reference?: (result: any) => Promise<any>,
 *   onClose?: () => void
 * }} o
 */
export function openScanReview(o) {
  var R = o.state.results;
  var reading = o.reading || createReading(o), syncBook = reading.sync, readBookSoon = reading.read;
  // what the reading knows (V.textBusy, V.units, V.loose…) and the state of this screen
  var V = Object.assign(reading.V, { filter: 'todo', list: [], pos: 0, tool: 'cycle', cells: {}, busy: false });
  var m = openModal('<h3>Проверка скана</h3><div id="sr-body" class="sr"></div>', 'wide sr-modal');
  var body = $('#sr-body', m.el), saveTimer = null;
  function saveSoon() { clearTimeout(saveTimer); saveTimer = setTimeout(function () { o.save(o.state); }, 300); }
  m.onclose = function () { clearTimeout(saveTimer); reading.ui = null; o.save(o.state); document.removeEventListener('keydown', onKey); if (o.onClose) o.onClose(); };

  function refilter() {
    V.list = [];
    var gs = V.filter === 'games' ? scanGroups(R) : null;
    R.forEach(function (r, i) { if (gs ? !!groupOf(gs, r.id) : matchesFilter(r, V.filter)) V.list.push(i); });
    V.pos = Math.min(V.pos, Math.max(0, V.list.length - 1));
  }
  function cur() { return V.list.length ? R[V.list[V.pos]] : null; }

  // ---------- single diagram view
  function renderShell() {
    var pal = ['K', 'Q', 'R', 'B', 'N', 'P'];
    body.innerHTML =
      '<div class="sr-top"><span id="sr-count" class="hint-note"></span>' +
      '<label class="sr-filter">Показать <select id="sr-filter">' + FILTERS.map(function (f) { return '<option value="' + f[0] + '"' + (f[0] === V.filter ? ' selected' : '') + '>' + f[1] + '</option>'; }).join('') + '</select></label>' +
      '<button class="btn" id="sr-bulk"></button>' +
      '<button class="btn" id="sr-relink" hidden title="Распознаёт страницы с партиями ещё раз, по-старому (это долго), и сравнивает разборку по связям диаграмм с разборкой из текста">Сверить связи диаграмм</button></div>' +
      '<div id="sr-loose" class="sr-game" hidden></div>' +
      '<div id="sr-game" class="sr-game" hidden></div>' +
      '<div class="sr-main" id="sr-main">' +
      '<figure class="sr-img"><img id="sr-view" alt="Диаграмма в книге"><figcaption id="sr-where"></figcaption></figure>' +
      '<div class="sr-edit"><div id="sr-board" class="ed-board sr-board"></div>' +
      '<div class="palette" id="sr-pal">' +
      '<div class="prow"><button class="pal erase" data-t="cycle" title="Щелчок по фигуре меняет её на следующую похожую">↻ Похожие</button>' +
      pal.map(function (p) { return '<button class="pal w" data-t="w' + p + '" aria-label="w' + p + '">' + pieceIcon('w' + p) + '</button>'; }).join('') + '</div>' +
      '<div class="prow"><button class="pal erase" data-t="x">Убрать</button>' +
      pal.map(function (p) { return '<button class="pal b" data-t="b' + p + '" aria-label="b' + p + '">' + pieceIcon('b' + p) + '</button>'; }).join('') + '</div></div></div>' +
      '<div class="sr-side"><div class="fld">Ход<div class="seg"><label><input type="radio" name="sr-turn" value="w"> Белых</label><label><input type="radio" name="sr-turn" value="b"> Чёрных</label></div></div>' +
      '<label class="chk"><input type="checkbox" id="sr-task"> Задание (в книге стоит «?»)</label>' +
      '<div class="fld">Ходы из текста книги<div id="sr-moves" class="sr-moves"></div><button class="btn" id="sr-nomoves" hidden>Без ходов</button></div>' +
      '<div id="sr-status" class="status"></div><div id="sr-learn" class="hint-note"></div>' +
      '<button class="btn" id="sr-learn-now" hidden></button></div></div>' +
      '<div class="modal-act sr-act"><button class="btn" id="sr-prev" aria-label="Предыдущая">‹</button>' +
      '<button class="btn" id="sr-skip">Пропустить</button><button class="btn primary" id="sr-ok">Подтвердить</button>' +
      '<button class="btn" id="sr-next" aria-label="Следующая">›</button><button class="btn" data-close>Закрыть</button></div>';
    $('[data-close]', body).addEventListener('click', m.close);
    $('#sr-filter', body).addEventListener('change', function (e) { V.filter = e.target.value; V.pos = 0; refilter(); renderItem(); });
    $('#sr-bulk', body).addEventListener('click', renderBulk);
    $('#sr-relink', body).addEventListener('click', relink);
    $('#sr-pal', body).addEventListener('click', function (e) { var b = e.target.closest('.pal'); if (b) setTool(b.getAttribute('data-t')); });
    $('#sr-board', body).addEventListener('pointerdown', onBoard);
    $$('input[name=sr-turn]', body).forEach(function (r) { r.addEventListener('change', function () { edit(); }); });
    $('#sr-task', body).addEventListener('change', function () { edit(); });
    $('#sr-prev', body).addEventListener('click', function () { go(-1); });
    $('#sr-next', body).addEventListener('click', function () { go(1); });
    $('#sr-ok', body).addEventListener('click', confirmCur);
    $('#sr-skip', body).addEventListener('click', skipCur);
    $('#sr-learn-now', body).addEventListener('click', function () { learnNow(true); });
    $('#sr-game', body).addEventListener('click', onGame);
    $('#sr-loose', body).addEventListener('click', onLoose);
    renderLoose();
    $('#sr-nomoves', body).addEventListener('click', function () { var r = cur(); if (!r) return; r.moves = ''; r.movesList = []; r.noMoves = true; r.status = 'new'; renderMoves(r); renderCounts(); saveSoon(); });
    setTool(V.tool);
  }
  function setTool(t) { V.tool = t; $$('#sr-pal .pal', body).forEach(function (b) { b.classList.toggle('on', b.getAttribute('data-t') === t); }); }

  function renderCounts() {
    var c = reviewCounts(R);
    $('#sr-count', body).textContent = 'Найдено: ' + c.total + ' · подтверждено: ' + c.confirmed + ' · пропущено: ' + c.skipped + ' · осталось: ' + c.left + (c.bad ? ' (с ошибками: ' + c.bad + ')' : '');
    var bulk = $('#sr-bulk', body); bulk.textContent = 'Уверенные: ' + c.confident; bulk.disabled = !c.confident;
    var pend = toLearn(R).length, ln = $('#sr-learn-now', body);
    ln.hidden = !pend; ln.textContent = 'Запомнить фигуры книги сейчас (' + pend + ')';
  }

  function renderItem() {
    if (!$('#sr-main', body)) return; // the grid of confident boards is shown
    renderCounts();
    var r = cur(), main = $('#sr-main', body);
    $$('.sr-act button:not([data-close])', body).forEach(function (b) { b.disabled = !r; });
    if (!r) {
      main.hidden = true;
      var note = $('#sr-empty', body) || document.createElement('p');
      note.id = 'sr-empty'; note.className = 'empty-note';
      note.textContent = V.filter === 'todo' ? 'Все найденные диаграммы проверены.' : V.filter === 'games' ? 'Партий из нескольких диаграмм не найдено.' : 'Здесь пусто.';
      if (!note.parentNode) main.parentNode.insertBefore(note, main);
      renderGame(null);
      return;
    }
    var empty = $('#sr-empty', body); if (empty) empty.remove();
    main.hidden = false;
    V.cells = cellsOf(r);
    $('#sr-where', body).textContent = 'Стр. ' + (r.page + 1) + ', диаграмма ' + (r.index + 1) + ' на странице · ' + (V.pos + 1) + ' из ' + V.list.length +
      (r.status === 'confirmed' ? ' · подтверждена' : r.status === 'skipped' ? ' · пропущена' : '');
    $$('input[name=sr-turn]', body).forEach(function (x) { x.checked = x.value === r.side; });
    $('#sr-task', body).checked = !!r.task;
    var img = $('#sr-view', body); img.removeAttribute('src');
    var want = r.id; V.text = null;
    o.getImages(r.id).then(function (im) { var c = cur(); if (c && c.id === want && im) { img.src = im.view; V.text = im.text || ''; renderMoves(r); } });
    drawBoard(r); renderStatus(r); renderMoves(r); renderGame(r);
  }

  // ---------- games printed without a diagram: read from the text, saved together
  function renderLoose() {
    var box = $('#sr-loose', body), list = V.loose || []; if (!box) return;
    box.hidden = !list.length; if (box.hidden) return;
    var left = o.inBook ? list.filter(function (x) { return !o.inBook(looseIdOf(x)); }).length : list.length;
    box.innerHTML = '<p class="sr-g-t"><b>Партии без диаграмм: ' + list.length + '.</b> Прочитаны из текста книги, сверять их с диаграммами было не с чем. ' +
      (left ? 'Ещё не в книге: ' + left + '.' : 'Все уже в книге.') + '</p>' +
      '<div class="sr-loose-act"><button class="btn' + (left ? ' primary' : '') + '" data-loose="add">' + (left ? 'Добавить в книгу' : 'Обновить в книге') + '</button></div>' +
      '<details' + (V.looseOpen ? ' open' : '') + '><summary>Показать ходы</summary>' + list.map(function (x) {
        var ln = x.text.lines[0], root = Core.parseMovetext(ln.fen, ln.text).root, marks = {};
        x.text.doubt.forEach(function (d) { if (d.line !== 0) return; var node = pathNode(root, d.path); if (node) marks[node.id] = { doubt: true }; });
        return '<p><b>' + esc(looseTitle(x)) + '</b> · стр. ' + (x.page + 1) + (x.text.unsure ? ' · под вопросом: ' + x.text.unsure : '') + '</p><div class="sr-tg moves">' + movesHTML(root, null, null, function (s) { return s; }, marks) + '</div>';
      }).join('') + '</details>';
    $('details', box).addEventListener('toggle', function (e) { V.looseOpen = e.target.open; });
  }
  function onLoose(e) {
    if (e.target.closest('a.mv')) { e.preventDefault(); return; }
    if (!e.target.closest('[data-loose]') || V.textBusy) return;
    var res = o.addToBook([], { loose: V.loose, addLoose: true });
    if (res) toast('Партии без диаграмм в книге «' + res.name + '»: добавлено ' + res.added + (res.updated ? ', обновлено ' + res.updated : '') + '.');
    renderLoose();
  }

  // ---------- diagrams of one game
  // positions are numbered in the game (1, 2, 3 — as on the board later) with their book page
  function renderGame(r) {
    var box = $('#sr-game', body); if (!box) return;
    var gs = scanGroups(R), g = r ? groupOf(gs, r.id) : null, html = '';
    if (g && g.text) html = textGameHTML(g, r);
    else if (g) {
      html = playersHTML(g);
      var k = g.members.indexOf(r), n = g.members.length, where = countLabel(n, 'позиция', 'позиции', 'позиций') + ', ' + pagesLabel(g.members);
      html += (g.merged
        ? '<p class="sr-g-t"><b>Одна партия:</b> ' + where + '. Эта диаграмма — позиция ' + (k + 1) + ' из ' + n + '.</p>' + byAppHTML(g)
        : '<p class="sr-g-t"><b>Похоже, это одна партия:</b> ' + where + '. Объединить?</p>' +
          '<p class="hint-note">В книге будет одна запись «Партия» с этими позициями по порядку. Отдельные записи этих диаграмм, которые там уже есть, останутся.</p>') +
        '<div class="sr-strip">' + g.members.map(function (x, i) {
          return '<button type="button" class="sr-key' + (x === r ? ' on' : '') + '" data-goto="' + esc(x.id) + '" title="Открыть эту диаграмму">' +
            '<span class="sr-mini">' + boardSVG(cellsOf(x), {}) + '</span><span class="hint-note">' + (i + 1) + ' · стр. ' + (x.page + 1) + '</span></button>';
        }).join('<span class="sr-arr" aria-hidden="true">→</span>') + '</div>' +
        '<div class="seg wrap">' + (g.merged ? '' : '<button class="btn primary" data-g="merge">Объединить</button>') +
        (g.byApp ? ACCEPT : '') + '<button class="btn" data-g="split">' + (g.merged ? 'Разъединить' : 'Не объединять') + '</button>' +
        (k > 0 ? '<button class="btn" data-g="cut">Отделить отсюда</button>' : '') + '</div>' +
        '<div class="sr-links" id="sr-links">' + linksHTML(g) + '</div>';
    } else if (r && chainable(r)) {
      var prev = previousOf(R, r);
      if (V.textBusy && typeof r.tg === 'string') html = '<p class="hint-note">' + textProgress() + '</p>';
      else if (r.tg && r.game === 'no') html = '<p class="hint-note">Вы не стали объединять партию с этой диаграммой.</p><div class="seg wrap"><button class="btn" data-g="again">Предложить снова</button></div>';
      else
      if (prev) html = '<p class="hint-note">' + (r.join === 'no' ? 'Вы отделили эту диаграмму от предыдущей.' : 'Отдельная позиция.') +
        ' Если это продолжение партии с диаграммы на стр. ' + (prev.page + 1) + ', присоедините её.</p>' +
        '<div class="seg wrap"><button class="btn" data-g="join">Присоединить к предыдущей</button></div>';
    }
    html = readingHTML(r) + html;
    box.hidden = !html; box.innerHTML = html;
    if (g && !g.text) readMovesSoon(g);
  }

  function byAppHTML(g) {
    if (g.byApp && !allMet(g)) return '<p class="hint-note">Собрана сама по заголовку партии в книге, но ходы сошлись не со всеми диаграммами. Она уже в книге с пометкой «собрана сама»: проверьте ходы с «?».</p>';
    return g.byApp ? '<p class="hint-note">Собрана сама: все диаграммы сошлись с ходами. Она уже в книге с пометкой «собрана сама», пока вы её не подтвердите.</p>' : '';
  }
  // the players, place and year from the game's header in the book (they go into the saved game)
  function playersHTML(g) {
    var tags = tagsOf(g.members), who = tagsLabel(tags) || gameName(tags);
    return who ? '<p class="sr-g-pl"><b>' + esc(who) + '</b></p>' : '';
  }

  // ---------- a game read from the text (main line, variations, diagrams as checkpoints)
  function textProgress() {
    var p = V.textProgress, c = V.compare;
    if (c) return 'Сравниваю с разборкой по связям диаграмм' + (c[1] > 1 ? ' (партия ' + Math.min(c[0] + 1, c[1]) + ' из ' + c[1] + ')' : '') + '…';
    return 'Читаю партии из текста книги' + (p && p[1] > 1 ? ' (часть ' + (p[0] + 1) + ' из ' + p[1] + ')' : '') + '…';
  }
  function textGameHTML(g, r) {
    var t = g.text, m = g.members, k = m.indexOf(r), n = m.length;
    var reached = reachedByText(g), met = allMet(g);
    var where = countLabel(n, 'диаграмма', 'диаграммы', 'диаграмм') + ', ' + pagesLabel(m);
    var head = playersHTML(g) + (g.merged
      ? '<p class="sr-g-t"><b>Одна партия:</b> ' + where + '. Эта диаграмма — позиция ' + (k + 1) + ' из ' + n + '.</p>' + byAppHTML(g)
      : '<p class="sr-g-t"><b>Партия из текста книги:</b> ' + where + '. Объединить?</p>' +
        '<p class="hint-note">В книге будет одна запись «Партия» со всеми ходами и вариантами, диаграммы отмечены «◆».</p>');
    var sum = '<p>' + (t.start === 'start' ? 'С первого хода' : 'С диаграммы на стр. ' + (m[0].page + 1)) + ': ходов ' + t.main +
      (t.vars ? ', в вариантах ещё ' + t.vars : '') + '. Диаграмм в ходах: <span class="' + (met ? 'ok' : 'bad') + '">' + reached + ' из ' + n + '</span>.' +
      (t.unsure ? ' Под вопросом: ' + t.unsure + ' (отмечены «?»).' : '') + (t.timedOut ? ' Текст длинный — дочитано не всё.' : '') + '</p>';
    var strip = '<div class="sr-strip">' + m.map(function (x, i) {
      var miss = t.missing.indexOf(x.id) >= 0;
      return '<button type="button" class="sr-key' + (x === r ? ' on' : '') + (miss ? ' miss' : '') + '" data-goto="' + esc(x.id) + '" title="' + (miss ? 'Не найдена в ходах. ' : '') + 'Открыть эту диаграмму">' +
        '<span class="sr-mini">' + boardSVG(cellsOf(x), {}) + '</span><span class="hint-note">' + (i + 1) + ' · стр. ' + (x.page + 1) + (miss ? ' · ?' : '') + '</span></button>';
    }).join('<span class="sr-arr" aria-hidden="true">→</span>') + '</div>';
    var acts = '<div class="seg wrap">' + (g.merged ? '' : '<button class="btn primary" data-g="merge">Объединить</button>') +
      (g.byApp ? ACCEPT : '') + '<button class="btn" data-g="split">' + (g.merged ? 'Разъединить' : 'Не объединять') + '</button>' +
      (k > 0 ? '<button class="btn" data-g="cut">Отделить отсюда</button>' : '') + '</div>';
    var miss = t.missing.map(function (id) {
      var x = m.find(function (y) { return y.id === id; }); if (!x) return '';
      return '<p class="sr-miss">Диаграмма ' + (m.indexOf(x) + 1) + ' (стр. ' + (x.page + 1) + ') не найдена в ходах — ходы перед ней под вопросом. Если с неё начинается другая партия: ' +
        '<button class="btn" data-cutid="' + esc(id) + '">Отделить отсюда</button></p>';
    }).join('');
    return head + sum + strip + acts + miss + (met ? '' : relinkHint(g)) + '<div class="sr-links" id="sr-links">' + textLinesHTML(g) + '</div>';
  }
  // the lines of the game with the diagrams (◆) and the moves to check («?»); moves in Latin letters
  function textLinesHTML(g) {
    var t = g.text, m = g.members, out = '';
    t.lines.forEach(function (ln, li) {
      var root = Core.parseMovetext(ln.fen, ln.text).root, marks = {};
      m.forEach(function (x, i) {
        var at = t.keys[x.id]; if (!at || at.line !== li) return;
        var node = at.path.length ? pathNode(root, at.path) : root;
        if (node) marks[node.id] = { k: i, label: (i + 1) + ' · стр. ' + (x.page + 1), title: 'Диаграмма ' + (i + 1) + ', стр. ' + (x.page + 1) };
      });
      t.doubt.forEach(function (d) { if (d.line !== li) return; var node = pathNode(root, d.path); if (node && !marks[node.id]) marks[node.id] = { doubt: true }; });
      var from = ln.rid ? m.find(function (x) { return x.id === ln.rid; }) : null;
      out += (li > 0 ? '<p class="hint-note">Дальше ходы не сошлись: чтение продолжено с диаграммы' + (from ? ' на стр. ' + (from.page + 1) : '') + '.</p>' : '') +
        '<div class="sr-tg moves">' + movesHTML(root, null, null, function (s) { return s; }, marks) + '</div>';
    });
    return out + textFixHTML(g);
  }
  // the first doubtful move of the main line: the coach picks it, the game is read on from there
  function textFixHTML(g) {
    var t = g.text, fixed = o.state.tfix && o.state.tfix[t.id];
    var reset = fixed ? ' <button class="btn" data-tfixclear="1">Сбросить мои исправления</button>' : '';
    var root = Core.parseMovetext(t.lines[0].fen, t.lines[0].text).root, main = Core.mainLine(root), doubt = {};
    t.doubt.forEach(function (d) { if (d.line === 0) doubt[d.path.join(' ')] = true; });
    var at = -1, path = [];
    for (var i = 0; i < main.length; i++) { path.push(main[i].san); if (doubt[path.join(' ')]) { at = i; break; } }
    // nothing doubtful, but the reading restarted at a later diagram: the move after the main line's end
    var broke = at < 0 && t.lines.length > 1;
    if (at < 0 && !broke) return reset ? '<p>' + reset + '</p>' : '';
    if (broke) at = main.length;
    var before = at ? main[at - 1].fen : root.fen, node = main[at] || null;
    var white = before.split(' ')[1] === 'w', num = +before.split(' ')[5] || 1;
    var name = 'ход ' + num + (white ? ' белых' : ' чёрных');
    var opts = movesToPick(before, node ? node.san : '').slice(0, 60);
    return '<div class="sr-lfix"><span>' + (broke ? 'Главная линия прервалась: ' + name + ' не прочитан. Выберите его — партия будет дочитана.' : 'Первый ход под вопросом в главной линии — ' + name + '.') +
      '</span> <label>Ход: <select data-tpick="' + at + '">' + (node ? '' : '<option value="">—</option>') +
      opts.map(function (san) { return '<option' + (node && san === node.san ? ' selected' : '') + '>' + esc(san) + '</option>'; }).join('') + '</select></label>' +
      '<button class="btn primary" data-tfix="' + at + '">Принять ход</button>' + reset + '</div>';
  }
  function onTextLinks(e, g) {
    var a = e.target.closest('a.mv'); if (a) { e.preventDefault(); return; }
    var kp = e.target.closest('.kp'); if (kp) { var x = g.members[+kp.getAttribute('data-key')]; if (x) showResult(x.id); return; }
    var b = e.target.closest('button'); if (!b || V.textBusy) return;
    if (b.getAttribute('data-tfix')) {
      var at = +b.getAttribute('data-tfix'), sel = $('select[data-tpick="' + at + '"]', body); if (!sel || !sel.value) return;
      var main = Core.mainLine(Core.parseMovetext(g.text.lines[0].fen, g.text.lines[0].text).root);
      var sans = main.slice(0, at).map(function (x) { return x.san; }).concat([sel.value]);
      if (!fixTextMove(o.state, g.text, at, sans)) { toast('Этот ход нельзя исправить здесь.', 'warn'); return; }
    } else if (b.getAttribute('data-tfixclear')) clearTextFix(o.state, g.text.id);
    else return;
    saveSoon(); readBookSoon();
  }
  // ---------- the better of the two readings per game (scan/best-of.js)
  // «Сверить связи диаграмм»: the pages of those games not yet read the older way (OCR again;
  // a page from the PDF text layer needs no OCR)
  async function relinkPages() {
    if (!o.linksScan || !o.linksText || !V.units) return [];
    var want = {};
    reading.linksTodo(V.units).forEach(function (u) { u.groups.forEach(function (m) { for (var p = Math.max(0, m[0].page - 2); p <= m[m.length - 1].page; p++) want[p] = true; }); });
    var out = [];
    for (var p in want) {
      var pg = +p;
      if ((await o.pageText(pg)) == null || (await o.linksText(pg)) != null) continue;
      if (o.pageLayer && await o.pageLayer(pg)) continue;
      out.push(pg);
    }
    return out.sort(function (a, b) { return a - b; });
  }
  async function showRelink() {
    var b = $('#sr-relink', body); if (!b) return;
    var pages = V.textBusy ? [] : await relinkPages();
    V.relinkSet = pages;
    b.hidden = !pages.length; b.disabled = false;
    b.textContent = 'Сверить связи диаграмм (' + countLabel(pages.length, 'страница', 'страницы', 'страниц') + ')';
  }
  function relink() {
    if (V.textBusy || !V.games) return;
    var b = $('#sr-relink', body);
    V.textBusy = true; body.setAttribute('data-reading', '1'); b.disabled = true;
    (async function () {
      try {
        var pages = await relinkPages();
        await o.linksScan(pages, function (i, n) { b.textContent = 'Сверяю связи диаграмм: страница ' + (i + 1) + ' из ' + n + '…'; });
        // the links of those games are read again on the new page texts; per game the better of
        // the two readings of the links stays
        var before = scanGroups(R);
        var saved = linksSnapshot(reading.linksTodo(V.units).reduce(function (a, u) { return a.concat(u.groups); }, []));
        saved.forEach(function (s) { s.m.forEach(function (r) { delete r.seg; delete r.lead; }); });
        b.textContent = 'Сравниваю разборки…';
        await reading.compareReadings(V.games, V.hi, true);
        if (keepBetterLinks(saved)) { decide(V.units, o.state.rpick || {}); applyPicks(R, V.units); }
        carryMerged(before, R); autoMerge(R);
        // the moves of a game in the book may have changed
        var res = syncBook(savedGames(saved.reduce(function (a, s) { return a.concat(s.m); }, [])), true);
        saveSoon();
        toast('Связи диаграмм сверены.' + (res ? ' Книга «' + res.name + '» обновлена.' : ''));
      } catch (e) { toast('Не получилось сверить связи диаграмм: ' + (e && e.message || e), 'warn'); }
      V.textBusy = false;
      if (V.textAgain) { readBookSoon(); return; } // the coach changed something meanwhile
      await showRelink();
      body.removeAttribute('data-reading');
      var r = cur(); if (r) renderItem();
    })();
  }
  // a game whose diagrams did not all meet its moves: «Сверить связи диаграмм» right there, when
  // it can help this game (its pages are among those the button reads)
  function relinkHint(g) {
    var pages = V.relinkSet || [], m = g.members, lo = m[0].page - 2, hi = m[m.length - 1].page;
    if (V.textBusy || !pages.some(function (p) { return p >= lo && p <= hi; })) return '';
    return '<p class="sr-relink-hint hint-note">Не все диаграммы этой партии сошлись с ходами. Можно сверить связи диаграмм: страницы партии распознаются ещё раз по-старому (это долго), и останется лучшая разборка. ' +
      '<button class="btn" data-relink="1">Сверить связи диаграмм</button></p>';
  }
  // which reading this diagram's game has, and the other one
  function readingHTML(r) {
    var u = r && V.units ? unitOf(V.units, r.id) : null;
    if (!u || !hasOther(u)) return '';
    var t = u.text, l = u.links;
    var tx = 'из текста книги (диаграмм сверено с ходами: ' + t.linked + ', ходов: ' + t.moves + (t.unsure ? ', под вопросом: ' + t.unsure : '') + ')';
    var lx = l ? 'по связям диаграмм (диаграмм сверено с ходами: ' + l.linked + ', ходов: ' + l.moves + (l.unsure ? ', под вопросом: ' + l.unsure : '') + ')' : 'по связям диаграмм (ещё не прочитана)';
    var now = u.pick === 'text' ? tx : lx, other = u.pick === 'text' ? lx : tx;
    return '<p class="sr-rd"><b>Разборка ' + now + '.</b> ' + (u.coach ? 'Это ваш выбор.' : 'Выбрана сама: она лучше сверяется с диаграммами.') +
      ' Другая разборка — ' + other + '. <button class="btn" data-g="other">Другая разборка</button></p>';
  }
  // the diagrams of the merged games with these diagrams (their records in the book)
  function savedGames(list) {
    return scanGroups(R).reduce(function (a, g) {
      return g.merged && g.members.some(function (x) { return list.indexOf(x) >= 0; }) ? a.concat(g.members) : a;
    }, []);
  }
  function switchReading(r) {
    var u = V.units ? unitOf(V.units, r.id) : null; if (!u) return;
    var before = scanGroups(R), mine = R.filter(function (x) { return u.ids.indexOf(x.id) >= 0; });
    o.state.rpick = o.state.rpick || {};
    var want = pickOther(u, o.state.rpick);
    decide(V.units, o.state.rpick); applyPicks(R, V.units);
    carryMerged(before, R); autoMerge(R);
    var was = before.some(function (g) { return g.merged && g.members.indexOf(r) >= 0; }), now = groupOf(scanGroups(R), r.id);
    var res = syncBook(savedGames(mine), true);
    saveSoon(); renderGame(r); renderCounts();
    toast('Разборка ' + (want === 'text' ? 'из текста книги.' : 'по связям диаграмм.') + (was && !(now && now.merged) ? ' Проверьте партию и объедините её снова.' : '') + (res ? ' Книга «' + res.name + '» обновлена.' : ''));
  }

  // ---------- moves between the diagrams of a game
  /** Are all readings of the group current? */
  function movesCurrent(g) {
    var m = g.members;
    if (!current(null, m[0], m[0].lead)) return false;
    for (var i = 1; i < m.length; i++) if (!m[i].seg || m[i].seg.stale || m[i].seg.sig.indexOf(linkSig(m[i - 1], m[i])) !== 0) return false;
    return true;
  }
  function linksHTML(g) {
    var m = g.members;
    if (V.noText && V.noText[g.id]) return '<p class="hint-note">Текст страниц этой партии не прочитан, поэтому ходов между позициями нет. Закройте проверку и нажмите «Дочитать текст» в окне «Распознать скан».</p>';
    if (!movesCurrent(g)) return '<p class="hint-note">Читаю ходы между позициями…</p>';
    var ok = 0, out = '';
    for (var i = 1; i < m.length; i++) {
      var s = m[i].seg;
      if (s.ok) ok++;
      out += '<div class="sr-link" data-link="' + i + '">' + linkHTML(i, s) + '</div>';
    }
    var lead = m[0].lead && m[0].lead.ok ? ' С начала партии до позиции 1 прочитано ходов: ' + m[0].lead.moves.length + '.' : '';
    return '<p><b>Ходы между позициями:</b> сходится с диаграммами ' + ok + ' из ' + (m.length - 1) + '.' + lead + '</p>' + (ok < m.length - 1 ? relinkHint(g) : '') + out;
  }
  // «24. Фd2» for move i of a link
  function moveName(s, i) {
    var white = String(s.start || '').split(' ')[1] !== 'b', w = (i % 2 === 0) === white;
    if (!s.num) return (i + 1) + '-й ход после позиции';
    return 'ход ' + (s.num + Math.floor((i + (white ? 0 : 1)) / 2)) + (w ? ' белых' : ' чёрных');
  }
  function linkHTML(i, s) {
    var head = 'Позиция ' + i + ' → ' + (i + 1) + ': ';
    var fixed = s.fix ? ' <button class="btn" data-fixclear="' + i + '">Сбросить мои исправления</button>' : '';
    if (s.ok && s.fail < 0) {
      var rules = s.moves.filter(function (x) { return x.how === 'sub' || x.how === 'ins'; }).length;
      return '<p><span class="ok">сходится</span>, ходов: ' + s.moves.length + (rules ? ' (по правилам восстановлено: ' + rules + ')' : '') + '.' + fixed + '</p>' + movesLine(s, -1);
    }
    var at = s.fail, tok = s.failTok ? ' В тексте: «' + esc(s.failTok) + '».' : '';
    var made = s.moves[at] && (s.moves[at].how === 'sub' || s.moves[at].how === 'ins');
    var why = s.ok && made ? '<span class="ok">сходится</span>, но ' + moveName(s, at) + ' в тексте не прочитан — его подобрали правила. Проверьте его.'
      : s.ok ? '<span class="ok">сходится</span>, но так можно прочитать по-разному. Проверьте ' + moveName(s, at) + '.'
      : '<span class="bad">не сходится</span> с диаграммой ' + (i + 1) + '. ' + (s.moves.length || at > 0 ? 'Проверьте ' + moveName(s, at) + '.' : 'Ходы не найдены.');
    var opts = movesToPick(fenAt(s, at), s.failTok).slice(0, 60), guess = s.moves[at] ? s.moves[at].san : '';
    return '<p>' + head + why + tok + '</p>' + movesLine(s, at) +
      '<div class="sr-lfix"><label>Ход: <select data-pick="' + i + '">' + opts.map(function (san) { return '<option' + (san === guess ? ' selected' : '') + '>' + esc(san) + '</option>'; }).join('') + '</select></label>' +
      '<button class="btn primary" data-fix="' + i + '" data-at="' + at + '">Принять ход</button>' + fixed + '</div>';
  }
  function fenAt(s, i) {
    var c = new Chess(s.start || '');
    for (var j = 0; j < i && j < s.moves.length; j++) if (!c.move(s.moves[j].san, { sloppy: true })) break;
    return c.fen();
  }
  // the moves read, the move to check outlined; moves the rules restored are highlighted
  function movesLine(s, at) {
    if (!s.moves.length) return '';
    var fen = String(s.start || '');
    if (s.num) { var p = fen.split(' '); p[5] = String(s.num); fen = p.join(' '); }
    var k = 0, upto = at >= 0 ? Math.min(s.moves.length, at + 1) : s.moves.length;
    return '<p class="sr-lm">' + toMovetext(fen, s.moves.slice(0, upto)).split(' ').map(function (t) {
      if (/^\d+\.+$/.test(t)) return esc(t);
      var i = k++, mv = s.moves[i];
      if (i === at) return '<span class="fail">' + esc(t) + '</span>';
      if (mv && (mv.how === 'sub' || mv.how === 'ins')) return '<mark title="Восстановлен по правилам: в тексте не прочитан">' + esc(t) + '</mark>';
      if (mv && mv.how === 'coach') return '<b title="Ваш выбор">' + esc(t) + '</b>';
      return esc(t);
    }).join(' ') + (at >= 0 && at < s.moves.length - 1 ? ' …' : '') + '</p>';
  }
  // the page texts of a game: its pages and two before (the opening); older scans keep only the
  // text of each diagram's page, without the diagram places
  async function pagesOf(g) {
    var m = g.members, lo = Math.max(0, m[0].page - 2), hi = m[m.length - 1].page, out = [];
    for (var p = lo; p <= hi; p++) {
      var t = o.linksText ? await o.linksText(p) : null;
      if (t == null && o.pageText) t = await o.pageText(p);
      if (t == null) { var x = m.filter(function (r) { return r.page === p; })[0]; if (x) { var im = await o.getImages(x.id); t = im && im.text || null; } }
      if (t != null) out.push({ page: p, text: t });
    }
    return out;
  }
  function readMovesSoon(g) {
    if (V.reading || movesCurrent(g)) return;
    V.reading = g.id;
    (async function () {
      try {
        var pages = await pagesOf(g);
        // per game: one game without text does not hide the moves of the others
        V.noText = V.noText || {};
        V.noText[g.id] = !pages.some(function (p) { return p.text; });
        if (!V.noText[g.id]) {
          // in a worker (or one link at a time here): the screen stays responsive
          await readLinks(g.members, pages);
          autoMerge(R);
          syncBook(savedGames(g.members), true);
          saveSoon();
        }
      } catch (e) { toast('Не получилось прочитать ходы: ' + (e && e.message || e), 'warn'); }
      V.reading = null;
      var r = cur(), box = $('#sr-links', body), now = r && groupOf(scanGroups(R), r.id);
      if (box && now && now.id === g.id && now.merged === g.merged) box.innerHTML = linksHTML(now);
      else if (now) renderGame(r);
    })();
  }
  function onLinks(e) {
    var b = e.target.closest('button'); if (!b || V.reading) return;
    var r = cur(), g = r && groupOf(scanGroups(R), r.id); if (!g) return;
    var fi = b.getAttribute('data-fix'), fc = b.getAttribute('data-fixclear');
    if (fi) {
      var sel = $('select[data-pick="' + fi + '"]', body);
      if (!sel || !sel.value) return;
      fixMove(g.members[+fi], +b.getAttribute('data-at'), sel.value);
    } else if (fc) clearFix(g.members[+fc]);
    else return;
    $('#sr-links', body).innerHTML = linksHTML(g);
    readMovesSoon(g);
  }
  function onGame(e) {
    if (e.target.closest('[data-relink]')) { relink(); return; }
    var r0 = cur(), g0 = r0 && groupOf(scanGroups(R), r0.id);
    if (e.target.closest('#sr-links')) { if (g0 && g0.text) onTextLinks(e, g0); else onLinks(e); return; }
    var b = e.target.closest('button'); if (!b || V.busy) return;
    var id = b.getAttribute('data-goto');
    if (id) { showResult(id); return; }
    var cutId = b.getAttribute('data-cutid');
    if (cutId) {
      var x = R.find(function (y) { return y.id === cutId; }); if (!x) return;
      splitAt(x); syncBook([]); saveSoon(); toast('С диаграммы на стр. ' + (x.page + 1) + ' начинается новая партия. Перечитываю текст…'); readBookSoon(); renderGame(r0); return;
    }
    var r = cur(), act = b.getAttribute('data-g'); if (!r || !act) return;
    var g = groupOf(scanGroups(R), r.id), msg;
    if (act === 'again') { unrefuse(R, r); autoMerge(R); syncBook([]); saveSoon(); renderGame(r); return; }
    if (act === 'other') { switchReading(r); return; }
    var split = act === 'split' && g ? g.members : null, extra = split || [];
    if (act === 'merge' && g) { mergeGroup(g); extra = g.members; msg = 'Объединено в одну партию.'; }
    else if (act === 'accept' && g) { acceptGroup(g); g.members.forEach(keepReference); extra = g.members; msg = 'Партия подтверждена.'; }
    else if (act === 'split' && g) { splitGroup(g); msg = 'Диаграммы останутся отдельными записями.'; }
    else if (act === 'cut') { splitAt(r); msg = 'Отсюда начинается новая запись.'; }
    else if (act === 'join') { if (!joinPrevious(r, previousOf(R, r))) return; msg = 'Присоединено к предыдущей диаграмме.'; }
    else return;
    if (act === 'cut' || act === 'join') readBookSoon();
    var res = syncBook(extra, false, split);
    if (res) msg += ' Книга «' + res.name + '» обновлена.';
    toast(msg);
    saveSoon(); renderGame(r); renderCounts();
  }
  // the diagram with this id on the screen (the filter shows all when it is not in the list)
  function showResult(id) {
    var ri = R.findIndex(function (x) { return x.id === id; }); if (ri < 0) return;
    var k = V.list.indexOf(ri);
    if (k < 0) { V.filter = 'all'; $('#sr-filter', body).value = 'all'; refilter(); k = V.list.indexOf(ri); }
    V.pos = Math.max(0, k); renderItem();
  }
  // moves found in the page text; uncertain ones (read approximately) are highlighted
  function renderMoves(r) {
    var el = $('#sr-moves', body), list = r.movesList || [];
    $('#sr-nomoves', body).hidden = !list.length;
    if (!list.length) { el.textContent = V.text === '' ? 'Текст страницы не прочитан.' : r.noMoves ? 'Ходы убраны.' : 'Не найдены.'; return; }
    var k = 0;
    el.innerHTML = toMovetext(r.fen, list).split(' ').map(function (t) {
      if (/^\d+\.+$/.test(t)) return esc(t);
      var m = list[k++];
      return m && !m.sure ? '<mark title="Прочитан неточно, сверьте с книгой">' + esc(t) + '</mark>' : esc(t);
    }).join(' ');
  }
  function drawBoard(r) {
    var low = {}; (r.low || []).forEach(function (sq) { low[sq] = 1; });
    $('#sr-board', body).innerHTML = boardSVG(V.cells, { low: low });
  }
  function renderStatus(r) {
    var st = $('#sr-status', body);
    var lowN = (r.low || []).length;
    if (!r.valid) { st.className = 'status bad'; st.textContent = 'Так не бывает: ' + (r.problems || []).join(', ') + '. Поправьте фигуры.'; }
    else { st.className = 'status ' + (lowN ? 'warn' : 'good'); st.textContent = lowN ? 'Позиция возможна. Оранжевые клетки распознаны неуверенно, сверьте их с книгой.' : 'Позиция возможна. Сверьте с книгой.'; }
    if (r.valid && r.drawing && r.status !== 'confirmed') { st.className = 'status warn'; st.textContent += ' Возможно, это рисунок, а не диаграмма: тогда нажмите «Пропустить».'; }
    $('#sr-ok', body).disabled = !r.valid;
  }

  function onBoard(e) {
    var r = cur(); if (!r || V.busy) return;
    var sq = sqFromEvent($('svg', $('#sr-board', body)), e, false); if (!sq) return;
    if (V.tool === 'cycle') {
      var n = nextChoice(r, sq, V.cells[sq]);
      if (n === undefined) { toast('Здесь фигура не распознана. Выберите фигуру на палитре и щёлкните по клетке.'); return; }
      if (n) V.cells[sq] = n; else delete V.cells[sq];
    } else if (V.tool === 'x' || V.cells[sq] === V.tool) delete V.cells[sq];
    else V.cells[sq] = V.tool;
    edit();
  }
  function edit() {
    var r = cur(); if (!r) return;
    var side = ($$('input[name=sr-turn]', body).filter(function (x) { return x.checked; })[0] || { value: 'w' }).value;
    editResult(r, V.cells, side, $('#sr-task', body).checked);
    R.forEach(function (x) { delete x.auto; }); // set again when the text is read with this position
    r.status = 'new'; // an edited diagram is confirmed again (that updates it in the book)
    // the moves depend on the position: look for them in the page text again
    if (V.text && !r.noMoves) { if (r.valid) Object.assign(r, movesFor(r.fen, V.text, true)); else { r.moves = ''; r.movesList = []; } }
    drawBoard(r); renderStatus(r); renderMoves(r); renderCounts(); saveSoon();
    readBookSoon();
  }
  function go(d) { if (!V.list.length) return; V.pos = (V.pos + d + V.list.length) % V.list.length; renderItem(); }
  // after confirm/skip: the next diagram. If the item left the filter, the next one is already at this place.
  function advance(id) {
    var ri = R.findIndex(function (x) { return x.id === id; }), at = V.pos;
    refilter();
    var k = V.list.indexOf(ri);
    V.pos = k >= 0 ? Math.min(k + 1, V.list.length - 1) : Math.min(at, Math.max(0, V.list.length - 1));
    renderItem();
  }
  async function confirmCur() {
    var r = cur(); if (!r || V.busy) return;
    if (!confirmResult(r, true)) { renderStatus(r); return; }
    settleMerged(R, [r]); // the game was on the screen too
    var res = syncBook([r]);
    keepReference(r);
    saveSoon();
    if (res) toast((res.added ? 'Добавлено в книгу «' : 'Обновлено в книге «') + res.name + '».');
    advance(r.id);
    await learnNow(false);
  }
  // a confirmed board is kept as a recognition reference on this device (recognition/refs.js)
  function keepReference(r) { if (o.reference) o.reference(r).catch(function () {}); }
  function skipCur() { var r = cur(); if (!r || V.busy) return; skipResult(r); autoMerge(R); syncBook([]); saveSoon(); advance(r.id); readBookSoon(); }

  // ---------- learning the pieces of this book
  async function learnNow(force) {
    var pend = toLearn(R);
    if (!pend.length || (!force && pend.length < LEARN_EVERY)) { renderCounts(); return; }
    V.busy = true;
    var info = $('#sr-learn', body), added = 0, changed = 0;
    try {
      info.textContent = 'Запоминаю фигуры этой книги…';
      for (var i = 0; i < pend.length; i++) {
        var im = await o.getImages(pend[i].id);
        if (im && im.board) added += await o.learn(im.board, cellsOf(pend[i]));
        pend[i].learned = true;
      }
      var again = R.filter(function (r) { return (r.status || 'new') === 'new' && !r.edited; });
      for (var k = 0; k < again.length; k++) {
        if (k % 4 === 0) { info.textContent = 'Распознаю заново непроверенные: ' + k + ' из ' + again.length + '…'; await new Promise(function (res) { setTimeout(res, 0); }); }
        var im2 = await o.getImages(again[k].id);
        if (!im2 || !im2.board) continue;
        var upd = await o.again(again[k], im2.board);
        if (upd.fen !== again[k].fen) changed++;
        Object.assign(again[k], upd);
      }
      // the games were read with the positions as they were
      if (changed) R.forEach(function (x) { delete x.auto; });
      info.textContent = 'Фигуры книги запомнены (новых образцов: ' + added + '). Непроверенные распознаны заново, изменилось: ' + changed + '.';
      o.save(o.state);
    } catch (e) {
      info.textContent = 'Не получилось дообучиться: ' + (e && e.message || e);
    }
    V.busy = false;
    renderItem();
    if (changed) readBookSoon();
  }

  // ---------- confident boards as a grid
  function renderBulk() {
    if (V.busy) { toast('Подождите: приложение запоминает фигуры книги.'); return; }
    var list = R.filter(isConfident);
    body.innerHTML = '<p class="hint-note">Эти позиции распознаны уверенно и проходят проверку правил. Уверенные тоже иногда ошибаются (примерно 1 из 5), поэтому сверьте их с книгой. ' +
      'Снимите отметку с неверных (их можно поправить по одной).</p>' +
      '<div class="sr-grid" id="sr-grid">' + list.map(function (r) {
        return '<label class="sr-card" data-id="' + esc(r.id) + '"><input type="checkbox" checked>' +
          '<span class="sr-pair"><img alt="Диаграмма в книге"><span class="sr-mini">' + boardSVG(cellsOf(r), {}) + '</span></span>' +
          '<span class="hint-note">Стр. ' + (r.page + 1) + ', диаграмма ' + (r.index + 1) + ' · ход ' + (r.side === 'b' ? 'чёрных' : 'белых') + '</span></label>';
      }).join('') + '</div>' +
      '<div class="modal-act"><button class="btn" id="sr-back">Назад</button><button class="btn primary" id="sr-bulk-ok"></button></div>';
    var grid = $('#sr-grid', body), okBtn = $('#sr-bulk-ok', body);
    function upd() { var n = $$('input:checked', grid).length; okBtn.textContent = 'Подтвердить отмеченные: ' + n; okBtn.disabled = !n; }
    grid.addEventListener('change', upd); upd();
    $$('.sr-card', grid).forEach(function (card) {
      var id = card.getAttribute('data-id');
      o.getImages(id).then(function (im) { if (im) $('img', card).src = im.view; });
    });
    $('#sr-back', body).addEventListener('click', function () { renderShell(); refilter(); renderItem(); });
    okBtn.addEventListener('click', function () {
      var ids = $$('.sr-card', grid).filter(function (c) { return $('input', c).checked; }).map(function (c) { return c.getAttribute('data-id'); });
      var chosen = R.filter(function (r) { return ids.indexOf(r.id) >= 0 && confirmResult(r); });
      var res = (chosen.length && syncBook(chosen)) || { added: 0, updated: 0, name: '' };
      chosen.forEach(keepReference);
      o.save(o.state);
      toast('Подтверждено: ' + chosen.length + (res.name ? '. В книге «' + res.name + '» добавлено: ' + res.added + (res.updated ? ', обновлено: ' + res.updated : '') : '') + '.');
      renderShell(); refilter(); renderItem();
    });
  }

  function onKey(e) {
    if (!body.isConnected || $('#sr-grid', body) || /INPUT|SELECT|TEXTAREA/.test((e.target && e.target.tagName) || '')) return;
    if (e.key === 'ArrowRight') { go(1); e.preventDefault(); }
    else if (e.key === 'ArrowLeft') { go(-1); e.preventDefault(); }
    else if (e.key === 'Enter') { confirmCur(); e.preventDefault(); }
  }
  document.addEventListener('keydown', onKey);

  renderShell(); refilter();
  if (!V.list.length) { V.filter = 'all'; refilter(); $('#sr-filter', body).value = 'all'; }
  V.screen = true;
  reading.ui = {
    progress: function () { var c = cur(), box = $('#sr-game', body); if (box && c && typeof c.tg === 'string' && !groupOf(scanGroups(R), c.id)) renderGame(c); },
    loose: renderLoose,
    start: function () { body.setAttribute('data-reading', '1'); }, // the reading is going on (for tests and time measurements)
    end: async function (res) {
      if (res.error) toast('Не получилось прочитать партии из текста: ' + res.error, 'warn');
      else if (res.mended) toast('Ходы исправлены по тексту книги: ' + countLabel(res.mended, 'диаграмма', 'диаграммы', 'диаграмм') + '. Проверьте ходы с «?».');
      else if (res.games) toast('Партии сами добавлены в книгу «' + res.name + '»: ' + res.games + '.');
      renderLoose();
      await showRelink();
      body.removeAttribute('data-reading');
      var r = cur(); if (r && $('#sr-main', body)) renderGame(r);
    }
  };
  renderItem();
  readBookSoon();
  var sug = scanGroups(R).filter(function (g) { return !g.merged; }).length;
  if (R.length) toast(countLabel(R.length, 'диаграмма', 'диаграммы', 'диаграмм') + ' к проверке.' + (sug ? ' Похоже на партии из нескольких диаграмм: ' + sug + ' (фильтр «Партии»).' : ''));
  return m;
}
