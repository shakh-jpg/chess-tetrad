// @ts-check
// The links of a game read in a Web Worker (scan/links-worker.js), the results put back on the
// diagrams; without workers (tests, old browsers) on this thread, one link at a time.
import { readGameMoves } from './game-moves.js';

/** @type {Worker|null} */ var worker = null;
var seq = 0;
/** @type {Object<number, (v: any) => void>} */ var waiting = {};

function getWorker() {
  if (worker || typeof Worker === 'undefined') return worker;
  try {
    worker = new Worker(new URL('./links-worker.js', import.meta.url), { type: 'module' });
    worker.onmessage = function (e) { var w = waiting[e.data.id]; delete waiting[e.data.id]; if (w) w(e.data); };
    worker.onerror = function () { var all = waiting; waiting = {}; worker = null; Object.keys(all).forEach(function (k) { all[+k]({ ok: false, error: 'worker' }); }); };
  } catch (e) { worker = null; }
  return worker;
}

/** Plain copies of what the reading needs (no images). @param {any} r */
function lean(r) {
  return { id: r.id, page: r.page, index: r.index, fen: r.fen, side: r.side, sideKnown: r.sideKnown, seg: r.seg, lead: r.lead, movesList: r.movesList, moves: r.moves };
}

/**
 * Reads the links of a game that are not current; the readings go onto the members (r.lead, r.seg).
 * @param {any[]} members in book order @param {{ page: number, text: string }[]} pages
 * @returns {Promise<void>}
 */
export async function readLinks(members, pages) {
  var w = getWorker();
  if (w) {
    var id = ++seq;
    var res = await new Promise(function (ok) { waiting[id] = ok; /** @type {Worker} */ (w).postMessage({ id: id, members: members.map(lean), pages: pages }); });
    if (res.ok) {
      members[0].lead = res.lead;
      members.forEach(function (r, k) { if (res.segs[k]) r.seg = res.segs[k]; });
      return;
    }
  }
  // here, one link at a time (the screen breathes between them)
  for (var guard = 0; guard < 400; guard++) {
    await new Promise(function (ok) { setTimeout(ok, 0); });
    if (!readGameMoves(members, pages, { limit: 1 })) break;
  }
}
