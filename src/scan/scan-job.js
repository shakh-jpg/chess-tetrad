// @ts-check
// Runs a scan over a page range: a few pages at a time, resumable, cancellable. The result does not
// depend on how many: results are kept in page order whatever page is ready first.
// Everything external is injected (page source, page processor, state storage), so it is testable.

/**
 * @typedef {{ width: number, height: number, gray: Uint8ClampedArray }} PageImage
 * @typedef {{ fingerprint: string, name: string, pages: number, done: number[], results: any[], updated: number, reread?: number[] }} ScanState
 *   reread: done pages whose text is still to be read again («Перечитать текст»)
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
 * How many pages to read at once. Every page has its own OCR workers (150–200 MB): three on a computer
 * with 8+ threads and enough memory, one on phones, tablets and small computers. More than three
 * hardly helps (measured 24.12).
 * @param {any} [nav] navigator
 */
export function pagesAtOnce(nav) {
  var n = nav || (typeof navigator !== 'undefined' ? navigator : null);
  if (!n) return 1;
  var ua = String(n.userAgent || '');
  // an iPad calls itself a Mac, but it has a touch screen
  var mobile = !!(n.userAgentData && n.userAgentData.mobile) || /Android|iPhone|iPad|iPod|Mobile/i.test(ua) || (/^Mac/.test(String(n.platform || '')) && n.maxTouchPoints > 1);
  if (mobile || !(n.hardwareConcurrency >= 8)) return 1;
  return n.deviceMemory !== undefined && n.deviceMemory < 8 ? 1 : 3; // deviceMemory: Chromium only, 8 = «8 GB or more» at least
}

// This many pages failed in a row: something is wrong with the book or the device, the run stops.
var FAILS_IN_ROW = 5;
// A page may take this long in all (its text has its own shorter limit, scan/ocr.js).
export var PAGE_WAIT = 900000;
// Pages start their text in page order (scan/ocr.js needs it with the stock models), but a page that
// is stuck before it holds the next ones no longer than this.
var ORDER_WAIT = 20000;

/**
 * @param {{
 *   source: { pages: number, renderPage: (i: number, dpi: number, more?: boolean) => Promise<PageImage>, textLayer?: (i: number, dpi: number) => Promise<any[]|null> },
 *   state: ScanState,
 *   dpi: number,
 *   parallel?: number,
 *   pageWait?: number,
 *   textDpi?: () => number,
 *   processPage: (img: PageImage, page: number, text?: { hi: PageImage, k: number, layer: any[]|null }|null) => Promise<any[]> | any[],
 *   readText?: (img: PageImage, page: number, text?: { hi: PageImage, k: number, layer: any[]|null }|null) => Promise<any> | any,
 *   textLater?: number[],
 *   save: (st: ScanState) => any,
 *   pause?: () => Promise<void>
 * }} o parallel: pages at once (1 by default)
 */
