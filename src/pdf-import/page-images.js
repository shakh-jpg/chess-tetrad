// Pictures of the book pages that hold diagrams: when a book is loaded, every page with a found
// diagram is rendered once and kept on this device (own IndexedDB database of scans, apart from the
// library). The panel «Страница книги» shows it next to the board. The picture is a plain JPEG of the
// page, so it works for any book (a text PDF, a scan, DjVu) without reading the text of the page.
// Pages never leave the device: sets for students (sync/model.js) carry positions and moves only.
import { openPdf } from './files.js';
import { getRecord, putRecord } from '../scan/scan-store.js';
import { openScanSource, isDjvuName, fileFingerprint } from '../scan/source.js';

var PAGE_W = 1000, JPEG_Q = 0.72;

/** @param {string} fp @param {number} n page number from 1 */
export function pageId(fp, n) { return 'page:' + fp + ':' + n; }

/** The picture of a page (a data URL) or null. @param {string} fp @param {number} n */
export async function getPageImage(fp, n) {
  if (!fp || !(n >= 1)) return null;
  var rec = await getRecord(pageId(fp, n));
  return rec && typeof rec.img === 'string' ? rec.img : null;
}

/** Which of these pages are already stored. @param {string} fp @param {number[]} pages */
export async function missingPages(fp, pages) {
  var out = [];
  for (var i = 0; i < pages.length; i++) if (!(await getPageImage(fp, pages[i]))) out.push(pages[i]);
  return out;
}

function canvasFromGray(img) {
  var cv = document.createElement('canvas'); cv.width = img.width; cv.height = img.height;
  var ctx = cv.getContext('2d'), id = ctx.createImageData(img.width, img.height), d = id.data;
  for (var i = 0, j = 0; i < img.gray.length; i++, j += 4) { d[j] = d[j + 1] = d[j + 2] = img.gray[i]; d[j + 3] = 255; }
  ctx.putImageData(id, 0, 0);
  return cv;
}

/**
 * Renders the pages of a book file and keeps them. Pages that are already there are skipped; one bad
 * page does not stop the rest.
 * @param {File} file @param {number[]} pages numbers from 1 @param {(done: number, total: number) => void} [onProg]
 * @param {string} [fp] key of the book (default: name and size of the file)
 * @returns {Promise<{ saved: number, failed: number }>}
 */
export async function savePageImages(file, pages, onProg, fp) {
  fp = fp || fileFingerprint(file);
  var list = (await missingPages(fp, Array.from(new Set(pages)).filter(function (n) { return n >= 1; }).sort(function (a, b) { return a - b; })));
  var saved = 0, failed = 0;
  if (!list.length) return { saved: 0, failed: 0 };
  var djvu = isDjvuName(file.name), doc = null, src = null;
  try {
    if (djvu) src = await openScanSource(file); else doc = await openPdf(await file.arrayBuffer());
    for (var i = 0; i < list.length; i++) {
      try {
        var cv;
        if (djvu) {
          var g = await src.renderPage(list[i] - 1, Math.round(PAGE_W / 8.3)); // a page about 8.3 inches wide
          cv = canvasFromGray(g);
        } else {
          var page = await doc.getPage(list[i]), v1 = page.getViewport({ scale: 1 });
          var vp = page.getViewport({ scale: Math.min(3, PAGE_W / v1.width) });
          cv = document.createElement('canvas'); cv.width = Math.round(vp.width); cv.height = Math.round(vp.height);
          var ctx = cv.getContext('2d');
          ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, cv.width, cv.height);
          await page.render({ canvas: cv, canvasContext: ctx, viewport: vp }).promise;
          page.cleanup();
        }
        var url = cv.toDataURL('image/jpeg', JPEG_Q);
        cv.width = cv.height = 0;
        if (await putRecord({ id: pageId(fp, list[i]), img: url })) saved++; else failed++;
      } catch (e) { failed++; }
      if (onProg) onProg(i + 1, list.length);
      await new Promise(function (r) { setTimeout(r, 0); });
    }
  } finally {
    try { if (doc) doc.destroy(); if (src) src.close(); } catch (e) { /* gone */ }
  }
  return { saved: saved, failed: failed };
}

/** Pages with diagrams grouped by book file: Map key -> sorted page numbers. @param {any[]} items */
export function pagesByFile(items) {
  /** @type {Record<string, number[]>} */ var out = {};
  items.forEach(function (it) {
    if (!it || typeof it.fp !== 'string' || !(it.srcPage >= 1)) return;
    var list = (out[it.fp] = out[it.fp] || []);
    // a game of several book diagrams also shows the pages of its key positions
    [it.srcPage].concat(Array.isArray(it.keys) ? it.keys.map(function (/** @type {any} */ k) { return k && k.page; }) : []).forEach(function (p) {
      if (typeof p === 'number' && p >= 1 && list.indexOf(p) < 0) list.push(p);
    });
  });
  return out;
}
