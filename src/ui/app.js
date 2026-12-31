// Shakhmatnaya tetrad: UI (state, rendering, events, dialogs).
// Moved from the prototype's main IIFE; module-level code now, behaviour unchanged.
import { Chess as C } from '../core/chess.js';
import { Core } from '../core/index.js';
import { Engine, STOCKFISH_NAME } from '../engine/engine.js';
import { scoreText, whiteShare } from '../engine/uci.js';
import { Samples } from '../recognition/samples.js';
import { Refs } from '../recognition/refs.js';
import { Store } from '../storage/store.js';
import { fenToMap, kingSq } from '../board/position.js';
import { PIECE, boardSVG, sqFromEvent, svgPoint, ensurePieceSprite, pieceIcon } from '../board/svg.js';
import { currentDraw, toggleDraw, clearDraw as clearDrawOf, drawPayload as drawPayloadOf, applyDraw as applyDrawOf } from '../board/draw.js';
import { newStat, applyResult, bumpLog } from '../srs/srs.js';
import { createLive } from '../live/live.js';
import { sampleBook } from './sample-book.js';
import { $, $$, esc, uid, lsGet, lsSet } from './util.js';
import { S, fmt } from './state.js';
import { toast, openModal, copyText } from './dialogs.js';
import { createProgressDialog } from './progress-dialog.js';
import { createDataDialog } from './data-dialog.js';
import { createImportDialog } from './import-dialog.js';
import { createEditorDialog } from './editor-dialog.js';
import { createRecordDialog } from './record-dialog.js';
import { createScanDialog, SCAN_DPI } from './scan-dialog.js';
import { ocrClose } from '../scan/ocr.js';
import { processScanPage, readScanPageText, onScanResults, setScanResultsHandler, profileName, learnBoard, recognizeAgain, referenceFromScan, linksPageText } from '../scan/process.js';
import { openScanReview, createReading, readingProgress } from './scan-review.js';
import { saveJob, getImages, getPageText, getPageLayer, getLinksText, putLinksText } from '../scan/scan-store.js';
import { openScanSource } from '../scan/source.js';
import { scanBookName, updateScanBook, puzzleIdOf, firstFilter, isScanGame, forgetGame, recallGame, spotOf } from '../scan/to-items.js';
import { keyCount, keyPage, keyLabel, keyBarHTML, clampKey, lineOf, lineSource, storeLineText, keyAt, lineKeys, keyNode, opensAtStart } from './key-positions.js';
import { pathNode } from '../core/key-lines.js';
import { BOOK_NAME_MAX, cleanTitle, isAppBookName, legacyScanBookName, findScanBook } from '../books/book-name.js';
import { resultLabel } from './record.js';
import { movesLabel, plural, countLabel } from './plural.js';
import { booksHTML, itemsHTML, filterItems } from './library.js';
import { movesHTML } from './moves-view.js';
import { solutionLocked, isRemoteBook } from '../sync/model.js';
import { nav } from './shell.js';
import { dueQueue, tasksHTML, dueStripHTML } from './tasks.js';
import { studentLeadersHTML } from './leaders.js';
import { streak as srsStreak } from '../srs/srs.js';
import { RECORD_BOOK } from './record.js';
import { playLocked, onPlayLock } from '../play/lock.js';
import { createPlay } from '../play/play.js';
import { createBookPage } from './book-page.js';
import { savePageImages } from '../pdf-import/page-images.js';
import { itemBook } from './item-book.js';

  var activeEditor = null;
  // «Страница книги»: the saved picture of the page of the open diagram (ui/book-page.js)
  var BookPage = createBookPage({ getBook: function () { return itemBook(S); }, getItem: function () { return S.item; }, getSpot: function () { return keyPage(S.item, S.keyIdx || 0); }, save: function (b) { Store.put(JSON.parse(JSON.stringify(b))); } });

  // ================= загрузка партии =================
  function curItemRef() { return S.item; }
  // opts.solve: open a puzzle for solving even in the lesson («Следующая задача» while solving)
  function loadItem(book, item, silent, opts) {
    stopEngineRun();
    Live.itemLeaving();
    S.book = book; S.item = item; S.hint = null; S.sel = null; S.dots = []; S.msg = null;
    // a game of several book diagrams opens at the key position asked for: the line it is on
    // (core/key-lines.js), at the half-move where the diagram stands. Without one: a game known from
    // its first move at the start position, a fragment at its first diagram
    var atStart = !(opts && opts.key != null) && opensAtStart(item);
    S.keyIdx = clampKey(item, (opts && opts.key) || 0);
    S.keyLine = atStart ? -1 : lineOf(item, S.keyIdx);
    var src = lineSource(item, S.keyLine);
    var r = Core.parseMovetext(src.fen, src.text);
    S.root = r.root; S.cur = keyCount(item) && !atStart ? keyNode(S.root, item, S.keyIdx) : S.root;
    S.flipped = item.startFen.split(' ')[1] === 'b' && item.type === 'puzzle';
    if (r.err && !silent) toast('Ход «' + r.err.token + '» нельзя сыграть после «' + r.err.before + '». Откройте «Править текст», чтобы исправить.', 'warn');
    lsSet('st.last', { b: book.id, i: item.id });
    // a coach's set without "allow the solution": always opens for solving
    if (item.type === 'puzzle' && S.root.kids.length && (!Live.isOn() || solutionLocked(book, item) || (opts && opts.solve))) startSolve(); else { S.mode = 'analyse'; S.solve = null; }
    // a game being recorded (maybe at the board, during play): engine and its arrows are off until switched on
    if (item.recorded) S.engineOn = false;
    if (window.innerWidth < 900) S.pane = 'board';
    renderAll(); scheduleEngine();
    Live.itemLoaded();
  }
  function saveItem() {
    if (S.item) {
      // a game of book diagrams: the moves belong to the line on the board
      storeLineText(S.item, S.keyLine == null ? -1 : S.keyLine, Core.toMovetext(S.root), Core.mainLine(S.root).length);
      // recorded games are written at once (closing the tab right after a move must not lose it)
      var book = itemBook(S);
      if (S.item.id !== 'live' && book) { if (S.item.recorded) Store.put(JSON.parse(JSON.stringify(book))); else Store.save(book); }
      // a student's own recorded game goes to the coach (sync/sync.js, table student_games)
      if (S.item.shared && gamesHook) { try { gamesHook(S.item); } catch (e) { /* the cloud must not break saving */ } }
    }
  }
  function persist() { saveItem(); Live.treeChanged(); }
  // another key position of a game from book diagrams: on the same line it is a move of the game
  // (go there); on another line (the moves between did not connect) it opens like a record (the
  // lesson gets it too)
  function goKey(k) {
    if (!keyCount(S.item) || Live.editBlocked() || playLocked()) return;
    k = clampKey(S.item, k);
    if (lineOf(S.item, k) === S.keyLine) { var node = keyNode(S.root, S.item, k); S.keyIdx = k; if (node !== S.cur) go(node); else renderAll(); return; }
    loadItem(itemBook(S), S.item, true, { key: k });
  }
  // the key position shown follows the moves: the last diagram of the line reached by now
  function followKey() {
    if (!keyCount(S.item)) return;
    // a diagram standing exactly here (also one inside a variation)
    var marks = keyMarks(), own = marks && S.cur && marks[S.cur.id];
    if (own && !own.doubt) { S.keyIdx = own.k; return; }
    var d = 0, n = S.cur; while (n && n.parent) { d++; n = n.parent; }
    var k = keyAt(S.item, S.keyLine, d);
    if (k >= 0) S.keyIdx = k;
  }
  // marks of the key positions on the move list (node id -> mark)
  function keyMarks() {
    var n = keyCount(S.item), out = {};
    if (!n && !(S.item && S.item.doubt && S.item.doubt.length)) return null;
    if (n) lineKeys(S.item, S.keyLine).forEach(function (x) {
      var node = keyNode(S.root, S.item, x.k), key = S.item.keys[x.k];
      out[node.id] = { k: x.k, label: (x.k + 1) + ' · стр. ' + key.page, title: 'Позиция ' + (x.k + 1) + ' из ' + n + ' (диаграмма в книге, стр. ' + key.page + ')' };
    });
    // moves read from the book text that need checking (scan/book-text.js): «под вопросом»
    (S.item.doubt || []).forEach(function (d) {
      if (d.line !== (n ? S.keyLine : -1)) return;
      var node = pathNode(S.root, d.path);
      if (node && !out[node.id]) out[node.id] = { doubt: true };
    });
    return out;
  }

  // ================= игра: ходы =================
  function legalMoves(fen, from) {
    return new C(fen).moves({ square: from, verbose: true });
  }
  function userSide() { return S.cur.fen.split(' ')[1]; }
  function canMoveNow() {
    if (S.mode === 'solve' && S.solve && !S.solve.done) return !S.solve.busy;
    return true;
  }
  function pieceSideAt(map, sq) { return map[sq] ? map[sq][0] : null; }

  function attemptMove(from, to) {
    var moves = legalMoves(S.cur.fen, from).filter(function (m) { return m.to === to; });
    if (!moves.length) return false;
    if (moves[0].promotion) { choosePromotion(moves[0], function (pr) { doMove({ from: from, to: to, promotion: pr }); }); return true; }
    doMove({ from: from, to: to });
    return true;
  }
  function choosePromotion(m, cb) {
    var side = m.color, wrap = $('#boardwrap'), box = document.createElement('div');
    box.className = 'promo';
    box.innerHTML = '<div class="promo-in"><span>Превратить в</span>' + ['q', 'r', 'b', 'n'].map(function (p) {
      return '<button class="pbtn ' + side + '" data-p="' + p + '" aria-label="' + p + '">' + pieceIcon(side + p.toUpperCase()) + '</button>';
    }).join('') + '</div>';
    wrap.appendChild(box);
    box.addEventListener('click', function (e) {
      var b = e.target.closest('[data-p]'); if (!b) { if (e.target === box) { box.remove(); S.sel = null; S.dots = []; renderBoard(); } return; }
      box.remove(); cb(b.getAttribute('data-p'));
    });
  }
  function doMove(mv) {
    // online lesson: a student's move is a request; the coach's board decides. Also while solving:
    // the student's solving mode is the coach's (live.js), the coach's app checks the attempt.
    if (Live.interceptMove(mv)) { S.sel = null; S.dots = []; renderBoard(); return; }
    if (S.mode === 'solve' && S.solve && !S.solve.done) return countedSolveMove(mv, null);
    var res = Core.tryMove(S.cur, mv);
    if (!res) return;
    S.cur = res.node; S.sel = null; S.dots = []; S.hint = null;
    persist(); renderAll(); scheduleEngine();
  }

  // ---------- режим решения ----------
  function startSolve() {
    S.mode = 'solve';
    S.solve = { node: S.root, done: false, wrong: 0, hints: 0, busy: false, msg: '', t0: Date.now() };
    S.cur = S.root; S.hint = null;
  }
  // is this move right in the puzzle? null: not a legal move here
  function solveVerdict(mv) {
    var sol = S.solve.node.kids[0];
    var g = new C(S.cur.fen), m = g.move(mv);
    if (!m) return null;
    var ok = !!sol && sol.san === m.san;
    return { g: g, m: m, sol: sol, ok: ok, altMate: !ok && g.in_checkmate() };
  }
  // a solving move that the online lesson's counter sees (who: the student's nick, null: this board's own move)
  // returns the verdict (true: right, false: wrong), null for an illegal move
  function countedSolveMove(mv, who) {
    var v = solveVerdict(mv);
    if (!v) return null;
    var ok = v.ok || v.altMate;
    Live.solveAttempt(who, ok); // before solveMove: the last move finishes the puzzle
    solveMove(mv);
    return ok;
  }
  function solveMove(mv) {
    var v = solveVerdict(mv);
    if (!v) return;
    var g = v.g, m = v.m, sol = v.sol, ok = v.ok, altMate = v.altMate;
    if (ok || altMate) {
      S.hint = null; S.sel = null; S.dots = [];
      var node = ok ? sol : Core.addChild(S.cur, m.san, g.fen());
      S.cur = node; S.solve.node = node; S.solve.msg = altMate && !ok ? 'Тоже мат — задача решена другим путём.' : 'Верно.';
      if (!ok) Live.treeChanged(); // the other mate is a new move: the students' boards get it too
      var reply = node.kids[0];
      if (!reply) return finishSolve();
      S.solve.busy = true; renderAll(); Live.solveChanged();
      var sv = S.solve; // fix: ignore the delayed reply if another item / a new attempt was opened meanwhile
      setTimeout(function () {
        if (S.solve !== sv) return;
        S.cur = reply; S.solve.node = reply; S.solve.busy = false;
        if (!reply.kids[0]) finishSolve(); else { renderAll(); Live.solveChanged(); }
      }, 650);
      return;
    }
    S.solve.wrong++; S.solve.msg = 'Не тот ход. Попробуйте ещё раз.';
    S.sel = null; S.dots = [];
    shakeBoard();
    renderAll(); Live.solveChanged();
  }
  function shakeBoard() { var svg = $('#board svg'); if (svg) { svg.classList.remove('shake'); void svg.getBoundingClientRect(); svg.classList.add('shake'); } }
  // ---- online lesson: the coach's solving state goes to the students (live/session.js) ----
  function solvePayload() {
    if (S.mode !== 'solve' || !S.solve) return undefined;
    var h = S.hint ? (S.hint.to ? { from: S.hint.from, to: S.hint.to } : { from: S.hint.from }) : null;
    return { done: !!S.solve.done, wrong: S.solve.wrong || 0, hints: S.solve.hints || 0, msg: S.solve.msg || '', hint: h };
  }
  function solvingNow() { return S.mode === 'solve' && !!S.solve && !S.solve.done; }
  // a student's move while the coach is solving: an attempt on the coach's board
  // -> true / false: the verdict (sent to the lesson without a name); null: not taken now
  function lessonSolveMove(san, who) {
    if (!solvingNow() || S.solve.busy) return null;
    return countedSolveMove(san, who || 'Ученик');
  }
  // the student's board takes the coach's solving state (no local solving during the lesson)
  function applyLiveSolve(sv) {
    var prev = S.solve && S.solve.live ? S.solve : null;
    if (!sv) { if (S.mode === 'solve') { S.mode = 'analyse'; S.solve = null; } return; }
    S.mode = 'solve';
    // rec: a lesson's puzzle is never recorded in the student's progress (recordResult)
    S.solve = { live: true, node: S.cur, done: sv.done, wrong: sv.wrong, hints: sv.hints, busy: false, msg: sv.msg, rec: true, t0: 0 };
    S.hint = sv.hint;
    if (prev && !sv.done && sv.wrong > prev.wrong) setTimeout(shakeBoard, 0); // after the board is drawn again
  }
  // ---- прогресс и повторение: логика в srs/srs.js ----
  function recordResult(kind) {
    var it = S.item, book = itemBook(S);
    if (!it || it.id === 'live' || it.type !== 'puzzle' || !S.solve || S.solve.rec || !book) return;
    // the online lesson: solving together (the coach's board, students' moves, hints) is not anyone's
    // own attempt — the spaced repetition of the coach's books and of the students stays as it was
    if (Live.isOn()) return;
    S.solve.rec = true;
    var st = it.stat = it.stat || newStat(), now = Date.now();
    applyResult(st, kind, now);
    if (kind !== 'fail') it.solved = true;
    lsSet('st.log', bumpLog(lsGet('st.log', {}), now));
    Store.save(book);
    // the attempt itself goes to the coach's statistics (only for a coach's set; see sync/sync.js)
    var attempt = { kind: kind, wrong: S.solve.wrong, hints: S.solve.hints, seconds: S.solve.t0 ? Math.round((now - S.solve.t0) / 1000) : null, at: now };
    if (progressHook) { try { progressHook(book, it, attempt); } catch (e) {} }
  }
  function finishSolve() {
    S.solve.done = true; S.solve.busy = false;
    recordResult(S.solve.wrong === 0 && S.solve.hints === 0 ? 'clean' : 'help');
    S.solve.msg = 'Задача решена.';
    renderAll(); scheduleEngine(); Live.solveChanged();
  }
  function hintSolve() {
    if (!S.solve || S.solve.done || Live.controlsBlocked()) return;
    var sol = S.solve.node.kids[0]; if (!sol) return;
    var g = new C(S.solve.node.fen), m = g.move(sol.san);
    S.solve.hints++;
    S.hint = S.solve.hints === 1 ? { from: m.from } : { from: m.from, to: m.to };
    renderAll(); Live.solveChanged();
  }
  // the solution of a puzzle from the coach's set stays hidden until it is solved
  function lockedNow() { return solutionLocked(itemBook(S), S.item) && S.mode === 'solve' && !!S.solve && !S.solve.done; }
  function showSolution() {
    if (!S.solve || lockedNow() || Live.controlsBlocked()) return;
    if (!S.solve.done) { recordResult('fail'); S.solve.shown = true; } // shown: not «решено» on the lesson's counter
    S.solve.done = true; S.hint = null; S.solve.msg = 'Решение показано.';
    var path = []; var n = S.solve.node; while (n.kids[0]) { n = n.kids[0]; path.push(n); }
    var i = 0, sv = S.solve; // fix: stop the animation if another item / a new attempt was opened
    (function step() {
      if (S.solve !== sv) return;
      if (i >= path.length) { renderAll(); scheduleEngine(); Live.solveChanged(); return; }
      S.cur = path[i++]; S.solve.node = S.cur; renderAll(); Live.solveChanged(); setTimeout(step, 750);
    })();
  }
  function resetSolve() { if (S.item && !Live.controlsBlocked()) { stopEngineRun(); startSolve(); renderAll(); Live.solveChanged(); } }
  function toAnalysis() { if (lockedNow() || Live.controlsBlocked()) return; S.mode = 'analyse'; S.hint = null; renderAll(); scheduleEngine(); Live.solveChanged(); }
  // "Пропустить": the puzzle counts as not solved (the coach sees it in the progress); next puzzle
  function skipPuzzle() {
    if (!S.solve || S.solve.done || Live.controlsBlocked()) return;
    recordResult('fail');
    toast('Задача пропущена. Тренер увидит её как нерешённую.');
    var was = S.item;
    nextPuzzle();
    if (S.item === was) resetSolve();
  }

  // ================= навигация =================
  function go(node) {
    if (!node) return;
    if (Live.blocked()) { toast('Сейчас ходит только тренер.'); return; }
    S.cur = node; S.sel = null; S.dots = []; S.hint = null; renderAll(); scheduleEngine(); Live.curChanged();
  }
  function goPrev() { if (S.mode === 'solve' && !S.solve.done) return; if (S.cur.parent) go(S.cur.parent); }
  function goNext() { if (S.mode === 'solve' && !S.solve.done) return; if (S.cur.kids[0]) go(S.cur.kids[0]); }
  function goStart() { if (S.mode === 'solve' && !S.solve.done) return; go(S.root); }
  function goEnd() { if (S.mode === 'solve' && !S.solve.done) return; var n = S.cur; while (n.kids[0]) n = n.kids[0]; go(n); }
  function deleteFromHere() {
    if (!S.cur.parent || Live.editBlocked()) return;
    var p = S.cur.parent; Core.removeNode(S.cur); S.cur = p; persist(); renderAll(); scheduleEngine();
  }
  function promoteVariation() {
    if (!S.cur.parent || Live.editBlocked()) return;
    var n = S.cur; while (n.parent && n.parent.kids[0] === n) n = n.parent;
    if (n.parent) { Core.promoteNode(n); persist(); renderAll(); }
  }

  // ================= отрисовка: доска =================
  function renderBoard() {
    var host = $('#board'); if (!host) return;
    var fen = S.cur.fen, g = new C(fen), pieces = fenToMap(fen);
    var last = S.cur.parent && S.cur.san ? lastMoveOf(S.cur) : null;
    var arrows = [];
    var showEngine = S.engineOn && S.engineLines[1] && S.engineLines[1].pv && S.engineLines[1].pv[0];
    if (showEngine && (S.mode !== 'solve' || S.solve.done)) {
      var u = S.engineLines[1].pv[0]; arrows.push({ from: u.slice(0, 2), to: u.slice(2, 4), cls: 'eng' });
    }
    if (S.hint && S.hint.to) arrows.push({ from: S.hint.from, to: S.hint.to, cls: 'hint' });
    var marks = [];
    var dr = currentDraw(S);
    if (dr) {
      dr.arrows.forEach(function (a) { arrows.push({ from: a.from, to: a.to, cls: 'draw' }); });
      marks = dr.marks.slice();
    }
    if (S.dw && S.dw.to && S.dw.to !== S.dw.from) arrows.push({ from: S.dw.from, to: S.dw.to, cls: 'draw prev' });
    var check = g.in_check() ? kingSq(pieces, g.turn()) : null;
    host.innerHTML = boardSVG(pieces, {
      flipped: S.flipped, last: last, sel: S.sel, dots: S.dots, check: check,
      hint: S.hint && !S.hint.to ? S.hint.from : null, arrows: arrows, marks: marks, dragSq: S.drag && S.drag.moved ? S.drag.from : null
    });
    var st = '', turn = g.turn() === 'w' ? 'белых' : 'чёрных';
    if (g.in_checkmate()) st = 'Мат. ' + (g.turn() === 'w' ? 'Чёрные' : 'Белые') + ' выиграли.';
    else if (g.in_stalemate()) st = 'Пат. Ничья.';
    else if (g.in_draw()) st = 'Ничья.';
    else st = 'Ход ' + turn + (g.in_check() ? ' · шах' : '');
    $('#turnline').textContent = st;
    var eb2 = $('#evalbar'); if (eb2) { eb2.classList.toggle('flip', S.flipped); eb2.classList.toggle('off', !S.engineOn); } // no bar without the engine (it looked like a hint)
    host.classList.toggle('drawing', !!S.drawMode);
  }
  function lastMoveOf(node) {
    var g = new C(node.parent.fen), m = g.move(node.san);
    return m ? { from: m.from, to: m.to } : null;
  }

  // ================= отрисовка: ходы =================
  function renderMoves() {
    var host = $('#moves'); if (!host) return;
    S.nodes = {};
    var limit;
    if (S.mode === 'solve' && S.solve && !S.solve.done) {
      limit = {}; var n = S.cur; while (n) { limit[n.id] = 1; n = n.parent; }
    } else limit = Live.visibleIds(); // lesson, solution hidden: the coach sees what the students see
    function reg(n) { S.nodes[n.id] = n; n.kids.forEach(reg); } reg(S.root);
    host.innerHTML = movesHTML(S.root, S.cur, limit, fmt, keyMarks()); // ui/moves-view.js (escaped)
    var cur = $('.mv.cur', host);
    if (cur) { var hb = host.getBoundingClientRect(), cb = cur.getBoundingClientRect(); if (cb.top < hb.top || cb.bottom > hb.bottom) host.scrollTop += cb.top - hb.top - hb.height / 2; }
  }

  // ================= отрисовка: центр =================
  function renderStage() {
    var it = S.item;
    followKey();
    BookPage.update();
    $('#itemtitle').textContent = it ? it.title : 'Выберите партию или задачу';
    var sub = '';
    if (it) {
      sub = (it.type === 'puzzle' ? 'Задача' : 'Партия') + (it.note ? ' · ' + it.note : '') + (it.plies && it.type !== 'puzzle' ? ' · ' + movesLabel(it.plies) : '') /* a puzzle: no half-moves (children do not read them; design review #21) */ + (it.result && it.result !== '*' ? ' · ' + resultLabel(it.result) : '') + (it.section && !keyCount(it) ? ' · ' + it.section : (S.book ? ' · ' + itemBook(S).name : '')); // a game of book diagrams: the page goes with the position
    } else sub = 'Загрузите книгу или откройте пример слева';
    if (it && keyCount(it)) sub += ' · ' + keyLabel(it, S.keyIdx || 0);
    $('#itemsub').textContent = sub;
    var kb = $('#keybar');
    if (kb) { var kn = !!(it && keyCount(it)) && !Live.editBlocked(); kb.hidden = !kn; kb.innerHTML = kn ? keyBarHTML(it, S.keyIdx || 0, playLocked()) : ''; }

    var b = $('#banner'), html = '';
    if (it && it.type === 'puzzle' && Live.controlsBlocked()) {
      // a student in the online lesson: the coach leads the puzzle, no buttons here (live/live.js)
      var lv = S.mode === 'solve' && S.solve;
      if (lv && S.solve.done) html = '<div class="ban good"><strong>' + esc(S.solve.msg || 'Задача решена.') + '</strong><span>Следующую задачу откроет тренер.</span></div>';
      else if (lv) html = '<div class="ban' + (S.solve.msg === 'Не тот ход. Попробуйте ещё раз.' ? ' bad' : '') + '"><strong>' + (S.root.fen.split(' ')[1] === 'w' ? 'Белые' : 'Чёрные') + ' начинают.</strong><span>' + esc(S.solve.msg || 'Найдите лучший ход.') + (S.solve.wrong ? ' Ошибок: ' + S.solve.wrong + '.' : '') + ' Задачу ведёт тренер.</span></div>';
      else html = '<div class="ban"><strong>Задача на уроке.</strong><span>Решать её начнёт тренер.</span></div>';
    } else if (it && S.mode === 'solve' && S.solve) {
      var sv = S.solve, side = S.root.fen.split(' ')[1] === 'w' ? 'Белые' : 'Чёрные';
      if (sv.done) {
        html = '<div class="ban good"><strong>' + esc(sv.msg || 'Готово') + '</strong><span>Можно разобрать позицию с движком или перейти дальше.</span><div class="ban-act"><button class="btn" data-act="resetsolve">Ещё раз</button><button class="btn" data-act="analyse">Анализ</button><button class="btn primary" data-act="nextpuzzle">Следующая задача</button></div></div>';
      } else {
        var locked = solutionLocked(itemBook(S), it), wrongNow = sv.msg === 'Не тот ход. Попробуйте ещё раз.';
        html = '<div class="ban' + (wrongNow ? ' bad' : '') + '"><strong>' + side + ' начинают.</strong><span>' + esc(sv.msg || 'Найдите лучший ход.') + (sv.wrong ? ' Ошибок: ' + sv.wrong + '.' : '') + (locked ? ' Разбор и движок откроются, когда задача будет решена.' : '') + '</span><div class="ban-act"><button class="btn" data-act="hint">Подсказка</button>' +
          (locked ? '<button class="btn" data-act="skip">Пропустить</button>' : '<button class="btn" data-act="solution">Показать решение</button><button class="btn" data-act="analyse">Свободный анализ</button>') + '</div></div>';
      }
    } else if (it && it.type === 'puzzle') {
      html = '<div class="ban"><strong>' + (S.root.kids.length ? 'Свободный анализ задачи.' : 'У задачи нет записанного решения.') + '</strong><span>' + (S.root.kids.length ? '' : 'Сыграйте решение на доске, оно сохранится. После этого можно включить режим решения.') + '</span><div class="ban-act">' + (S.root.kids.length ? '<button class="btn primary" data-act="resetsolve">Решать</button>' : '') + '</div></div>';
    }
    b.innerHTML = html;
  }
  function renderNavState() {
    var lock = S.mode === 'solve' && S.solve && !S.solve.done;
    var lb = Live.blocked();
    ['first', 'prev', 'next', 'last'].forEach(function (a) { var el = $('[data-nav="' + a + '"]'); if (el) el.disabled = lock || lb; });
    var sl = Live.editBlocked(), playing = playLocked(), engNo = Live.engineBlocked() || playing;
    var eb = $('#engine-toggle'); if (eb) { eb.hidden = eb.disabled = engNo; eb.classList.toggle('dim', lock || engNo); eb.title = playing ? 'Идёт партия: движок выключен до её конца' : engNo ? 'Тренер выключил движок на время урока' : (lock ? 'Движок недоступен, пока вы решаете задачу' : ''); eb.setAttribute('aria-pressed', S.engineOn ? 'true' : 'false'); eb.classList.toggle('on', S.engineOn); eb.textContent = S.engineOn ? 'Выключить' : 'Включить'; }
    var tools = $('#movetools'); if (tools) { tools.hidden = lock || sl; $$('button', tools).forEach(function (x) { x.disabled = sl; }); }
    var rec = $('#recbar'); if (rec) { rec.hidden = !(S.item && S.item.recorded) || sl; $$('button', rec).forEach(function (x) { x.disabled = sl; }); }
    studentLessonUI(sl);
  }
  // A student in the online lesson: no controls that change the coach's board, the move tree or the
  // library (hidden and disabled; their handlers check Live.editBlocked() too). Flipping the board,
  // the notation and «Скопировать FEN» stay: they change only the student's own view.
  var lessonShown = false;
  function studentLessonUI(sl) {
    ['#btn-draw', '[data-act="cleardraw"]'].forEach(function (q) { var el = $(q); if (el) { el.hidden = sl; el.disabled = sl; } });
    if (sl && S.drawMode) { S.drawMode = false; var bd = $('#btn-draw'); if (bd) bd.setAttribute('aria-pressed', 'false'); renderBoard(); }
    // «+ Новая партия» would open a new record and take the student out of the lesson
    $$('#btn-newgame, .lib-head [data-act="newgame"]').forEach(function (el) { el.hidden = sl; if (sl) el.setAttribute('tabindex', '-1'); else el.removeAttribute('tabindex'); });
    if (sl !== lessonShown) { lessonShown = sl; renderLibrary(); renderCm(); renderEngine(); }
  }

  // ================= отрисовка: библиотека =================
  // markup: ui/library.js (escaped, testable)
  function renderLibrary() {
    var student = nav.role() === 'student';
    $('#books').innerHTML = booksHTML(S.books, S.book && S.book.id, S.delArm, { sharedName: student ? RECORD_BOOK : '', noDelete: Live.editBlocked() });
    var ls = $('#lib-shared'); if (ls) ls.hidden = !student;
    var inLesson = Live.editBlocked(); // a student in the lesson: no deleting or editing here, no «Повторить»
    var ll = $('#lib-lesson'); if (ll) ll.hidden = !inLesson;
    var ds = $('#due-strip'); if (ds) ds.innerHTML = inLesson ? '' : dueStripHTML(dueQueue(S.books, Date.now()).length);
    var ih = $('#items'), book = S.book;
    // a scanned book with games: the games, and «Позиции» — its diagrams that are no part of a game
    var ofGames = !!book && book.items.some(isScanGame);
    $$('.chip').forEach(function (c) { var f = c.getAttribute('data-f'); c.classList.toggle('on', f === S.filter); if (f === 'puzzle') c.textContent = ofGames ? 'Позиции' : 'Задачи'; });
    if (!book) { ih.innerHTML = ''; return; }
    // the coach's set without "allow the solution": no "edit moves" button (it would show the solution)
    // the coach's puzzles cannot be deleted from the student's set (design review, P1)
    ih.innerHTML = itemsHTML(filterItems(book.items, S.filter, S.q), S.item && S.item.id, S.q, { noEdit: solutionLocked(book, { type: 'puzzle' }) || inLesson, noDelete: isRemoteBook(book) || inLesson, now: Date.now(), groups: ofGames });
  }

  // ================= «Задания» (student) =================
  function renderTasks() {
    var host = $('#tasks-body'); if (!host || nav.section() !== 'tasks') return;
    host.innerHTML = tasksHTML({ books: S.books, now: Date.now(), streak: srsStreak(lsGet('st.log', {}), Date.now()),
      leadersHTML: nav.role() === 'student' ? studentLeadersHTML(leaders, leadersUnit) : '' });
  }
  // my_leaders() of the student (ui/account.js); kept in memory only: these are other children's nicks
  var leaders = [], leadersUnit = 'week';
  export function setLeaders(list) { leaders = list || []; renderTasks(); }
  // «Профиль»: the student sees the own numbers on top (as in the prototype)
  function renderProfile() {
    var host = $('#pf-tiles'); if (!host) return;
    if (nav.role() !== 'student') { host.innerHTML = ''; return; }
    var solved = 0;
    S.books.forEach(function (b) { b.items.forEach(function (it) { if (it.type === 'puzzle' && (it.solved || (it.stat && it.stat.ok))) solved++; }); });
    var days = srsStreak(lsGet('st.log', {}), Date.now());
    host.innerHTML = '<div class="pf-tiles cv-tiles"><div class="cv-tile"><b>' + solved + '</b><span>' + esc(plural(solved, 'задача решена', 'задачи решено', 'задач решено')) + '</span></div>' +
      '<div class="cv-tile"><b>' + esc(countLabel(days, 'день', 'дня', 'дней')) + '</b><span>подряд</span></div></div>';
  }
  // the board is in «Тетрадь»; on a phone its «Доска» pane
  function showBoard() {
    if (nav.section() !== 'tetrad') nav.go('tetrad');
    if (window.innerWidth < 900 && S.pane !== 'board') { S.pane = 'board'; renderPane(); }
  }
  function startRepeat() {
    var due = dueQueue(S.books, Date.now());
    if (!due.length) { toast('Сейчас повторять нечего.'); return; }
    S.repQ = due.map(function (x) { return { b: x.b, i: x.i }; });
    nextPuzzle(); showBoard();
  }
  function openSet(id) {
    var book = S.books.filter(function (b) { return b.id === id; })[0];
    if (!book) return;
    S.book = book; S.filter = 'all'; S.q = '';
    var list = book.items.filter(function (i) { return i.type === 'puzzle'; });
    var it = list.filter(function (i) { return !i.solved && !(i.stat && i.stat.n); })[0] || list.filter(function (i) { return i.stat && i.stat.res === 'fail'; })[0] || list[0] || book.items[0];
    if (it) loadItem(book, it); else renderAll();
    showBoard();
  }

  // ================= движок (оценка: engine/uci.js) =================
  function pvToSan(fen, pv, n) {
    var g = new C(fen), out = [], moveNo = parseInt(fen.split(' ')[5], 10) || 1, turn = fen.split(' ')[1];
    for (var i = 0; i < pv.length && i < n; i++) {
      var u = pv[i], m = g.move({ from: u.slice(0, 2), to: u.slice(2, 4), promotion: u[4] });
      if (!m) break;
      var pre = '';
      if (turn === 'w') pre = moveNo + '. '; else if (i === 0) pre = moveNo + '… ';
      out.push(pre + fmt(m.san));
      if (turn === 'b') moveNo++;
      turn = turn === 'w' ? 'b' : 'w';
    }
    return out.join(' ');
  }
  var engRaf = 0;
  function renderEngine() {
    var host = $('#engine'), bar = $('#evalfill');
    if (!host) return;
    var lines = Object.keys(S.engineLines).sort().map(function (k) { return S.engineLines[k]; });
    if (!S.engineOn) { host.innerHTML = '<p class="empty-note">' + (Live.engineBlocked() ? 'Тренер выключил движок на время урока.' : playLocked() ? 'Идёт партия в «Играть»: движок выключен до её конца.' : 'Движок выключен. Он показывает оценку позиции и лучшие продолжения.') + '</p>'; if (bar) bar.style.height = '50%'; return; }
    var status = S.engineKind === 'stockfish' ? STOCKFISH_NAME : S.engineKind === 'fallback' ? 'Встроенный простой движок (слабее Stockfish)' : S.engineKind === 'none' ? 'Движок не удалось запустить' : 'Запуск движка…';
    var html = '<div class="eng-status">' + esc(status) + (lines[0] ? ' · глубина ' + lines[0].depth : '') + '</div>';
    var addPv = !Live.editBlocked(); // a student in the lesson does not add lines to the coach's game
    lines.forEach(function (l, i) {
      html += '<div class="eng-line"><span class="eng-score">' + scoreText(l) + '</span><span class="eng-pv">' + esc(pvToSan(S.cur.fen, l.pv, 9)) + '</span>' + (addPv ? '<button class="icon-btn" data-addpv="' + (i + 1) + '" title="Добавить линию в партию как вариант" aria-label="Добавить линию">+</button>' : '') + '</div>';
    });
    if (!lines.length && S.engineKind && S.engineKind !== 'none') html += '<p class="empty-note">Считаю…</p>';
    host.innerHTML = html;
    // neutral 50/50 until the engine has an evaluation for the current position
    if (bar) bar.style.height = lines[0] ? whiteShare(lines[0]).toFixed(1) + '%' : '50%';
  }
  // Stockfish finished loading after the simple engine was taken: the position is analysed again
  Engine.onChange(function (k) { S.engineKind = k; if (S.engineOn) scheduleEngine(); });
  function stopEngineRun() { try { Engine.stop(); } catch (e) {} S.engineLines = {}; }
  function scheduleEngine() {
    if (S.engineOn && playLocked()) { S.engineOn = false; stopEngineRun(); renderNavState(); }
    if (!S.engineOn) { renderEngine(); return; }
    if (S.mode === 'solve' && S.solve && !S.solve.done) return;
    S.engineLines = {}; renderEngine(); renderBoard();
    clearTimeout(scheduleEngine.t);
    scheduleEngine.t = setTimeout(function () {
      var fen = S.cur.fen, g = new C(fen);
      if (g.game_over()) { S.engineLines = {}; renderEngine(); return; }
      Engine.analyse(fen, { lines: 3, depth: 16, ms: 6000 }, function (info) {
        if (S.cur.fen !== fen) return;
        S.engineLines[info.multipv] = info;
        if (!engRaf) engRaf = requestAnimationFrame(function () { engRaf = 0; renderEngine(); renderBoard(); });
      });
    }, 220);
  }
  function toggleEngine() {
    if (!S.engineOn && S.mode === 'solve' && S.solve && !S.solve.done) { toast(Live.controlsBlocked() ? 'Движок недоступен, пока идёт решение задачи.' : lockedNow() ? 'Движок откроется, когда задача будет решена.' : 'Движок недоступен, пока вы решаете задачу. Нажмите «Показать решение» или «Свободный анализ».'); return; }
    if (!S.engineOn && Live.engineBlocked()) { toast('Тренер выключил движок на время урока.'); return; }
    if (!S.engineOn && playLocked()) { toast('Идёт партия в «Играть»: движок и анализ выключены до её конца.'); return; }
    S.engineOn = !S.engineOn;
    if (S.engineOn) {
      S.engineKind = Engine.kind; renderEngine();
      Engine.init().then(function (k) { S.engineKind = k; renderEngine(); scheduleEngine(); });
      if (window.innerWidth < 900) { S.pane = 'notes'; renderPane(); }
    } else { stopEngineRun(); renderEngine(); renderBoard(); }
    renderNavState();
  }
  function addPvLine(idx) {
    var l = S.engineLines[idx]; if (!l || Live.engineBlocked() || Live.editBlocked()) return;
    var g = new C(S.cur.fen), node = S.cur, first = null;
    for (var i = 0; i < l.pv.length && i < 8; i++) {
      var u = l.pv[i], m = g.move({ from: u.slice(0, 2), to: u.slice(2, 4), promotion: u[4] });
      if (!m) break;
      node = Core.addChild(node, m.san, g.fen()); if (!first) first = node;
    }
    if (first) { S.cur = first; persist(); renderAll(); scheduleEngine(); }
  }

  // ================= общий рендер =================
  function renderPane() {
    $('#layout').setAttribute('data-pane', S.pane);
    $$('.tab').forEach(function (t) { t.setAttribute('aria-selected', t.getAttribute('data-pane') === S.pane ? 'true' : 'false'); });
  }
  function renderAll() {
    renderLibrary(); renderStage(); renderBoard(); renderMoves(); renderCm(); renderNavState(); renderEngine(); renderPane(); renderTasks();
    var ns = $('#notation'); if (ns && ns.value !== S.notation) ns.value = S.notation;
  }

  // ================= комментарии и оценки ходов =================
  function renderCm() {
    var pn = $('#cmpanel'); if (!pn) return;
    var show = !!(S.cur && S.cur.parent) && !(S.mode === 'solve' && S.solve && !S.solve.done);
    // a student in the lesson reads the coach's mark and comment of the move; nothing to edit
    var ro = Live.editBlocked();
    // the editing controls follow the lesson state even while the panel is hidden
    var nr = $('#nagrow'), ta = $('#cmtext'), rd = $('#cmread');
    if (nr) nr.hidden = ro;
    $$('[data-nag]', pn).forEach(function (b) { b.disabled = ro; });
    if (ta) { ta.hidden = ro; ta.disabled = ro; }
    if (rd) rd.hidden = !ro;
    if (ro && show) show = !!(S.cur.comment || S.cur.nag);
    pn.hidden = !show; if (!show) { if (rd) rd.textContent = ''; return; }
    $$('[data-nag]', pn).forEach(function (b) { b.classList.toggle('on', b.getAttribute('data-nag') === (S.cur.nag || '')); });
    if (ta && (document.activeElement !== ta || ro)) ta.value = S.cur.comment || '';
    if (rd) rd.innerHTML = ro ? (S.cur.nag ? '<b class="nag" title="Оценка хода">' + esc(S.cur.nag) + '</b>' : '') + esc(S.cur.comment || '') : '';
  }
  var cmTimer = null;
  function onCmInput(e) {
    if (Live.editBlocked() || !S.cur.parent) return;
    var node = S.cur, v = e.target.value.replace(/[{}]/g, '').replace(/\s+/g, ' ');
    node.comment = v.trim();
    clearTimeout(cmTimer); cmTimer = setTimeout(function () { persist(); renderMoves(); }, 350);
  }
  function setNag(v) {
    if (Live.editBlocked() || !S.cur.parent) return;
    if (S.cur.nag === v) delete S.cur.nag; else S.cur.nag = v;
    persist(); renderMoves(); renderCm();
  }

  // ================= рисование на доске =================
  // one drawing, attached to the move it was drawn on (board/draw.js); the coach's goes to the students
  function finishDraw(e, host) {
    var d = S.dw; S.dw = null; if (!d) return;
    var svg = $('svg', host), to = svg ? sqFromEvent(svg, e, S.flipped) : null;
    if (to && toggleDraw(S, d.from, to)) Live.drawChanged();
    renderBoard();
  }
  function clearDraw() {
    // a student in the lesson sees the coach's drawing: only the coach erases it
    if (Live.editBlocked()) { if (currentDraw(S)) toast('На уроке рисует только тренер.'); return; }
    if (clearDrawOf(S)) Live.drawChanged();
    renderBoard();
  }
  function drawPayload() { return drawPayloadOf(S); }
  function applyDraw(dw) { applyDrawOf(S, dw); }

  // ================= диалоги (ui/*-dialog.js) =================
  var Dl = null;
  var dialogCtx = {
    loadItem: loadItem, renderAll: renderAll, renderPane: renderPane, renderLibrary: renderLibrary, nextPuzzle: nextPuzzle,
    getDl: function () { return Dl; }, live: function () { return Live; },
    solutionHidden: function () { return [S.book, itemBook(S)].some(function (b) { return solutionLocked(b, { type: 'puzzle' }); }); },
    openFirst: openFirst,
    setActiveEditor: function (v) { activeEditor = v; },
    openScan: function (file) { return scanDialog.open(file); },
    showBoard: function () { showBoard(); }
  };
  // scanned books (ui/scan-dialog.js); page processing is plugged in by scan/process.js
  // When a run is over, the games of the book are read and go into the book (bookReady); while it reads
  // pages again, the reading of the games stops (it starts anew after them).
  var scanDialog = createScanDialog({
    processPage: processScanPage, readText: readScanPageText, onResults: onScanResults,
    onStart: function (state) { var run = scanRuns[state.fingerprint]; if (run) run.reading.stop(); },
    onDone: bookReady
  });
  // stage D: found diagrams go to the review screen; confirmed ones are added to «<file> (скан)».
  // The games are put together and added by themselves at the end of a scan (28.12): the reading of
  // the scan (ui/scan-review.js createReading) starts there and goes on in the review screen, if opened.
  /** @type {Record<string, any>} */ var scanRuns = {}; // book file -> { state, o, reading }: its games are read now (or were last)
  setScanResultsHandler(function (state, file, modal) {
    if (modal) modal.close();
    var run = scanRuns[state.fingerprint];
    if (!run || run.reading.V.stopped || (run.state !== state && !run.reading.V.textBusy)) run = newScanRun(state, file);
    openScanReview(Object.assign(run.o, { reading: run.reading }));
  });
  function newScanRun(state, file) {
    var fp = state.fingerprint, o = scanBookOf(state, file);
    if (scanRuns[fp]) scanRuns[fp].reading.stop();
    return (scanRuns[fp] = { state: state, o: o, reading: createReading(o) });
  }
  function bookReady(state, file, m) {
    var run = newScanRun(state, file), rd = run.reading, line = document.createElement('p'), progressLabel = readingProgress();
    line.className = 'sc-book'; line.id = 'sc-book'; line.setAttribute('role', 'status');
    line.textContent = 'Собираю партии книги…';
    var act = $('.modal-act', m.el); if (act) act.parentNode.insertBefore(line, act);
    rd.ui = {
      progress: function () { line.textContent = progressLabel(rd.V) + ' Это окно можно закрыть, само приложение — нет.'; },
      end: function (res) {
        var b = run.o.book(), n = b ? b.items.filter(isScanGame).length : 0, asks = rd.asks();
        var more = asks ? ' Ещё ' + countLabel(asks, 'партия', 'партии', 'партий') + ' под вопросом: нажмите «Проверить найденное».' : '';
        var open = b && n ? { label: 'Открыть книгу', run: function () { m.close(); showBook(b); } } : undefined;
        var text = res.error ? 'Партии не собраны: ' + res.error + '. Нажмите «Проверить найденное».'
          : n ? 'В книге «' + b.name + '» ' + countLabel(n, 'партия', 'партии', 'партий') + '.' + more : asks ? 'Сами партии не собрались.' + more : '';
        if (!line.isConnected) { if (text && (res.games || res.error)) toast(text, res.error ? 'warn' : '', open); return; }
        line.hidden = !text; line.className = 'sc-book ' + (res.error ? 'is-bad' : 'is-ok'); line.textContent = text;
        if (open) { var bt = document.createElement('button'); bt.type = 'button'; bt.className = 'btn'; bt.id = 'sc-open'; bt.textContent = open.label; bt.addEventListener('click', open.run); line.append(' ', bt); }
      }
    };
    rd.read();
  }
  // the open record of the book was read again: the board takes the new one and stays at the same
  // move (the reading may end while the coach looks at it); or it was replaced by another record
  function openAgain(book) {
    var was = S.item, now = book.items.filter(function (it) { return it.id === was.id; })[0];
    if (!now) { S.item = null; S.root = Core.makeRoot(); S.cur = S.root; S.mode = 'analyse'; S.solve = null; S.keyIdx = 0; S.keyLine = -1; renderAll(); return; }
    var a = lineSource(was, S.keyLine), b = lineSource(now, S.keyLine);
    if (a.fen === b.fen && a.text === b.text) { S.item = now; return; }
    var path = []; for (var n = S.cur; n && n.parent; n = n.parent) path.unshift(n.san);
    var pane = S.pane;
    loadItem(book, now, true);
    S.pane = pane; renderPane();
    var at = S.mode === 'solve' ? null : pathNode(S.root, path);
    if (at) go(at);
  }
  // a book that has just come: its first record goes on the board, so that a lesson does not start with
  // the old one. Not in a lesson or a game, where the board is in use. The pane of a phone stays.
  function openFirst(book) {
    if (Live.isOn() || playLocked() || (S.item && book.items.indexOf(S.item) >= 0)) return;
    var first = filterItems(book.items, firstFilter(book), '')[0], pane = S.pane;
    if (!first) return;
    loadItem(book, first, true);
    S.pane = pane; renderPane();
  }
  function showBook(book) {
    S.book = book; S.filter = firstFilter(book); S.q = ''; var q = $('#q'); if (q) q.value = '';
    if (nav.section() !== 'tetrad') nav.go('tetrad');
    if (window.innerWidth < 900) S.pane = 'lib';
    renderAll();
  }
  // what the review screen and the reading need from the app for one scan
  function scanBookOf(state, file) {
    var name = scanBookName(file.name), oldName = legacyScanBookName(file.name), prof = profileName(file), fp = state.fingerprint, touched = false;
    function found() { return findScanBook(S.books, fp, name, oldName); }
    function scanBook() {
      var b = found();
      if (b) { if (fp && !b.scanFp) b.scanFp = fp; return b; }
      // another file with the same name: «… (скан) 2»
      for (var free = name, k = 2; S.books.some(function (x) { return !x.remote && x.name === free; }); k++) free = name + ' ' + k;
      return { id: uid('b'), name: free, scanFp: fp, created: Date.now(), items: [] };
    }
    /** @param {string} id */
    function inBook(id) { var b = found(); return !!b && b.items.some(function (it) { return spotOf(it) === id; }); }
    return {
      state: state, profile: prof, book: found, inBook: inBook,
      save: function (st) { return saveJob(st); },
      getImages: function (id) { return getImages(fp, id); },
      pageText: function (page) { return getPageText(fp, page); },
      pageLayer: function (page) { return getPageLayer(fp, page); },
      linksText: function (page) { return getLinksText(fp, page); },
      // «Сверить связи диаграмм»: these pages read again the older way, for the diagram links
      linksScan: async function (pages, progress) {
        var src = await openScanSource(file);
        try {
          for (var i = 0; i < pages.length; i++) {
            if (progress) progress(i, pages.length);
            await putLinksText(fp, pages[i], await linksPageText(await src.renderPage(pages[i], SCAN_DPI)));
          }
        } finally { if (src.close) src.close(); ocrClose(); }
      },
      // is this diagram in the book as a record of its own?
      savedAlone: function (r) { return inBook(puzzleIdOf(r)); },
      // records of these diagrams and the games of the reading (scan/to-items.js updateScanBook);
      // null: there was nothing to put into a new book
      addToBook: function (results, opts) {
        var book = scanBook(), res = updateScanBook(book, Object.assign({ touched: results, all: state.results, source: book.name, fp: fp }, opts));
        if (S.books.indexOf(book) < 0) { if (!book.items.length) return null; S.books.push(book); }
        Store.put(JSON.parse(JSON.stringify(book)));
        if (res.added || res.updated || res.removed) touched = book;
        if (S.item && S.book === book && book.items.indexOf(S.item) < 0) openAgain(book);
        // the pictures of the pages with diagrams stay on the device: the panel «Страница книги»
        var pg = [];
        res.items.forEach(function (it) { (it.keys && it.keys.length ? it.keys : [{ page: it.srcPage }]).forEach(function (k) { if (pg.indexOf(k.page) < 0) pg.push(k.page); }); });
        if (pg.length) savePageImages(file, pg, null, fp).catch(function () {});
        renderLibrary();
        return { added: res.added, updated: res.updated, removed: res.removed, games: res.games, name: book.name };
      },
      learn: function (boardUrl, cells) { return learnBoard(prof, boardUrl, cells); },
      again: function (result, boardUrl) { return recognizeAgain(result, boardUrl, prof); },
      reference: function (result) {
        return getImages(fp, result.id).then(function (im) { return im ? referenceFromScan(result, im.board, prof, fp + ':' + result.id) : null; })
          .then(function (ref) { return ref ? Refs.add(ref) : 0; });
      },
      onClose: function () { if (touched) { S.book = touched; S.filter = firstFilter(touched); openFirst(touched); if (nav.section() !== 'tetrad') nav.go('tetrad'); } renderAll(); }
    };
  }
  var openProgress = createProgressDialog(dialogCtx).openProgress;
  var dataDialog = createDataDialog(dialogCtx), openData = dataDialog.openData;
  var importDialog = createImportDialog(dialogCtx), openImport = importDialog.openImport, editItem = importDialog.editItem;
  var editorDialog = createEditorDialog(dialogCtx), openEditor = editorDialog.openEditor, openDiagram = editorDialog.openDiagram;
  var recordDialog = createRecordDialog({
    loadItem: loadItem, persist: persist, renderAll: renderAll,
    engineOff: function () { if (S.engineOn) { S.engineOn = false; stopEngineRun(); } }
  });

  // ================= взаимодействие с доской =================
  function bindBoard() {
    var host = $('#board');
    host.addEventListener('contextmenu', function (e) { e.preventDefault(); });
    host.addEventListener('pointerdown', function (e) {
      var svg = $('svg', host); if (!svg) return;
      // a student in the lesson has no «Рисовать»: a left click is always a move there
      if (e.button === 2 || (S.drawMode && e.button === 0 && !Live.editBlocked())) {
        if (Live.editBlocked()) { toast('На уроке рисует только тренер.'); return; }
        var q0 = sqFromEvent(svg, e, S.flipped); if (!q0) return;
        S.dw = { from: q0, to: null }; try { host.setPointerCapture(e.pointerId); } catch (x) {}
        e.preventDefault(); return;
      }
      if (e.button > 0) return;
      var sq = sqFromEvent(svg, e, S.flipped); if (!sq) return;
      var map = fenToMap(S.cur.fen), side = userSide();
      if (S.mode === 'solve' && S.solve && (S.solve.busy)) return;
      if (Live.blocked()) { toast('Сейчас ходит только тренер.'); return; }
      if (S.sel && S.sel !== sq && attemptMove(S.sel, sq)) { e.preventDefault(); return; }
      if (map[sq] && map[sq][0] === side && canMoveNow()) {
        S.sel = sq;
        var mv = legalMoves(S.cur.fen, sq);
        S.dots = mv.map(function (m) { return { sq: m.to, cap: !!m.captured || m.flags.indexOf('e') >= 0 }; });
        S.drag = { from: sq, piece: map[sq], moved: false, sx: e.clientX, sy: e.clientY, id: e.pointerId };
        renderBoard();
        try { host.setPointerCapture(e.pointerId); } catch (x) {}
        e.preventDefault();
      } else { S.sel = null; S.dots = []; renderBoard(); }
    });
    host.addEventListener('pointermove', function (e) {
      if (S.dw) {
        var sv = $('svg', host), q = sv ? sqFromEvent(sv, e, S.flipped) : null;
        if (q !== S.dw.to) { S.dw.to = q; renderBoard(); }
        return;
      }
      var d = S.drag; if (!d) return;
      var svg = $('svg', host); if (!svg) return;
      if (!d.moved && Math.abs(e.clientX - d.sx) + Math.abs(e.clientY - d.sy) > 6) { d.moved = true; renderBoard(); svg = $('svg', host); }
      if (d.moved) {
        var ghost = $('.ghost', svg);
        if (!ghost) {
          ghost = document.createElementNS('http://www.w3.org/2000/svg', 'use');
          ghost.setAttribute('class', 'pc ghost ' + d.piece[0]); ghost.setAttribute('href', '#pc-' + d.piece);
          ghost.setAttribute('width', String(PIECE)); ghost.setAttribute('height', String(PIECE));
          svg.appendChild(ghost);
        }
        var p = svgPoint(svg, e); ghost.setAttribute('x', p.x - PIECE / 2); ghost.setAttribute('y', p.y - PIECE / 2);
      }
    });
    function endDrag(e) {
      if (S.dw) { finishDraw(e, host); return; }
      var d = S.drag; if (!d) return; S.drag = null;
      var svg = $('svg', host);
      if (d.moved && svg) {
        var to = sqFromEvent(svg, e, S.flipped);
        if (to && to !== d.from && attemptMove(d.from, to)) return;
        S.sel = null; S.dots = [];
      } else if (!d.moved) { /* клик: оставляем выбор */ }
      renderBoard();
    }
    host.addEventListener('pointerup', endDrag);
    host.addEventListener('pointercancel', function () { S.drag = null; S.dw = null; renderBoard(); });
  }

  // ================= события интерфейса =================
  function bindUI() {
    document.addEventListener('keydown', function (e) {
      var t = e.target; if (t && /INPUT|TEXTAREA|SELECT/.test(t.tagName)) return;
      if ($('#modal-root').children.length) return;
      if (e.key === 'ArrowLeft') { goPrev(); e.preventDefault(); }
      else if (e.key === 'ArrowRight') { goNext(); e.preventDefault(); }
      else if (e.key === 'Home') { goStart(); e.preventDefault(); }
      else if (e.key === 'End') { goEnd(); e.preventDefault(); }
      else if (e.key === 'f' || e.key === 'а') { S.flipped = !S.flipped; renderBoard(); Live.flipChanged(); }
    });
    $('#layout').addEventListener('click', function (e) {
      var a;
      if ((a = e.target.closest('.mv'))) { e.preventDefault(); if (S.mode === 'solve' && !S.solve.done) return; go(S.nodes[a.getAttribute('data-id')]); return; }
      if ((a = e.target.closest('[data-book]'))) { var was = S.book; S.book = S.books.filter(function (b) { return b.id === a.getAttribute('data-book'); })[0]; if (S.book !== was) S.filter = firstFilter(S.book); S.delArm = null; renderLibrary(); return; }
      if ((a = e.target.closest('[data-renbook]'))) {
        if (Live.editBlocked()) return;
        renameBook(a.getAttribute('data-renbook'));
        return;
      }
      if ((a = e.target.closest('[data-delbook]'))) {
        if (Live.editBlocked()) return;
        var id = a.getAttribute('data-delbook');
        if (S.delArm === id) {
          var openBook = S.item && itemBook(S);
          Store.del(id); S.books = S.books.filter(function (b) { return b.id !== id; });
          if (openBook && openBook.id === id) S.item = null;
          if (S.book && S.book.id === id) S.book = S.books[0] || null;
          S.delArm = null; toast('Книга удалена'); renderAll();
        } else { S.delArm = id; renderLibrary(); setTimeout(function () { if (S.delArm === id) { S.delArm = null; renderLibrary(); } }, 3000); }
        return;
      }
      if ((a = e.target.closest('[data-open]'))) { var it = S.book.items.filter(function (x) { return x.id === a.getAttribute('data-open'); })[0]; if (it) loadItem(S.book, it); return; }
      if ((a = e.target.closest('[data-edit]'))) { if (Live.editBlocked()) return; var it2 = S.book.items.filter(function (x) { return x.id === a.getAttribute('data-edit'); })[0]; if (it2) editItem(S.book, it2); return; }
      if ((a = e.target.closest('[data-delitem]'))) { if (Live.editBlocked()) return; deleteItem(a.getAttribute('data-delitem')); return; }
      if ((a = e.target.closest('[data-act="repeat"]'))) { if (!Live.editBlocked()) startRepeat(); return; }
      if ((a = e.target.closest('[data-f]'))) { S.filter = a.getAttribute('data-f'); renderLibrary(); return; }
      if ((a = e.target.closest('[data-nag]'))) { setNag(a.getAttribute('data-nag')); return; }
      if (e.target.closest('#btn-draw')) { if (Live.editBlocked()) return; S.drawMode = !S.drawMode; var bd = $('#btn-draw'); bd.setAttribute('aria-pressed', String(S.drawMode)); renderBoard(); return; }
      if ((a = e.target.closest('#keybar [data-key], #moves [data-key]'))) { goKey(parseInt(a.getAttribute('data-key'), 10)); return; }
      if ((a = e.target.closest('[data-nav]'))) { var n = a.getAttribute('data-nav'); ({ first: goStart, prev: goPrev, next: goNext, last: goEnd })[n](); return; }
      if ((a = e.target.closest('[data-addpv]'))) { addPvLine(parseInt(a.getAttribute('data-addpv'), 10)); return; }
      if ((a = e.target.closest('[data-act]'))) {
        var act = a.getAttribute('data-act');
        // a student in the lesson cannot change the puzzle or its solving (the coach does; no buttons are shown)
        if (Live.controlsBlocked() && /^(hint|solution|analyse|resetsolve|nextpuzzle|skip)$/.test(act)) return;
        if (act === 'hint') hintSolve(); else if (act === 'solution') showSolution();
        else if (act === 'analyse') toAnalysis(); else if (act === 'resetsolve') resetSolve();
        else if (act === 'nextpuzzle') nextPuzzle(true); else if (act === 'skip') skipPuzzle(); else if (act === 'flip') { S.flipped = !S.flipped; renderBoard(); Live.flipChanged(); }
        else if (act === 'delmove') deleteFromHere(); else if (act === 'promote') promoteVariation();
        else if (act === 'copyfen') copyText(S.cur.fen, 'FEN скопирован');
        else if (act === 'cleardraw') clearDraw();
        else if (act === 'headers') { if (!Live.editBlocked()) recordDialog.openHeaders(); }
        return;
      }
      if (e.target.closest('#engine-toggle')) { toggleEngine(); return; }
    });
    $('#q').addEventListener('input', function (e) { S.q = e.target.value; renderLibrary(); });
    $('#notation').addEventListener('change', function (e) { S.notation = e.target.value; lsSet('st.notation', S.notation); renderAll(); });
    $$('.tab').forEach(function (t) { t.addEventListener('click', function () { S.pane = t.getAttribute('data-pane'); renderPane(); }); });
    $('#btn-import').addEventListener('click', function () { openImport(); });
    $('#btn-paste').addEventListener('click', function () { openImport({ paste: true }); });
    $('#btn-diagram').addEventListener('click', function () { openDiagram(); });
    $('#btn-setup').addEventListener('click', function () { openEditor(); });
    $('#btn-data').addEventListener('click', openData);
    $('#btn-progress').addEventListener('click', openProgress);
    $('#cmtext').addEventListener('input', onCmInput);
    $('#btn-theme').addEventListener('click', function () {
      var dark = isDark();
      document.documentElement.setAttribute('data-theme', dark ? 'light' : 'dark'); lsSet('st.theme', dark ? 'light' : 'dark');
      themeLabel();
    });
    $('#tasks-body').addEventListener('click', function (e) {
      var a;
      if (e.target.closest('#tk-repeat')) { startRepeat(); return; }
      if ((a = e.target.closest('[data-lead]'))) { leadersUnit = a.getAttribute('data-lead'); renderTasks(); $('#tasks-body [data-lead="' + leadersUnit + '"]').focus({ preventScroll: true }); return; }
      if ((a = e.target.closest('[data-set]'))) openSet(a.getAttribute('data-set'));
    });
    bindBoard();
  }
  function isDark() {
    var root = document.documentElement;
    return root.getAttribute('data-theme') === 'dark' || (!root.getAttribute('data-theme') && window.matchMedia('(prefers-color-scheme: dark)').matches);
  }
  function themeLabel() { var el = $('#pf-theme-sub'); if (el) el.textContent = 'Сейчас ' + (isDark() ? 'тёмная' : 'светлая') + '. Нажмите, чтобы сменить.'; }
  // «✎» at an own book: rename modal modeled after «Переименовать группу» (ui/groups.js)
  function renameBook(id) {
    var book = S.books.filter(function (b) { return b.id === id && !b.remote; })[0];
    if (!book || isAppBookName(book.name)) return;
    S.delArm = null;
    var m = openModal('<h3>Переименовать книгу</h3>' +
      '<label class="fld">Название<input class="gr-title" type="text" maxlength="' + BOOK_NAME_MAX + '" autocomplete="off" value="' + esc(book.name) + '"></label>' +
      '<p class="status gr-st" role="status"></p>' +
      '<div class="modal-act"><button type="button" class="btn" data-close>Отмена</button><button type="button" class="btn primary gr-save">Сохранить</button></div>', 'gr-modal');
    var input = $('.gr-title', m.el), btn = $('.gr-save', m.el), st = $('.gr-st', m.el);
    input.addEventListener('keydown', function (e) { if (e.key === 'Enter') btn.click(); });
    input.focus();
    btn.addEventListener('click', function () {
      var title = cleanTitle(input.value, BOOK_NAME_MAX);
      if (!title) { st.className = 'status bad gr-st'; st.textContent = 'Введите название книги.'; input.focus(); return; }
      if (isAppBookName(title)) { st.className = 'status bad gr-st'; st.textContent = 'Это название занято программой. Придумайте другое.'; input.focus(); return; }
      if (title !== book.name) {
        book.name = title;
        Store.put(JSON.parse(JSON.stringify(book)));
      }
      m.close();
      renderAll();
      toast('Книга «' + book.name + '» сохранена.');
    });
  }
  // «×» at an item: removed at once, «Вернуть» in the toast brings it back (design review, P1)
  function deleteItem(iid) {
    var book = S.book; if (!book || isRemoteBook(book)) return;
    var idx = -1; book.items.forEach(function (x, k) { if (x.id === iid) idx = k; });
    if (idx < 0) return;
    var it = book.items[idx], wasOpen = S.item && S.item.id === iid;
    book.items = book.items.filter(function (x) { return x !== it; });
    if (wasOpen) { S.item = null; S.root = Core.makeRoot(); S.cur = S.root; }
    forgetGame(book, it); // a game of a scanned book does not come back by itself
    Store.save(book);
    if (it.shared && gamesHook) { try { gamesHook(it, true); } catch (e) { /* offline */ } }
    renderAll();
    toast('Удалено: «' + it.title + '»', '', { label: 'Вернуть', run: function () {
      if (book.items.indexOf(it) >= 0) return;
      var pos = Math.min(idx, book.items.length);
      book.items = book.items.slice(0, pos).concat([it], book.items.slice(pos));
      recallGame(book, it);
      Store.save(book);
      if (it.shared && gamesHook) { try { gamesHook(it); } catch (e) { /* offline */ } }
      if (wasOpen && S.book === book) loadItem(book, it, true); else renderAll();
    } });
  }
  // solving: from the «Задача решена» banner (in the lesson the next puzzle opens for solving too)
  function nextPuzzle(solving) {
    var o = solving ? { solve: true } : undefined;
    while (S.repQ && S.repQ.length) {
      var q = S.repQ.shift(), bk = S.books.filter(function (b) { return b.id === q.b; })[0], im = bk && bk.items.filter(function (x) { return x.id === q.i; })[0];
      if (bk && im && im !== S.item) return loadItem(bk, im, false, o);
    }
    var book = itemBook(S);
    if (!book) return;
    var list = book.items, i = list.indexOf(S.item), j;
    for (j = 1; j <= list.length; j++) { var it = list[(i + j) % list.length]; if (it.type === 'puzzle' && it !== S.item && !it.solved) return loadItem(book, it, false, o); }
    for (j = 1; j <= list.length; j++) { var it2 = list[(i + j) % list.length]; if (it2.type === 'puzzle' && it2 !== S.item) return loadItem(book, it2, false, o); }
    toast('Других задач в этой книге нет');
  }

  // ================= совместная работа (урок): live/live.js =================
  var Live = createLive({
    S: S, toast: toast, openModal: openModal, openEditor: openEditor, loadItem: loadItem, saveItem: saveItem,
    renderAll: renderAll, renderBoard: renderBoard, renderEngine: renderEngine,
    renderNavState: renderNavState, renderLibrary: renderLibrary,
    scheduleEngine: scheduleEngine, stopEngineRun: stopEngineRun,
    drawPayload: drawPayload, applyDraw: applyDraw,
    solvePayload: solvePayload, solving: solvingNow, solveMove: lessonSolveMove, applySolve: applyLiveSolve,
    // the student's result of a lesson puzzle that is also in a coach's set: only the attempts log (sync)
    lessonAttempt: function (book, item, attempt) { if (attemptHook) { try { attemptHook(book, item, attempt); } catch (e) { /* the cloud must not break the lesson */ } } },
    onTakebackAsked: function (r) { Play.takebackAsked(r); },
    onTakebackAnswer: function (a) { Play.takebackAnswered(a); },
    getActiveEditor: function () { return activeEditor; },
    setDl: function (d) { Dl = d; },
    showBoard: function () { showBoard(); }
  });

  // ================= «Играть»: play/play.js =================
  var Play = createPlay({
    S: S, Store: Store, toast: toast, openModal: openModal, renderAll: renderAll,
    onGame: function (item) { if (gamesHook) gamesHook(item); },
    live: { reachable: function () { return Live.takebackReachable(); }, ask: function (g, ply) { return Live.askTakeback(g, ply); }, answer: function (k, g, ok) { Live.answerTakeback(k, g, ok); } },
    openItem: function (book, item) { S.book = book; S.filter = 'all'; loadItem(book, item); showBoard(); }
  });

  // ================= запуск =================
  async function init() {
    var th = lsGet('st.theme', null); if (th) document.documentElement.setAttribute('data-theme', th);
    S.root = Core.makeRoot(); S.cur = S.root;
    var errShown = false;
    window.addEventListener('error', function (ev) {
      if (errShown) return; errShown = true;
      var t = $('#toast'); if (t) { t.textContent = 'Ошибка в приложении: ' + (ev && ev.message ? ev.message : 'неизвестная') + '. Обновите страницу.'; t.className = 'toast show bad'; }
    });
    ensurePieceSprite();
    Store.setErrorHandler(function (op, why) {
      toast((op === 'delete' ? 'Не удалось удалить: ' : op === 'read' ? 'Не удалось прочитать библиотеку: ' : 'Не удалось сохранить: ') + why + '. Сделайте копию в «Данные».', 'warn');
    });
    bindUI();
    renderAll();
    await Store.open();
    // First launch: ask the browser to keep the library (no eviction under storage pressure).
    if (!lsGet('st.persist', null)) Store.requestPersistence().then(function (r) { lsSet('st.persist', r); });
    var allRecs = await Store.all();
    Samples.load(allRecs.filter(function (b) { return b.id === '__recog'; })[0]);
    S.books = allRecs.filter(function (b) { return String(b.id).indexOf('__') !== 0; }) /* '__recog', '__scan:…' are service records */.sort(function (a, b) { return a.created - b.created; });
    if (!S.books.length) { var sb = sampleBook(); S.books.push(sb); Store.put(JSON.parse(JSON.stringify(sb))); }
    var last = lsGet('st.last', null), book = null, item = null;
    if (last) { book = S.books.filter(function (b) { return b.id === last.b; })[0]; if (book) item = book.items.filter(function (i) { return i.id === last.i; })[0]; }
    if (!book) book = S.books[0];
    S.book = book;
    if (!item) item = book.items.filter(function (i) { return i.type === 'game'; })[0] || book.items[0];
    if (item) loadItem(book, item, true); else renderAll();
    if (!Store.persistent) toast('Хранилище браузера недоступно: книги сохранятся только до закрытия страницы.', 'warn');
    window.__app = { S: S, loadItem: loadItem };
    // «Играть»: a game is on (this tab or another): the analysis engine goes off and stays off
    onPlayLock(function (on) {
      if (on && S.engineOn) { S.engineOn = false; stopEngineRun(); }
      renderEngine(); renderBoard(); renderNavState();
    });
    Live.init();
    Play.init();
    themeLabel();
    nav.onShow('tasks', function () { renderTasks(); if (tasksHook) tasksHook(); });
    nav.onShow('profile', function () { renderProfile(); });
    nav.onShow('tetrad', function () { renderLibrary(); });
    nav.onShow('new', function () {
      var host = $('#newgame-body');
      // a new record would take the student out of the lesson: explain instead of starting one
      if (Live.editBlocked()) {
        host.innerHTML = '<h2 class="page-h">Идёт урок</h2><p class="hint-note page-lead">Новую партию можно записать после урока: сначала нажмите «Выйти из урока» вверху.</p>' +
          '<button class="btn primary" data-act="tolesson">Вернуться к уроку</button>';
        return;
      }
      recordDialog.render(host);
    });
    $('#newgame-body').addEventListener('click', function (e) { if (e.target.closest('[data-act="tolesson"]')) nav.go('tetrad'); });
    nav.onRole(function () { renderLibrary(); });
  }

