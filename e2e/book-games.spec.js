// One annotated game in several diagrams of a scanned book: the review screen suggests «one game»,
// the coach merges it, and the book gets ONE game record with its key positions; the book page
// panel follows the position on the board. SYNTHETIC data only: a 4-page image PDF (white pages
// with grey "text" bars) and the recognition results put into the scan store as if the pages had
// been scanned (the positions are typed FENs, not taken from any book).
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

// a Ruy Lopez in three diagrams (pages 1, 2, 3), a task «?» on page 2, the next game on page 4
const A = 'r1bqkbnr/1ppp1ppp/p1n5/1B2p3/4P3/5N2/PPPP1PPP/RNBQK2R w KQkq - 0 4';
const B = 'r1bq1rk1/2p1bppp/p1np1n2/1p2p3/4P3/1BP2N2/PP1P1PPP/RNBQR1K1 w - - 0 9';
const C = 'r2q1rk1/2pbbppp/p1np1n2/1p2p3/3PP3/1BP2N1P/PP3PP1/RNBQR1K1 w - - 0 11';
const TASK = '6k1/5ppp/8/8/8/8/5PPP/3R2K1 w - - 0 1';
const NEXT = 'r1bqkbnr/pppp1ppp/2n5/1B2p3/4P3/5N2/PPPP1PPP/RNBQK2R b KQkq - 3 3';
const res = (page, index, fen, task) => ({ id: page + ':' + index, page, index, fen, side: fen.split(' ')[1], sideKnown: true, task: !!task, valid: true, problems: [], low: [], conf: 0.3, alts: {} });

const pieces = (fen) => fen.split(' ')[0].replace(/[^a-zA-Z]/g, '').length;

test('book diagrams of one game: suggested, merged on the review screen, one game record with key positions', async ({ page }) => {
  const errors = await openApp(page);
  const shots = process.env.SHOTS;
  const pdf = imagePdf([0, 1, 2, 3].map(pageGray));
  const name = 'Синтетическая книга партий.pdf';
  const state = { fingerprint: name + '|' + pdf.length, name, pages: 4, done: [0, 1, 2, 3], updated: Date.now(),
    results: [res(0, 0, A), res(1, 0, B), res(1, 1, TASK, true), res(2, 0, C), res(3, 0, NEXT)] };
  await page.evaluate((st) => new Promise((ok, bad) => {
    const rq = indexedDB.open('shakhmatnaya-tetrad-scan', 1);
    rq.onupgradeneeded = () => rq.result.createObjectStore('books', { keyPath: 'id' });
    rq.onerror = () => bad(rq.error);
    rq.onsuccess = () => { const tx = rq.result.transaction('books', 'readwrite'); tx.objectStore('books').put({ id: 'job:' + st.fingerprint, state: st }); tx.oncomplete = () => { rq.result.close(); ok(); }; };
  }), state);

  await tap(page, '#btn-import');
  await page.locator('#imp-file').setInputFiles({ name, mimeType: 'application/pdf', buffer: pdf });
  await page.locator('#imp-scan').click();
  await expect(page.locator('.modal .status.warn')).toContainText('Уже обработано: 4 страницы, найдено: 5');
  await page.locator('#sc-review').click();

  // the suggestion on the first diagram: diagrams 1, 2, 4 (the task «?» between them is not part of it)
  const box = page.locator('#sr-game');
  await expect(box).toContainText('Похоже, это одна партия: диаграммы 1, 2, 4 (стр. 1–3). Объединить?');
  await expect(box.locator('.sr-key')).toHaveCount(3);
  if (shots) await page.screenshot({ path: shots + '/1_review_suggestion.png' });

  // split by hand and join back: on the third position
  await box.locator('.sr-key').nth(2).click();
  await expect(page.locator('#sr-where')).toContainText('Стр. 3, диаграмма 1');
  await box.locator('[data-g=cut]').click();
  await expect(box).toContainText('Присоединить к предыдущей');
  await box.locator('[data-g=join]').click();
  await expect(box).toContainText('Похоже, это одна партия');

  await box.locator('[data-g=merge]').click();
  await expect(box).toContainText('Одна партия: диаграммы 1, 2, 4 (стр. 1–3). Эта диаграмма — позиция 3 из 3.');
  await expect(box.locator('[data-g=merge]')).toHaveCount(0);

  // the task and the next game are not part of it; confirm all five diagrams
  await page.locator('#sr-filter').selectOption('all');
  for (let i = 0; i < 5; i++) {
    await page.locator('#sr-ok').click();
    await expect(page.locator('#sr-count')).toContainText('подтверждено: ' + (i + 1));
  }
  await page.locator('.sr-act [data-close]').click();
  await goSection(page, 'tetrad');

  // the book: one game record, the task and the next game as puzzles
  const items = page.locator('#items .item');
  await expect(items).toHaveCount(3);
  const game = items.filter({ hasText: 'Партия, стр. 1–3 (позиций: 3)' });
  await expect(game).toBeVisible();
  await expect(game).toContainText('Позиций из книги: 3');
  await expect(items.filter({ hasText: 'задание' })).toHaveCount(1);

  await game.locator('.it-main').click();
  const bar = page.locator('#keybar');
  await expect(bar).toBeVisible();
  await expect(bar.locator('.kb-k')).toHaveCount(3);
  await expect(page.locator('#itemsub')).toContainText('Позиция 1 из 3 · стр. 1');
  await expect(page.locator('#board svg use.pc')).toHaveCount(pieces(A));

  // the book page panel follows the key position
  await page.locator('#btn-page').click();
  await expect(page.locator('#bp-t')).toHaveText('Стр. 1');
  await bar.locator('.kb-k').nth(1).click();
  await expect(page.locator('#itemsub')).toContainText('Позиция 2 из 3 · стр. 2');
  await expect(page.locator('#board svg use.pc')).toHaveCount(pieces(B));
  await expect(page.locator('#bp-t')).toHaveText('Стр. 2');
  await expect(async () => {
    if (!(await page.locator('#bookpage img').count())) { await page.locator('#btn-page').click(); await page.locator('#btn-page').click(); } // pictures are made in the background
    await expect(page.locator('#bookpage img')).toBeVisible({ timeout: 1500 });
  }).toPass({ timeout: 30000 });
  await expect(page.locator('#bookpage img')).toHaveAttribute('alt', /Страница 2 /);
  if (shots) await page.screenshot({ path: shots + '/2_game_in_library_page_panel.png' });
  await bar.locator('[aria-label="Следующая позиция"]').click();
  await expect(page.locator('#bp-t')).toHaveText('Стр. 3');
  await expect(page.locator('#board svg use.pc')).toHaveCount(pieces(C));
  await page.locator('#bp-x').click();

  // after a reload the record is still one game with its positions
  await page.reload();
  await expect(page.locator('#items .item').first()).toBeAttached();
  await goSection(page, 'tetrad');
  await page.locator('#items .item', { hasText: 'Партия, стр. 1–3' }).locator('.it-main').click();
  await expect(page.locator('#keybar .kb-k')).toHaveCount(3);

  // phone
  await page.setViewportSize({ width: 375, height: 812 });
  await page.locator('#keybar .kb-k').nth(2).click();
  await expect(page.locator('#itemsub')).toContainText('Позиция 3 из 3');
  if (shots) {
    await page.locator('#keybar').scrollIntoViewIfNeeded();
    await page.screenshot({ path: shots + '/3_phone_375x812_key_positions.png' });
  }
  expect(errors).toEqual([]);
});
