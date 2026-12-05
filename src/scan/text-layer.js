// @ts-check
// The text layer of a PDF page (pdf.js) as words with boxes in the pixels of the page rendered
// at `dpi` — the same shape as OCR words (scan/page-text.js). Books typeset digitally, and many
// scans that were recognized by the publisher or a library, carry it: then no OCR is needed.

/**
 * @param {any} page pdf.js page @param {number} dpi
 * @returns {Promise<{ text: string, x0: number, y0: number, x1: number, y1: number }[]>}
 */
export async function textLayerWords(page, dpi) {
  var vp = page.getViewport({ scale: dpi / 72 });
  var tc = await page.getTextContent();
  var out = [];
  (tc.items || []).forEach(function (/** @type {any} */ it) {
    var str = String(it.str || '');
    if (!str.trim() || !it.transform) return;
    var p = vp.convertToViewportPoint(it.transform[4], it.transform[5]);
    var size = Math.hypot(it.transform[2], it.transform[3]) * vp.scale || 10;
    var width = (it.width || str.length * size * 0.5) * vp.scale;
    var x = p[0], base = p[1], per = width / Math.max(1, str.length);
    // words of the item, boxes by character count
    var re = /\S+/g, m;
    while ((m = re.exec(str))) {
      out.push({ text: m[0], x0: Math.round(x + m.index * per), y0: Math.round(base - size * 0.8), x1: Math.round(x + (m.index + m[0].length) * per), y1: Math.round(base + size * 0.2) });
    }
  });
  return out;
}
