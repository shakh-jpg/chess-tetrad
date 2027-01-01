// An online game (coach <-> student, or two students in the coach's hall). No DOM: the play screen
// (play.js) shows view() and calls move(), resign(), offerDraw(), answerDraw(), tick(); the coach's
// hall uses the same object to watch a game (my_side null: no moves).
//
// The server is the truth (migration 20261126000001): the order of moves, the clocks (its own time),
// draw offers, the result. The channel play:<id> is only the fast path: after the server has
// accepted a move the mover sends it ('mv'); the opponent applies it if it is the next move and legal,
// otherwise reads the game from the server again. Any other change is announced with 'sync'. After a
// reconnection, a page reload or a missed message the game is read again (refresh), so nothing is lost.
// Every move is checked with chess.js before it is sent and when it arrives; a stored game with an
// illegal move (a modified app) stops at the last legal position.
import { replay, playUci, endCode, uciOf } from './rules.js';
import { clockView, createServerClock } from './clock.js';
import { cleanGame, cleanMoveMsg } from './protocol.js';
import { Chess } from '../core/chess.js';

var FLAG_RETRY_MS = 2500;

/**
 * @param {{ backend: any, id: string, me?: {k: string, n: string}, onChange?: () => void, onEnd?: (v: any) => void,
 *   toast?: (t: string) => void, clock?: any, deviceNow?: () => number }} o
 */
