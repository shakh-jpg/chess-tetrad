// The page text of a scanned book is read on every scan (17.12: no «Читать текст» box any more).
// SYNTHETIC page only: the test draws one diagram and a line of moves after it in the browser and
// wraps the picture into an image-only PDF (no text layer, like a scan). Real OCR runs (tesseract.js
// from the app's own ocr/ files). Checks:
//  - a scan reads the moves without any click;
//  - the OCR files do not load (offline on the first scan): the scan goes on without text, with a
//    warning, not a page error; the diagram is kept; an old scan state with ocr:false does not turn
//    the reading off; «Продолжить» over that scan later reads the text («дочитано»);
//  - our moves model does not load: the stock models read the moves.
import { test, expect } from '@playwright/test';
import zlib from 'node:zlib';
import { openApp, tap } from './helpers.js';


const DPI = 200, W = 1000, H = 1300;
// white: Kg1 Rd1 f2 g2 h2, black: Kg8 Rd8 f7 g7 h7; the moves after the diagram are legal from it
const MOVES = '1. h3 h6 2. Kh2 Kh7 3. g3 g6 4. Rxd8 Kg7';

// pages: the same picture on every page
function imagePdf(gray, pages = 1) {
  const img = zlib.deflateSync(gray), pw = (W * 72 / DPI).toFixed(2), ph = (H * 72 / DPI).toFixed(2);
  const content = Buffer.from('q ' + pw + ' 0 0 ' + ph + ' 0 0 cm /Im0 Do Q');
  const kids = ['3 0 R']; for (let i = 1; i < pages; i++) kids.push((5 + i) + ' 0 R');
  const objs = [
    Buffer.from('<< /Type /Catalog /Pages 2 0 R >>'),
    Buffer.from('<< /Type /Pages /Kids [' + kids.join(' ') + '] /Count ' + pages + ' >>'),
    Buffer.from('<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ' + pw + ' ' + ph + '] /Resources << /XObject << /Im0 4 0 R >> >> /Contents 5 0 R >>'),
    Buffer.concat([Buffer.from('<< /Type /XObject /Subtype /Image /Width ' + W + ' /Height ' + H + ' /ColorSpace /DeviceGray /BitsPerComponent 8 /Filter /FlateDecode /Length ' + img.length + ' >>\nstream\n'), img, Buffer.from('\nendstream')]),
    Buffer.concat([Buffer.from('<< /Length ' + content.length + ' >>\nstream\n'), content, Buffer.from('\nendstream')])
  ];
  for (let i = 1; i < pages; i++) objs.push(objs[2]);
  const parts = [Buffer.from('%PDF-1.4\n')], offsets = [];
  let pos = parts[0].length;
  objs.forEach((o, i) => {
    const b = Buffer.concat([Buffer.from((i + 1) + ' 0 obj\n'), o, Buffer.from('\nendobj\n')]);
    offsets.push(pos); parts.push(b); pos += b.length;
  });
  const xref = 'xref\n0 ' + (objs.length + 1) + '\n0000000000 65535 f \n' + offsets.map((o) => String(o).padStart(10, '0') + ' 00000 n \n').join('');
  parts.push(Buffer.from(xref + 'trailer\n<< /Size ' + (objs.length + 1) + ' /Root 1 0 R >>\nstartxref\n' + pos + '\n%%EOF\n'));
  return Buffer.concat(parts);
}

