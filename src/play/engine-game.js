// A game against the engine. No DOM: the play screen (play.js) shows view() and calls move(),
// resign(), tick(). The state is a plain object, so it can be stored on the device after every move
// (a reload or a closed tab continues the game; the clocks went on meanwhile, as at a real board).
import { replay, playUci, endCode, resultOfEnd, flagResult, resignResult, uciOf, START_FEN } from './rules.js';
import { clockView, afterMove } from './clock.js';
import { Chess } from '../core/chess.js';

/**
 * @param {{ bot: any, now?: () => number, onChange?: () => void, onEnd?: (st: any) => void,
 *   state?: any, level?: number, color?: 'w'|'b', base?: number, inc?: number, id?: string, me?: string }} o
 */
export function createEngineGame(o) {
  var now = o.now || Date.now;
  var st = o.state || {
    id: o.id || ('e' + now().toString(36) + Math.random().toString(36).slice(2, 6)), kind: 'engine', level: o.level || 1,
    myColor: o.color === 'b' ? 'b' : 'w', me: o.me || 'Я', base_s: o.base || 0, inc_s: o.inc || 0, startFen: START_FEN,
    ucis: [], sans: [], result: '*', reason: null, live: true, startedAt: now(),
    white_ms: o.base ? o.base * 1000 : null, black_ms: o.base ? o.base * 1000 : null, last_move_ms: now()
  };
  var g = replay(st.startFen, st.ucis).g, thinking = false, stopped = false, gen = 0;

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
      if (!st.live || thinking || turn() !== st.myColor) return false;
      if (!playUci(new Chess(g.fen()), uci)) return false;
      var ok = apply(uci);
      if (ok) think();
      return ok;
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
        clock: clockView(clockState(), now()), base_s: st.base_s, inc_s: st.inc_s, drawOffer: null,
        whiteName: st.myColor === 'w' ? st.me : 'Движок', blackName: st.myColor === 'b' ? st.me : 'Движок'
      };
    }
  };
}
