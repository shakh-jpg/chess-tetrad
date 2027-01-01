// The screen of «Консультационная игра» (consult.js): a student sees the common board and the team's trial
// board, the coach sees everything. play.js opens it and gives the helpers it shares with the other games.
import { $, esc } from '../ui/util.js';
import { fmt } from '../ui/state.js';
import { resultText } from './rules.js';
import { createPlayBoard, miniBoardHTML } from './board-ui.js';
import { teamScore, scoreText } from './consult.js';

var TEAM = { w: 'Белые', b: 'Чёрные' };

/**
 * @param {{ team: any, coach: boolean, host: () => HTMLElement, toast: (t: string) => void, openModal: any, errText: (e: any) => string,
 *   playerHTML: any, movesHTML: any, fenAt: any, lastOf: any, home: () => void, openBoard: (id: string) => void, openSolo: () => void, openHall: (id: string) => void }} o
 */
export function createConsultScreen(o) {
  var T = o.team, tab = 'game', board = null, drawn = '', viewPly = null;

  function put(sel, html) { var el = $(sel); if (el && el.getAttribute('data-h') !== html) { el.innerHTML = html; el.setAttribute('data-h', html); } }
  function captainOf(c, s) { return c.members.filter(function (m) { return m.captain && m.side === s; })[0] || { nick: '?' }; }
  function meOf(c) { return c.members.filter(function (m) { return m.me; })[0] || null; }

  function membersHTML(c, online) {
    return '<div class="ct-teams">' + ['w', 'b'].map(function (s) {
      return '<div class="ct-team"><b><span class="gm-dot ' + s + '" aria-hidden="true"></span>' + TEAM[s] + '</b><ul>' + c.members.filter(function (m) { return m.side === s; }).map(function (m) {
        var here = online[s] && online[s].indexOf(m.seat) >= 0;
        return '<li>' + esc(m.nick) + (m.me ? ' (вы)' : '') + (m.captain ? ' <span class="ct-cap">капитан</span>' : '') +
          (o.coach && c.phase === 'team' ? (here ? '' : ' <span class="hint-note">не на связи</span>') + (!m.captain && m.id ? ' <button class="btn ct-capbtn" data-ct-cap="' + esc(m.id) + '">Сделать капитаном</button>' : '') : '') + '</li>';
      }).join('') + '</ul></div>';
    }).join('') + '</div>';
  }
  // who plays whom after the division
  function laterText(c) {
    var me = meOf(c); if (!me) return '';
    var opp = c.members.filter(function (m) { return m.side !== me.side && m.seat === me.seat; })[0];
    return 'Когда у одной команды останется 5 минут, вы продолжите эту партию ' + (opp ? 'один на один: соперник ' + opp.nick + '.' : c.soloMode === 'engine' ? 'один против движка.' : 'один против тренера.');
  }
  function scoreHTML(c) {
    var s = teamScore(c);
    var row = function (w, b, r, live, btn) {
      return '<li><span>' + esc(w) + ' — ' + esc(b) + '</span><b>' + (r !== '*' ? esc(r.replace(/1\/2/g, '½')) : live ? 'идёт' : 'без результата') + '</b>' + (btn || '') + '</li>';
    };
    return '<p class="ct-score">Белые ' + scoreText(s.w) + ' : ' + scoreText(s.b) + ' Чёрные</p>' +
      '<p class="hint-note">' + (s.left ? 'Ещё идут партии: ' + s.left + '.' : s.w === s.b ? 'Ничья команд.' : 'Победила команда ' + (s.w > s.b ? 'белых.' : 'чёрных.')) + '</p>' +
      '<ul class="ct-boards">' + c.boards.map(function (b) { return row(b.white, b.black, b.result, b.live, b.me && b.live ? '<button class="btn primary" data-ct-board="' + esc(b.id) + '">К партии</button>' : ''); }).join('') +
      (c.engine ? row(c.engine.side === 'w' ? c.engine.name : 'Движок, уровень ' + c.engine.level, c.engine.side === 'b' ? c.engine.name : 'Движок, уровень ' + c.engine.level, c.engine.result, c.engine.live,
        c.engine.me && c.engine.live ? '<button class="btn primary" data-ct="solo">К партии</button>' : '') : '') + '</ul>';
  }
  function statusText(c, v) {
    if (!v || !v.loaded) return 'Загружаю партию…';
    var net = v.net && v.net !== 'online' && v.net !== 'connecting' ? ' Нет связи, переподключаюсь…' : '';
    var cap = captainOf(c, v.turn).nick;
    if (!c.side) return 'Ход ' + (v.turn === 'w' ? 'белых' : 'чёрных') + '. Капитан: ' + cap + '.' + net;
    if (v.turn !== c.side) return 'Думают соперники. Обсудите свой следующий ход.' + net;
    return (v.myColor ? (v.pending ? 'Отправляю ход…' : 'Вы капитан, ход за вами.') : 'Ход вашей команды. Капитан: ' + cap + '.') + net;
  }

  function frame(c) {
    var head = '<div class="hall-head"><button class="btn" data-ct="home">← Назад</button><h2 class="page-h hall-title">' + esc(c.title || 'Консультационная игра') + '</h2></div>';
    if (c.phase !== 'team') {
      return head + '<section class="play-card" id="ct-end">' + (c.phase === 'boards' ? '<h3>Каждый играет сам</h3><div id="ct-score"></div>' +
        (o.coach ? (c.engine ? '<div class="ct-trials"><div><p class="hint-note">' + esc(c.engine.name) + ' против движка</p><div id="ct-solo"></div></div></div>' : '') + '<button class="btn primary" data-ct="hall">Открыть все доски</button>' : '')
        : '<h3>' + (c.result === '*' ? 'Игра прервана' : esc(resultText(c.result, null, null))) + '</h3>' + (c.result === '*' ? '<p class="hint-note">Результата нет.</p>' : '<p class="hint-note">Общая партия закончилась раньше, чем осталось 5 минут.</p>')) + '</section>';
    }
    return head + '<div class="gm"><div class="gm-main">' +
      (c.side ? '<div class="seg ct-tabs" role="group"><button class="btn" data-ct-tab="game">Партия</button><button class="btn" data-ct-tab="try">Обсуждение</button></div>' : '') +
      '<div class="gm-player" id="gm-top"></div><div class="board-wrap gm-wrap" id="gm-wrap"></div><div class="gm-player" id="gm-bottom"></div></div>' +
      '<div class="gm-side"><p class="gm-status" id="gm-status" aria-live="polite"></p><div id="ct-try"></div><div id="gm-offer"></div><div class="gm-moves" id="gm-moves" aria-label="Ходы партии"></div>' +
      '<div class="gm-act" id="ct-act"></div><div id="ct-members"></div><p class="hint-note" id="ct-later"></p>' +
      (o.coach ? '<div class="ct-trials" id="ct-trials"></div><button class="btn danger" data-ct="stop">Прервать игру</button>' : '') + '</div></div>';
  }
  function makeBoard() {
    return createPlayBoard($('#gm-wrap'), {
      side: function () { var v = T.view(); return tab === 'try' ? (v.trial[v.info.side] || {}).turn || null : v.game ? v.game.myColor : null; },
      canMove: function () {
        var v = T.view(), g = v.game; if (!g || !g.live || !v.info.side) return false;
        return tab === 'try' ? true : viewPly == null && g.turn === g.myColor && !g.pending && !g.illegal;
      },
      onMove: function (uci) {
        if (tab === 'try') { T.tryMove(uci); return; }
        T.game().move(uci).then(update); update();
      }
    });
  }
  function update() {
    var h = o.host(); if (!h) return;
    var v = T.view(), c = v.info;
    if (!c) { h.innerHTML = '<button class="btn" data-ct="home">← Назад</button><p class="hint-note">' + (v.lost ? 'Игра не найдена или закончилась.' : 'Загружаю игру…') + '</p>'; drawn = ''; return; }
    if (drawn !== c.phase || !h.querySelector('.hall-head')) { h.innerHTML = frame(c); drawn = c.phase; board = c.phase === 'team' ? makeBoard() : null; }
    if (c.phase !== 'team') {
      if (c.phase === 'boards') put('#ct-score', scoreHTML(c));
      if (c.engine && c.engine.moves) { var line = { startFen: undefined, ucis: c.engine.moves, fen: null }; put('#ct-solo', miniBoardHTML(o.fenAt(line, c.engine.moves.length, true), o.lastOf(line, c.engine.moves.length))); }
      return;
    }
    var g = v.game; if (!g || !g.loaded) { $('#gm-status').textContent = statusText(c, g); return; }
    var trying = tab === 'try' && !!c.side, t = trying ? v.trial[c.side] : null, flipped = c.side === 'b';
    if (viewPly != null && viewPly >= g.ucis.length) viewPly = null;
    var ply = viewPly == null ? g.ucis.length : viewPly;
    if (trying) board.show({ fen: t.fen, last: o.lastOf({ ucis: t.line }, t.line.length), flipped: flipped, key: 1000 * (t.ply + 1) + t.line.length, mode: 'normal' });
    else board.show({ fen: o.fenAt(g, viewPly), last: o.lastOf(g, ply), flipped: flipped, key: ply, mode: 'normal' });
    $('#gm-wrap').classList.toggle('ct-try-on', trying);
    h.querySelectorAll('[data-ct-tab]').forEach(function (b) { var on = b.getAttribute('data-ct-tab') === tab; b.classList.toggle('on', on); b.setAttribute('aria-pressed', String(on)); });
    ['top', 'bottom'].forEach(function (pos) { var s = (pos === 'top') === flipped ? 'w' : 'b'; $('#gm-' + pos).innerHTML = o.playerHTML(s === 'w' ? g.whiteName : g.blackName, s, g, ''); });
    $('#gm-status').textContent = statusText(c, g);
    var canPlay = trying && g.myColor && g.turn === g.myColor && t.line.length > 0 && !g.pending;
    put('#ct-try', !trying ? '' : (canPlay ? '<button class="btn primary ct-play" data-ct="play">Сделать в партии ' + esc(fmt(t.sans[0])) + '</button>' : '') +
      (t.sans.length ? '<p class="ct-line">' + esc(t.sans.map(fmt).join(' ')) + '</p>' : '') +
      '<div class="gm-act"><button class="btn" data-ct="back"' + (t.line.length ? '' : ' disabled') + '>Ход назад</button><button class="btn" data-ct="reset"' + (t.line.length ? '' : ' disabled') + '>К позиции партии</button></div>' +
      '<p class="hint-note">Пробная доска вашей команды: двигают все, соперники её не видят. В партии ход не делается.</p>');
    put('#gm-moves', o.movesHTML(g, ply));
    var mv = $('#gm-moves'); if (viewPly == null) mv.scrollTop = mv.scrollHeight;
    put('#gm-offer', !g.drawOffer ? '' : g.myColor && g.drawOffer !== g.myColor ? '<div class="ban gm-offer-ban"><strong>Соперники предлагают ничью</strong><div class="ban-act"><button class="btn primary" data-ct="accept">Принять ничью</button><button class="btn" data-ct="decline">Отклонить</button></div></div>'
      : '<p class="gm-offer-t">' + (g.drawOffer === c.side ? 'Ваша команда предложила ничью. Ждём ответа.' : TEAM[g.drawOffer] + ' предложили ничью.') + '</p>');
    put('#ct-act', g.myColor ? '<button class="btn" data-ct="offer"' + (g.drawOffer ? ' disabled' : '') + '>Предложить ничью</button><button class="btn danger" data-ct="resign">Сдаться</button>' : '');
    put('#ct-members', membersHTML(c, v.online));
    $('#ct-later').textContent = o.coach ? 'Когда у одной команды останется 5 минут, ученики разойдутся по доскам сами.' : laterText(c);
    if (o.coach) put('#ct-trials', ['w', 'b'].map(function (s) { var x = v.trial[s]; return x ? '<div><p class="hint-note">Обсуждают ' + TEAM[s].toLowerCase() + '</p>' + miniBoardHTML(x.fen, o.lastOf({ ucis: x.line }, x.line.length), s === 'b') + '</div>' : ''; }).join(''));
  }
  function fail(e) { o.toast(o.errText(e)); }
  function ask(title, text, yes, go) {
    var m = o.openModal('<h3>' + title + '</h3><p>' + text + '</p><div class="modal-act"><button class="btn" data-close>Играть дальше</button><button class="btn danger" id="ct-yes">' + yes + '</button></div>');
    m.el.querySelector('#ct-yes').addEventListener('click', function () { m.close(); go().then(update, fail); });
  }
  function click(e) {
    var b = e.target.closest('[data-ct],[data-ct-tab],[data-ct-cap],[data-ct-board],[data-ply]'); if (!b) return;
    var g = T.game(), c = T.view().info, a = b.getAttribute('data-ct');
    if (b.hasAttribute('data-ct-tab')) { tab = b.getAttribute('data-ct-tab'); viewPly = null; update(); return; }
    if (b.hasAttribute('data-ply')) { var p = +b.getAttribute('data-ply'); tab = 'game'; viewPly = p >= g.view().ucis.length ? null : p; update(); return; }
    if (b.hasAttribute('data-ct-board')) { o.openBoard(b.getAttribute('data-ct-board')); return; }
    if (b.hasAttribute('data-ct-cap')) { b.disabled = true; T.captain(b.getAttribute('data-ct-cap')).then(function (r) { o.toast(r && r.ok ? 'Капитан назначен.' : 'Не получилось: игра уже закончилась.'); }, fail); return; }
    if (a === 'home') o.home();
    else if (a === 'solo') o.openSolo();
    else if (a === 'hall') o.openHall(c.hallId);
    else if (a === 'back') T.tryBack();
    else if (a === 'reset') T.tryReset();
    else if (a === 'play') { var t = T.view().trial[c.side]; if (t && t.line.length) { tab = 'game'; viewPly = null; g.move(t.line[0]).then(update); update(); } }
    else if (a === 'offer') g.offerDraw().then(function () { o.toast('Ничья предложена.'); }, fail);
    else if (a === 'accept' || a === 'decline') g.answerDraw(a === 'accept').catch(fail);
    else if (a === 'resign') ask('Сдаться?', 'Партия закончится для всей команды, победа — соперникам.', 'Сдаться', function () { return g.resign(); });
    else if (a === 'stop') ask('Прервать игру?', 'Общая партия закончится без результата у обеих команд.', 'Прервать', function () { return T.stop(); });
  }
  return { update: update, click: click, redraw: function () { drawn = ''; update(); } };
}