// a heading line, the diagram (hatched dark squares, chess glyphs, □ marker) and the moves below
async function syntheticPage(page, pages) {
  const b64 = await page.evaluate(async (moves) => {
    await document.fonts.load('48px "Noto Sans Symbols 2"', '♚♔');
    const cv = document.createElement('canvas'); cv.width = 1000; cv.height = 1300;
    const c = cv.getContext('2d');
    c.fillStyle = '#fff'; c.fillRect(0, 0, 1000, 1300);
    c.fillStyle = '#000'; c.textBaseline = 'alphabetic';
    c.font = '34px serif'; c.fillText('Endgame study', 120, 110);
    const x0 = 260, y0 = 170, t = 4, sq = 60, S = sq * 8 + 2 * t;
    c.fillRect(x0, y0, S, t); c.fillRect(x0, y0 + S - t, S, t); c.fillRect(x0, y0, t, S); c.fillRect(x0 + S - t, y0, t, S);
    c.save(); c.lineWidth = 1.6; c.strokeStyle = '#000';
    for (let r = 0; r < 8; r++) for (let f = 0; f < 8; f++) if ((r + f) % 2 === 1) {
      const x = x0 + t + f * sq, y = y0 + t + r * sq;
      c.save(); c.beginPath(); c.rect(x, y, sq, sq); c.clip();
      for (let k = -sq; k < sq; k += 5) { c.beginPath(); c.moveTo(x + k, y + sq); c.lineTo(x + k + sq, y); c.stroke(); }
      c.restore();
    }
    c.restore();
    const pos = { g1: '♔', f2: '♙', g2: '♙', h2: '♙', d1: '♖', g8: '♚', f7: '♟', g7: '♟', h7: '♟', d8: '♜' };
    c.font = '52px "Noto Sans Symbols 2"'; c.textAlign = 'center'; c.textBaseline = 'middle';
    for (const [s, g] of Object.entries(pos)) {
      const f = 'abcdefgh'.indexOf(s[0]), r = 8 - Number(s[1]), x = x0 + t + f * sq + sq / 2, y = y0 + t + r * sq + sq / 2;
      c.fillStyle = '#fff'; c.fillRect(x - sq / 2, y - sq / 2, sq, sq);
      c.fillStyle = '#000'; c.fillText(g, x, y + 2);
    }
    c.fillRect(x0 - 40, y0 + S - 26, 22, 2); c.fillRect(x0 - 40, y0 + S - 6, 22, 2); c.fillRect(x0 - 40, y0 + S - 26, 2, 22); c.fillRect(x0 - 20, y0 + S - 26, 2, 22);
    c.textAlign = 'left'; c.textBaseline = 'alphabetic';
    // the line under a diagram is its caption (not read for moves): the moves come after it
    c.font = '34px serif'; c.fillText('White to move', 120, y0 + S + 60);
    c.fillText(moves, 120, y0 + S + 140);
    c.fillText('and White wins the ending.', 120, y0 + S + 200);
    const d = c.getImageData(0, 0, 1000, 1300).data;
    let s = '';
    for (let i = 0; i < 1300000; i += 8192) {
      const n = Math.min(8192, 1300000 - i), a = new Array(n);
      for (let k = 0; k < n; k++) a[k] = d[(i + k) * 4];
      s += String.fromCharCode.apply(null, a);
    }
    return btoa(s);
  }, MOVES);
  return imagePdf(Buffer.from(b64, 'base64'), pages);
}

async function openScan(page, name, pdf) {
  await tap(page, '#btn-import');
  await page.locator('#imp-file').setInputFiles({ name, mimeType: 'application/pdf', buffer: pdf });
  await page.locator('#imp-scan').click();
  await expect(page.locator('#sc-go')).toBeVisible();
}
// the moves read for the diagram (latin SAN), from the review screen
async function movesShown(page) {
  await page.locator('#sc-review').click();
  await expect(page.locator('#sr-count')).toContainText('Найдено: 1');
  const t = await page.locator('#sr-moves').innerText();
  await page.locator('.sr-act [data-close]').click();
  return t;
}
function readSome(t) { return ['h3', 'h6', 'Kh2', 'Kh7', 'g3', 'g6', 'Rxd8', 'Kg7'].filter((m) => t.includes(m)).length; }
// an old scan state remembered «without text» (the page CSP allows no eval: a fixed patch)
async function markOldScan(page) {
  await page.evaluate(() => new Promise((ok) => {
    const rq = indexedDB.open('shakhmatnaya-tetrad-scan');
    rq.onsuccess = () => {
      const s = rq.result.transaction('books', 'readwrite').objectStore('books'), g = s.getAll();
      g.onsuccess = () => {
        const job = g.result.find((r) => r.id.startsWith('job:'));
        job.state.ocr = false;
        s.put(job).onsuccess = () => { rq.result.close(); ok(); };
      };
    };
  }));
}

