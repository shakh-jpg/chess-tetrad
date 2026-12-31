// @ts-check
// The moves and games of a scan read in Web Workers (scan/games-worker.js): several at once on a computer, one
// on a phone (scan-job.js pagesAtOnce: memory). Without workers, or when one breaks, the work is done
// on this thread as before, with the same result.
import { localReader } from './text-games.js';
import { pagesAtOnce } from './scan-job.js';

/** @typedef {{ ask: (msg: any) => Promise<any>, close: () => void }} Lane */

/** The worker is gone (it did not load, or ran out of memory), or was closed. */
export var BROKEN = 'worker';

/** How many readings to run at once. */
export function lanesAtOnce() { return typeof Worker === 'undefined' ? 1 : pagesAtOnce(); }

/** One worker that answers questions; null without workers. @returns {Lane|null} */
export function openLane() {
  if (typeof Worker === 'undefined') return null;
  /** @type {Worker} */ var worker;
  try { worker = new Worker(new URL('./games-worker.js', import.meta.url), { type: 'module' }); } catch (e) { return null; }
  var seq = 0, gone = false;
  /** @type {Map<number, { ok: (v: any) => void, no: (e: Error) => void }>} */ var waiting = new Map();
  function close() {
    if (gone) return;
    gone = true; worker.terminate();
    waiting.forEach(function (w) { w.no(new Error(BROKEN)); });
    waiting.clear();
  }
  worker.onmessage = function (e) {
    var w = waiting.get(e.data.id); waiting.delete(e.data.id);
    if (w) { if (e.data.ok) w.ok(e.data.out); else w.no(new Error(e.data.error)); }
  };
  worker.onerror = worker.onmessageerror = close;
  return {
    ask: function (msg) {
      return new Promise(function (ok, no) {
        if (gone) { no(new Error(BROKEN)); return; }
        var id = ++seq;
        waiting.set(id, { ok: ok, no: no });
        worker.postMessage(Object.assign({ id: id }, msg));
      });
    },
    close: close
  };
}

// workers with nothing to do are kept this long (each holds the memory of what it read)
var IDLE = 5000;
/** @type {Lane[]} */ var idle = [];
/** @type {any} */ var timer = null;

/**
 * One question to a worker that is free, or a new one (the caller decides how many are asked at once:
 * lanesAtOnce). null: no worker, or the work failed there; the caller does it on this thread.
 * @param {any} msg
 */
export async function askWorker(msg) {
  clearTimeout(timer);
  var lane = idle.pop() || openLane();
  if (!lane) return null;
  try { var out = await lane.ask(msg); idle.push(lane); return out; }
  catch (e) { if (/** @type {any} */ (e).message !== BROKEN) idle.push(lane); return null; }
  finally { clearTimeout(timer); timer = setTimeout(function () { idle.forEach(function (x) { x.close(); }); idle = []; }, IDLE); }
}

/** What the reading needs of a diagram (not the readings of the time before). @param {any} r */
function lean(r) { var o = Object.assign({}, r); delete o.tgame; delete o.seg; delete o.lead; delete o.alts; delete o.view; delete o.board; return o; }

/**
 * The games of the text read in workers (a Reader of scan/text-games.js). The first worker makes the
 * plan; the others make it for themselves when there is something for them to read.
 * @param {{ lanes?: number, open?: () => Lane|null }} [opts] for tests
 * @returns {import('./text-games.js').Reader}
 */
export function workerReader(opts) {
  var o = opts || {}, open = o.open || openLane, most = o.lanes || lanesAtOnce();
  /** @type {any} */ var job = null, /** @type {any} */ local = null, closed = false, broke = false;
  /** @type {{ lane: Lane, plan: Promise<any> }[]} */ var all = [], idle = /** @type {typeof all} */ ([]);
  /** @returns {{ lane: Lane, plan: Promise<any> }|null} */
  function add() {
    var lane = broke ? null : open();
    if (!lane) return null;
    var x = { lane: lane, plan: lane.ask(job) };
    x.plan.catch(function () { /* told where it is waited for */ });
    all.push(x);
    return x;
  }
  /** On this thread. */
  async function here() {
    if (!local) { local = localReader(); local.keys = local.plan(job.pages, job.results, job.fixes); }
    return local.keys;
  }
  /** A worker broke by itself: no new ones are opened. @param {any} e */
  function broken(e) { if (closed || !e || e.message !== BROKEN) return false; broke = true; return true; }
  /** @type {import('./text-games.js').Reader} */
  var me = {
    lanes: most,
    plan: async function (pages, results, fixes) {
      job = { job: 'plan', pages: pages, results: results.map(lean), fixes: fixes };
      var first = add();
      if (first) try { var keys = await first.plan; idle.push(first); return keys; } catch (e) { if (!broken(e)) throw e; }
      me.lanes = 1;
      return here();
    },
    read: async function (i) {
      var x = me.lanes > 1 || idle.length ? idle.pop() || add() : null;
      if (x) try { await x.plan; var got = await x.lane.ask({ job: 'read', i: i }); idle.push(x); return got; } catch (e) { if (!broken(e)) throw e; }
      await here();
      return local.read(i);
    },
    close: function () { closed = true; all.forEach(function (x) { x.lane.close(); }); all = []; idle = []; local = null; }
  };
  return me;
}
