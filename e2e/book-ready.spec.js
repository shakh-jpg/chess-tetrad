// The book is ready by itself (28.12): when a scan ends, its games are in the book with no click.
// SYNTHETIC data only, as in book-games.spec.js: two pages are in the scan store as if scanned before,
// the last one (grey bars, nothing on it) is really scanned here, so the dialog comes to its end.
import { test, expect } from '@playwright/test';
import zlib from 'node:zlib';
import { openApp, tap, goSection } from './helpers.js';

const DPI = 100, W = 600, H = 800;

// a page: white with a few grey bars, a number of black blocks to tell the pages apart
function pageGray(n) {
  const g = Buffer.alloc(W * H, 255);
  for (let i = 0; i < 14; i++) for (let y = 60 + i * 40; y < 72 + i * 40; y++) g.fill(170, y * W + 60, y * W + 540);
  for (let k = 0; k <= n; k++) for (let y = 700; y < 740; y++) g.fill(0, y * W + 60 + k * 60, y * W + 100 + k * 60);
  return g;
}
function imagePdf(pages) {
  const pw = (W * 72 / DPI).toFixed(2), ph = (H * 72 / DPI).toFixed(2), n = pages.length;
  const objs = [Buffer.from('<< /Type /Catalog /Pages 2 0 R >>'),
    Buffer.from('<< /Type /Pages /Kids [' + pages.map((_, i) => (3 + i * 3) + ' 0 R').join(' ') + '] /Count ' + n + ' >>')];
  pages.forEach((gray, i) => {
    const pg = 3 + i * 3, img = zlib.deflateSync(gray), content = Buffer.from('q ' + pw + ' 0 0 ' + ph + ' 0 0 cm /Im0 Do Q');
    objs.push(Buffer.from('<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ' + pw + ' ' + ph + '] /Resources << /XObject << /Im0 ' + (pg + 1) + ' 0 R >> >> /Contents ' + (pg + 2) + ' 0 R >>'));
    objs.push(Buffer.concat([Buffer.from('<< /Type /XObject /Subtype /Image /Width ' + W + ' /Height ' + H + ' /ColorSpace /DeviceGray /BitsPerComponent 8 /Filter /FlateDecode /Length ' + img.length + ' >>\nstream\n'), img, Buffer.from('\nendstream')]));
    objs.push(Buffer.concat([Buffer.from('<< /Length ' + content.length + ' >>\nstream\n'), content, Buffer.from('\nendstream')]));
  });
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

const res = (page, index, fen, task) => ({ id: page + ':' + index, page, index, fen, side: fen.split(' ')[1], sideKnown: true, task: !!task, valid: true, problems: [], low: [], conf: 0.3, alts: {} });
async function putScan(page, name, texts, results) {
  const pdf = imagePdf(texts.map((_, i) => pageGray(i))), fp = name + '|' + pdf.length;
  const state = { fingerprint: fp, name, pages: texts.length, done: texts.map((_, i) => i), updated: Date.now(), results };
  await page.evaluate(([st, tx]) => new Promise((ok, bad) => {
    const rq = indexedDB.open('shakhmatnaya-tetrad-scan', 1);
    rq.onupgradeneeded = () => rq.result.createObjectStore('books', { keyPath: 'id' });
    rq.onerror = () => bad(rq.error);
    rq.onsuccess = () => {
      const t = rq.result.transaction('books', 'readwrite'), s = t.objectStore('books');
      s.put({ id: 'job:' + st.fingerprint, state: st });
      tx.forEach((text, p) => (text ? s.put({ id: 'txt:' + st.fingerprint + ':' + p, text }) : s.delete('txt:' + st.fingerprint + ':' + p)));
      t.oncomplete = () => { rq.result.close(); ok(); };
    };
  }), [state, texts]);
  return { name, mimeType: 'application/pdf', buffer: pdf };
}

const A = 'r1bqkbnr/1ppp1ppp/p1n5/1B2p3/4P3/5N2/PPPP1PPP/RNBQK2R w KQkq - 0 4';
const B = 'r1bq1rk1/2p1bppp/p1np1n2/1p2p3/4P3/1BP2N2/PP1P1PPP/RNBQR1K1 w - - 1 9';
const HEAD = 'ⓗ{White=Ivan%20Sokol&Black=Pyotr%20Gorn&Site=Lindau&Date=1931.%3F%3F.%3F%3F}';
const TEXTS = [HEAD + ' 1. e4 e5 2. Nf3 Nc6 3. Bb5 a6 ⓓ0 4. Ba4 Nf6 5. O-O Be7 6. Re1 b5 7. Bb3 d6', '8. c3 O-O ⓓ0 9. h3 Na5 10. Bc2 c5 1-0', ''];

async function scanDialog(page, file) {
  await tap(page, '#btn-import');
  await page.locator('#imp-file').setInputFiles(file);
  await page.locator('#imp-scan').click();
  await expect(page.locator('#sc-go')).toBeVisible();
}
// the scan with its last page not read yet
async function put(page, name) {
  const file = await putScan(page, name, TEXTS, [res(0, 0, A), res(1, 0, B)]);
  await page.evaluate((fp) => new Promise((ok) => {
    const rq = indexedDB.open('shakhmatnaya-tetrad-scan', 1);
    rq.onsuccess = () => {
      const s = rq.result.transaction('books', 'readwrite').objectStore('books'), g = s.get('job:' + fp);
      g.onsuccess = () => { g.result.state.done = [0, 1]; s.put(g.result).onsuccess = () => { rq.result.close(); ok(); }; };
    };
  }), name + '|' + file.buffer.length);
  return file;
}

test('a scan ends: the game is in the book with no click, opens at the start position, a deleted one stays away', async ({ page }) => {
  test.setTimeout(180000);
  const errors = await openApp(page), shots = process.env.SHOTS, items = page.locator('#items .item');
  const file = await put(page, 'Синтетическая книга, готова сама.pdf');
  await scanDialog(page, file);
  await page.locator('#sc-go').click();
  await expect(page.locator('#sc-book')).toContainText('1 партия', { timeout: 150000 });
  if (shots) await page.screenshot({ path: shots + '/20_scan_end.png' });
  await page.locator('#sc-open').click();
  await expect(page.locator('.modal')).toHaveCount(0);
  await expect(items).toHaveCount(1);
  await expect(items.locator('.it-title')).toHaveText('Sokol-Gorn');
  await expect(items).toContainText('собрана сама, не проверена');
  await expect(page.locator('#items .lib-part')).toHaveText(['Партии 1']);
  await expect(page.locator('.chip[data-f="puzzle"]')).toHaveText('Позиции');
  await items.locator('.it-main').click();
  await expect(page.locator('#board svg use.pc')).toHaveCount(32);
  await expect(page.locator('#moves .mv').first()).toContainText('e4');
  await page.locator('#moves .kp').nth(1).click();
  await expect(page.locator('#board svg use.pc')).toHaveCount(B.split(' ')[0].replace(/[^a-zA-Z]/g, '').length);
  if (shots) await page.screenshot({ path: shots + '/21_game_open.png' });

  // the review opened: nothing doubled, and the coach did not have to say yes
  await scanDialog(page, file);
  await page.locator('#sc-review').click();
  await expect(page.locator('#sr-body')).not.toHaveAttribute('data-reading', '1', { timeout: 30000 });
  await expect(page.locator('#sr-game')).toContainText('Собрана сама');
  if (shots) await page.screenshot({ path: shots + '/22_review.png' });
  await page.locator('.sr-act [data-close]').click();
  await goSection(page, 'tetrad');
  await expect(items).toHaveCount(1);

  // deleted by the coach: it does not come back by itself
  await items.locator('[data-delitem]').click();
  await expect(items).toHaveCount(0);
  await scanDialog(page, file);
  await page.locator('#sc-review').click();
  await expect(page.locator('#sr-body')).not.toHaveAttribute('data-reading', '1', { timeout: 30000 });
  await page.locator('.sr-act [data-close]').click();
  await goSection(page, 'tetrad');
  await expect(items).toHaveCount(0);
  expect(errors).toEqual([]);
});

test('the worker that reads the games does not start: they are read without it', async ({ page }) => {
  test.setTimeout(180000);
  await page.addInitScript(() => {
    const W = window.Worker; window.refused = 0;
    window.Worker = function (url, o) { if (/games-worker/.test(String(url))) { window.refused++; throw new Error('refused'); } return new W(url, o); };
  });
  const errors = await openApp(page), file = await put(page, 'Синтетическая книга, без воркера.pdf');
  await scanDialog(page, file);
  await page.locator('#sc-go').click();
  await expect(page.locator('#sc-book')).toContainText('1 партия', { timeout: 150000 });
  expect(await page.evaluate(() => window.refused)).toBeGreaterThan(0);
  expect(errors).toEqual([]);
});

test('phone, 375 px: the line at the end of a scan and the list of the book fit', async ({ page }) => {
  test.setTimeout(180000);
  await page.setViewportSize({ width: 375, height: 812 });
  const errors = await openApp(page), shots = process.env.SHOTS;
  const fits = () => page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth);
  const file = await put(page, 'Синтетическая книга, телефон, готова сама.pdf');
  await scanDialog(page, file);
  await page.locator('#sc-go').click();
  await expect(page.locator('#sc-open')).toBeVisible({ timeout: 150000 });
  expect(await fits()).toBe(true);
  if (shots) await page.screenshot({ path: shots + '/23_phone_scan_end.png' });
  await page.locator('#sc-open').click();
  await expect(page.locator('#items .it-title')).toHaveText('Sokol-Gorn');
  await expect(page.locator('#items .lib-part')).toBeVisible();
  expect(await fits()).toBe(true);
  if (shots) await page.screenshot({ path: shots + '/24_phone_list.png' });
  await page.locator('#items .it-main').click();
  await expect(page.locator('#board svg use.pc')).toHaveCount(32);
  expect(await fits()).toBe(true);
  if (shots) await page.screenshot({ path: shots + '/25_phone_game.png' });
  expect(errors).toEqual([]);
});
