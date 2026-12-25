// @ts-check
// The text layer of a PDF page (pdf.js) as words with boxes in the pixels of the page rendered
// at `dpi` — the same shape as OCR words (scan/page-text.js). Books typeset digitally, and many
// scans that were recognized by the publisher or a library, carry it: then no OCR is needed.
import { fixStrings, isPieceSign } from './text-fix.js';

/**
 * @param {any} page pdf.js page @param {number} dpi
 * @returns {Promise<{ text: string, x0: number, y0: number, x1: number, y1: number }[]>}
 */
export async function textLayerWords(page, dpi) {
  var vp = page.getViewport({ scale: dpi / 72 });
  var tc = await page.getTextContent();
  /** @type {{ text: string, x0: number, y0: number, x1: number, y1: number }[]} */ var out = [];
  var items = (tc.items || []).filter(function (/** @type {any} */ it) { return typeof it.str === 'string'; });
  var strs = fixStrings(items.map(function (/** @type {any} */ it) { return it.str; }));
  items.forEach(function (/** @type {any} */ it, /** @type {number} */ n) {
    var str = strs[n];
    if (!str.trim() || !it.transform) return;
    var p = vp.convertToViewportPoint(it.transform[4], it.transform[5]);
    var size = Math.hypot(it.transform[2], it.transform[3]) * vp.scale || 10;
    var width = (it.width || str.length * size * 0.5) * vp.scale;
    var x = p[0], base = p[1], per = width / Math.max(1, str.length);
    // words of the item, boxes by character count
    var re = /\S+/g, m;
    while ((m = re.exec(str))) {
      var w = { text: m[0], x0: Math.round(x + m.index * per), y0: Math.round(base - size * 0.8), x1: Math.round(x + (m.index + m[0].length) * per), y1: Math.round(base + size * 0.2) };
      // a figurine is set in a font of its own, so it comes as a string of its own: one word with its square
      var last = out[out.length - 1];
      if (last && (isPieceSign(last.text.slice(-1)) || (/^[a-h]$/.test(last.text) && /^[1-8]/.test(w.text) && w.x0 - last.x1 < size * 0.12)) && Math.abs(last.y1 - w.y1) < size * 0.4 && w.x0 - last.x1 < size * 0.5 && w.x0 > last.x0) { last.text += w.text; last.x1 = w.x1; last.y0 = Math.min(last.y0, w.y0); last.y1 = Math.max(last.y1, w.y1); }
      else out.push(w);
    }
  });
  return out;
}
