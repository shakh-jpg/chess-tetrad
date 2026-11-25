// @ts-check
// Chess clocks for «Играть». Pure functions (no DOM, no timers).
//
// A clock is kept as the time each side had LEFT AT THE LAST MOVE (white_ms, black_ms) plus the moment
// of that move (last_move_ms). The side to move loses the time since then; the other clock stands.
// Online games: those numbers and the moment come from the server (its now()), and the app only
// estimates the server's current time (createServerClock), so a slow, sleeping or wrongly set device
// does not change anybody's time. Games against the engine use the same model with the device clock.

/** @typedef {{id: string, base: number, inc: number, label: string}} TimeControl */

/** Time controls offered to the coach and for games against the engine (seconds). @type {TimeControl[]} */
export var TIME_CONTROLS = [
  { id: 'none', base: 0, inc: 0, label: 'Без часов' },
  { id: '3+2', base: 180, inc: 2, label: '3+2' },
  { id: '5+3', base: 300, inc: 3, label: '5+3' },
  { id: '10+5', base: 600, inc: 5, label: '10+5' },
  { id: '15+10', base: 900, inc: 10, label: '15+10' },
  { id: '25+10', base: 1500, inc: 10, label: '25+10' }
];

/** @param {string} id @returns {TimeControl} */
export function tcById(id) {
  return TIME_CONTROLS.filter(function (t) { return t.id === id; })[0] || TIME_CONTROLS[0];
}

/** The same rule as _play_tc_ok() in SQL. @param {number} base @param {number} inc */
export function validTc(base, inc) {
  if (base === 0 && inc === 0) return true;
  return Number.isInteger(base) && Number.isInteger(inc) && base >= 60 && base <= 5400 && base % 60 === 0 && inc >= 0 && inc <= 60;
}

/** «10+5» / «без часов». @param {number} base seconds @param {number} inc seconds */
export function tcLabel(base, inc) {
  if (!base) return 'без часов';
  return Math.round(base / 60) + '+' + (inc || 0);
}

/**
 * 1:05:00, 9:59, 0:42, and tenths below 10 seconds: 0:09.4. Never negative.
 * @param {number} ms
 */
export function fmtClock(ms) {
  ms = Math.max(0, Math.floor(ms || 0));
  if (ms < 10000) {
    var t = Math.floor(ms / 100);
    return '0:0' + Math.floor(t / 10) + '.' + (t % 10);
  }
  var s = Math.ceil(ms / 1000), h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60), sec = s % 60;
  return (h ? h + ':' + ('0' + m).slice(-2) : String(m)) + ':' + ('0' + sec).slice(-2);
}

/**
 * Time left on both clocks now.
 * @param {{base_s: number, white_ms: number|null, black_ms: number|null, last_move_ms: number|null, turn: 'w'|'b', live: boolean}} g
 * @param {number} now the (estimated) server time in ms
 * @returns {{on: boolean, w: number, b: number, running: 'w'|'b'|null}}
 */
export function clockView(g, now) {
  if (!g || !g.base_s || g.white_ms == null || g.black_ms == null) return { on: false, w: 0, b: 0, running: null };
  var w = g.white_ms, b = g.black_ms, running = g.live ? g.turn : null;
  if (running && g.last_move_ms != null) {
    var used = Math.max(0, now - g.last_move_ms);
    if (running === 'w') w -= used; else b -= used;
  }
  return { on: true, w: Math.max(0, w), b: Math.max(0, b), running: running };
}

/**
 * After a move on a local clock (games against the engine): the mover's time minus the time used plus
 * the increment. Returns null when the mover had already run out of time (the move does not count).
 * @param {{white_ms: number, black_ms: number, last_move_ms: number}} c @param {'w'|'b'} mover @param {number} now @param {number} incS
 */
export function afterMove(c, mover, now, incS) {
  var left = (mover === 'w' ? c.white_ms : c.black_ms) - Math.max(0, now - c.last_move_ms);
  if (left <= 0) return null;
  var out = { white_ms: c.white_ms, black_ms: c.black_ms, last_move_ms: now };
  if (mover === 'w') out.white_ms = left + (incS || 0) * 1000; else out.black_ms = left + (incS || 0) * 1000;
  return out;
}

/**
 * Estimates the server's time from the answers that carry it. Every sample: the server time and the
 * device times just before the request and just after the answer; the sample with the shortest round
 * trip among the last few is trusted most (the network delay is split in half).
 * @param {() => number} [deviceNow]
 */
export function createServerClock(deviceNow) {
  var nowFn = deviceNow || Date.now;
  /** @type {{offset: number, rtt: number}[]} */
  var samples = [];
  var offset = 0;
  return {
    /** @param {number} serverMs @param {number} t0 @param {number} t1 */
    sample: function (serverMs, t0, t1) {
      if (typeof serverMs !== 'number' || !isFinite(serverMs) || !(t1 >= t0)) return;
      samples.push({ offset: serverMs - (t0 + t1) / 2, rtt: t1 - t0 });
      if (samples.length > 6) samples.shift();
      offset = samples.slice().sort(function (a, b) { return a.rtt - b.rtt; })[0].offset;
    },
    now: function () { return nowFn() + offset; },
    offset: function () { return offset; }
  };
}
