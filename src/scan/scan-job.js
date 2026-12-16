// @ts-check
// Runs a scan over a page range: one page at a time, resumable, cancellable.
// Everything external is injected (page source, page processor, state storage), so it is testable.

/**
 * @typedef {{ width: number, height: number, gray: Uint8ClampedArray }} PageImage
 * @typedef {{ fingerprint: string, name: string, pages: number, done: number[], results: any[], updated: number }} ScanState
 * @typedef {{ page: number, index: number, total: number, found: number, skipped: boolean, text?: boolean }} Progress
 */

/** @param {string} fingerprint @param {string} name @param {number} pages @returns {ScanState} */
export function newScanState(fingerprint, name, pages) {
  return { fingerprint: fingerprint, name: name, pages: pages, done: [], results: [], updated: 0 };
}

/** Pages of [from, to] (0-based, inclusive) that are not done yet. @param {ScanState} st @param {number} from @param {number} to */
export function pendingPages(st, from, to) {
  var out = [];
  for (var p = Math.max(0, from); p <= Math.min(to, st.pages - 1); p++) if (st.done.indexOf(p) < 0) out.push(p);
  return out;
}

/**
 * The pages of a run: pages not done yet, and done pages whose text is not read (textLater: such
 * pages get only their text read, «Дочитать текст»), in page order.
 * @param {ScanState} st @param {number} from @param {number} to @param {number[]} [textLater]
 * @param {boolean} [onlyText] only the text of done pages
 * @returns {{ page: number, text: boolean }[]}
 */
export function runPages(st, from, to, textLater, onlyText) {
  var out = onlyText ? [] : pendingPages(st, from, to).map(function (p) { return { page: p, text: false }; });
  (textLater || []).forEach(function (p) { if (p >= from && p <= to && st.done.indexOf(p) >= 0) out.push({ page: p, text: true }); });
  return out.sort(function (a, b) { return a.page - b.page; });
}

/**
 * @param {{
 *   source: { pages: number, renderPage: (i: number, dpi: number) => Promise<PageImage>, textLayer?: (i: number, dpi: number) => Promise<any[]|null> },
 *   state: ScanState,
 *   dpi: number,
 *   textDpi?: () => number,
 *   processPage: (img: PageImage, page: number, text?: { hi: PageImage, k: number, layer: any[]|null }|null) => Promise<any[]> | any[],
 *   readText?: (img: PageImage, page: number, text?: { hi: PageImage, k: number, layer: any[]|null }|null) => Promise<any> | any,
 *   textLater?: number[],
 *   save: (st: ScanState) => any,
 *   pause?: () => Promise<void>
 * }} o
 */
export function createScanJob(o) {
  var cancelled = false;
  var pause = o.pause || function () { return new Promise(function (r) { setTimeout(r, 0); }); };
  return {
    cancel: function () { cancelled = true; },
    get cancelled() { return cancelled; },
    /**
     * @param {number} from 0-based first page @param {number} to 0-based last page (inclusive)
     * @param {(p: Progress) => void} [onProgress]
     * @param {boolean} [onlyText] only the text of the done pages in o.textLater («Дочитать текст»)
     * @returns {Promise<{ state: ScanState, finished: boolean }>}
     */
    run: async function (from, to, onProgress, onlyText) {
      var list = runPages(o.state, from, to, o.readText ? o.textLater : [], onlyText), total = list.length;
      for (var k = 0; k < list.length; k++) {
        if (cancelled) return { state: o.state, finished: false };
        var p = list[k].page;
        var img = await o.source.renderPage(p, o.dpi);
        // the page text is read from a sharper picture of the page (and the PDF text layer)
        var td = o.textDpi ? o.textDpi() : 0, text = null;
        if (td) text = { hi: await o.source.renderPage(p, td), k: td / o.dpi, layer: o.source.textLayer ? await o.source.textLayer(p, td).catch(function () { return null; }) : null };
        if (list[k].text && o.readText) await o.readText(img, p, text);
        else {
          var res = await o.processPage(img, p, text);
          (res || []).forEach(function (r) { o.state.results.push(r); });
          o.state.done.push(p);
        }
        text = null;
        o.state.updated = Date.now();
        await o.save(o.state);
        if (onProgress) onProgress({ page: p, index: k + 1, total: total, found: o.state.results.length, skipped: false, text: list[k].text });
        await pause(); // let the UI breathe between pages
      }
      return { state: o.state, finished: !cancelled };
    }
  };
}

/** Why the page text was not read, for the coach. @param {any} e @returns {string} */
export function textFailReason(e) {
  var msg = String(e && e.message || e || '');
  if (typeof navigator !== 'undefined' && navigator.onLine === false) return 'нет интернета, а чтение текста ещё не загружено на это устройство';
  if (/page text: too slow/.test(msg)) return 'страница читалась слишком долго';
  if (/too slow/.test(msg)) return 'чтение текста загружалось слишком долго';
  return 'не загрузилось чтение текста';
}

/** «стр. 3, 5–7» for a sorted list of 0-based pages (at most a few ranges). @param {number[]} pages @returns {string} */
export function pagesShort(pages) {
  var parts = [], i = 0;
  while (i < pages.length) {
    var j = i;
    while (j + 1 < pages.length && pages[j + 1] === pages[j] + 1) j++;
    parts.push(j > i ? (pages[i] + 1) + '–' + (pages[j] + 1) : String(pages[i] + 1));
    i = j + 1;
  }
  return 'стр. ' + (parts.length > 4 ? parts.slice(0, 4).join(', ') + '…' : parts.join(', '));
}