// Resolves when the library has been loaded from storage.
export function start() {
  if (document.readyState === 'loading') {
    return new Promise(function (res) { document.addEventListener('DOMContentLoaded', function () { res(init()); }); });
  }
  return init();
}

// Stage 5: the online lesson uses the cloud account (role, API, Realtime client).
export function setLiveCloud(cloud) { Live.setCloud(cloud); Play.setCloud(cloud); }

// Stage 4: hook for the cloud sync (called after a puzzle result is recorded locally).
var progressHook = null;
export function setProgressHook(fn) { progressHook = fn; }
// One attempt for the coach's statistics only (no spaced repetition): attemptHook(book, item, attempt)
var attemptHook = null;
export function setAttemptHook(fn) { attemptHook = fn; }
// «Задания» are opened: fresh leaders of the group
var tasksHook = null;
export function setTasksHook(fn) { tasksHook = fn; }
// Student's recorded games -> the coach: gamesHook(item, deleted)
var gamesHook = null;
export function setGamesHook(fn) { gamesHook = fn; }

// What the account/sync UI needs from the app.
export function appContext() {
  return { S: S, Store: Store, toast: toast, openModal: openModal, renderAll: renderAll, esc: esc, lsGet: lsGet, lsSet: lsSet, setLeaders: setLeaders,
    openItem: function (book, item) { S.book = book; S.filter = 'all'; loadItem(book, item); showBoard(); },
    // a book in the library of «Тетрадь» (on a phone its «Библиотека» pane)
    openBook: function (book) {
      S.book = book; S.filter = 'all'; S.q = '';
      if (nav.section() !== 'tetrad') nav.go('tetrad');
      if (window.innerWidth < 900) S.pane = 'lib';
      renderAll();
    },
    exportBackup: function () { return dataDialog.exportBackup(); },
    saveFile: function (name, text, mime) { return dataDialog.saveFile(name, text, mime); } };
}

export { openModal };