test('a scan reads the moves after the diagram without any click', async ({ page }) => {
  test.setTimeout(240000);
  const errors = await openApp(page);
  const pdf = await syntheticPage(page);
  await openScan(page, 'Синтетический скан с ходами.pdf', pdf);
  await expect(page.locator('#sc-ocr')).toHaveCount(0); // no «Читать текст» box
  await page.locator('#sc-go').click();
  await expect(page.locator('#sc-txt')).toContainText('из 1');
  await expect(page.locator('.modal .status').first()).toContainText('Готово.', { timeout: 200000 });
  await expect(page.locator('.modal .status.good')).toContainText('найдено: 1');
  await expect(page.locator('#sc-notext')).toHaveCount(0);
  expect(readSome(await movesShown(page))).toBeGreaterThanOrEqual(6);
  expect(errors).toEqual([]);
});

// a page of text only: an invented game, no diagram on it
async function textOnlyPage(page) {
  const b64 = await page.evaluate(() => {
    const cv = document.createElement('canvas'); cv.width = 1000; cv.height = 1300;
    const c = cv.getContext('2d'); c.fillStyle = '#fff'; c.fillRect(0, 0, 1000, 1300); c.fillStyle = '#000'; c.font = '34px serif';
    // (full lines of prose around the moves: a few short lines alone look like two columns)
    ['Both players knew this opening very well and played quickly', 'the first moves of the game were made without a long thought', '1. e4 e5 2. Nf3 Nc6 3. Bb5 a6 4. Ba4 Nf6 5. d3 d6 6. c3',
      'Be7 7. Nbd2 b5 8. Bc2 Bg4 9. h3 Bh5 10. g4 Bg6 11. Nf1', 'and here both of them agreed to a draw because the time was', 'short and nobody wanted to take a risk in the last round of', 'this long tournament by the sea where the weather was fine'].forEach((t, i) => c.fillText(t, 120, 200 + i * 60));
    const d = c.getImageData(0, 0, 1000, 1300).data; let s = '';
    for (let i = 0; i < 1300000; i++) s += String.fromCharCode(d[i * 4]);
    return btoa(s);
  });
  return imagePdf(Buffer.from(b64, 'base64'));
}
test('a game printed without a diagram: listed on the review screen, added to the book with one button', async ({ page }) => {
  test.setTimeout(240000);
  const errors = await openApp(page);
  await openScan(page, 'Синтетический скан без диаграмм.pdf', await textOnlyPage(page));
  await page.locator('#sc-go').click();
  await expect(page.locator('.modal .status').first()).toContainText('Готово.', { timeout: 200000 });
  await page.locator('#sc-review').click();
  await expect(page.locator('#sr-loose')).toContainText('Партии без диаграмм: 1.');
  await page.locator('#sr-loose summary').click();
  expect(await page.locator('#sr-loose a.mv').count()).toBeGreaterThanOrEqual(16);
  await page.locator('[data-loose="add"]').click();
  await page.locator('.sr-act [data-close]').click();
  const it = page.locator('#items .item');
  await expect(it).toHaveCount(1);
  await expect(it).toContainText('не проверено');
  await it.click();
  await expect(page.locator('#moves a.mv').first()).toContainText('e4');
  expect(errors).toEqual([]);
});

// what the scan keeps on the device
async function keptScan(page) {
  return page.evaluate(() => new Promise((ok) => {
    const rq = indexedDB.open('shakhmatnaya-tetrad-scan');
    rq.onsuccess = () => {
      const g = rq.result.transaction('books').objectStore('books').getAll();
      g.onsuccess = () => {
        const job = g.result.find((r) => r.id.startsWith('job:')).state;
        rq.result.close();
        ok({ done: job.done.slice().sort((x, y) => x - y), pages: job.results.map((r) => r.page), ids: job.results.map((r) => r.id), texts: g.result.filter((r) => r.id.startsWith('txt:') && job.done.includes(+r.id.split(':').pop())).length });
      };
    };
  }));
}

// clicks as soon as the first pages are read (on the page itself: small pages go by quickly)
async function clickAfterFirstPage(page, sel) {
  await page.evaluate((s) => new Promise((ok) => {
    const t = setInterval(() => {
      const el = document.querySelector('#sc-txt');
      if (el && /Прочитано страниц: \d/.test(el.textContent)) { clearInterval(t); document.querySelector(s).click(); ok(); }
    }, 5);
  }), sel);
}

