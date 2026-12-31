// @ts-check
// The links of a game read in Web Workers (scan/games-worker.js), the results put back on the
// diagrams; without workers (tests, old browsers) on this thread, one link at a time.
import { readGameMoves } from './game-moves.js';
import { askWorker } from './games-run.js';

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
  var res = await askWorker({ job: 'links', members: members.map(lean), pages: pages });
  if (res) {
    members[0].lead = res.lead;
    members.forEach(function (r, k) { if (res.segs[k]) r.seg = res.segs[k]; });
    return;
  }
  // here, one link at a time (the screen breathes between them)
  for (var guard = 0; guard < 400; guard++) {
    await new Promise(function (ok) { setTimeout(ok, 0); });
    if (!readGameMoves(members, pages, { limit: 1 })) break;
  }
}
