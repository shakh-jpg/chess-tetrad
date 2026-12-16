// @ts-check
// Scan jobs and their diagram images live in their own IndexedDB database, apart from the
// library: the app loads the whole library at start, and a scanned book can have hundreds of
// diagram images. Records:
//   'job:<fingerprint>'          the job state (pages done, results without images)
//   'img:<fingerprint>:<result>' { view, board } data URLs of one diagram, text of its page (OCR)
//   'txt:<fingerprint>:<page>'   moves of a page with the places of its diagrams (OCR)
//   'ltx:<fingerprint>:<page>'   the same read the older way (200 dpi): for the diagram links
import { createStore } from '../storage/store.js';

/** @type {any} */ var store = null;
/** @type {Promise<void>|null} */ var opening = null;

/** @param {any} [deps] for tests: a fake indexedDB */
export function useScanStore(deps) { store = createStore(Object.assign({ dbName: 'shakhmatnaya-tetrad-scan', noCache: true }, deps || {})); opening = null; }

async function ready() {
  if (!store) useScanStore();
  if (!opening) opening = store.open();
  await opening;
  return store;
}

/** @param {string} fp */
export async function loadJob(fp) { var s = await ready(), rec = await s.get('job:' + fp); return rec ? rec.state : null; }
/** @param {{ fingerprint: string }} state */
export async function saveJob(state) { var s = await ready(); return s.put({ id: 'job:' + state.fingerprint, state: state }); }
/** @param {string} fp @param {string} id @param {{ view?: string, board?: string, text?: string }} img */
export async function putImages(fp, id, img) { var s = await ready(); return s.put({ id: 'img:' + fp + ':' + id, view: img.view || '', board: img.board || '', text: img.text || '' }); }
/** @param {string} fp @param {string} id @returns {Promise<{ view: string, board: string, text: string }|null>} */
export async function getImages(fp, id) { var s = await ready(), rec = await s.get('img:' + fp + ':' + id); return rec ? { view: rec.view, board: rec.board, text: rec.text || '' } : null; }

/**
 * Moves read on a page with the places of its diagrams (scan/ocr.js), kept for the moves between
 * the diagrams of a game. 'txt:<fingerprint>:<page>' (0-based page). Only move notation, no prose.
 * layer: the text came from the PDF text layer (no OCR).
 * @param {string} fp @param {number} page @param {string} text @param {boolean} [layer]
 */
export async function putPageText(fp, page, text, layer) { var s = await ready(); return s.put({ id: 'txt:' + fp + ':' + page, text: String(text || ''), layer: !!layer }); }
/** @param {string} fp @param {number} page @returns {Promise<string|null>} */
export async function getPageText(fp, page) { var s = await ready(), rec = await s.get('txt:' + fp + ':' + page); return rec ? rec.text || '' : null; }
/**
 * Done pages with no text kept: processed without reading the text (scans before 17.12 had a
 * «Читать текст» box) or the OCR files did not load. «Дочитать текст» reads them.
 * @param {string} fp @param {number[]} pages @returns {Promise<number[]>}
 */
export async function pagesWithoutText(fp, pages) {
  var out = [];
  for (var i = 0; i < pages.length; i++) if ((await getPageText(fp, pages[i])) == null) out.push(pages[i]);
  return out.sort(function (a, b) { return a - b; });
}
/** Was the page text read from the PDF text layer? @param {string} fp @param {number} page */
export async function getPageLayer(fp, page) { var s = await ready(), rec = await s.get('txt:' + fp + ':' + page); return !!(rec && rec.layer); }
/**
 * The page's moves read the older way (scan/ocr.js ocrPageLinks), for the reading by the diagram
 * links (scan/game-moves.js, scan/best-of.js). @param {string} fp @param {number} page @param {string} text
 */
export async function putLinksText(fp, page, text) { var s = await ready(); return s.put({ id: 'ltx:' + fp + ':' + page, text: String(text || '') }); }
/** @param {string} fp @param {number} page @returns {Promise<string|null>} */
export async function getLinksText(fp, page) { var s = await ready(), rec = await s.get('ltx:' + fp + ':' + page); return rec ? rec.text || '' : null; }

/**
 * Moves the images out of fresh results (they are stored separately), returns the results.
 * @param {string} fp @param {any[]} results
 */
export async function stashImages(fp, results) {
  for (var i = 0; i < results.length; i++) {
    var r = results[i];
    if (r.view || r.board) { await putImages(fp, r.id, { view: r.view, board: r.board, text: r.text }); delete r.view; delete r.board; delete r.text; }
  }
  return results;
}

// Other service records of this database (recognition references, recognition/refs.js).
/** @param {string} id @returns {Promise<any>} */
export async function getRecord(id) { var s = await ready(); return s.get(id); }
/** @param {{ id: string }} rec @returns {Promise<boolean>} */
export async function putRecord(rec) { var s = await ready(); return s.put(rec); }
/** @param {string} id @returns {Promise<boolean>} */
export async function deleteRecord(id) { var s = await ready(); return s.del(id); }
