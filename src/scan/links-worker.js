// Web Worker: reads the moves between the diagrams of a game by the diagram links
// (scan/game-moves.js) off the main thread — one link can take seconds, and the review screen
// compares the two readings of the whole book in the background (scan/best-of.js).
import { readGameMoves } from './game-moves.js';

self.onmessage = function (e) {
  var msg = e.data;
  try {
    var m = msg.members;
    readGameMoves(m, msg.pages);
    self.postMessage({ id: msg.id, ok: true, lead: m[0].lead || null, segs: m.map(function (/** @type {any} */ r) { return r.seg || null; }) });
  } catch (err) {
    self.postMessage({ id: msg.id, ok: false, error: String((err && /** @type {any} */ (err).message) || err) });
  }
};