test('several pages: stopped, then closed in the middle, then continued — every page once, in order', async ({ page }) => {
  test.setTimeout(300000);
  const N = 14, all = Array.from({ length: N }, (_, i) => i);
  const errors = await openApp(page);
  const pdf = await syntheticPage(page, N), name = 'Синтетический скан на 14 страниц.pdf';
  await openScan(page, name, pdf);
  await page.locator('#sc-go').click();
  await expect(page.locator('#sc-eta')).toHaveText('Оцениваю время…');
  // «Остановить»: the pages being read are finished
  await clickAfterFirstPage(page, '#sc-stop');
  await expect(page.locator('.modal .status').first()).toContainText('Остановлено.', { timeout: 100000 });
  await expect(page.locator('#sc-notext')).toHaveCount(0);
  const a = await keptScan(page);
  expect(a.done.length).toBeGreaterThanOrEqual(1); expect(a.done.length).toBeLessThan(N);
  expect(a.pages).toEqual(a.done); expect(a.texts).toBe(a.done.length);
  // closed in the middle: what was read is kept, the pages in work are read again
  await page.locator('#sc-more').click();
  await page.locator('#sc-go').click();
  await clickAfterFirstPage(page, '.modal .modal-x');
  await page.waitForTimeout(1500);
  const b = await keptScan(page);
  expect(b.done.length).toBeGreaterThan(a.done.length); expect(b.pages).toEqual(b.done);
  await openScan(page, name, pdf);
  await expect(page.locator('#sc-body')).toContainText('Уже обработано: ' + b.done.length);
  await page.locator('#sc-go').click();
  await expect(page.locator('.modal .status.good')).toContainText('Готово.', { timeout: 200000 });
  const c = await keptScan(page);
  expect(c.pages).toEqual(all); expect(new Set(c.ids).size).toBe(N);
  expect(c.done).toEqual(c.pages); expect(c.texts).toBe(N);
  expect(errors).toEqual([]);
});

// an old scan of two pages: poor text, wrong moves «h4»; the first diagram is confirmed
async function makeOldText(page) {
  await page.evaluate(() => new Promise((ok) => {
    const rq = indexedDB.open('shakhmatnaya-tetrad-scan');
    rq.onsuccess = () => {
      const s = rq.result.transaction('books', 'readwrite').objectStore('books'), g = s.getAll();
      g.onsuccess = () => {
        const job = g.result.find((r) => r.id.startsWith('job:'));
        job.state.results.forEach((r, i) => { r.moves = '1. h4'; r.movesList = [{ san: 'h4', sure: true }]; r.status = i ? 'new' : 'confirmed'; });
        g.result.filter((r) => r.id.startsWith('txt:')).forEach((r) => { r.text = 'ⓓ0 old'; s.put(r); });
        s.put(job); s.transaction.oncomplete = () => { rq.result.close(); ok(); };
      };
    };
  }));
}
async function oldText(page) {
  return page.evaluate(() => new Promise((ok) => {
    const rq = indexedDB.open('shakhmatnaya-tetrad-scan');
    rq.onsuccess = () => {
      const g = rq.result.transaction('books').objectStore('books').getAll();
      g.onsuccess = () => {
        const st = g.result.find((r) => r.id.startsWith('job:')).state;
        rq.result.close();
        ok({ left: st.reread || [], done: st.done.length, status: st.results.map((r) => r.status), h4: st.results.map((r) => (r.movesList || []).some((m) => m.san === 'h4')), old: g.result.filter((r) => r.id.startsWith('txt:')).map((r) => r.text === 'ⓓ0 old') });
      };
    };
  }));
}