export function createOnlineGame(o) {
  var B = o.backend, id = o.id, dev = o.deviceNow || Date.now;
  var clock = o.clock || createServerClock(dev);
  var row = null, rep = null, chan = null, status = 'connecting', pending = null, closed = false;
  var flagAt = 0, refreshing = null, again = false, ended = false, opponentHere = false, illegal = false;
  // takeback: the time (this device) the open request ends / the pause after a «no» ends; the last answer for the player
  var tbEnd = 0, tbWaitEnd = 0, tbNote = '';
  // grows with every change made here before the server copy is read again (a move sent, a move
  // from the channel): a read started earlier must not overwrite it
  var epoch = 0;

  function changed() { if (!closed && o.onChange) o.onChange(); }
  function turn() { return rep ? rep.g.turn() : 'w'; }
  function mySide() { return row ? row.my_side : null; }
  function isLive() { return !!(row && row.live && row.status === 'live'); }

  function load(r) {
    var g = cleanGame(r);
    if (!g || g.id !== id) return false;
    var prev = row;
    row = g;
    tbEnd = g.tb_by ? dev() + g.tb_left_ms : 0; tbWaitEnd = g.tb_wait_ms ? dev() + g.tb_wait_ms : 0;
    // what happened to my request: the opponent said yes (the move is gone) or no (a pause follows) or did not answer
    if (prev && prev.tb_by && prev.tb_by === g.my_side && !g.tb_by) {
      tbNote = g.moves.length < prev.moves.length ? 'Соперник разрешил. Ход возвращён.' : g.tb_wait_ms > 0 ? 'Соперник отклонил просьбу вернуть ход.' : 'Соперник не ответил на просьбу вернуть ход.';
    } else if (prev && g.moves.length > prev.moves.length) tbNote = '';
    rep = replay(g.start_fen, g.moves);
    illegal = rep.badAt >= 0;
    // the SAN list shown is the one replayed here, not the one stored
    if (!ended && !isLive() && row.status === 'over') { ended = true; if (o.onEnd) o.onEnd(view()); }
    return true;
  }
  // Reads the game from the server. Calls made while one is running are merged into one more read.
  function refresh() {
    if (refreshing) { again = true; return refreshing; }
    var t0 = dev(), at = epoch;
    refreshing = B.rpc('play_get', { p_game: id }).then(function (r) {
      clock.sample(r && r.now_ms, t0, dev());
      // an answer to a read that started before a move was made here (or while it was being sent)
      // is older than what is shown: read once more instead of taking the move back
      if (pending) return; // the move's own answer decides; a read is made after it if needed
      if (at !== epoch) { again = true; return; }
      load(r);
    }).catch(function () { /* offline: the next try */ }).then(function () {
      refreshing = null;
      changed();
      if (again) { again = false; return refresh(); }
    });
    return refreshing;
  }
  function send(evt, payload) { if (chan) chan.send(evt, payload || {}); }

  function onMsg(evt, payload) {
    if (closed || !row) return;
    if (evt === 'mv') {
      var m = cleanMoveMsg(payload);
      if (!m) return;
      // not the next move (a takeback or a lost message changed the game): read it from the server
      if (pending || m.ply !== row.moves.length || illegal) { refresh(); return; }
      var mover = turn();
      if (mover === mySide()) { refresh(); return; } // never "my" move from the channel
      var mv = playUci(rep.g, m.uci);
      if (!mv) { refresh(); return; } // illegal: the server's copy decides what is shown
      row.moves.push(uciOf(mv)); rep.sans.push(mv.san); rep.fens.push(rep.g.fen()); rep.ucis.push(uciOf(mv));
      epoch++;
      if (m.w != null) row.white_ms = m.w;
      if (m.b != null) row.black_ms = m.b;
      if (m.at != null) row.last_move_ms = m.at;
      if (row.draw_offer && row.draw_offer !== mover) row.draw_offer = null;
      if (endCode(rep.g)) refresh(); // the result comes from the server
      changed();
    } else if (evt === 'sync') refresh();
  }

  function view() {
    var me = mySide(), g = rep ? rep.g : new Chess();
    return {
      kind: row ? row.kind : 'coach', id: id, myColor: me, startFen: row ? row.start_fen : g.fen(),
      ucis: rep ? rep.ucis : [], sans: rep ? rep.sans : [], fen: g.fen(), turn: g.turn(),
      live: isLive(), status: row ? row.status : 'loading', result: row ? row.result : '*', reason: row ? row.reason : null,
      loaded: !!row, pending: !!pending, illegal: illegal, net: status, opponentHere: opponentHere,
      clock: row ? clockView({ base_s: row.base_s, white_ms: row.white_ms, black_ms: row.black_ms, last_move_ms: row.last_move_ms, turn: g.turn(), live: isLive() && !illegal }, clock.now()) : { on: false, w: 0, b: 0, running: null },
      base_s: row ? row.base_s : 0, inc_s: row ? row.inc_s : 0, drawOffer: row ? row.draw_offer : null, takeback: takebackView(),
      whiteName: row ? row.white_name : '', blackName: row ? row.black_name : '', hallId: row ? row.hall_id : null, mode: row ? row.mode : 'normal'
    };
  }

  // «Попросить вернуть ход»: only when the cloud has the update (tb_ok); the player who has just moved can ask
  function takebackView() {
    var me = mySide();
    if (!row || !row.tb_ok || !me) return { supported: false, pending: false, incoming: false, can: false, left: 0, wait: 0, note: '' };
    var used = me === 'w' ? row.tb_w : row.tb_b, left = Math.max(0, 3 - used);
    var wait = Math.max(0, Math.ceil((tbWaitEnd - dev()) / 1000));
    var lastMover = row.moves.length % 2 === 1 ? 'w' : 'b';
    var pend = row.tb_by === me, incoming = !!row.tb_by && row.tb_by !== me;
    return {
      supported: true, pending: pend, incoming: incoming, left: left, wait: wait, note: tbNote,
      can: isLive() && !illegal && !pending && !row.tb_by && row.moves.length > 0 && lastMover === me && left > 0 && wait === 0
    };
  }
  var TB_ERRORS = {
    not_last: 'Просить можно только сразу после своего хода.', pending: 'Соперник уже просит вернуть ход: ответьте ему.', too_many: 'В этой партии возвраты хода закончились.',
    no_history: 'Эту партию начали до обновления: вернуть ход нельзя.', over: 'Партия уже закончена.', flag: 'Время вышло.', no_request: 'Запрос уже не действует.'
  };
  function tbError(r) {
    if (r && r.error === 'wait') return 'Подождите ' + (r.wait_s || 10) + ' с и попросите снова.';
    return TB_ERRORS[r && r.error] || 'Не получилось. Попробуйте ещё раз.';
  }
  async function act(fn, args) {
    try {
      var r = await B.rpc(fn, Object.assign({ p_game: id }, args || {}));
      await refresh();
      send('sync');
      return r;
    } catch (e) { await refresh(); throw e; }
  }

  return {
    start: async function () {
      await refresh();
      if (closed) return;
      chan = B.channel('play:' + id);
      await chan.open({
        meta: Object.assign({ k: (o.me && o.me.k) || 'x', n: (o.me && o.me.n) || '', s: mySide() }, mySide() ? {} : { track: false }),
        onMsg: onMsg,
        onPresence: function (list) {
          var me = o.me && o.me.k;
          opponentHere = (list || []).some(function (m) { return m && m.k && m.k !== me && m.s && m.s !== mySide(); });
          changed();
        },
        onStatus: function (s) { var was = status; status = s; if (s === 'online' && was !== 'online') refresh(); changed(); }
      });
    },
    refresh: refresh,
    view: view,
    /** The player's move. Resolves to true when the server accepted it. */
    move: async function (uci) {
      if (!row || !isLive() || pending || illegal || turn() !== mySide()) return false;
      var g = new Chess(rep.g.fen());
      // the history matters for repetition: use the replayed game
      var test = replay(row.start_fen, row.moves.concat([uci]));
      var m = test.badAt < 0 ? playUci(g, uci) : null;
      if (!m) return false;
      var ply = row.moves.length, end = endCode(test.g);
      pending = { ply: ply, uci: uciOf(m), san: m.san };
      epoch++;
      // shown at once; undone if the server refuses
      var before = rep;
      rep = test;
      changed();
      var t0 = dev();
      try {
        var r = await B.rpc('play_move', { p_game: id, p_ply: ply, p_uci: pending.uci, p_san: m.san, p_fen: test.g.fen(), p_end: end });
        var t1 = dev();
        pending = null;
        epoch++; // reads that started before this answer are older than the game now
        if (r && r.ok) {
          clock.sample(r.at_ms, t0, t1);
          row.moves.push(uciOf(m)); row.sans.push(m.san);
          row.white_ms = typeof r.white_ms === 'number' ? r.white_ms : row.white_ms;
          row.black_ms = typeof r.black_ms === 'number' ? r.black_ms : row.black_ms;
          row.last_move_ms = typeof r.at_ms === 'number' ? r.at_ms : row.last_move_ms;
          if (row.draw_offer && row.draw_offer !== mySide()) row.draw_offer = null;
          send('mv', { ply: ply, uci: uciOf(m), san: m.san, w: row.white_ms, b: row.black_ms, at: row.last_move_ms });
          if (end || r.end) { await refresh(); send('sync'); } // the server decides how a game ends
          changed();
          return true;
        }
        rep = before;
        if (r && r.error === 'flag' && o.toast) o.toast('Время вышло.');
        if (r && r.error === 'takeback_pending' && o.toast) o.toast('Соперник просит вернуть ход: сначала ответьте на просьбу.');
        await refresh(); send('sync');
        return false;
      } catch (e) {
        pending = null; rep = before;
        if (o.toast) o.toast('Ход не отправлен: нет связи. Попробуйте ещё раз.');
        await refresh();
        return false;
      }
    },
    resign: function () { return act('play_resign'); },
    offerDraw: function () { return act('play_draw', { p_action: 'offer' }); },
    /** Resolves to {ok} or {ok: false, text}. */
    askTakeback: async function () {
      if (!takebackView().can) return { ok: false, text: 'Сейчас вернуть ход нельзя.' };
      tbNote = '';
      var r = await act('play_takeback', { p_action: 'ask' });
      return r && r.ok ? { ok: true } : { ok: false, text: tbError(r) };
    },
    cancelTakeback: function () { return act('play_takeback', { p_action: 'cancel' }); },
    answerTakeback: async function (yes) {
      var r = await act('play_takeback', { p_action: yes ? 'accept' : 'decline' });
      return r && r.ok ? { ok: true } : { ok: false, text: tbError(r) };
    },
    answerDraw: function (yes) { return act('play_draw', { p_action: yes ? 'accept' : 'decline' }); },
    // every ~200 ms from the screen: a clock at zero asks the server to decide (it uses its own time)
    tick: function () {
      if (!row || !isLive() || illegal) return;
      // an open request ran out (60 s): read the game again; the pause after a «no» is over: show the button
      if (row.tb_by && tbEnd && dev() > tbEnd + 300) { tbEnd = 0; refresh(); }
      if (tbWaitEnd && dev() > tbWaitEnd) { tbWaitEnd = 0; changed(); }
      if (!row.base_s) return;
      var c = view().clock;
      if (c.running && c[c.running] <= 0 && dev() - flagAt > FLAG_RETRY_MS) {
        flagAt = dev();
        B.rpc('play_flag', { p_game: id }).then(function (r) {
          if (r && r.ended) { send('sync'); }
          return refresh();
        }).catch(function () { /* offline: next tick */ });
      }
    },
    close: function () { closed = true; if (chan) chan.close(); chan = null; },
    // tests: the channel (drop / restore a connection)
    _chan: function () { return chan; }
  };
}
