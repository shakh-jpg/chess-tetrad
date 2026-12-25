// The engine as an opponent («Играть → С движком»). Its own worker, separate from the analysis engine
// of «Тетрадь» (engine/engine.js), so a game never shows evaluations or lines.
// Stockfish 19 lite (bundled, offline) with «Skill Level» and a depth / time limit per level; the small
// built-in search is the fallback. On the two weakest levels some moves are random legal moves:
// Stockfish at its lowest skill is still too strong for a beginner.
import { Chess } from '../core/chess.js';
import { STOCKFISH_FILE, startWorker } from '../engine/engine.js';
import { playUci, uciOf } from './rules.js';

/** Levels 1..8: Stockfish skill (0..20), depth, think time (ms), share of random moves. */
export var LEVELS = [
  { n: 1, skill: 0, depth: 1, ms: 60, random: 0.4 },
  { n: 2, skill: 2, depth: 2, ms: 100, random: 0.15 },
  { n: 3, skill: 5, depth: 4, ms: 150, random: 0 },
  { n: 4, skill: 8, depth: 6, ms: 250, random: 0 },
  { n: 5, skill: 11, depth: 8, ms: 400, random: 0 },
  { n: 6, skill: 14, depth: 10, ms: 600, random: 0 },
  { n: 7, skill: 17, depth: 13, ms: 900, random: 0 },
  { n: 8, skill: 20, depth: 18, ms: 1500, random: 0 }
];
export var LEVEL_NAMES = ['', 'новичок', 'начинающий', 'любитель', 'клубный', 'разрядник', 'сильный', 'очень сильный', 'максимум'];

/** @param {number} n */
export function levelOf(n) { return LEVELS[Math.min(8, Math.max(1, Math.round(n || 1))) - 1]; }

function defaultStockfish() { return new Worker(new URL(STOCKFISH_FILE, document.baseURI).href); }
function defaultFallback() { return new Worker(new URL('../engine/fallback-worker.js', import.meta.url), { type: 'module' }); }

/**
 * @param {{makeStockfish?: () => any, makeFallback?: () => any, timeoutMs?: number, random?: () => number}} [opts]
 */
export function createBot(opts) {
  opts = opts || {};
  var makeStockfish = opts.makeStockfish || defaultStockfish, makeFallback = opts.makeFallback || defaultFallback;
  var timeoutMs = opts.timeoutMs || 15000, rnd = opts.random || Math.random;
  var worker = null, kind = null, initP = null, waiting = null;
  var late = /** @type {any} */ (null), life = 0; // Stockfish ready after the fallback was taken; terminate() counts lives
  var stale = 0; // searches cancelled with «stop»: each still answers with a «bestmove» that must be ignored

  // a late Stockfish takes the fallback's place before the next move (never during a search)
  function takeLate() {
    if (!late || waiting) return;
    if (worker) { worker.onmessage = null; try { worker.terminate(); } catch (e) { /* gone */ } }
    worker = late; late = null; kind = 'stockfish'; stale = 0; wire(); worker.postMessage('ucinewgame');
    initP = Promise.resolve(kind);
  }
  function wire() {
    worker.onmessage = function (e) {
      var d = e.data;
      if (kind === 'stockfish' && stale > 0 && /^bestmove /.test(String(d))) { stale--; return; }
      if (!waiting) return;
      if (kind === 'stockfish') {
        var m = /^bestmove (\S+)/.exec(String(d));
        if (m) { var cb = waiting; waiting = null; cb.done(m[1] === '(none)' ? null : m[1]); }
      } else if (d && d.info && d.pv && d.pv[0]) waiting.best = d.pv[0];
      else if (d && d.done) { var cb2 = waiting; waiting = null; cb2.done(cb2.best || null); }
    };
  }
  function init() {
    if (initP) return initP;
    var mine = life;
    initP = startWorker(makeStockfish, function (d) { return String(d).indexOf('uciok') >= 0; }, 'uci', timeoutMs,
      function (w) { if (mine === life) late = w; else w.terminate(); })
      .then(function (w) { worker = w; kind = 'stockfish'; wire(); worker.postMessage('ucinewgame'); return kind; })
      .catch(function () {
        return startWorker(makeFallback, function (d) { return d === 'uciok'; }, { cmd: 'uci' }, timeoutMs).then(function (w) { worker = w; kind = 'fallback'; wire(); return kind; });
      })
      .catch(function () { kind = 'none'; return kind; });
    return initP;
  }

  // ends the search in progress (its answer is dropped, also when it arrives later)
  function cancel() {
    if (!waiting) return;
    var w = waiting; waiting = null;
    if (worker && kind === 'stockfish') { stale++; worker.postMessage('stop'); }
    w.done(null);
  }

  // a random legal move (weakest levels); null if there is none
  function randomMove(fen) {
    var moves = new Chess(fen).moves({ verbose: true });
    if (!moves.length) return null;
    return uciOf(moves[Math.floor(rnd() * moves.length) % moves.length]);
  }

  /**
   * The engine's move in this position at this level (UCI), or null (no legal move / no engine).
   * @param {string} fen @param {number} n level 1..8
   * @returns {Promise<string|null>}
   */
  async function move(fen, n) {
    var L = levelOf(n);
    await init(); takeLate();
    if (L.random && rnd() < L.random) return randomMove(fen);
    if (kind === 'none' || !worker) return randomMove(fen);
    var best = await new Promise(function (res) {
      cancel();
      waiting = { done: res, best: null };
      if (kind === 'stockfish') {
        worker.postMessage('setoption name Skill Level value ' + L.skill);
        worker.postMessage('position fen ' + fen);
        worker.postMessage('go depth ' + L.depth + ' movetime ' + L.ms);
      } else {
        worker.postMessage({ cmd: 'go', fen: fen, depth: Math.min(4, L.depth), ms: L.ms + 200 });
      }
    });
    // never trust a worker blindly: an illegal answer becomes a random legal move
    if (best && playUci(new Chess(fen), best)) return best;
    return randomMove(fen);
  }

  return {
    init: init,
    move: move,
    get kind() { return kind; },
    stop: function () { cancel(); },
    terminate: function () {
      if (waiting) { var w = waiting; waiting = null; w.done(null); }
      if (worker) { try { worker.terminate(); } catch (e) { /* gone */ } }
      if (late) { try { late.terminate(); } catch (e) { /* gone */ } }
      worker = null; late = null; life++; initP = null; kind = null; stale = 0;
    }
  };
}

/**
 * A bot that plays given moves (end-to-end tests: a game that reaches mate without depending on the
 * engine). After the list it plays the first legal move.
 * @param {string[]} list @param {number} [delayMs] answer after this time (tests that need the engine to "think")
 */
export function scriptedBot(list, delayMs) {
  var i = 0;
  return {
    init: function () { return Promise.resolve('script'); },
    move: function (/** @type {string} */ fen) {
      if (delayMs) return new Promise(function (res) { setTimeout(res, delayMs); }).then(function () { return pick(fen); });
      return Promise.resolve(pick(fen));
    },
    kind: 'script', stop: function () {}, terminate: function () {}
  };
  function pick(/** @type {string} */ fen) {
    var g = new Chess(fen);
    while (i < list.length) { var u = list[i++]; if (playUci(new Chess(fen), u)) return u; }
    var m = g.moves({ verbose: true })[0];
    return m ? uciOf(m) : null;
  }
}