export function createScanJob(o) {
  var cancelled = false, aborted = false;
  var pause = o.pause || function () { return new Promise(function (r) { setTimeout(r, 0); }); };

  // new results of a page go before the results of the later pages
  /** @param {number} page @param {any[]} res */
  function place(page, res) {
    var R = o.state.results, i = R.length;
    while (i > 0 && R[i - 1].page > page) i--;
    R.splice.apply(R, /** @type {any} */ ([i, 0].concat(res)));
  }

  /**
   * Reads one page. Nothing is put into the state here: a page that failed, or that was left when
   * the dialog closed, is not half done.
   * @param {{ page: number, text: boolean }} it @param {Promise<any>} before the page before has started its text
   * @param {() => void} started @returns {Promise<any[]>}
   */
  async function read(it, before, started) {
    var p = it.page, td = o.textDpi ? o.textDpi() : 0;
    var img = await o.source.renderPage(p, o.dpi, !!td);
    // the page text is read from a sharper picture of the page (and the PDF text layer)
    var text = null;
    if (td) text = { hi: await o.source.renderPage(p, td), k: td / o.dpi, layer: o.source.textLayer ? await o.source.textLayer(p, td).catch(function () { return null; }) : null };
    var timer = /** @type {any} */ (null);
    await Promise.race([before, new Promise(function (ok) { timer = setTimeout(ok, ORDER_WAIT); })]);
    clearTimeout(timer);
    if (aborted) return [];
    var work = it.text && o.readText ? o.readText(img, p, text) : o.processPage(img, p, text);
    started();
    var res = await work;
    return it.text ? [] : res || [];
  }

  return {
    /** Stop after the pages being read now. */
    cancel: function () { cancelled = true; },
    /** Stop at once: the pages being read now are dropped (they are read again next time). */
    abort: function () { cancelled = aborted = true; },
    get cancelled() { return cancelled; },
    /**
     * A page that fails is left not done and listed in `failed`; the others go on. The run itself
     * fails only when the state cannot be saved or several pages in a row fail.
     * @param {number} from 0-based first page @param {number} to 0-based last page (inclusive)
     * @param {(p: Progress) => void} [onProgress]
     * @param {boolean} [onlyText] only the text of the done pages in o.textLater («Дочитать текст»)
     * @returns {Promise<{ state: ScanState, finished: boolean, failed: { page: number, error: any }[] }>}
     */
    run: async function (from, to, onProgress, onlyText) {
      var list = runPages(o.state, from, to, o.readText ? o.textLater : [], onlyText), total = list.length;
      var next = 0, ready = 0, inRow = 0, broken = false, fatal = /** @type {any} */ (null);
      var failed = /** @type {{ page: number, error: any }[]} */ ([]), saving = Promise.resolve();
      /** @type {Promise<any>} */ var gate = Promise.resolve();

      /** @param {{ page: number, text: boolean }} it */
      async function one(it) {
        var before = gate, started = function () {}, timer = /** @type {any} */ (null), res;
        gate = new Promise(function (ok) { started = function () { ok(undefined); }; });
        try {
          res = await Promise.race([
            read(it, before, started),
            new Promise(function (_, no) { timer = setTimeout(function () { no(new Error('страница читалась слишком долго')); }, o.pageWait || PAGE_WAIT); })
          ]);
        } catch (e) {
          if (aborted) return;
          failed.push({ page: it.page, error: e });
          if (++inRow >= FAILS_IN_ROW) { broken = true; fatal = e; }
          return;
        } finally { clearTimeout(timer); started(); }
        if (aborted) return;
        inRow = 0;
        if (!it.text) { place(it.page, /** @type {any[]} */ (res)); o.state.done.push(it.page); }
        o.state.updated = Date.now();
        // one save at a time, in order
        saving = saving.then(function () { return aborted ? undefined : o.save(o.state); });
        await saving;
        ready++;
        if (onProgress && !aborted) onProgress({ page: it.page, index: ready, total: total, found: o.state.results.length, skipped: false, text: it.text });
      }
      async function lane() {
        while (!cancelled && !broken && next < total) {
          try { await one(list[next++]); }
          catch (e) { broken = true; fatal = fatal || e; } // the state could not be saved
          await pause(); // let the UI breathe between pages
        }
      }
      var lanes = [];
      for (var k = 0; k < Math.max(1, Math.min(o.parallel || 1, total)); k++) lanes.push(lane());
      await Promise.all(lanes);
      if (broken && !aborted) throw fatal;
      return { state: o.state, finished: !cancelled, failed: failed.sort(function (a, b) { return a.page - b.page; }) };
    }
  };
}

/**
 * «Осталось ≈ N мин» by the pages really read: the pace of the last pages (the first ones load the
 * OCR files, and several pages at once are ready in bunches), so it is null until enough are read.
 * @param {number} [parallel] pages at once @param {() => number} [now]
 */
export function createEta(parallel, now) {
  var clock = now || Date.now, n = Math.max(1, parallel || 1), skip = n, least = Math.max(5, 2 * n), WINDOW = 40;
  /** @type {number[]} */ var marks = [];
  var seen = 0;
  return {
    /** A page is ready. */
    page: function () { seen++; if (seen >= skip) { marks.push(clock()); if (marks.length > WINDOW + 1) marks.shift(); } },
    /** Milliseconds left for `left` pages, or null. @param {number} left */
    left: function (left) {
      if (marks.length <= least) return null;
      var sum = 0, count = 0;
      // a gap of many minutes is a sleeping computer, not a page
      for (var i = 1; i < marks.length; i++) { var d = marks[i] - marks[i - 1]; if (d < 300000) { sum += d; count++; } }
      return count ? left * sum / count : null;
    }
  };
}

/** «осталось ≈ 25 мин» (rounded, so it does not flicker). @param {number|null} ms @returns {string} */
export function etaLabel(ms) {
  if (ms === null) return '';
  var m = ms / 60000;
  if (m < 1) return 'осталось меньше минуты';
  m = m <= 10 ? Math.round(m) : m <= 60 ? Math.round(m / 5) * 5 : Math.round(m / 10) * 10;
  if (m < 60) return 'осталось ≈ ' + m + ' мин';
  return 'осталось ≈ ' + Math.floor(m / 60) + ' ч' + (m % 60 ? ' ' + m % 60 + ' мин' : '');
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
