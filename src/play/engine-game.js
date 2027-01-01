// A game against the engine. No DOM: the play screen (play.js) shows view() and calls move(),
// resign(), tick(). The state is a plain object, so it can be stored on the device after every move
// (a reload or a closed tab continues the game; the clocks went on meanwhile, as at a real board).
import { replay, playUci, endCode, resultOfEnd, flagResult, resignResult, uciOf, START_FEN } from './rules.js';
import { clockView, afterMove } from './clock.js';
import { cleanMode } from './modes.js';
import { Chess } from '../core/chess.js';

/**
 * @param {{ bot: any, now?: () => number, onChange?: () => void, onEnd?: (st: any) => void,
 *   state?: any, takebacks?: number|null, level?: number, color?: 'w'|'b', base?: number, inc?: number, id?: string, me?: string, mode?: string,
 *   ucis?: string[], white_ms?: number, black_ms?: number, consult?: string }} o a game may go on from `ucis` with the given clocks (consult: the consultation game it belongs to)
 */
export function createEngineGame(o) {
  var now = o.now || Date.now;
  var st = o.state || {
    id: o.id || ('e' + now().toString(36) + Math.random().toString(36).slice(2, 6)), kind: 'engine', level: o.level || 1,
    myColor: o.color === 'b' ? 'b' : 'w', mode: cleanMode(o.mode), me: o.me || 'Я', base_s: o.base || 0, inc_s: o.inc || 0, startFen: START_FEN,
    ucis: [], sans: [], result: '*', reason: null, live: true, startedAt: now(),
    white_ms: o.base ? o.base * 1000 : null, black_ms: o.base ? o.base * 1000 : null, last_move_ms: now(),
    takebacks: 0, takebackMax: o.takebacks == null ? null : o.takebacks // null: no limit; 0: not allowed
  };
  if (!o.state && o.ucis) {
    var before = replay(START_FEN, o.ucis);
    st.ucis = before.ucis; st.sans = before.sans; st.white_ms = o.white_ms; st.black_ms = o.black_ms;
  }
  if (!o.state && o.consult) st.consult = o.consult;
  if (st.takebacks == null) st.takebacks = 0;
  var g = replay(st.startFen, st.ucis).g, thinking = false, stopped = false, gen = 0;
  // a takeback asked of the coach and not answered yet / the last answer (not stored: a request does not survive a reload)
  var tb = { status: 'idle', id: null, note: '' };
  var coolUntil = 0; // after a «no» the player waits before asking again
  var COOL_MS = 10000;

  function changed() { if (o.onChange) o.onChange(); }
  function turn() { return g.turn(); }
  function finish(result, reason) {
    if (!st.live) return;
    st.live = false; st.result = result; st.reason = reason; st.endedAt = now();
    if (st.base_s) { var c = clockView(clockState(), now()); st.white_ms = c.w; st.black_ms = c.b; st.last_move_ms = now(); }
    gen++; thinking = false;
    if (o.bot && o.bot.stop) o.bot.stop();
    changed();
    if (o.onEnd) o.onEnd(st);
  }
  function clockState() {
    return { base_s: st.base_s, white_ms: st.white_ms, black_ms: st.black_ms, last_move_ms: st.last_move_ms, turn: turn(), live: st.live };
  }
  // the clock of the side that moved; false: that side had already run out of time
  function stampClock(mover) {
    if (!st.base_s) return true;
    var c = afterMove({ white_ms: st.white_ms, black_ms: st.black_ms, last_move_ms: st.last_move_ms }, mover, now(), st.inc_s);
    if (!c) return false;
    st.white_ms = c.white_ms; st.black_ms = c.black_ms; st.last_move_ms = c.last_move_ms;
    return true;
  }
  function apply(uci) {
    var mover = turn();
    if (!stampClock(mover)) { tick(); return false; }
    var m = playUci(g, uci);
    if (!m) return false;
    st.ucis.push(uciOf(m)); st.sans.push(m.san);
    var end = endCode(g);
    if (end) finish(resultOfEnd(end, mover), end); else changed();
    return true;
  }
  function think() {
    if (!st.live || turn() === st.myColor || thinking || stopped) return;
    thinking = true; changed();
    var my = ++gen, fen = g.fen(), ply = st.ucis.length;
    o.bot.move(fen, st.level).then(function (uci) {
      if (my !== gen || stopped) return;
      thinking = false;
      if (!st.live || st.ucis.length !== ply) { changed(); return; }
      if (!uci || !apply(uci)) { changed(); return; }
    }, function () { if (my === gen) { thinking = false; changed(); } });
  }
  function tick() {
    if (!st.live || !st.base_s) return;
    var c = clockView(clockState(), now());
    if (c.running && c[c.running] <= 0) {
      var r = flagResult(g.fen(), c.running);
      finish(r.result, r.reason);
    }
  }

  return {
    state: st,
    start: function () { tick(); think(); },
    /** The player's move (UCI). false: not now / illegal. */
    move: function (uci) {
      if (!st.live || thinking || turn() !== st.myColor || tb.status === 'pending') return false;
      if (!playUci(new Chess(g.fen()), uci)) return false;
      tb.note = '';
      var ok = apply(uci);
      if (ok) think();
      return ok;
    },
    /** How many takebacks are left (null: no limit) and whether one can be made right now. */
    takebackInfo: function () {
      var mine = st.ucis.filter(function (_, i) { return (i % 2 === 0) === (st.myColor === 'w'); }).length;
      var left = st.takebackMax == null ? null : Math.max(0, st.takebackMax - (st.takebacks || 0));
      return { left: left, max: st.takebackMax == null ? null : st.takebackMax, used: st.takebacks || 0, pending: tb.status === 'pending', note: tb.note, wait: Math.max(0, Math.ceil((coolUntil - now()) / 1000)),
        can: st.live && mine > 0 && (left === null || left > 0) && tb.status !== 'pending' && now() >= coolUntil };
    },
    /** The player asks for a takeback and waits for the answer (the player's own moves are locked meanwhile). @param {string} id */
    takebackAsk: function (id) {
      if (!this.takebackInfo().can) return false;
      tb = { status: 'pending', id: id, note: '' };
      changed();
      return true;
    },
    /** The answer to the request. false: there is no such request (answered, timed out, another game). @param {string} id @param {boolean} ok */
    takebackAnswer: function (id, ok) {
      if (tb.status !== 'pending' || tb.id !== id) return false;
      if (!st.live) { tb = { status: 'idle', id: null, note: '' }; return false; }
      tb = { status: 'idle', id: null, note: '' };
      if (ok) { this.takeback(); tb.note = 'Тренер разрешил вернуть ход.'; changed(); }
      else {
        tb.note = 'Тренер отклонил просьбу вернуть ход. Спросить снова можно через 10 секунд.'; coolUntil = now() + COOL_MS; changed();
        setTimeout(function () { if (!stopped) changed(); }, COOL_MS + 50); // the button comes back
      }
      return true;
    },
    /** No answer came: the player may move again. @param {string} id */
    takebackExpire: function (id) {
      if (tb.status !== 'pending' || tb.id !== id) return false;
      tb = { status: 'idle', id: null, note: 'Тренер не ответил на просьбу вернуть ход.' };
      changed();
      return true;
    },
    /**
     * Takes back the player's last move and the engine's answer, if there was one (the
     * engine's thinking is stopped). The clock goes on as it was: the time already spent is not given back.
     * Called when the request is accepted (or at once when nobody is there to ask).
     * @returns {boolean}
     */
    takeback: function () {
      var info = this.takebackInfo();
      if (!info.can) return false;
      tb = { status: 'idle', id: null, note: '' };
      // the player's last move is the last ply (the engine is thinking) or the one before it (the engine has answered)
      var n = st.ucis.length, lastMine = ((n - 1) % 2 === 0) === (st.myColor === 'w');
      var drop = lastMine ? 1 : 2;
      if (n < drop) return false;
      if (st.base_s) { var c = clockView(clockState(), now()); st.white_ms = c.w; st.black_ms = c.b; st.last_move_ms = now(); }
      gen++; thinking = false;
      if (o.bot && o.bot.stop) o.bot.stop();
      st.ucis = st.ucis.slice(0, n - drop); st.sans = st.sans.slice(0, n - drop);
      g = replay(st.startFen, st.ucis).g;
      st.takebacks = (st.takebacks || 0) + 1;
      changed();
      think(); // the engine moves first if the player is black and took back his first move
      return true;
    },
    resign: function () { if (st.live) finish(resignResult(st.myColor), 'resign'); },
    tick: tick,
    // the game is closed (a new game, the home screen): its engine worker is ended too, otherwise
    // every game would leave one more Stockfish worker (and its memory) running until the page closes
    stop: function () {
      stopped = true; gen++;
      if (o.bot && o.bot.terminate) o.bot.terminate(); else if (o.bot && o.bot.stop) o.bot.stop();
    },
    view: function () {
      return {
        kind: 'engine', id: st.id, myColor: st.myColor, level: st.level, startFen: st.startFen, ucis: st.ucis, sans: st.sans,
        fen: g.fen(), turn: turn(), live: st.live, result: st.result, reason: st.reason, thinking: thinking,
        takeback: { pending: tb.status === 'pending', note: tb.note },
        clock: clockView(clockState(), now()), base_s: st.base_s, inc_s: st.inc_s, drawOffer: null, consult: st.consult || null, mode: cleanMode(st.mode),
        whiteName: st.myColor === 'w' ? st.me : 'Движок', blackName: st.myColor === 'b' ? st.me : 'Движок'
      };
    }
  };
}
