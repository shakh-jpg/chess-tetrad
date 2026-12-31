// Web Worker: puts the games of a scanned book together off the main thread, so the screen never
// stands still. Three jobs: the moves after the diagrams of a page (scan/page-moves.js), the games read from the text (scan/text-games.js: plan, then segment by segment)
// and the moves between the diagrams of a game by the diagram links (scan/game-moves.js).
import { localReader } from './text-games.js';
import { readGameMoves } from './game-moves.js';
import { movesOfPage } from './page-moves.js';

var reader = localReader();

self.onmessage = async function (e) {
  var msg = e.data, out;
  try {
    if (msg.job === 'plan') out = await reader.plan(msg.pages, msg.results, msg.fixes);
    else if (msg.job === 'read') out = await reader.read(msg.i);
    else if (msg.job === 'page') out = movesOfPage(msg.list, msg.text);
    else {
      readGameMoves(msg.members, msg.pages);
      out = { lead: msg.members[0].lead || null, segs: msg.members.map(function (/** @type {any} */ r) { return r.seg || null; }) };
    }
    self.postMessage({ id: msg.id, ok: true, out: out });
  } catch (err) {
    self.postMessage({ id: msg.id, ok: false, error: String((err && /** @type {any} */ (err).message) || err) });
  }
};
