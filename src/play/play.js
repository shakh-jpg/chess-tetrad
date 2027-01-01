// «Играть»: the section and its screens.
//   * С движком — everybody (no account needed): level 1..8, colour, clock. The game is stored on the
//     device after every move; when it ends it goes to «Сыгранные партии» (a student's copy is also
//     sent to the coach: student_games, source 'engine').
//   * Партия с учеником — the coach challenges a student (colour, clock); the student accepts; the
//     game runs over the server (online-game.js) and Realtime (play:<id>).
//   * Игровой зал — the coach chooses students, sets pairs and the clock, starts; every pair plays its
//     own game; the coach watches all boards and opens any of them (watch only).
// During a game: no evaluation, no lines, no hints, no analysis; the player's own arrows and marks stay
// on this screen. The analysis engine of «Тетрадь» is off (lock.js), leaving the game asks first.
// No game logic here: engine-game.js / online-game.js; rules, clocks and messages are in their files.
import { Chess } from '../core/chess.js';
import { $, esc, lsGet, lsSet } from '../ui/util.js';
import { fmt, fmtLetters } from '../ui/state.js';
import { ensureBook } from '../ui/record.js';
import { newUuid } from '../sync/model.js';
import { nav } from '../ui/shell.js';
import { TIME_CONTROLS, tcById, tcLabel, fmtClock, createServerClock, clockView } from './clock.js';
import { resultText } from './rules.js';
import { cleanMyPlay, pairUp, checkPairs, cleanName } from './protocol.js';
import { createBot, scriptedBot, LEVELS, LEVEL_NAMES } from './bot.js';
import { createEngineGame } from './engine-game.js';
import { createOnlineGame } from './online-game.js';
import { createPlayBoard, miniBoardHTML } from './board-ui.js';
import { cloudPlayBackend, testPlayBackend, playMissing } from './backend.js';
import { createConsult, cleanConsults, TEAM_TIMES } from './consult.js';
import { createConsultScreen } from './consult-screen.js';
import { groupModes, engineModes, modeSteps, cleanModeId } from './home-modes.js';
import { setPlayLock } from './lock.js';
import { cleanMode, modeHint, lastMoveText } from './modes.js';
import { PLAY_BOOK, hallBookName, playedItem, engineName } from './save.js';

var BOT_KEY = 'st.play.bot', PREFS_KEY = 'st.play.prefs', SOLO_KEY = 'st.play.solo';
var NOT_ENABLED = 'Игра с учениками ещё не включена в облаке. Нужно обновление облака (инструкция «Обновление: Играть»).';
var MODE_NOT_ENABLED = 'Этот режим ещё не включён в облаке: нужно обновление облака. Обычный зал работает: выберите «Обычные».';
var ERRORS = {
  bad_mode: 'Такой режим нельзя выбрать.',
  bad_teams: 'Команды должны быть равны или отличаться на одного ученика.', bad_captain: 'Выберите капитанов из своих команд.', bad_solo: 'Выберите, с кем играет ученик без пары.',
  not_found: 'Не найдено. Обновите список.', bad_time: 'Такой контроль времени нельзя выбрать.', too_many: 'Слишком много открытых партий. Дождитесь окончания.',
  twice: 'Один ученик стоит в двух местах.', bad_pairs: 'Пары составлены неверно.', expired: 'Вызов уже не действует.', not_a_coach: 'Нужно войти как тренер.'
};

// account.js (the student's card) calls play.challenge(sid) through this object
export var playHooks = { challenge: null };