test.describe('without the service worker', () => {
  // requests go straight to the test (the service worker would answer them from its cache)
  test.use({ serviceWorkers: 'block' });
  // the OCR files do not come (as offline before they were ever cached); the rest of the app loads
  test('OCR files do not load: the scan goes on without text; «Продолжить» later reads it', async ({ page }) => {
    test.setTimeout(300000);
    const errors = await openApp(page);
    const pdf = await syntheticPage(page);
    const name = 'Синтетический скан без сети.pdf';
    await page.route('**/ocr/**', (r) => r.abort());
    await openScan(page, name, pdf);
    await page.locator('#sc-go').click();
    await expect(page.locator('#sc-body .status').first()).toContainText('Готово.', { timeout: 200000 });
    await expect(page.locator('#sc-body')).not.toContainText('Ошибка на странице');
    await expect(page.locator('#sc-notext')).toContainText('Текст не прочитан: 1 страница (стр. 1) — не загрузилось чтение текста');
    await expect(page.locator('#sc-notext')).toContainText('Можно нажать');
    await expect(page.locator('#sc-text')).toHaveText('Дочитать текст (1 страница)');
    await expect(page.locator('#sc-body .status').first()).toContainText('найдено: 1');
    await page.locator('#sc-body [data-close]').click();
    // an old scan state remembered «without text»: it must not turn the reading off any more
    await markOldScan(page);
    await page.unroute('**/ocr/**');

    await openScan(page, name, pdf);
    await expect(page.locator('#sc-notext')).toContainText('Текст не прочитан: 1 страница');
    await expect(page.locator('#sc-go')).toHaveText('Продолжить');
    await page.locator('#sc-go').click();
    await expect(page.locator('#sc-body .status').first()).toContainText('Текст дочитан: 1 страница', { timeout: 200000 });
    await expect(page.locator('#sc-body .status.good')).toContainText('Готово.');
    await expect(page.locator('#sc-notext')).toHaveCount(0);
    expect(readSome(await movesShown(page))).toBeGreaterThanOrEqual(4);
    expect(errors.filter((e) => !/Failed to load resource|ERR_FAILED/i.test(e))).toEqual([]);
  });

  test('«Перечитать текст»: an old scan gets the new text, the confirmed diagram stays; a failure keeps the old text', async ({ page }) => {
    test.setTimeout(300000);
    const errors = await openApp(page);
    const pdf = await syntheticPage(page, 2), name = 'Синтетический старый скан.pdf';
    await openScan(page, name, pdf);
    await expect(page.locator('#sc-reread')).toHaveCount(0); // nothing is read yet
    await page.locator('#sc-go').click();
    await expect(page.locator('#sc-body .status.good')).toContainText('Готово.', { timeout: 200000 });
    // the games are put together after the scan and saved: the test writes into the same record after that
    await expect(page.locator('#sc-book.is-ok')).toHaveCount(1, { timeout: 60000 });
    await page.locator('#sc-body [data-close]').click();
    await makeOldText(page);

    // the OCR files do not come: the old text stays, the pages are kept for later
    await page.reload();
    await page.route('**/ocr/**', (r) => r.abort());
    await openScan(page, name, pdf);
    await page.locator('#sc-reread').click();
    await expect(page.locator('#sc-reread-fail')).toContainText('Прежние фамилии и ходы остались', { timeout: 200000 });
    await expect(page.locator('#sc-reread-left')).toContainText('осталось 2 страницы');
    expect(await oldText(page)).toEqual({ left: [0, 1], done: 2, status: ['confirmed', 'new'], h4: [true, true], old: [true, true] });
    await page.locator('#sc-body [data-close]').click();
    await page.unroute('**/ocr/**');

    // opened again later: it goes on from there
    await openScan(page, name, pdf);
    await page.locator('#sc-reread-go').click();
    await expect(page.locator('#sc-body .status.good')).toContainText('Текст перечитан: 2 страницы', { timeout: 200000 });
    await expect(page.locator('#sc-reread-left')).toHaveCount(0);
    // (the same diagrams, the coach's answer and the moves of the confirmed board as they were)
    expect(await oldText(page)).toEqual({ left: [], done: 2, status: ['confirmed', 'new'], h4: [true, false], old: [false, false] });
    expect(errors.filter((e) => !/Failed to load resource|ERR_FAILED/i.test(e))).toEqual([]);
  });

  test('our moves model does not load: the stock models read the moves', async ({ page }) => {
    test.setTimeout(240000);
    const errors = await openApp(page);
    let asked = 0;
    await page.route('**/ocr/lang/chess.traineddata.gz', (r) => { asked++; return r.fulfill({ status: 404, body: 'not here' }); });
    const pdf = await syntheticPage(page);
    await openScan(page, 'Синтетический скан без модели.pdf', pdf);
    await page.locator('#sc-go').click();
    await expect(page.locator('.modal .status.good')).toContainText('Готово.', { timeout: 200000 });
    expect(asked).toBeGreaterThan(0); // the model was asked for and did not come
    expect(readSome(await movesShown(page))).toBeGreaterThanOrEqual(3);
    expect(errors.filter((e) => !/404|Failed to load resource/.test(e))).toEqual([]);
  });
});