export function createPlay(ctx) {
  var toast = ctx.toast, openModal = ctx.openModal;
  var backend = null, inited = false, testHooks = null;
  var my = cleanMyPlay(null), myErr = null, polling = false, lastPoll = 0;
  var game = null, gameKind = null, board = null, viewPly = null, flip = false, boardFor = null;
  var screen = 'home', hallId = null, watch = {}, watchId = null, students = null, studentsErr = null;
  var pairsState = null, ticker = null, lastLock = 0, leaveOk = false, saved = {};
  var serverClock = createServerClock();
  var team = null, teamScreen = null, consults = []; // «Консультационная игра»: the one on screen; all of the last 12 hours

  function role() { return nav.role(); }
  function profile() { return nav.profile() || {}; }
  function myName() { var p = profile(); return cleanName(role() === 'coach' ? p.display_name : p.nick) || 'Я'; }
  function host() { return $('#play-body'); }
  function shown() { return nav.section() === 'play'; }
  function prefs() { return Object.assign({ level: 2, color: 'w', pick: 'engine', hColour: 'white', tc: 'none', takebacks: '3', sColor: 'w', sTc: '10+5', hTc: '10+5', teamMin: 30, soloMode: 'engine', soloLevel: 3 }, lsGet(PREFS_KEY, {}) || {}); }
  function setPrefs(p) { lsSet(PREFS_KEY, Object.assign(prefs(), p)); }
  function gameLive() { return !!(game && game.view().live); }
  // a student whose team is playing: the analysis engine is off as in an own game
  function teamLive() { return role() === 'student' && consults.some(function (c) { return c.phase === 'team'; }); }
  function errText(e) { return playMissing(e) ? NOT_ENABLED : 'Нет связи с облаком. Проверьте интернет.'; }

  // ------------------------------------------------------------ saving finished games
  function bookId() { return 'b' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6); }
  function saveItem(bookName, item) {
    var r = ensureBook(ctx.S.books, bookName, bookId, Date.now());
    if (r.book.items.some(function (x) { return x.id === item.id; })) return null;
    r.book.items.push(item);
    ctx.Store.put(JSON.parse(JSON.stringify(r.book)));
    ctx.renderAll();
    return { book: r.book, item: item };
  }
  function saveEngineGame(st) {
    var item = playedItem({ id: 'pe-' + st.id, now: Date.now(), sans: st.sans, white: st.myColor === 'w' ? st.me : engineName(st.level), black: st.myColor === 'b' ? st.me : engineName(st.level),
      result: st.result, event: (st.consult ? 'Консультационная игра: с движком' : 'Игра с движком') + (st.mode === 'blind' ? ' · вслепую' : '') + (st.takebacks ? ' · возвратов хода: ' + st.takebacks : ''), source: 'engine', level: st.level });
    // a student's game goes to the coach (student_games, source 'engine')
    if (role() === 'student') { item.shared = true; item.color = st.myColor; item.cloudId = newUuid(); }
    var r = saveItem(PLAY_BOOK, item);
    if (r && item.shared && ctx.onGame) { try { ctx.onGame(item); } catch (e) { /* the cloud must not break saving */ } }
    return r;
  }
  function onlineItem(v, event) {
    return playedItem({ id: 'gm-' + v.id, now: Date.now(), sans: v.sans, white: v.whiteName, black: v.blackName, result: v.result,
      event: event, source: v.kind === 'room' ? 'room' : 'coach' });
  }
  // a player's own copy of an online game (the coach's games against students and the students' games)
  function saveOnline(v) {
    if (saved[v.id]) return null;
    saved[v.id] = true;
    return saveItem(PLAY_BOOK, onlineItem(v, v.kind === 'room' ? 'Игровой зал' : role() === 'coach' ? 'Партия с учеником' : 'Партия с тренером'));
  }
  // the coach's copy of a hall game: «Партии зала <дата>»
  function saveHallGame(v, created) {
    if (saved['h' + v.id]) return;
    saved['h' + v.id] = true;
    saveItem(hallBookName(created || Date.now()), onlineItem(v, 'Игровой зал'));
  }

  // ------------------------------------------------------------ the game on screen
  function stopGame() {
    if (game && game.close) game.close();
    if (game && game.stop) game.stop();
    tbClear(); game = null; gameKind = null; board = null; boardFor = null; viewPly = null; flip = false;
  }
  function startEngine(o) {
    stopGame();
    var t = window.__tetradPlayTest;
    var bot = t && Array.isArray(t.botMoves) ? scriptedBot(t.botMoves.slice(), t.botDelay) : createBot();
    gameKind = 'engine';
    game = createEngineGame(Object.assign({ bot: bot, me: myName(), onChange: onGameChange, onEnd: onEngineEnd }, o));
    lsSet(BOT_KEY, game.state);
    screen = 'game';
    render();
    game.start();
  }
  function onEngineEnd(st) {
    lsSet(BOT_KEY, null);
    sendSolo(st);
    var r = saveEngineGame(st);
    toast(resultText(st.result, st.reason, st.myColor) + (r ? ' Партия сохранена в «' + PLAY_BOOK + '».' + (r.item.shared ? ' Тренер её увидит.' : '') : ''));
    lockNow();
  }
  function onGameChange() {
    if (gameKind === 'engine' && game) { lsSet(BOT_KEY, game.view().live ? game.state : null); sendSolo(game.state); }
    if (shown() && (screen === 'game' || screen === 'watch')) updateGame(); else bar();
  }
  function openOnline(id) {
    if (game && gameKind === 'online' && game.id === id) { screen = 'game'; render(); return; }
    stopGame();
    gameKind = 'online';
    var g = createOnlineGame({
      backend: backend, id: id, clock: serverClock, me: { k: (role() === 'coach' ? 'c' : 's') + Math.random().toString(36).slice(2, 8), n: myName() },
      onChange: onGameChange, toast: toast,
      onEnd: function (v) {
        if (v.myColor) {
          var r = saveOnline(v);
          toast(resultText(v.result, v.reason, v.myColor) + (r ? ' Партия сохранена в «' + PLAY_BOOK + '».' : ''));
        }
        lockNow(); poll();
      }
    });
    g.id = id;
    game = g;
    screen = 'game';
    render();
    g.start().catch(function () { toast('Нет связи с облаком. Партия откроется, когда связь появится.'); });
  }

  // ------------------------------------------------------------ «Консультационная игра»
  // The board of the student without a pair against the engine: every move goes to the cloud (the score of
  // the teams, the coach's view). What was not sent is kept on the device and sent with the next poll.
  var soloSent = '', soloBusy = false;
  function sendSolo(st) {
    if (!st || !st.consult) return;
    var key = st.consult + ':' + st.ucis.length + ':' + st.result;
    if (key === soloSent) return;
    soloSent = key;
    lsSet(SOLO_KEY, { p_consult: st.consult, p_moves: st.ucis, p_white_ms: Math.round(st.white_ms || 0), p_black_ms: Math.round(st.black_ms || 0), p_result: st.result, p_reason: st.reason });
    flushSolo();
  }
  function flushSolo() {
    var p = lsGet(SOLO_KEY, null); if (!p || !backend || soloBusy) return;
    soloBusy = true;
    backend.rpc('consult_engine', p).then(function () {
      soloBusy = false;
      if (JSON.stringify(lsGet(SOLO_KEY, null)) === JSON.stringify(p)) lsSet(SOLO_KEY, null); else flushSolo();
    }, function () { soloBusy = false; });
  }
  function consultOf(v) { return v ? consults.filter(function (c) { return c.id === v.consult || c.boards.indexOf(v.id) >= 0; })[0] || null : null; }
  function closeTeam() { if (team) team.close(); team = null; teamScreen = null; }
  function openSolo(c) {
    if (game && gameKind === 'engine' && game.state.consult === c.id) { screen = 'game'; render(); return; }
    var e = c.engine; if (!e || !e.me || !e.live || !e.moves) return;
    var p = lsGet(SOLO_KEY, null), mine = p && p.p_consult === c.id && p.p_moves.length >= e.moves.length ? p : null; // not sent yet
    closeTeam();
    startEngine({ level: e.level, color: e.side, base: c.base_s, inc: 0, takebacks: 0, ucis: mine ? mine.p_moves : e.moves, white_ms: mine ? mine.p_white_ms : e.white_ms, black_ms: mine ? mine.p_black_ms : e.black_ms, consult: c.id });
  }
  // the common game is divided: everybody goes to the own board
  function toOwnBoard(c, before) {
    var b = c.boards.filter(function (x) { return x.me && x.live; })[0];
    if (b) { saved['opened' + b.id] = true; closeTeam(); openOnline(b.id); } else if (c.engine && c.engine.me && c.engine.live) openSolo(c); else return;
    if (before) toast('У одной команды осталось 5 минут: теперь каждый играет сам, с той же позиции.');
  }
  // own: a student who comes back after the division goes on to the own board, not to the score
  function openConsult(id, own) {
    saved['opened' + id] = true;
    if (!(team && team.id === id)) {
      if (game) stopGame();
      closeTeam();
      team = createConsult({
        backend: backend, id: id, clock: serverClock, me: { k: (role() === 'coach' ? 'c' : 's') + Math.random().toString(36).slice(2, 8), n: myName() }, toast: toast,
        onChange: function () { if (teamScreen && shown() && screen === 'consult') teamScreen.update(); },
        onPhase: function (c, before) {
          if (before === 'team') { lockNow(); poll(); }
          if ((before === 'team' || (!before && own)) && role() === 'student' && shown() && screen === 'consult' && c.phase === 'boards') toOwnBoard(c, before);
        },
        onGameEnd: function (v, c) {
          // the cloud gives the game to every student; here is the copy on this device
          saveItem(role() === 'coach' ? hallBookName(Date.now()) : PLAY_BOOK, onlineItem(v, 'Консультационная игра'));
          toast(resultText(v.result, v.reason, c.side) + ' Партия сохранена.');
        }
      });
      teamScreen = createConsultScreen({
        team: team, coach: role() === 'coach', host: host, toast: toast, openModal: openModal, errText: errText, playerHTML: playerHTML, movesHTML: movesHTML, lastOf: lastOf,
        fenAt: function (v, ply, full) { return full ? fenAt({ ucis: v.ucis, startFen: new Chess().fen(), fen: null }, ply, true) : fenAt(v, ply); },
        home: function () { screen = 'home'; closeTeam(); render(); poll(); },
        openBoard: function (b) { closeTeam(); openOnline(b); }, openSolo: function () { openSolo(team.view().info); },
        openHall: function (h) { closeTeam(); if (hallOf(h)) openHall(h); else poll().then(function () { openHall(h); }); }
      });
      team.start();
    }
    screen = 'consult';
    render();
  }
  function consultsHTML() {
    return consults.filter(function (c) { return role() === 'coach' || c.phase === 'team' || c.soloLive; }).map(function (c) {
      return '<div class="ban pl-live"><span class="dot-live"></span><strong>' + esc(c.title || 'Консультационная игра') + '</strong><span>' + (c.phase === 'team' ? 'команда против команды' : c.phase === 'boards' ? (c.soloLive ? 'ваша партия с движком' : 'играют один на один') : 'закончена') + '</span>' +
        '<div class="ban-act"><button class="btn primary" data-consult="' + esc(c.id) + '">' + (role() === 'coach' ? 'Открыть' : 'К игре') + '</button></div></div>';
    }).join('');
  }

  function lastOf(v, ply) {
    if (!ply) return null;
    var u = v.ucis[ply - 1];
    return u ? { from: u.slice(0, 2), to: u.slice(2, 4) } : null;
  }
  function fenAt(v, ply, replayAll) {
    if (!replayAll && (ply == null || ply >= v.ucis.length)) return v.fen;
    var g = new Chess(v.startFen);
    for (var i = 0; i < ply; i++) g.move({ from: v.ucis[i].slice(0, 2), to: v.ucis[i].slice(2, 4), promotion: v.ucis[i][4] });
    return g.fen();
  }
  function currentGame() { return screen === 'watch' ? watch[watchId] : game; }

  function gameHTML(v, watching) {
    return '<div class="gm">' +
      '<div class="gm-main">' +
      '<div class="gm-player" id="gm-top"></div>' +
      '<p class="gm-last" id="gm-last" aria-live="polite" hidden></p>' +
      '<div class="board-wrap gm-wrap" id="gm-wrap"></div>' +
      '<div class="gm-player" id="gm-bottom"></div>' +
      '</div>' +
      '<div class="gm-side">' +
      '<p class="gm-status" id="gm-status" aria-live="polite"></p>' +
      '<p class="hint-note gm-mode" id="gm-mode" hidden></p>' +
      '<div id="gm-offer"></div>' +
      '<div class="gm-moves" id="gm-moves" aria-label="Ходы партии"></div>' +
      '<div class="gm-nav"><button class="btn" data-gm="first" aria-label="К началу">⏮&#xFE0E;</button><button class="btn" data-gm="prev" aria-label="Ход назад">◀&#xFE0E;</button><button class="btn" data-gm="next" aria-label="Ход вперёд">▶&#xFE0E;</button><button class="btn" data-gm="last" aria-label="К последнему ходу">⏭&#xFE0E;</button></div>' +
      '<div class="gm-act" id="gm-act">' +
      '<button class="btn" data-gm="draw" id="gm-drawmode" aria-pressed="false" title="Стрелки и отметки только для вас: сопернику они не видны">Рисовать</button>' +
      '<button class="btn" data-gm="erase">Стереть</button>' +
      (!watching ? '<button class="btn" data-gm="takeback" id="gm-takeback" hidden title="Тренер решит, можно ли вернуть ваш последний ход (и ответ движка, если он был). Без тренера на связи вернуть ход нельзя.">' +
        '<span id="gm-takeback-t">Попросить вернуть ход</span> <span class="gm-tb-n" id="gm-takeback-n"></span></button>' : '') +
      '<button class="btn" data-gm="flip">Перевернуть</button>' +
      (watching ? '' : '<button class="btn" data-gm="offer" id="gm-offer-btn">Предложить ничью</button><button class="btn danger" data-gm="resign" id="gm-resign">Сдаться</button>') +
      '</div>' +
      '<div class="gm-over" id="gm-over" hidden></div>' +
      (watching ? '<button class="btn" data-gm="tohall">← Все доски зала</button>' : '') +
      '<p class="hint-note">' + (watching ? 'Вы смотрите партию: ходить и подсказывать нельзя.' : v.kind === 'engine' ? 'Во время партии нет оценки и подсказок. Стрелки и отметки — только для вас.' : 'Во время партии нет движка и подсказок. Стрелки и отметки видны только вам.') + '</p>' +
      '</div></div>';
  }
  function playerHTML(name, side, v, sub) {
    var c = v.clock, ms = side === 'w' ? c.w : c.b;
    var run = c.running === side, turn = v.live && v.turn === side;
    return '<span class="gm-dot ' + side + '" aria-hidden="true"></span><span class="gm-name">' + esc(name) + (sub ? ' <span class="hint-note">' + esc(sub) + '</span>' : '') + '</span>' +
      (c.on ? '<span class="gm-clock' + (run ? ' run' : '') + (ms < 20000 ? ' low' : '') + '" data-clock="' + side + '" aria-label="Часы ' + (side === 'w' ? 'белых' : 'чёрных') + '">' + fmtClock(ms) + '</span>'
        : (turn ? '<span class="gm-turn">ходит</span>' : ''));
  }
  function statusText(v, watching) {
    if (gameKind === 'online' || watching) {
      if (!v.loaded) return v.net === 'denied' ? 'Нет доступа к партии.' : 'Загружаю партию…';
      if (v.illegal) return 'В партии записан невозможный ход: партия остановлена на последней правильной позиции. Сообщите тренеру.';
    }
    if (!v.live) return v.status === 'live' ? 'Партия закрыта: прошло больше 12 часов.' : resultText(v.result, v.reason, watching ? null : v.myColor);
    var g = new Chess(v.fen), check = g.in_check() ? ' Шах!' : '';
    var t;
    if (watching || !v.myColor) t = 'Ход ' + (v.turn === 'w' ? 'белых' : 'чёрных') + '.';
    else if (v.takeback && v.takeback.pending) t = 'Просьба вернуть ход отправлена ' + (v.kind === 'engine' ? 'тренеру' : 'сопернику') + '. Ждём ответа…';
    else if (v.takeback && v.takeback.incoming) t = 'Соперник просит вернуть ход. Ответьте: «Принять» или «Отклонить».';
    else if (v.turn === v.myColor) t = v.pending ? 'Отправляю ход…' : 'Ваш ход.';
    else t = v.thinking ? 'Движок думает…' : 'Ход соперника.';
    if (v.net && v.net !== 'online' && v.net !== 'connecting') t += ' Нет связи, переподключаюсь…';
    else if (gameKind === 'online' && !watching && v.loaded && v.myColor && !v.opponentHere) t += ' Соперник пока не на связи.';
    if (v.takeback && v.takeback.note && !v.takeback.pending) t += ' ' + v.takeback.note;
    var pm = board && !watching && board.premove && board.premove();
    if (pm && v.turn !== v.myColor) t += ' Премув ' + pm.from + '–' + pm.to + ': сыграется сам. Чтобы отменить, нажмите на доску.';
    return t + check;
  }
  function movesHTML(v, ply) {
    var out = '';
    for (var i = 0; i < v.sans.length; i += 2) {
      out += '<span class="gm-mn">' + (i / 2 + 1) + '.</span>' +
        '<button class="gm-mv' + (ply === i + 1 ? ' cur' : '') + '" data-ply="' + (i + 1) + '">' + esc(fmt(v.sans[i])) + '</button>' +
        (v.sans[i + 1] ? '<button class="gm-mv' + (ply === i + 2 ? ' cur' : '') + '" data-ply="' + (i + 2) + '">' + esc(fmt(v.sans[i + 1])) + '</button>' : '');
    }
    return out || '<span class="hint-note gm-none">Ходов пока нет.</span>';
  }

  function ensureBoard(watching) {
    var wrap = $('#gm-wrap');
    if (!wrap) return null;
    var g = currentGame(), key = (watching ? 'w:' : 'g:') + (g && (g.id || (g.state && g.state.id)));
    if (board && boardFor === key && wrap.querySelector('.pb-board')) return board;
    wrap.innerHTML = '';
    boardFor = key;
    board = createPlayBoard(wrap, {
      side: function () { var cg = currentGame(); return !watching && cg ? cg.view().myColor : null; },
      canMove: function () {
        var cg = currentGame(); if (watching || !cg) return false;
        var v = cg.view();
        return v.live && viewPly == null && v.turn === v.myColor && !v.pending && !v.thinking && !v.illegal && !(v.takeback && (v.takeback.pending || v.takeback.incoming));
      },
      // a premove: the opponent is to move (the engine thinks / the other player), the live position is on the board
      canPremove: function () {
        var cg = currentGame(); if (watching || !cg) return false;
        var v = cg.view();
        return v.live && viewPly == null && !!v.myColor && v.turn !== v.myColor && v.loaded !== false && !v.illegal && !(v.takeback && (v.takeback.pending || v.takeback.incoming));
      },
      onPremove: function () { refreshStatus(); },
      onBlocked: function () {
        var cg = currentGame(); var v = cg && cg.view();
        if (v && v.live && viewPly != null) toast('Вы смотрите прошлый ход. Нажмите ⏭, чтобы вернуться к партии.');
      },
      onIllegal: function () { toast('Так пойти нельзя.'); },
      onMove: function (uci) {
        var cg = currentGame(); if (!cg) return;
        var r = cg.move(uci);
        if (r && typeof r.then === 'function') r.then(function () { updateGame(); });
        updateGame();
      }
    });
    return board;
  }
  function refreshStatus() {
    var g = currentGame(), el = $('#gm-status'); if (!g || !el) return;
    el.textContent = statusText(g.view(), screen === 'watch');
  }
  function updateGame() {
    var watching = screen === 'watch', g = currentGame();
    if (!g || !$('#gm-wrap')) return;
    var v = g.view(), b = ensureBoard(watching);
    if (viewPly != null && viewPly >= v.ucis.length) viewPly = null;
    var ply = viewPly == null ? v.ucis.length : viewPly;
    var me = watching ? null : v.myColor;
    var flipped = (me === 'b') !== flip;
    // the coach who watches, and everybody after the game, see the ordinary pieces
    var mode = watching || !v.live ? 'normal' : v.mode || 'normal';
    if (b) b.show({ fen: fenAt(v, viewPly), last: lastOf(v, ply), flipped: flipped, key: ply, mode: mode });
    var ml = $('#gm-last'), mh = $('#gm-mode'), lastT = mode !== 'blind' ? '' : !v.sans.length ? 'Ходов пока нет' : (v.turn === v.myColor ? 'Соперник: ' : 'Вы: ') + lastMoveText(v.sans.map(fmtLetters));
    ml.hidden = !lastT; if (ml.textContent !== lastT) ml.textContent = lastT;
    var hintT = watching && v.live && v.mode !== 'normal' ? (v.mode === 'blind' ? 'Ученики играют вслепую: у них доска без фигур.' : 'У учеников все фигуры ' + (v.mode === 'white' ? 'белые.' : 'чёрные.')) : modeHint(mode);
    mh.hidden = !hintT; if (mh.textContent !== hintT) mh.textContent = hintT;
    var topSide = flipped ? 'w' : 'b', botSide = flipped ? 'b' : 'w';
    var lvl = v.kind === 'engine' ? 'уровень ' + v.level : '';
    $('#gm-top').innerHTML = playerHTML(topSide === 'w' ? v.whiteName : v.blackName, topSide, v, v.kind === 'engine' && topSide !== v.myColor ? lvl : '');
    $('#gm-bottom').innerHTML = playerHTML(botSide === 'w' ? v.whiteName : v.blackName, botSide, v, v.kind === 'engine' && botSide !== v.myColor ? lvl : '');
    $('#gm-status').textContent = statusText(v, watching);
    var mv = $('#gm-moves');
    mv.innerHTML = movesHTML(v, ply);
    var cur = mv.querySelector('.cur'); if (cur && cur.scrollIntoView && viewPly == null) mv.scrollTop = mv.scrollHeight;
    var offer = $('#gm-offer'), oh = '';
    if (v.live && !watching && v.drawOffer && v.myColor) {
      oh = v.drawOffer === v.myColor ? '<p class="gm-offer-t">Вы предложили ничью. Ждём ответа.</p>'
        : '<div class="ban gm-offer-ban"><strong>Соперник предлагает ничью</strong><div class="ban-act"><button class="btn primary" data-gm="accept">Принять ничью</button><button class="btn" data-gm="decline">Отклонить</button></div></div>';
    } else if (watching && v.live && v.drawOffer) oh = '<p class="gm-offer-t">' + (v.drawOffer === 'w' ? 'Белые' : 'Чёрные') + ' предложили ничью.</p>';
    if (v.live && !watching && v.takeback && v.takeback.incoming && v.kind !== 'engine') {
      oh += '<div class="ban gm-offer-ban"><strong>Соперник просит вернуть ход</strong><div class="ban-act"><button class="btn primary" data-gm="tbyes">Принять</button><button class="btn" data-gm="tbno">Отклонить</button></div></div>';
    }
    if (offer.getAttribute('data-h') !== oh) { offer.innerHTML = oh; offer.setAttribute('data-h', oh); }
    var ob = $('#gm-offer-btn'); if (ob) { ob.hidden = v.kind === 'engine' || !v.live; ob.disabled = !!v.drawOffer || !v.loaded; }
    var tb = $('#gm-takeback');
    if (tb && v.kind !== 'engine') {
      // a game with a person: shown only when the cloud has the update (v.takeback.supported)
      var ot = v.takeback || { supported: false };
      tb.hidden = !v.live || !ot.supported;
      tb.disabled = !ot.can;
      tb.title = 'Соперник решит, можно ли вернуть ваш последний ход. Просить можно сразу после своего хода.';
      $('#gm-takeback-t').textContent = ot.pending ? 'Запрос отправлен…' : 'Попросить вернуть ход';
      $('#gm-takeback-n').textContent = !ot.supported ? '' : ot.wait > 0 ? '(через ' + ot.wait + ' с)' : '(осталось ' + ot.left + ')';
    }
    if (tb && g.takebackInfo) {
      var ti = g.takebackInfo();
      tb.hidden = !v.live || ti.max === 0;
      var noCoach = role() === 'student' && !(ctx.live && ctx.live.reachable());
      tb.disabled = !ti.can || noCoach;
      tb.title = noCoach ? NO_COACH + ' Кнопка включится, когда тренер подключится к уроку.' : 'Тренер решит, можно ли вернуть ваш последний ход (и ответ движка, если он был).';
      if (role() !== 'student') tb.title = 'Откатить ваш последний ход (и ответ движка, если он был).';
      $('#gm-takeback-t').textContent = ti.pending ? 'Запрос отправлен…' : role() === 'student' ? 'Попросить вернуть ход' : 'Вернуть ход';
      $('#gm-takeback-n').textContent = ti.left === null ? '' : '(осталось ' + ti.left + ')';
    }
    var rb = $('#gm-resign'); if (rb) { rb.hidden = !v.live; rb.disabled = v.kind !== 'engine' && !v.loaded; }
    var dm = $('#gm-drawmode'); if (dm && b) { dm.setAttribute('aria-pressed', String(b.drawMode())); dm.classList.toggle('on', b.drawMode()); }
    var over = $('#gm-over');
    if (!v.live && (v.loaded !== false)) {
      over.hidden = false;
      var oh2 = '<p class="gm-result">' + esc(resultText(v.result, v.reason, watching ? null : v.myColor)) + '</p><div class="ban-act">' +
        (watching ? '' : '<button class="btn primary" data-gm="review">Разобрать в тетради</button><button class="btn" data-gm="home">Новая партия</button>' + (consultOf(v) ? '<button class="btn" data-gm="team">Счёт команд</button>' : '')) + '</div>';
      if (over.getAttribute('data-h') !== oh2) { over.innerHTML = oh2; over.setAttribute('data-h', oh2); }
    } else { over.hidden = true; over.innerHTML = ''; over.removeAttribute('data-h'); }
    bar();
  }
  // only the clocks (every tick): no re-rendering of the board
  function updateClocks(other) {
    var g = currentGame(); if ((!g && !other) || !$('#gm-wrap')) return;
    var v = other || g.view();
    if (!v.clock.on) return;
    ['w', 'b'].forEach(function (s) {
      var el = document.querySelector('[data-clock="' + s + '"]'); if (!el) return;
      var ms = s === 'w' ? v.clock.w : v.clock.b;
      el.textContent = fmtClock(ms);
      el.classList.toggle('run', v.clock.running === s);
      el.classList.toggle('low', ms < 20000);
    });
  }

  function onGameClick(e) {
    var b = e.target.closest('[data-gm]'), m = e.target.closest('[data-ply]');
    var g = currentGame(); if (!g) return;
    var v = g.view();
    if (m) { var p = +m.getAttribute('data-ply'); viewPly = p >= v.ucis.length ? null : p; updateGame(); return; }
    if (!b) return;
    var a = b.getAttribute('data-gm');
    if (a === 'first') { viewPly = 0; }
    else if (a === 'prev') { var cur = viewPly == null ? v.ucis.length : viewPly; viewPly = Math.max(0, cur - 1); }
    else if (a === 'next') { if (viewPly != null) viewPly = viewPly + 1 >= v.ucis.length ? null : viewPly + 1; }
    else if (a === 'last') { viewPly = null; }
    else if (a === 'flip') { flip = !flip; }
    else if (a === 'draw') { if (board) board.setDrawMode(!board.drawMode()); }
    else if (a === 'erase') { if (board) board.clearDrawing(); }
    else if (a === 'tbyes' || a === 'tbno') {
      var yes = a === 'tbyes';
      g.answerTakeback(yes).then(function (r) { if (!r.ok) toast(r.text); else if (yes) { viewPly = null; if (board) board.cancelPremove(); toast('Ход возвращён.'); } updateGame(); }, function () { toast('Нет связи с облаком. Попробуйте ещё раз.'); });
      return;
    }
    else if (a === 'takeback') {
      askTakeback(g);
      return;
    }
    else if (a === 'resign') { confirmResign(); return; }
    else if (a === 'offer') { g.offerDraw().then(function () { toast('Ничья предложена.'); }, function (err) { toast(errText(err)); }); return; }
    else if (a === 'accept' || a === 'decline') { g.answerDraw(a === 'accept').catch(function (err) { toast(errText(err)); }); return; }
    else if (a === 'review') { review(v); return; }
    else if (a === 'team') { var tc = consultOf(v); if (tc) openConsult(tc.id); return; }
    else if (a === 'home') { stopGame(); screen = 'home'; render(); return; }
    else if (a === 'tohall') { screen = 'hall'; render(); return; }
    updateGame();
  }
  // «Попросить вернуть ход»: a request, not a button that undoes by itself. With a coach in the online lesson
  // the coach answers (a window with «Принять» / «Отклонить»); with nobody to ask the engine agrees by itself,
  // within the limit of the game (the number of takebacks goes to the coach with the game).
  var NO_COACH = 'Тренера нет на связи — вернуть ход нельзя.';
  var tbReq = null; // {id, timer} of the request that waits for the coach
  function tbClear() { if (tbReq) { clearTimeout(tbReq.timer); tbReq = null; } }
  function afterTakeback() { viewPly = null; if (board) board.cancelPremove(); }
  function askTakeback(g) {
    if (g && !g.takebackInfo && g.askTakeback) {
      // a game with a person: a request to the opponent (the server takes the move back after «Принять»)
      if (board) board.cancelPremove();
      g.askTakeback().then(function (r) { toast(r.ok ? 'Просьба отправлена сопернику.' : r.text); updateGame(); }, function () { toast('Нет связи с облаком. Попробуйте ещё раз.'); });
      return;
    }
    if (!g || !g.takebackInfo) return;
    var ti = g.takebackInfo();
    if (!ti.can) { toast(ti.pending ? 'Запрос уже отправлен. Ждём ответа.' : 'Вернуть ход нельзя.'); return; }
    var live = ctx.live;
    // a student needs the coach's answer; without the coach on line the request is refused
    if (role() === 'student' && !(live && live.reachable())) { toast(NO_COACH); return; }
    if (live && live.reachable() && role() === 'student') {
      var id = 'tb' + Math.random().toString(36).slice(2, 10);
      if (g.takebackAsk(id)) {
        if (!live.ask(g.state.id, g.state.ucis.length)) { g.takebackExpire(id); toast('Не удалось отправить запрос. Попробуйте ещё раз.'); return; }
        tbReq = { id: id, timer: setTimeout(function () { var r = tbReq; tbReq = null; if (r && game && game.takebackExpire) game.takebackExpire(r.id); }, 90000) };
        toast('Запрос отправлен тренеру.');
      }
      return;
    }
    // a coach, or a person without an account, plays for himself: no request, only the limit of the game
    if (g.takeback()) { afterTakeback(); toast('Ход возвращён. Ваш ход.'); updateGame(); }
  }
  // the student's side: the coach's answer came over the lesson channel
  function takebackAnswered(a) {
    if (!tbReq || !game || gameKind !== 'engine' || !game.state || game.state.id !== a.g) return;
    var id = tbReq.id; tbClear();
    if (game.takebackAnswer(id, !!a.ok)) { if (a.ok) afterTakeback(); toast(a.ok ? 'Тренер разрешил. Ход возвращён.' : 'Тренер отклонил просьбу вернуть ход.'); }
  }
  // the coach's side: a student asks, whatever screen the coach is on
  var tbAsked = {};
  function takebackAsked(r) {
    var key = r.k; // one open question per student: a new one replaces the old window
    if (tbAsked[key]) tbAsked[key].close();
    var m = openModal('<h3>Просьба вернуть ход</h3><p><b>' + esc(r.n || 'Ученик') + '</b> играет с движком и просит вернуть свой последний ход' + (r.ply ? ' (ход № ' + Math.ceil(r.ply / 2) + ')' : '') + '. Если разрешить, ход и ответ движка откатятся.</p>' +
      '<div class="modal-act"><button class="btn" id="tb-no">Отклонить</button><button class="btn primary" id="tb-yes">Принять</button></div>');
    tbAsked[key] = m;
    function answer(ok) { delete tbAsked[key]; m.close(); if (ctx.live) ctx.live.answer(r.k, r.g, ok); toast(ok ? 'Ход ученику возвращён.' : 'Просьба отклонена.'); }
    m.el.querySelector('#tb-yes').addEventListener('click', function () { answer(true); });
    m.el.querySelector('#tb-no').addEventListener('click', function () { answer(false); });
  }
  function confirmResign() {
    var m = openModal('<h3>Сдаться?</h3><p>Партия закончится, победа — сопернику.</p><div class="modal-act"><button class="btn" data-close>Играть дальше</button><button class="btn danger" id="gm-resign-yes">Сдаться</button></div>');
    m.el.querySelector('#gm-resign-yes').addEventListener('click', function () {
      m.close();
      var g = game; if (!g) return;
      var r = g.resign();
      if (r && r.catch) r.catch(function (err) { toast(errText(err)); });
      updateGame();
    });
  }
  // after the game: open the saved copy on the board of «Тетрадь» (analysis is allowed again)
  function review(v) {
    var name = PLAY_BOOK, id = (v.kind === 'engine' ? 'pe-' : 'gm-') + v.id;
    var book = ctx.S.books.filter(function (b) { return b.name === name && !b.remote; })[0];
    var item = book && book.items.filter(function (x) { return x.id === id; })[0];
    if (!item) { toast('Партия ещё не сохранена.'); return; }
    stopGame(); screen = 'home';
    leaveOk = true;
    nav.go('tetrad', null, { force: true });
    leaveOk = false;
    ctx.openItem(book, item);
  }

  // ------------------------------------------------------------ home screen
  function segHTML(name, list, cur) {
    return '<div class="seg wrap pl-seg" role="group">' + list.map(function (x) {
      return '<button class="btn' + (String(x[0]) === String(cur) ? ' on' : '') + '" data-' + name + '="' + esc(x[0]) + '" aria-pressed="' + (String(x[0]) === String(cur)) + '">' + esc(x[1]) + '</button>';
    }).join('') + '</div>';
  }
  function tcSelect(id, cur) {
    return '<select id="' + id + '" class="pl-tc" aria-label="Контроль времени">' + TIME_CONTROLS.map(function (t) {
      return '<option value="' + t.id + '"' + (t.id === cur ? ' selected' : '') + '>' + esc(t.id === 'none' ? 'Без часов' : t.label + ' (' + Math.round(t.base / 60) + ' мин + ' + t.inc + ' с за ход)') + '</option>';
    }).join('') + '</select>';
  }
  function field(label, control) { return '<div class="pm-field"><span class="pm-label">' + label + '</span>' + control + '</div>'; }
  function stepsHTML(id) {
    var l = modeSteps(id, role() === 'coach');
    return !l.length ? '' : id === 'teams' ? '<ol class="pm-steps">' + l.map(function (x) { return '<li>' + x + '</li>'; }).join('') + '</ol>' : '<p class="pm-about">' + l.join(' ') + '</p>';
  }
  function engineCardHTML(id) {
    var p = prefs();
    return '<section class="pm-set" id="pl-engine"><h3>' + (id === 'engine-blind' ? 'Вслепую с движком' : 'Партия с движком') + '</h3>' + stepsHTML(id) +
      field('Сила движка: <span id="pl-level-name">уровень ' + p.level + ', ' + esc(LEVEL_NAMES[p.level]) + '</span>', segHTML('level', LEVELS.map(function (l) { return [l.n, String(l.n)]; }), p.level)) +
      field('Вы играете', segHTML('color', [['w', 'Белыми'], ['b', 'Чёрными'], ['r', 'Случайно']], p.color)) +
      field('Часы', tcSelect('pl-tc', p.tc)) +
      (role() === 'student' ? '' : field('Вернуть ход', '<select id="pl-tb" class="pl-tc" aria-label="Сколько раз можно вернуть ход">' +
        [['inf', 'без ограничений'], ['3', 'до 3 раз за партию'], ['1', '1 раз за партию'], ['0', 'нельзя']].map(function (x) { return '<option value="' + x[0] + '"' + (x[0] === String(p.takebacks) ? ' selected' : '') + '>' + x[1] + '</option>'; }).join('') + '</select>')) +
      '<button class="btn primary pm-go" id="pl-engine-go">Начать партию</button>' +
      (role() === 'student' ? '<p class="hint-note">Партия придёт тренеру, когда закончится.</p>' : '') + '</section>';
  }
  function studentOptions(list, cur) {
    return list.map(function (s) { return '<option value="' + esc(s.id) + '"' + (s.id === cur ? ' selected' : '') + '>' + esc(s.nick) + (s.bound_at ? '' : ' (ещё не вошёл)') + '</option>'; }).join('');
  }
  function challengeCardHTML() {
    var p = prefs(), list = students || [];
    var inv = my.invites.filter(function (x) { return x.status === 'invited' || x.status === 'declined'; });
    return '<section class="pm-set" id="pl-challenge"><h3>Партия с учеником</h3>' +
      (studentsErr ? '<p class="status bad">' + esc(studentsErr) + '</p>' :
        !students ? '<p class="hint-note">Загружаю учеников…</p>' :
        !list.length ? '<p class="hint-note">Учеников пока нет. Добавьте их в разделе «Ученики».</p>' :
        field('Ученик', '<select id="pl-student" aria-label="Ученик">' + studentOptions(list, p.sStudent) + '</select>') +
        field('Ученик играет', segHTML('scolor', [['w', 'Белыми'], ['b', 'Чёрными'], ['r', 'Случайно']], p.sColor)) +
        field('Часы', tcSelect('pl-stc', p.sTc)) +
        '<button class="btn primary pm-go" id="pl-challenge-go">Вызвать на партию</button>') +
      invitesHTML(inv) + '</section>';
  }
  function invitesHTML(inv) {
    return (inv.length ? '<div class="pl-invites">' + inv.map(function (x) {
        return '<div class="pl-inv"><span><b>' + esc(x.nick) + '</b> · ' + esc(tcLabel(x.base_s, x.inc_s)) + ' · ' + (x.status === 'declined' ? 'отказался' : 'ждём ответа…') + '</span>' +
          (x.status === 'invited' ? '<button class="btn" data-cancel="' + esc(x.id) + '">Отменить</button>' : '') + '</div>';
      }).join('') + '</div>' : '');
  }
  // the ways to play of a group: the coach goes on to the students, the others read what it is
  function groupCardHTML(id) {
    var r = role(), p = prefs(), name = modeName(id);
    return '<section class="pm-set" id="' + (id === 'teams' ? 'pl-teams' : id === 'challenge' ? 'pl-challenge-info' : 'pl-hall') + '"><h3>' + name + '</h3>' + stepsHTML(id) +
      (r !== 'coach' ? '<p class="pm-who">' + (r === 'student' ? 'Эту игру начинает тренер. Когда он начнёт, вверху появится кнопка, чтобы войти в игру.' : 'Нужен аккаунт: тренер начинает игру, ученики получают её у себя. Войти можно в разделе «Профиль».') + '</p>' :
        (id === 'hall-colour' ? field('Какими фигурами играют оба', segHTML('hcolour', [['white', 'Все белые'], ['black', 'Все чёрные']], p.hColour)) : '') +
        (id === 'teams' ? '<button class="btn primary pm-go" id="pl-team-new">Собрать команды</button><p class="hint-note">Нужно от 3 до 16 учеников.</p>'
          : '<button class="btn primary pm-go" id="pl-hall-new">Выбрать учеников</button>')) + '</section>';
  }
  function modeName(id) { return groupModes(role() === 'coach').concat(engineModes()).filter(function (m) { return m.id === id; })[0].name; }
  function setHTML(id) {
    return id === 'engine' || id === 'engine-blind' ? engineCardHTML(id) : id === 'challenge' && role() === 'coach' ? challengeCardHTML() : groupCardHTML(id);
  }
  function modeListHTML(title, list, cur) {
    return '<h3 class="pm-h">' + title + '</h3><div class="pm-list">' + list.map(function (m) {
      return '<button class="pm-mode" data-mode="' + m.id + '" aria-pressed="' + (m.id === cur) + '">' + m.art + '<span class="pm-text"><b>' + m.name + '</b><span>' + m.line + '</span></span></button>';
    }).join('') + '</div>';
  }
  // the calls that wait for an answer: also seen when another way is chosen (on a phone: in the list)
  function callsHTML(cur) {
    var inv = my.invites.filter(function (x) { return x.status === 'invited' || x.status === 'declined'; });
    return !inv.length ? '' : '<div class="pm-calls' + (cur === 'challenge' ? ' here' : '') + '"><h3 class="pm-h">Ваши вызовы</h3>' + invitesHTML(inv) + '</div>';
  }
  function hallsHTML() {
    return !my.halls.length ? '' : '<h3 class="pm-h">Ваши залы</h3><div class="pm-halls">' + my.halls.map(function (h) {
      var live = h.games.filter(function (g) { return g.live; }).length;
      return '<div class="pl-inv"><span><b>' + esc(h.title || 'Зал') + '</b>, ' + esc(tcLabel(h.base_s, h.inc_s)) + ', пар: ' + h.games.length + (live ? ', идёт: ' + live : ', все закончили') + '</span><button class="btn" data-hall="' + esc(h.id) + '">Открыть</button></div>';
    }).join('') + '</div>';
  }
  function topHTML() {
    var html = '';
    // an unfinished game against the engine (this device)
    if (game && gameKind === 'engine' && gameLive()) html += '<div class="ban"><strong>Идёт партия с движком</strong><div class="ban-act"><button class="btn primary" data-open="engine">Продолжить</button></div></div>';
    html += consultsHTML();
    my.games.forEach(function (g) {
      if (game && gameKind === 'online' && game.id === g.id && gameLive()) return;
      html += '<div class="ban pl-live"><span class="dot-live"></span><strong>' + (g.kind === 'room' ? 'Игровой зал: ' : '') + 'партия против ' + esc(g.opponent) + '</strong><span>' + (g.color === 'w' ? 'вы белыми' : 'вы чёрными') + ' · ' + esc(tcLabel(g.base_s, g.inc_s)) + '</span>' +
        '<div class="ban-act"><button class="btn primary" data-open="' + esc(g.id) + '">' + (game && game.id === g.id ? 'К партии' : 'Играть') + '</button></div></div>';
    });
    if (role() === 'student') {
      my.invites.forEach(function (x) {
        html += '<div class="ban pl-invite"><strong>Тренер' + (x.coach_name ? ' ' + esc(x.coach_name) : '') + ' вызывает вас на партию</strong><span>' + (x.color === 'w' ? 'вы белыми' : 'вы чёрными') + ' · ' + esc(tcLabel(x.base_s, x.inc_s)) + '</span>' +
          '<div class="ban-act"><button class="btn primary" data-accept="' + esc(x.id) + '">Принять</button><button class="btn" data-decline="' + esc(x.id) + '">Отказаться</button></div></div>';
      });
      if (my.bye && !my.games.length) {
        html += '<div class="ban"><strong>Игровой зал' + (my.bye.title ? ' «' + esc(my.bye.title) + '»' : '') + '</strong><span>' + (my.bye.mode === 'engine' ? 'В этом туре у вас нет пары: сыграйте с движком.' : 'В этом туре у вас нет пары: вы отдыхаете.') + '</span></div>';
      }
    }
    return html;
  }
  function renderHome() {
    var r = role(), h = host(), cur = cleanModeId(prefs().pick);
    var engine = modeListHTML('С движком', engineModes(), cur);
    var people = modeListHTML(r === 'coach' ? 'С учениками' : 'Начинает тренер', groupModes(r === 'coach'), cur);
    var html = '<h2 class="page-h">Играть</h2>' + topHTML() +
      (myErr && r !== 'local' ? '<p class="status warn">' + esc(myErr) + '</p>' : '') +
      '<div class="pm' + (picked ? ' picked' : '') + '"><div class="pm-pick">' + (r === 'coach' ? people + engine : engine + people) + (r === 'coach' ? callsHTML(cur) + hallsHTML() : '') + '</div>' +
      '<div class="pm-side"><button class="btn pm-back" data-mode-back>← Все режимы</button>' + setHTML(cur) + '</div></div>';
    // drawn again only when something changed: a list that is open stays open, the keyboard keeps its place
    if (homeHTML !== html || !h.querySelector('.pm')) { h.innerHTML = html; homeHTML = html; }
    if (r === 'coach' && students === null && backend) loadStudents();
  }
  function loadStudents() {
    studentsErr = null;
    students = null;
    // the cloud is not connected yet (the first moments after the start): setCloud() loads them
    if (!backend) return;
    backend.listStudents().then(function (l) { students = (l || []).filter(function (s) { return s && s.id; }); afterStudents(); })
      .catch(function (e) { students = []; studentsErr = errText(e); afterStudents(); });
  }

  // the list arrived (or failed): the screen that waits for it is drawn again (the home screen, the hall setup)
  function afterStudents() { if (shown() && (screen === 'home' || screen === 'hallsetup')) render(); }

  function onHomeClick(e) {
    var b;
    if ((b = e.target.closest('[data-level]'))) { setPrefs({ level: +b.getAttribute('data-level') }); renderHome(); return; }
    if ((b = e.target.closest('[data-color]'))) { setPrefs({ color: b.getAttribute('data-color') }); renderHome(); return; }
    if ((b = e.target.closest('[data-mode]'))) {
      var mid = b.getAttribute('data-mode');
      setPrefs({ pick: mid }); picked = true; renderHome();
      // the keyboard stays on the chosen way; on a phone the list gives its place to the settings
      var back = $('[data-mode-back]'), here = $('[data-mode="' + mid + '"]');
      if (back && back.offsetParent) { back.scrollIntoView({ block: 'nearest' }); back.focus(); } else if (here) here.focus();
      return;
    }
    if (e.target.closest('[data-mode-back]')) { picked = false; renderHome(); var was = $('[data-mode="' + cleanModeId(prefs().pick) + '"]'); if (was) was.focus(); return; }
    if ((b = e.target.closest('[data-hcolour]'))) { setPrefs({ hColour: b.getAttribute('data-hcolour') }); renderHome(); return; }
    if ((b = e.target.closest('[data-scolor]'))) { setPrefs({ sColor: b.getAttribute('data-scolor') }); renderHome(); return; }
    if (e.target.closest('#pl-engine-go')) {
      var p = prefs(), tc = tcById(($('#pl-tc') || {}).value || p.tc);
      setPrefs({ tc: tc.id });
      var color = p.color === 'r' ? (Math.random() < 0.5 ? 'w' : 'b') : p.color;
      var tbv = role() === 'student' ? '3' : String(($('#pl-tb') || {}).value || p.takebacks);
      setPrefs({ takebacks: tbv });
      beforeNewGame(function () { startEngine({ level: p.level, color: color, mode: cleanModeId(p.pick) === 'engine-blind' ? 'blind' : 'normal', base: tc.base, inc: tc.inc, takebacks: tbv === 'inf' ? null : +tbv }); });
      return;
    }
    if (e.target.closest('#pl-challenge-go')) { sendChallenge(e.target.closest('#pl-challenge-go')); return; }
    if ((b = e.target.closest('[data-cancel]'))) {
      backend.rpc('play_cancel', { p_game: b.getAttribute('data-cancel') }).then(poll, function (err) { toast(errText(err)); });
      return;
    }
    if (e.target.closest('#pl-hall-new')) { var hm = cleanModeId(prefs().pick); openHallSetup(false, hm === 'hall-blind' ? 'blind' : hm === 'hall-colour' ? prefs().hColour : 'normal'); return; }
    if (e.target.closest('#pl-team-new')) { openHallSetup(true); return; }
    if ((b = e.target.closest('[data-consult]'))) { var cid = b.getAttribute('data-consult'); beforeNewGame(function () { openConsult(cid, role() === 'student'); }); return; }
    if ((b = e.target.closest('[data-hall]'))) { openHall(b.getAttribute('data-hall')); return; }
    if ((b = e.target.closest('[data-open]'))) { var id = b.getAttribute('data-open'); if (id === 'engine') { screen = 'game'; render(); } else beforeNewGame(function () { openOnline(id); }); return; }
    if ((b = e.target.closest('[data-accept]'))) { var acc = b.getAttribute('data-accept'); beforeNewGame(function () { respond(acc, true); }); return; }
    if ((b = e.target.closest('[data-decline]'))) { respond(b.getAttribute('data-decline'), false); }
  }
  function sendChallenge(btn) {
    var sid = ($('#pl-student') || {}).value, p = prefs(), tc = tcById(($('#pl-stc') || {}).value || p.sTc);
    if (!sid) return;
    setPrefs({ sStudent: sid, sTc: tc.id });
    btn.disabled = true;
    backend.rpc('play_challenge', { p_student: sid, p_color: p.sColor, p_base: tc.base, p_inc: tc.inc }).then(function (r) {
      btn.disabled = false;
      if (!r || !r.ok) { toast(ERRORS[r && r.error] || 'Не удалось отправить вызов.'); return; }
      toast('Вызов отправлен. Партия начнётся, когда ученик нажмёт «Принять».');
      poll();
    }, function (err) { btn.disabled = false; toast(errText(err)); });
  }
  // A new game while a game against the engine is going on: ask first (user's decision, audit A13).
  // «Прервать» ends the old game without a result (it is not saved and does not come back after a
  // reload); «Вернуться к партии» goes back to it.
  function beforeNewGame(go) {
    if (!(game && gameKind === 'engine' && gameLive())) { go(); return; }
    var m = openModal('<h3>Прервать текущую партию?</h3><p>Идёт партия с движком. Если начать новую, текущая закончится без результата и не сохранится.</p>' +
      '<div class="modal-act"><button class="btn primary" id="pl-keep">Нет, вернуться к партии</button><button class="btn danger" id="pl-abort">Прервать</button></div>');
    m.el.querySelector('#pl-keep').addEventListener('click', function () { m.close(); screen = 'game'; if (!shown()) nav.go('play', null, { force: true }); render(); });
    m.el.querySelector('#pl-abort').addEventListener('click', function () { m.close(); stopGame(); lsSet(BOT_KEY, null); lockNow(); go(); });
  }
  function respond(id, yes) {
    backend.rpc('play_respond', { p_game: id, p_accept: yes }).then(function (r) {
      if (!r || !r.ok) { toast(ERRORS[r && r.error] || 'Не получилось.'); poll(); return; }
      if (yes) { if (!shown()) nav.go('play'); openOnline(id); } else toast('Вы отказались от партии.');
      poll();
    }, function (err) { toast(errText(err)); });
  }

  // ------------------------------------------------------------ coach: the hall
  var homeHTML = '';
  var picked = false; // on a phone: the settings of the chosen way are open instead of the list
  var teams = false; // the setup screen makes a consultation game instead of an ordinary hall
  var hallMode = 'normal'; // how the students of the next hall see the pieces (modes.js)
  function openHallSetup(asTeams, mode) {
    teams = asTeams; hallMode = cleanMode(mode); screen = 'hallsetup'; pairsState = null; render();
    if (!students) loadStudents();
  }
  function nickOf(id) { var s = (students || []).filter(function (x) { return x.id === id; })[0]; return s ? s.nick : '?'; }
  function hallSetupHTML() {
    var p = prefs(), list = students || [];
    var picked = pairsState ? pairsState.ids : [];
    var html = '<h2 class="page-h">' + (teams ? 'Консультационная игра' : { normal: 'Игровой зал', blind: 'Вслепую в парах' }[hallMode] || 'Одним цветом') + '</h2><button class="btn" data-hs="back">← Назад</button>';
    if (!students) return html + '<p class="hint-note">Загружаю учеников…</p>';
    if (studentsErr) return html + '<p class="status bad">' + esc(studentsErr) + '</p>';
    if (!list.length) return html + '<p class="hint-note">Учеников пока нет. Добавьте их в разделе «Ученики».</p>';
    html += '<section class="play-card"><h3>1. Кто играет</h3><div class="pl-pick">' + list.map(function (s) {
      return '<label class="chk"><input type="checkbox" data-hs-s="' + esc(s.id) + '"' + (picked.indexOf(s.id) >= 0 || (!pairsState && s.bound_at) ? ' checked' : '') + '> ' + esc(s.nick) + (s.bound_at ? '' : ' <span class="hint-note">(ещё не вошёл)</span>') + '</label>';
    }).join('') + '</div><button class="btn" data-hs="pair">' + (teams ? 'Составить команды' : 'Расставить пары') + '</button></section>';
    if (pairsState && teams) return html + teamSetupHTML();
    if (pairsState) {
      var opts = function (cur) { return pairsState.ids.map(function (id) { return '<option value="' + esc(id) + '"' + (id === cur ? ' selected' : '') + '>' + esc(nickOf(id)) + '</option>'; }).join(''); };
      html += '<section class="play-card"><h3>2. Пары</h3><p class="hint-note">Слева — белые. Ученика можно поменять в любом месте: он поменяется местами с тем, кто там стоял.</p><div class="hs-pairs">' +
        pairsState.pairs.map(function (pr, i) {
          return '<div class="hs-pair"><span class="hs-n">' + (i + 1) + '</span><select data-slot="' + i + ':w" aria-label="Пара ' + (i + 1) + ', белые">' + opts(pr.w) + '</select><span aria-hidden="true">—</span>' +
            '<select data-slot="' + i + ':b" aria-label="Пара ' + (i + 1) + ', чёрные">' + opts(pr.b) + '</select><button class="btn" data-swap="' + i + '" aria-label="Поменять цвета в паре ' + (i + 1) + '">⇄</button></div>';
        }).join('') + '</div>' +
        (pairsState.bye ? '<div class="hs-bye"><span>Без пары:</span><select data-slot="bye" aria-label="Без пары">' + opts(pairsState.bye) + '</select>' +
          segHTML('byemode', [['rest', 'Отдыхает'], ['engine', 'Играет с движком']], pairsState.byeMode) + '</div>' : '') +
        '</section><section class="play-card"><h3>3. Игра</h3>' + (hallMode === 'white' || hallMode === 'black' ? segHTML('hmode', [['white', 'Все белые'], ['black', 'Все чёрные']], hallMode) : '') +
        '<p class="hint-note" id="hs-mode">' + ({ normal: 'Обычная партия.', blind: 'Ученики играют без фигур на доске: ход соперника написан словами. Вы видите фигуры.' }[hallMode] || 'Ученики видят все фигуры одного цвета и запоминают, где чьи. Вы видите обычные цвета.') + '</p><label class="pl-field"><span class="hint-note">Часы:</span>' + tcSelect('hs-tc', p.hTc) + '</label>' +
        '<label class="pl-field"><span class="hint-note">Название (необязательно):</span><input id="hs-title" maxlength="80" placeholder="Например: Среда, 1 тур" value="' + esc(pairsState.title || '') + '"></label>' +
        '<p class="status" id="hs-st"></p><button class="btn primary" data-hs="start">Запустить зал</button></section>';
    }
    return html;
  }
  // the teams: the left column is white, the right one black; a row is a pair after the division
  function teamOf(s) { return pairsState.pairs.map(function (p) { return p[s]; }).concat(pairsState.bye && pairsState.byeSide === s ? [pairsState.bye] : []); }
  function capOf(s) { var l = teamOf(s), c = pairsState.caps[s]; return l.indexOf(c) >= 0 ? c : l[0]; }
  function teamSetupHTML() {
    var p = prefs(), list = function (ids, cur) { return ids.map(function (id) { return '<option value="' + esc(id) + '"' + (id === cur ? ' selected' : '') + '>' + esc(nickOf(id)) + '</option>'; }).join(''); };
    var S = pairsState;
    return '<section class="play-card"><h3>2. Команды</h3><p class="hint-note">Слева команда белых, справа команда чёрных. В одной строке те, кто сыграет друг с другом, когда у команды останется 5 минут.</p><div class="hs-pairs">' +
      S.pairs.map(function (pr, i) {
        return '<div class="hs-pair"><span class="hs-n">' + (i + 1) + '</span><select data-slot="' + i + ':w" aria-label="Белые, место ' + (i + 1) + '">' + list(S.ids, pr.w) + '</select><span aria-hidden="true">—</span><select data-slot="' + i + ':b" aria-label="Чёрные, место ' + (i + 1) + '">' + list(S.ids, pr.b) + '</select></div>';
      }).join('') + '</div>' +
      (S.bye ? '<div class="hs-bye"><span>Без пары:</span><select data-slot="bye" aria-label="Без пары">' + list(S.ids, S.bye) + '</select></div>' +
        '<p class="hint-note">За какую команду:</p>' + segHTML('byeside', [['w', 'За белых'], ['b', 'За чёрных']], S.byeSide) +
        '<p class="hint-note">С кем он доиграет один:</p>' + segHTML('solo', [['engine', 'С движком'], ['coach', 'С тренером']], p.soloMode) +
        (p.soloMode === 'engine' ? '<p class="hint-note">Уровень движка: ' + esc(LEVEL_NAMES[p.soloLevel]) + '</p>' + segHTML('sololevel', LEVELS.map(function (l) { return [l.n, String(l.n)]; }), p.soloLevel) : '') : '') +
      '<div class="ct-caps">' + ['w', 'b'].map(function (s) { return '<label class="pl-field"><span class="hint-note">Капитан ' + (s === 'w' ? 'белых' : 'чёрных') + ':</span><select class="pl-tc" data-cap="' + s + '">' + list(teamOf(s), capOf(s)) + '</select></label>'; }).join('') + '</div>' +
      '</section><section class="play-card"><h3>3. Игра</h3><label class="pl-field"><span class="hint-note">Время на команду:</span><select id="hs-team-min" class="pl-tc">' +
      TEAM_TIMES.map(function (m) { return '<option value="' + m + '"' + (m === +p.teamMin ? ' selected' : '') + '>' + m + ' минут</option>'; }).join('') + '</select></label>' +
      '<label class="pl-field"><span class="hint-note">Название (необязательно):</span><input id="hs-title" maxlength="60" placeholder="Например: Среда" value="' + esc(S.title || '') + '"></label>' +
      '<p class="status" id="hs-st"></p><button class="btn primary" data-hs="start">Начать игру</button></section>';
  }
  function startTeams(btn) {
    var st = $('#hs-st'), p = prefs(), S = pairsState, odd = !!S.bye;
    btn.disabled = true; st.className = 'status'; st.textContent = 'Запускаю…';
    backend.rpc('consult_start', { p_title: cleanName(S.title, 60), p_base: p.teamMin * 60, p_white: teamOf('w'), p_black: teamOf('b'), p_white_cap: capOf('w'), p_black_cap: capOf('b'),
      p_solo_mode: odd ? p.soloMode : null, p_solo_level: odd && p.soloMode === 'engine' ? p.soloLevel : null }).then(function (r) {
      if (!r || !r.ok) { btn.disabled = false; st.className = 'status bad'; st.textContent = ERRORS[r && r.error] || 'Не удалось начать игру.'; return; }
      toast('Игра началась. Ученики увидят её в «Играть».');
      openConsult(r.id); poll();
    }, function (e) { btn.disabled = false; st.className = 'status bad'; st.textContent = /consult_start|PGRST202|42883/.test(String(e && (e.message || e.code))) ? 'Консультационная игра ещё не включена в облаке: нужно обновление облака.' : errText(e); });
  }
  function onHallSetupClick(e) {
    var tb = e.target.closest('[data-byeside],[data-solo],[data-sololevel]');
    if (tb && pairsState) {
      if (tb.hasAttribute('data-byeside')) pairsState.byeSide = tb.getAttribute('data-byeside');
      else if (tb.hasAttribute('data-solo')) setPrefs({ soloMode: tb.getAttribute('data-solo') });
      else setPrefs({ soloLevel: +tb.getAttribute('data-sololevel') });
      render(); return;
    }
    var b = e.target.closest('[data-hs]'), sw = e.target.closest('[data-swap]'), bm = e.target.closest('[data-byemode]'), hm = e.target.closest('[data-hmode]');
    if (hm && pairsState) { hallMode = hm.getAttribute('data-hmode'); render(); return; }
    if (sw && pairsState) { var pr = pairsState.pairs[+sw.getAttribute('data-swap')]; var t = pr.w; pr.w = pr.b; pr.b = t; render(); return; }
    if (bm && pairsState) { pairsState.byeMode = bm.getAttribute('data-byemode'); render(); return; }
    if (!b) return;
    var a = b.getAttribute('data-hs');
    if (a === 'back') { screen = 'home'; render(); return; }
    if (a === 'pair') {
      var ids = Array.prototype.filter.call(host().querySelectorAll('[data-hs-s]'), function (c) { return c.checked; }).map(function (c) { return c.getAttribute('data-hs-s'); });
      if (ids.length < 2) { toast('Выберите хотя бы двух учеников.'); return; }
      if (teams && (ids.length < 3 || ids.length > 16)) { toast('Для команд нужно от 3 до 16 учеников.'); return; }
      var pu = pairUp(ids);
      pairsState = { ids: ids, pairs: pu.pairs, bye: pu.bye, byeMode: 'rest', title: pairsState ? pairsState.title : '', byeSide: 'w', caps: {} };
      render(); return;
    }
    if (a === 'start') { if (teams) startTeams(b); else startHall(b); }
  }
  function onHallSetupChange(e) {
    var s = e.target.closest('[data-slot]');
    if (s && pairsState) {
      var slot = s.getAttribute('data-slot'), val = s.value;
      var get = function (k) { if (k === 'bye') return pairsState.bye; var x = k.split(':'); return pairsState.pairs[+x[0]][x[1]]; };
      var set = function (k, v) { if (k === 'bye') pairsState.bye = v; else { var x = k.split(':'); pairsState.pairs[+x[0]][x[1]] = v; } };
      var old = get(slot);
      var keys = pairsState.pairs.reduce(function (a, p, i) { return a.concat([i + ':w', i + ':b']); }, []).concat(pairsState.bye ? ['bye'] : []);
      keys.forEach(function (k) { if (k !== slot && get(k) === val) set(k, old); });
      set(slot, val);
      render();
    }
    if (e.target.id === 'hs-title' && pairsState) pairsState.title = e.target.value;
    if (e.target.id === 'hs-team-min') setPrefs({ teamMin: +e.target.value });
    if (e.target.hasAttribute('data-cap') && pairsState) pairsState.caps[e.target.getAttribute('data-cap')] = e.target.value;
    if (e.target.id === 'hs-tc') setPrefs({ hTc: e.target.value }); // the form is drawn again after every choice
  }
  function startHall(btn) {
    var st = $('#hs-st'), tc = tcById(($('#hs-tc') || {}).value || prefs().hTc), title = cleanName(($('#hs-title') || {}).value, 80);
    setPrefs({ hTc: tc.id });
    var err = checkPairs(pairsState.pairs, pairsState.bye);
    if (err) { st.className = 'status bad'; st.textContent = err; return; }
    btn.disabled = true; st.className = 'status'; st.textContent = 'Запускаю…';
    // an ordinary hall goes the old way: it works before the cloud gets the update with the modes
    var special = hallMode !== 'normal';
    backend.rpc(special ? 'play_start_hall_mode' : 'play_start_hall', Object.assign(special ? { p_mode: hallMode } : {}, { p_title: title, p_base: tc.base, p_inc: tc.inc, p_pairs: pairsState.pairs, p_bye: pairsState.bye || null, p_bye_mode: pairsState.bye ? pairsState.byeMode : null })).then(function (r) {
      if (!r || !r.ok) { btn.disabled = false; st.className = 'status bad'; st.textContent = ERRORS[r && r.error] || 'Не удалось запустить зал.'; return; }
      toast('Зал запущен: партий ' + r.games.length + '. Ученики увидят свою партию в «Играть».');
      poll().then(function () { openHall(r.hall_id); });
    }, function (e) { btn.disabled = false; st.className = 'status bad'; st.textContent = special && playMissing(e) ? MODE_NOT_ENABLED : errText(e); });
  }
  function hallOf(id) { return my.halls.filter(function (h) { return h.id === id; })[0] || null; }
  function openHall(id) {
    hallId = id; screen = 'hall';
    var h = hallOf(id);
    if (h) h.games.forEach(function (g) { watchGame(g.id); });
    render();
  }
  function watchGame(id) {
    if (watch[id]) return watch[id];
    var w = createOnlineGame({
      backend: backend, id: id, clock: serverClock, me: { k: 'c' + Math.random().toString(36).slice(2, 8), n: myName() },
      onChange: function () { if (screen === 'hall') drawHallCard(id); else if (screen === 'watch' && watchId === id) updateGame(); },
      onEnd: function (v) { var h = hallOf(hallId); saveHallGame(v, h && h.created_ms); }
    });
    w.id = id;
    watch[id] = w;
    w.start().catch(function () { /* the next poll */ });
    return w;
  }
  function closeWatch() { Object.keys(watch).forEach(function (k) { watch[k].close(); }); watch = {}; watchId = null; }
  function hallCardInner(id) {
    var w = watch[id], v = w && w.view(), h = hallOf(hallId), row = h && h.games.filter(function (g) { return g.id === id; })[0];
    var white = v && v.loaded ? v.whiteName : row ? row.white_name : '…', black = v && v.loaded ? v.blackName : row ? row.black_name : '…';
    var fen = v && v.loaded ? v.fen : (row && row.fen) || new Chess().fen();
    var last = v && v.loaded ? lastOf(v, v.ucis.length) : row && row.last ? { from: row.last.slice(0, 2), to: row.last.slice(2, 4) } : null;
    var live = v && v.loaded ? v.live : row ? row.live : true;
    var clock = v && v.loaded ? v.clock : row ? clockView({ base_s: h.base_s, white_ms: row.white_ms, black_ms: row.black_ms, last_move_ms: row.last_move_ms, turn: (row.ply % 2) ? 'b' : 'w', live: row.live }, serverClock.now()) : { on: false };
    var status = v && v.loaded ? (live ? (v.drawOffer ? 'предложена ничья' : 'ход ' + (v.turn === 'w' ? 'белых' : 'чёрных') + ' · ходов: ' + Math.ceil(v.ucis.length / 2)) : resultText(v.result, v.reason, null))
      : row ? (row.live ? 'идёт' : resultText(row.result, row.reason, null)) : '';
    return '<span class="hall-names"><span class="gm-dot w" aria-hidden="true"></span>' + esc(white) + (clock.on ? ' <span class="hall-clock" data-hclock="' + esc(id) + ':w">' + fmtClock(clock.w) + '</span>' : '') + '</span>' +
      '<span class="hall-mini">' + miniBoardHTML(fen, last, false) + '</span>' +
      '<span class="hall-names"><span class="gm-dot b" aria-hidden="true"></span>' + esc(black) + (clock.on ? ' <span class="hall-clock" data-hclock="' + esc(id) + ':b">' + fmtClock(clock.b) + '</span>' : '') + '</span>' +
      '<span class="hall-st' + (live ? '' : ' done') + '">' + esc(status) + '</span>';
  }
  function drawHallCard(id) {
    var el = document.querySelector('[data-watch="' + id + '"]');
    if (el) el.innerHTML = hallCardInner(id);
    var sum = $('#hall-sum'); if (sum) sum.innerHTML = hallSummaryHTML();
  }
  function hallSummaryHTML() {
    var h = hallOf(hallId); if (!h) return '';
    var done = h.games.filter(function (g) { var w = watch[g.id], v = w && w.view(); return v && v.loaded ? !v.live : !g.live; }).length;
    return 'Закончено партий: ' + done + ' из ' + h.games.length + '.' + (done ? ' Партии сохраняются в книгу «' + esc(hallBookName(h.created_ms || Date.now())) + '» и в карточки учеников («Партии ученика»).' : '');
  }
  function hallHTML() {
    var h = hallOf(hallId);
    if (!h) return '<h2 class="page-h">Игровой зал</h2><button class="btn" data-hv="home">← Назад</button><p class="hint-note">Зал не найден или закончился больше 12 часов назад.</p>';
    return '<div class="hall-head"><button class="btn" data-hv="home">← Назад</button><h2 class="page-h hall-title">' + esc(h.title || 'Игровой зал') + '</h2><span class="hint-note">' + esc(tcLabel(h.base_s, h.inc_s)) + ' · пар: ' + h.games.length +
      (h.bye ? ' · без пары: ' + esc(h.bye.name) + (h.bye.mode === 'engine' ? ' (играет с движком)' : ' (отдыхает)') : '') + '</span></div>' +
      '<p class="hint-note" id="hall-sum">' + hallSummaryHTML() + '</p>' +
      '<div class="hall-grid">' + h.games.map(function (g) { return '<button class="hall-card" data-watch="' + esc(g.id) + '" aria-label="Открыть партию">' + hallCardInner(g.id) + '</button>'; }).join('') + '</div>' +
      '<p class="hint-note">Нажмите на доску, чтобы открыть партию. Вы только смотрите: ученики не видят, что вы открыли их доску.</p>';
  }
  function onHallClick(e) {
    var b = e.target.closest('[data-watch]'), hv = e.target.closest('[data-hv]');
    if (hv) { screen = 'home'; closeWatch(); render(); return; }
    if (b) { watchId = b.getAttribute('data-watch'); watchGame(watchId); screen = 'watch'; viewPly = null; flip = false; board = null; boardFor = null; render(); }
  }

  // ------------------------------------------------------------ render, polling, bar
  function render() {
    var h = host(); if (!h) return;
    h.setAttribute('data-screen', screen);
    if (screen === 'game' && game) { h.innerHTML = gameHTML(game.view(), false); board = null; boardFor = null; updateGame(); }
    else if (screen === 'watch' && watch[watchId]) { h.innerHTML = gameHTML(watch[watchId].view(), true); board = null; boardFor = null; updateGame(); }
    else if (screen === 'consult' && teamScreen) teamScreen.redraw();
    else if (screen === 'hallsetup') h.innerHTML = hallSetupHTML();
    else if (screen === 'hall') h.innerHTML = hallHTML();
    else { screen = 'home'; renderHome(); }
    bar();
  }
  function bar() {
    var el = $('#playbar'); if (!el) return;
    var html = '';
    var inGame = shown() && screen === 'game';
    if (game && gameLive() && !inGame) {
      var v = game.view();
      html = '<span class="dot-live"></span><strong>Идёт партия' + (gameKind === 'engine' ? ' с движком' : '') + '</strong><span>' + (v.turn === v.myColor ? 'ваш ход' : 'ход соперника') +
        (v.clock.on ? ' · ' + fmtClock(v.myColor === 'w' ? v.clock.w : v.clock.b) : '') + '</span><div class="ban-act"><button class="btn primary" data-pb="game">К партии</button></div>';
    } else if (!shown()) {
      var ct = role() === 'student' ? consults.filter(function (c) { return c.phase === 'team' || (c.soloLive && !gameLive()); })[0] : null;
      var g = my.games.filter(function (x) { return !(game && game.id === x.id); })[0];
      var inv = role() === 'student' ? my.invites[0] : null;
      if (ct) html = '<span class="dot-live"></span><strong>Идёт консультационная игра</strong><span>' + (ct.phase === 'team' ? 'Ваша команда играет.' : 'Ваша партия ждёт.') + '</span><div class="ban-act"><button class="btn primary" data-pb="consult" data-id="' + esc(ct.id) + '">К игре</button></div>';
      else if (g) html = '<span class="dot-live"></span><strong>' + (g.kind === 'room' ? 'Игровой зал: ' : '') + 'ваша партия против ' + esc(g.opponent) + '</strong><span>Часы уже идут.</span><div class="ban-act"><button class="btn primary" data-pb="open" data-id="' + esc(g.id) + '">Играть</button></div>';
      else if (inv) html = '<span class="dot-live"></span><strong>Тренер вызывает вас на партию</strong><span>' + (inv.color === 'w' ? 'вы белыми' : 'вы чёрными') + ' · ' + esc(tcLabel(inv.base_s, inv.inc_s)) + '</span>' +
        '<div class="ban-act"><button class="btn primary" data-pb="accept" data-id="' + esc(inv.id) + '">Принять</button><button class="btn" data-pb="decline" data-id="' + esc(inv.id) + '">Отказаться</button></div>';
    }
    if (el.getAttribute('data-h') !== html) { el.innerHTML = html; el.setAttribute('data-h', html); }
    el.hidden = !html;
  }
  function onBarClick(e) {
    var b = e.target.closest('[data-pb]'); if (!b) return;
    var a = b.getAttribute('data-pb'), id = b.getAttribute('data-id');
    if (a === 'game') { screen = 'game'; nav.go('play', null, { force: true }); render(); }
    else if (a === 'consult') beforeNewGame(function () { nav.go('play', null, { force: true }); openConsult(id, true); });
    else if (a === 'open') beforeNewGame(function () { nav.go('play', null, { force: true }); openOnline(id); });
    else if (a === 'accept') beforeNewGame(function () { respond(id, true); });
    else if (a === 'decline') respond(id, false);
  }

  async function poll() {
    if (!backend || polling) return;
    var r = role();
    if (r !== 'student' && r !== 'coach') { my = cleanMyPlay(null); bar(); return; }
    polling = true; lastPoll = Date.now();
    try {
      var t0 = Date.now();
      var raw = await backend.rpc('my_play', {});
      serverClock.sample(raw && raw.now_ms, t0, Date.now());
      my = cleanMyPlay(raw); myErr = null;
      // the cloud without the update has no such function: no consultation games then
      try { consults = cleanConsults(await backend.rpc('my_consults', {})); } catch (e) { if (playMissing(e) || /my_consults/.test(String(e && e.message))) consults = []; }
      my.games = my.games.filter(function (g) { return !consults.some(function (c) { return c.gameId === g.id; }); }); // the captain's common game
      flushSolo();
      afterPoll();
    } catch (e) { myErr = playMissing(e) ? NOT_ENABLED : null; }
    finally { polling = false; }
    if (shown() && screen === 'home') renderHome();
    else if (shown() && screen === 'hall') { var h = hallOf(hallId); if (h) h.games.forEach(function (g) { watchGame(g.id); var w = watch[g.id]; if (w && w.view().loaded && w.view().ucis.length < g.ply) w.refresh(); }); render(); }
    bar();
  }
  function afterPoll() {
    var r = role();
    // the coach's challenge was accepted: open the game
    if (r === 'coach' && (!game || !gameLive())) {
      var g = my.games[0];
      if (g && !saved['opened' + g.id]) { saved['opened' + g.id] = true; if (shown() && screen === 'home') openOnline(g.id); }
    }
    // the student is on «Играть» and the team plays: open the consultation game
    if (r === 'student' && (!game || !gameLive()) && shown() && screen === 'home') {
      var tg = consults.filter(function (c) { return (c.phase === 'team' || c.soloLive) && !saved['opened' + c.id]; })[0];
      if (tg) { openConsult(tg.id, true); return; }
    }
    // the student is on «Играть» and a hall game started: open it
    if (r === 'student' && (!game || !gameLive()) && shown() && screen === 'home') {
      var sg = my.games[0];
      if (sg && !saved['opened' + sg.id]) { saved['opened' + sg.id] = true; openOnline(sg.id); }
    }
    // the coach: finished hall games go to «Партии зала <дата>» even if the hall was not open
    if (r === 'coach') my.halls.forEach(function (h) {
      h.games.forEach(function (g) {
        if (g.live || g.status !== 'over' || saved['h' + g.id] || saved['hq' + g.id]) return;
        saved['hq' + g.id] = true;
        backend.rpc('play_get', { p_game: g.id }).then(function (row) {
          var w = createOnlineGame({ backend: { rpc: function () { return Promise.resolve(row); } }, id: g.id });
          w.refresh().then(function () { var v = w.view(); if (v.loaded && !v.live) saveHallGame(v, h.created_ms); });
        }).catch(function () { saved['hq' + g.id] = false; /* next poll */ });
      });
    });
  }
  function pollDelay() {
    var r = role();
    if (r === 'coach' && (screen === 'hall' || screen === 'watch' || my.invites.some(function (x) { return x.status === 'invited'; }))) return 5000;
    if (r === 'student') return gameLive() ? 30000 : 10000;
    return 30000;
  }
  // only the tab that plays sets and releases the mark (another tab of the app must not release it)
  var ownLock = false;
  function lockNow() {
    lastLock = Date.now();
    if (gameLive() || teamLive()) { setPlayLock(true); ownLock = true; } else if (ownLock) { setPlayLock(false); ownLock = false; }
  }
  function tick() {
    if (game) game.tick();
    if (team) team.tick();
    Object.keys(watch).forEach(function (k) { watch[k].tick(); });
    if (shown() && (screen === 'game' || screen === 'watch')) updateClocks();
    else if (shown() && screen === 'consult' && team) updateClocks(team.view().game);
    else if (shown() && screen === 'hall') {
      Object.keys(watch).forEach(function (id) {
        var v = watch[id].view(); if (!v.loaded || !v.clock.on) return;
        ['w', 'b'].forEach(function (s) { var el = document.querySelector('[data-hclock="' + id + ':' + s + '"]'); if (el) el.textContent = fmtClock(s === 'w' ? v.clock.w : v.clock.b); });
      });
    } else if (game && gameLive()) bar();
    if (Date.now() - lastLock > 5000 || (!gameLive() && !teamLive() && ownLock)) lockNow();
    if (document.visibilityState === 'visible' && Date.now() - lastPoll > pollDelay()) poll();
  }

  // leaving «Играть» during a game: ask first (the game goes on, the engine stays off)
  function guard(section) {
    if (nav.section() !== 'play' || !gameLive() || screen !== 'game') return true;
    var m = openModal('<h3>Идёт партия</h3><p>Если уйти, партия продолжится и часы будут идти. Движок и анализ в «Тетради» выключены до конца партии.</p>' +
      '<div class="modal-act"><button class="btn primary" data-close>Вернуться к партии</button><button class="btn" id="pl-leave">Всё равно перейти</button></div>');
    m.el.querySelector('#pl-leave').addEventListener('click', function () { m.close(); leaveOk = true; nav.go(section, null, { force: true }); leaveOk = false; });
    return false;
  }

  function init() {
    if (inited) return;
    inited = true;
    var h = host();
    h.addEventListener('click', function (e) {
      if (screen === 'consult') { if (teamScreen) teamScreen.click(e); }
      else if (screen === 'game' || screen === 'watch') onGameClick(e);
      else if (screen === 'hallsetup') onHallSetupClick(e);
      else if (screen === 'hall') onHallClick(e);
      else onHomeClick(e);
    });
    h.addEventListener('change', function (e) {
      if (screen === 'hallsetup') onHallSetupChange(e);
      else if (e.target.id === 'pl-tc') setPrefs({ tc: e.target.value });
      else if (e.target.id === 'pl-tb') setPrefs({ takebacks: e.target.value });
      else if (e.target.id === 'pl-student') setPrefs({ sStudent: e.target.value });
      else if (e.target.id === 'pl-stc') setPrefs({ sTc: e.target.value });
    });
    h.addEventListener('input', function (e) { if (e.target.id === 'hs-title' && pairsState) pairsState.title = e.target.value; });
    $('#playbar').addEventListener('click', onBarClick);
    nav.onShow('play', function () { render(); if (Date.now() - lastPoll > 3000) poll(); });
    nav.setGuard(guard);
    nav.onLeave(function (from) { if (from === 'play') picked = false; if (from === 'play' && gameLive() && !leaveOk) toast('Партия продолжается: часы идут. Вернуться — «К партии» вверху.'); bar(); });
    nav.onRole(function () { students = null; my = cleanMyPlay(null); consults = []; closeTeam(); if (screen === 'consult') screen = 'home'; poll(); if (shown()) render(); });
    // a game against the engine that was going on when the app was closed
    var st = lsGet(BOT_KEY, null);
    if (st && st.kind === 'engine' && st.live && Array.isArray(st.ucis)) {
      try {
        gameKind = 'engine';
        var t = window.__tetradPlayTest;
        game = createEngineGame({ bot: t && Array.isArray(t.botMoves) ? scriptedBot(t.botMoves.slice(st.ucis.length)) : createBot(), state: st, onChange: onGameChange, onEnd: onEngineEnd });
        screen = 'game';
        game.start();
      } catch (e) { lsSet(BOT_KEY, null); game = null; gameKind = null; screen = 'home'; }
    }
    testHooks = window.__tetradPlayTest;
    if (testHooks && typeof testHooks === 'object' && typeof testHooks.rpc === 'function' && testHooks.bus) {
      backend = testPlayBackend(testHooks);
      testHooks.poll = poll;
      testHooks.view = function () { var g = currentGame(); return g ? g.view() : null; };
    }
    ticker = setInterval(tick, 200);
    window.addEventListener('online', function () { poll(); if (game && game.refresh) game.refresh(); });
    document.addEventListener('visibilitychange', function () { if (document.visibilityState === 'visible') { poll(); if (game && game.refresh) game.refresh(); } });
    playHooks.challenge = function (sid) {
      setPrefs({ sStudent: sid, pick: 'challenge' }); picked = true;
      screen = 'home';
      nav.go('play');
      setTimeout(function () { var c = $('#pl-challenge'); if (c && c.scrollIntoView) c.scrollIntoView({ block: 'center' }); }, 50);
    };
    if (shown()) render();
    bar();
    lockNow();
  }

  return {
    init: init,
    setCloud: function (cloud) {
      if (!backend && cloud) {
        backend = cloudPlayBackend(cloud); poll();
        if (role() === 'coach' && students === null && shown() && (screen === 'home' || screen === 'hallsetup')) { loadStudents(); render(); }
      }
    },
    takebackAsked: takebackAsked,
    takebackAnswered: takebackAnswered,
    _ticker: function () { return ticker; }
  };
}
