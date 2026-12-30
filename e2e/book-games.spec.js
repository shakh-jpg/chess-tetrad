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
  await expect(page.locator('.modal .status.warn').first()).toContainText('Уже обработано: 4 страницы, найдено: 5');
  await page.locator('#sc-review').click();

  // the suggestion on the first diagram: 3 positions (the task «?» between them is not part of it)
  const box = page.locator('#sr-game');
  await expect(box).toContainText('Похоже, это одна партия: 3 позиции, стр. 1–3. Объединить?');
  await expect(box.locator('.sr-key').nth(2)).toContainText('3 · стр. 3');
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
  await expect(box).toContainText('Одна партия: 3 позиции, стр. 1–3. Эта диаграмма — позиция 3 из 3.');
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
  const game = items.filter({ hasText: 'Партия, стр. 1–3' });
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

// «Text first» (05.12): the whole game is read from the page texts (as «Читать текст» stores them:
// the moves with the places of the diagrams «ⓓk», variations in parentheses), the diagrams are
// checkpoints anywhere in it — one stands inside a variation. Synthetic texts of a Ruy Lopez; two
// main-line moves in a row are unreadable (one alone the reading finds by the diagram after it), so
// the reading restarts at the next diagram: the coach picks the two moves and the game is read on as one line.
test('game read from the text first: variations, a diagram inside a variation, two moves fixed by the coach', async ({ page }) => {
  const errors = await openApp(page);
  const shots = process.env.SHOTS;
  const A2 = 'r1bqkbnr/1ppp1ppp/p1n5/1B2p3/4P3/5N2/PPPP1PPP/RNBQK2R w KQkq - 0 4';
  const B2 = 'r1bq1rk1/2p1bppp/p1np1n2/1p2p3/4P3/1BP2N2/PP1P1PPP/RNBQR1K1 w - - 1 9';
  const D2 = 'r2q1rk1/2p1bppp/p1np1n2/1p2p3/P3P1b1/1BP2N2/1P1P1PPP/RNBQR1K1 w - - 1 10';
  const C2 = 'r2q1rk1/2pbbppp/p1np1n2/1p2p3/3PP3/1BP2N1P/PP3PP1/RNBQR1K1 b - d3 0 10';
  const pdf = imagePdf([0, 1, 2].map(pageGray));
  const name = 'Синтетическая книга с ходами.pdf', fp = name + '|' + pdf.length;
  const texts = [
    '1. e4 e5 2. Кf3 Кc6 3. Сb5 a6 ⓓ0 4. Сa4 Кf6 5. 0-0 Сe7 6. Лe1 b5 7. Сb3 d6',
    '8. c3 0-0 ⓓ0 9. h3 ( 9. a4 Сg4 ⓓ1 ) 9... С%7',
    '10. %% ⓓ0 10... Лe8'];
  const state = { fingerprint: fp, name, pages: 3, done: [0, 1, 2], updated: Date.now(), results: [res(0, 0, A2), res(1, 0, B2), res(1, 1, D2), res(2, 0, C2)] };
  await page.evaluate(([st, tx]) => new Promise((ok, bad) => {
    const rq = indexedDB.open('shakhmatnaya-tetrad-scan', 1);
    rq.onupgradeneeded = () => rq.result.createObjectStore('books', { keyPath: 'id' });
    rq.onerror = () => bad(rq.error);
    rq.onsuccess = () => {
      const t = rq.result.transaction('books', 'readwrite'), s = t.objectStore('books');
      s.put({ id: 'job:' + st.fingerprint, state: st });
      tx.forEach((text, p) => s.put({ id: 'txt:' + st.fingerprint + ':' + p, text }));
      t.oncomplete = () => { rq.result.close(); ok(); };
    };
  }), [state, texts]);

  await tap(page, '#btn-import');
  await page.locator('#imp-file').setInputFiles({ name, mimeType: 'application/pdf', buffer: pdf });
  await page.locator('#imp-scan').click();
  await page.locator('#sc-review').click();

  const box = page.locator('#sr-game');
  // as many diagrams confirmed by both readings: the text wins, the links have fewer sure moves
  await expect(box.locator('.sr-rd')).toContainText('Разборка из текста книги', { timeout: 30000 });
  await expect(box.locator('.sr-rd')).toContainText('Выбрана сама');
  // the reading started again at the last diagram: not every diagram met the moves, so the coach is asked
  await expect(box).toContainText('Партия из текста книги: 4 диаграммы, стр. 1–3. Объединить?');
  await expect(box).toContainText('С первого хода');
  await expect(box).toContainText('Диаграмм в ходах: 3 из 4');
  const links = box.locator('#sr-links');
  // the variation with its diagram is in the game; the reading restarted at the last diagram
  await expect(links.locator('.var')).toContainText('9.a4 Bg4');
  await expect(links.locator('.kp')).toHaveCount(4);
  await expect(links).toContainText('Главная линия прервалась: ход 9 чёрных не прочитан');
  if (shots) await page.screenshot({ path: shots + '/8_text_first_review_to_fix.png' });
  await links.locator('select[data-tpick]').selectOption('Bd7');
  await links.locator('[data-tfix]').click();
  await expect(links).toContainText('Главная линия прервалась: ход 10 белых не прочитан');
  await expect(page.locator('#sr-body')).not.toHaveAttribute('data-reading', '1'); // a click while the text is read again is not taken
  await links.locator('select[data-tpick]').selectOption('d4');
  await links.locator('[data-tfix]').click();
  await expect(links).toContainText('9…Bd7 10.d4');
  await expect(links).not.toContainText('прервалась');
  await expect(links).toContainText('Сбросить мои исправления');
  await expect(links.locator('.sr-tg')).toHaveCount(1);
  if (shots) await page.screenshot({ path: shots + '/9_text_first_review_fixed.png' });

  // now every diagram meets the moves: the game is merged without the question
  await expect(box).toContainText('Одна партия: 4 диаграммы, стр. 1–3.');
  await expect(box).toContainText('Диаграмм в ходах: 4 из 4');
  await expect(box.locator('[data-g=merge]')).toHaveCount(0);
  for (let i = 0; i < 4; i++) {
    await page.locator('#sr-ok').click();
    await expect(page.locator('#sr-count')).toContainText('подтверждено: ' + (i + 1));
  }
  await page.locator('.sr-act [data-close]').click();
  await goSection(page, 'tetrad');

  // one game from move 1 with the variation: the diagrams are marked on the move list
  const game = page.locator('#items .item', { hasText: 'Партия, стр. 1–3' });
  await expect(game).toBeVisible();
  await game.locator('.it-main').click();
  await expect(page.locator('#board svg use.pc')).toHaveCount(32); // known from move 1: opens at the start position (28.12)
  const kp = page.locator('#moves .kp');
  await expect(kp).toHaveCount(4);
  await kp.first().click();
  await expect(page.locator('#itemsub')).toContainText('Позиция 1 из 4 · стр. 1');
  await expect(page.locator('#board svg use.pc')).toHaveCount(pieces(A2));
  await expect(page.locator('#moves .var')).toContainText('a4');
  // the diagram inside the variation
  await kp.nth(2).click();
  await expect(page.locator('#itemsub')).toContainText('Позиция 3 из 4 · стр. 2');
  await expect(page.locator('#board svg use.pc')).toHaveCount(pieces(D2));
  await kp.nth(3).click();
  await expect(page.locator('#itemsub')).toContainText('Позиция 4 из 4 · стр. 3');
  await expect(page.locator('#board svg use.pc')).toHaveCount(pieces(C2));
  await page.locator('[data-nav="first"]').click();
  await expect(page.locator('#board svg use.pc')).toHaveCount(32);
  for (let i = 0; i < 6; i++) await page.locator('[data-nav="next"]').click();
  await expect(page.locator('#itemsub')).toContainText('Позиция 1 из 4 · стр. 1');
  if (shots) await page.screenshot({ path: shots + '/10_text_first_game_variation.png' });

  // phone
  await page.setViewportSize({ width: 375, height: 812 });
  await page.locator('#keybar .kb-k').nth(2).click();
  await expect(page.locator('#itemsub')).toContainText('Позиция 3 из 4');
  if (shots) await page.screenshot({ path: shots + '/11_phone_375x812_text_first_game.png', fullPage: false });
  expect(errors).toEqual([]);
});

// The review screen on a phone: the game read from the text.
test('game read from the text first: review screen on a phone', async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 812 });
  const errors = await openApp(page);
  const shots = process.env.SHOTS;
  const A2 = 'r1bqkbnr/1ppp1ppp/p1n5/1B2p3/4P3/5N2/PPPP1PPP/RNBQK2R w KQkq - 0 4';
  const B2 = 'r1bq1rk1/2p1bppp/p1np1n2/1p2p3/4P3/1BP2N2/PP1P1PPP/RNBQR1K1 w - - 1 9';
  const pdf = imagePdf([0, 1].map(pageGray));
  const name = 'Синтетическая книга, телефон.pdf', fp = name + '|' + pdf.length;
  const texts = ['1. e4 e5 2. Nf3 Nc6 3. Bb5 a6 ⓓ0 4. Ba4 ( 4. Bxc6 dxc6 5. O-O f6 ) 4... Nf6 5. O-O Be7 6. Re1 b5 7. Bb3 d6', '8. c3 O-O ⓓ0 9. h3 Na5 10. Bc2 c5 1-0'];
  const state = { fingerprint: fp, name, pages: 2, done: [0, 1], updated: Date.now(), results: [res(0, 0, A2), res(1, 0, B2)] };
  await page.evaluate(([st, tx]) => new Promise((ok, bad) => {
    const rq = indexedDB.open('shakhmatnaya-tetrad-scan', 1);
    rq.onupgradeneeded = () => rq.result.createObjectStore('books', { keyPath: 'id' });
    rq.onerror = () => bad(rq.error);
    rq.onsuccess = () => {
      const t = rq.result.transaction('books', 'readwrite'), s = t.objectStore('books');
      s.put({ id: 'job:' + st.fingerprint, state: st });
      tx.forEach((text, p) => s.put({ id: 'txt:' + st.fingerprint + ':' + p, text }));
      t.oncomplete = () => { rq.result.close(); ok(); };
    };
  }), [state, texts]);
  await tap(page, '#btn-import');
  await page.locator('#imp-file').setInputFiles({ name, mimeType: 'application/pdf', buffer: pdf });
  await page.locator('#imp-scan').click();
  await page.locator('#sc-review').click();
  const box = page.locator('#sr-game');
  // as many diagrams confirmed by both readings: the text wins, the links lose the end of the game;
  // both diagrams met the moves, so there is no question
  await expect(box.locator('.sr-rd')).toContainText('Разборка из текста книги', { timeout: 30000 });
  await expect(box).toContainText('Одна партия: 2 диаграммы, стр. 1–2');
  await expect(box.locator('[data-g=merge]')).toHaveCount(0);
  await expect(box.locator('#sr-links')).toContainText('4.Bxc6 dxc6 5.O-O f6');
  await expect(box.locator('#sr-links')).toContainText('10.Bc2 c5');
  if (shots) { await box.scrollIntoViewIfNeeded(); await page.screenshot({ path: shots + '/12_phone_375x812_text_first_review.png' }); }
  expect(errors).toEqual([]);
});

// The game's header in the book (E1-2): «Player – Player / place year» gives the players, place and
// year of the saved game; a reference to another game in the author's text does not split it.
// Made-up names and a typed Ruy Lopez.
test('game header: players, place and year reach the saved game, a reference in the text does not split it', async ({ page }) => {
  const errors = await openApp(page);
  const A2 = 'r1bqkbnr/1ppp1ppp/p1n5/1B2p3/4P3/5N2/PPPP1PPP/RNBQK2R w KQkq - 0 4';
  const B2 = 'r1bq1rk1/2p1bppp/p1np1n2/1p2p3/4P3/1BP2N2/PP1P1PPP/RNBQR1K1 w - - 1 9';
  const pdf = imagePdf([0, 1].map(pageGray));
  const name = 'Синтетическая книга с заголовком.pdf', fp = name + '|' + pdf.length;
  const head = 'ⓗ{White=Ivan%20Sokol&Black=Pyotr%20Gorn&Site=Lindau&Date=1931.%3F%3F.%3F%3F}';
  const ref = 'ⓗ{White=Ilya%20Brod&Black=Oleg%20Vint}';
  const texts = [head + ' 1. e4 e5 2. Nf3 Nc6 3. Bb5 a6 ⓓ0 4. Ba4 Nf6 5. O-O Be7 6. Re1 b5 7. Bb3 d6', ref + ' 8. c3 O-O ⓓ0 9. h3 Na5 10. Bc2 c5 1-0'];
  const state = { fingerprint: fp, name, pages: 2, done: [0, 1], updated: Date.now(), results: [res(0, 0, A2), res(1, 0, B2)] };
  await page.evaluate(([st, tx]) => new Promise((ok, bad) => {
    const rq = indexedDB.open('shakhmatnaya-tetrad-scan', 1);
    rq.onupgradeneeded = () => rq.result.createObjectStore('books', { keyPath: 'id' });
    rq.onerror = () => bad(rq.error);
    rq.onsuccess = () => {
      const t = rq.result.transaction('books', 'readwrite'), s = t.objectStore('books');
      s.put({ id: 'job:' + st.fingerprint, state: st });
      tx.forEach((text, p) => s.put({ id: 'txt:' + st.fingerprint + ':' + p, text }));
      t.oncomplete = () => { rq.result.close(); ok(); };
    };
  }), [state, texts]);
  await tap(page, '#btn-import');
  await page.locator('#imp-file').setInputFiles({ name, mimeType: 'application/pdf', buffer: pdf });
  await page.locator('#imp-scan').click();
  await page.locator('#sc-review').click();
  const box = page.locator('#sr-game');
  await expect(box.locator('.sr-rd')).toBeVisible({ timeout: 30000 });
  await expect(box.locator('.sr-g-pl')).toHaveText('Ivan Sokol — Pyotr Gorn, Lindau 1931');
  await expect(box).toContainText('стр. 1–2');
  await expect(box).not.toContainText('Ilya Brod');
  await expect(box).toContainText('Одна партия'); // both diagrams met: no question
  for (let i = 0; i < 2; i++) {
    await page.locator('#sr-ok').click();
    await expect(page.locator('#sr-count')).toContainText('подтверждено: ' + (i + 1));
  }
  await page.locator('.sr-act [data-close]').click();
  await goSection(page, 'tetrad');
  // the list: only the surnames, the pages under them, the games first
  await expect(page.locator('#items .item .it-title')).toHaveText(['Sokol-Gorn']);
  await expect(page.locator('#items .item .it-meta')).toContainText('стр. 1–2 · 10 ходов');
  await expect(page.locator('.chip[data-f="game"]')).toHaveClass(/on/);

  // the pages read again («Перечитать текст») give another name: the game of the book gets it when
  // the review is opened, with no answer asked again
  await page.evaluate(([f, text]) => new Promise((ok) => {
    const rq = indexedDB.open('shakhmatnaya-tetrad-scan', 1);
    rq.onsuccess = () => {
      const t = rq.result.transaction('books', 'readwrite');
      t.objectStore('books').put({ id: 'txt:' + f + ':0', text });
      t.oncomplete = () => { rq.result.close(); ok(); };
    };
  }), [fp, texts[0].replace('Sokol', 'Lunev')]);
  await tap(page, '#btn-import');
  await page.locator('#imp-file').setInputFiles({ name, mimeType: 'application/pdf', buffer: pdf });
  await page.locator('#imp-scan').click();
  await page.locator('#sc-review').click();
  await expect(page.locator('#sr-count')).toContainText('подтверждено: 2');
  await expect(page.locator('#sr-body[data-reading]')).toHaveCount(0, { timeout: 30000 });
  await page.locator('.sr-act [data-close]').click();
  await goSection(page, 'tetrad');
  await expect(page.locator('#items .item .it-title')).toHaveText(['Lunev-Gorn']);
  expect(errors).toEqual([]);
});

// The better of two readings per game (scan/best-of.js): here the page text read for the text
// first is spoiled in the middle of the game, the older reading of the same pages (for the
// diagram links) is clean — the links win; the coach can take the other reading and back.
test('best of two readings: the diagram links win, «Другая разборка» switches', async ({ page }) => {
  const errors = await openApp(page);
  const shots = process.env.SHOTS;
  const A2 = 'r1bqkbnr/1ppp1ppp/p1n5/1B2p3/4P3/5N2/PPPP1PPP/RNBQK2R w KQkq - 0 4';
  const B2 = 'r1bq1rk1/2p1bppp/p1np1n2/1p2p3/4P3/1BP2N2/PP1P1PPP/RNBQR1K1 w - - 1 9';
  const pdf = imagePdf([0, 1].map(pageGray));
  const name = 'Синтетическая книга, две разборки.pdf', fp = name + '|' + pdf.length;
  const texts = ['1. e4 e5 2. Nf3 Nc6 3. Bb5 a6 ⓓ0 4. Ba4 Nf6 5. %%% %%% 6. %%% %%% 7. Bb3 d6', '8. c3 O-O ⓓ0 9. h3'];
  const older = ['1. e4 e5 2. Nf3 Nc6 3. Bb5 a6 ⓓ0 4. Ba4 Nf6 5. O-O Be7 6. Re1 b5 7. Bb3 d6', '8. c3 O-O ⓓ0 9. h3'];
  const state = { fingerprint: fp, name, pages: 2, done: [0, 1], updated: Date.now(), results: [res(0, 0, A2), res(1, 0, B2)] };
  await page.evaluate(([st, tx, lx]) => new Promise((ok, bad) => {
    const rq = indexedDB.open('shakhmatnaya-tetrad-scan', 1);
    rq.onupgradeneeded = () => rq.result.createObjectStore('books', { keyPath: 'id' });
    rq.onerror = () => bad(rq.error);
    rq.onsuccess = () => {
      const t = rq.result.transaction('books', 'readwrite'), s = t.objectStore('books');
      s.put({ id: 'job:' + st.fingerprint, state: st });
      tx.forEach((text, p) => s.put({ id: 'txt:' + st.fingerprint + ':' + p, text }));
      lx.forEach((text, p) => s.put({ id: 'ltx:' + st.fingerprint + ':' + p, text }));
      t.oncomplete = () => { rq.result.close(); ok(); };
    };
  }), [state, texts, older]);
  await tap(page, '#btn-import');
  await page.locator('#imp-file').setInputFiles({ name, mimeType: 'application/pdf', buffer: pdf });
  await page.locator('#imp-scan').click();
  await page.locator('#sc-review').click();

  const box = page.locator('#sr-game');
  await expect(box.locator('.sr-rd')).toContainText('Разборка по связям диаграмм', { timeout: 30000 });
  await expect(box.locator('.sr-rd')).toContainText('Выбрана сама');
  await expect(box).toContainText('Одна партия: 2 позиции, стр. 1–2.'); // its only link meets: no question
  await expect(box.locator('#sr-links')).toContainText('сходится с диаграммами 1 из 1');
  await expect(box.locator('[data-relink]')).toHaveCount(0); // all links meet: no hint
  if (shots) await page.screenshot({ path: shots + '/13_best_of_two_links.png' });

  await box.locator('[data-g=other]').click();
  await expect(box.locator('.sr-rd')).toContainText('Разборка из текста книги');
  await expect(box.locator('.sr-rd')).toContainText('Это ваш выбор');
  await expect(box).toContainText('Партия из текста книги: 2 диаграммы, стр. 1–2. Объединить?'); // this one does not meet
  if (shots) await page.screenshot({ path: shots + '/14_best_of_two_text.png' });

  await box.locator('[data-g=other]').click();
  await expect(box.locator('.sr-rd')).toContainText('Разборка по связям диаграмм');
  await expect(box).toContainText('Одна партия: 2 позиции, стр. 1–2.');
  for (let i = 0; i < 2; i++) {
    await page.locator('#sr-ok').click();
    await expect(page.locator('#sr-count')).toContainText('подтверждено: ' + (i + 1));
  }
  await page.locator('.sr-act [data-close]').click();
  await goSection(page, 'tetrad');
  const game = page.locator('#items .item', { hasText: 'Партия, стр. 1–2' });
  await expect(game).toBeVisible();
  await game.locator('.it-main').click();
  await expect(page.locator('#moves .kp')).toHaveCount(2);
  await page.locator('[data-nav="first"]').click();
  await expect(page.locator('#board svg use.pc')).toHaveCount(32);
  expect(errors).toEqual([]);
});

// «Сверить связи диаграмм»: the scan reads each page once; the older reading of the pages (for the
// diagram links) runs only from this button. Here the pages are pictures without text: the button
// reads them (OCR), compares the readings again and hides.
test('«Сверить связи диаграмм» reads the pages again for the links, then hides', async ({ page }) => {
  test.setTimeout(180000);
  const errors = await openApp(page);
  const A2 = 'r1bqkbnr/1ppp1ppp/p1n5/1B2p3/4P3/5N2/PPPP1PPP/RNBQK2R w KQkq - 0 4';
  const B2 = 'r1bq1rk1/2p1bppp/p1np1n2/1p2p3/4P3/1BP2N2/PP1P1PPP/RNBQR1K1 w - - 1 9';
  const pdf = imagePdf([0, 1].map(pageGray));
  const name = 'Синтетическая книга, сверка связей.pdf', fp = name + '|' + pdf.length;
  const texts = ['1. e4 e5 2. Nf3 Nc6 3. Bb5 a6 ⓓ0 4. Ba4 Nf6 5. %%% %%% 6. %%% %%% 7. Bb3 d6', '8. c3 O-O ⓓ0 9. h3'];
  const state = { fingerprint: fp, name, pages: 2, done: [0, 1], updated: Date.now(), results: [res(0, 0, A2), res(1, 0, B2)] };
  await page.evaluate(([st, tx]) => new Promise((ok, bad) => {
    const rq = indexedDB.open('shakhmatnaya-tetrad-scan', 1);
    rq.onupgradeneeded = () => rq.result.createObjectStore('books', { keyPath: 'id' });
    rq.onerror = () => bad(rq.error);
    rq.onsuccess = () => {
      const t = rq.result.transaction('books', 'readwrite'), s = t.objectStore('books');
      s.put({ id: 'job:' + st.fingerprint, state: st });
      tx.forEach((text, p) => s.put({ id: 'txt:' + st.fingerprint + ':' + p, text }));
      t.oncomplete = () => { rq.result.close(); ok(); };
    };
  }), [state, texts]);
  await tap(page, '#btn-import');
  await page.locator('#imp-file').setInputFiles({ name, mimeType: 'application/pdf', buffer: pdf });
  await page.locator('#imp-scan').click();
  await page.locator('#sc-review').click();
  const btn = page.locator('#sr-relink');
  await expect(btn).toBeVisible({ timeout: 30000 });
  await expect(btn).toHaveText('Сверить связи диаграмм (2 страницы)');
  // the game whose diagrams did not all meet its moves has the same button right there
  const hint = page.locator('#sr-game [data-relink]');
  await expect(hint).toBeVisible();
  await hint.click();
  await expect(btn).toBeHidden({ timeout: 150000 });
  await expect(hint).toHaveCount(0);
  await expect(page.locator('#sr-body')).not.toHaveAttribute('data-reading', '1');
  // stored: opened again, nothing is left to read
  await page.locator('.sr-act [data-close]').click();
  await tap(page, '#btn-import');
  await page.locator('#imp-file').setInputFiles({ name, mimeType: 'application/pdf', buffer: pdf });
  await page.locator('#imp-scan').click();
  await page.locator('#sc-review').click();
  await expect(page.locator('#sr-body')).not.toHaveAttribute('data-reading', '1', { timeout: 30000 });
  await expect(btn).toBeHidden();
  expect(errors).toEqual([]);
});

// 23.12: a game whose every diagram met the moves is merged without the question. The coach's
// answers win, also when the scan is opened again. 28.12: diagrams saved earlier as separate records
// do not stop it: the game is added, those records stay with their progress.
const AU = 'r1bqkbnr/1ppp1ppp/p1n5/1B2p3/4P3/5N2/PPPP1PPP/RNBQK2R w KQkq - 0 4';
const BU = 'r1bq1rk1/2p1bppp/p1np1n2/1p2p3/4P3/1BP2N2/PP1P1PPP/RNBQR1K1 w - - 1 9';
const TEXTS = ['1. e4 e5 2. Nf3 Nc6 3. Bb5 a6 ⓓ0 4. Ba4 Nf6 5. O-O Be7 6. Re1 b5 7. Bb3 d6', '8. c3 O-O ⓓ0 9. h3 Na5 10. Bc2 c5 1-0'];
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
async function openReview(page, file) {
  await tap(page, '#btn-import');
  await page.locator('#imp-file').setInputFiles(file);
  await page.locator('#imp-scan').click();
  await page.locator('#sc-review').click();
  await expect(page.locator('#sr-body')).not.toHaveAttribute('data-reading', '1', { timeout: 30000 });
}

test('a game whose diagrams all met the moves is merged by itself; the coach\'s refusal stays', async ({ page }) => {
  const errors = await openApp(page);
  const file = await putScan(page, 'Синтетическая книга, сама.pdf', TEXTS, [res(0, 0, AU), res(1, 0, BU)]);
  await openReview(page, file);
  const box = page.locator('#sr-game'), items = page.locator('#items .item');
  await expect(box).toContainText('Одна партия: 2 диаграммы, стр. 1–2.');
  await expect(box).toContainText('Собрана сама');
  // one confirmed position is enough: one game record, no separate one
  await page.locator('#sr-ok').click();
  await expect(page.locator('#sr-count')).toContainText('подтверждено: 1');
  await page.locator('.sr-act [data-close]').click();
  await goSection(page, 'tetrad');
  await expect(items).toHaveCount(1);
  await expect(items).toContainText('Партия, стр. 1–2');
  // opened again: still one game, saved once
  await openReview(page, file);
  await page.locator('#sr-filter').selectOption('all');
  await expect(box).toContainText('Одна партия: 2 диаграммы');
  // «Разъединить» wins over the automatic merging, also after the scan is opened again
  await box.locator('[data-g=split]').click();
  await expect(box).toContainText('Вы не стали объединять');
  await page.locator('.sr-act [data-close]').click();
  await expect(items).toHaveCount(1);
  await expect(items).toContainText('Диаграмма');
  await openReview(page, file);
  await page.locator('#sr-filter').selectOption('all');
  await expect(box).toContainText('Вы не стали объединять');
  await page.locator('.sr-act [data-close]').click();
  await expect(items).toContainText('Диаграмма');
  expect(errors).toEqual([]);
});

test('diagrams saved earlier as separate records stay, the game is added next to them without a question', async ({ page }) => {
  const errors = await openApp(page);
  const name = 'Синтетическая книга, старая.pdf', items = page.locator('#items .item'), box = page.locator('#sr-game');
  // the scan as an earlier version left it: both diagrams confirmed as separate records (no text yet)
  let file = await putScan(page, name, ['', ''], [res(0, 0, AU), res(1, 0, BU)]);
  await openReview(page, file);
  for (let i = 0; i < 2; i++) { await page.locator('#sr-ok').click(); await expect(page.locator('#sr-count')).toContainText('подтверждено: ' + (i + 1)); }
  await page.locator('.sr-act [data-close]').click();
  await goSection(page, 'tetrad');
  await expect(items).toHaveCount(2);
  // now the text of the pages is there and every diagram meets the moves
  file = await putScan(page, name, TEXTS, [res(0, 0, AU), res(1, 0, BU)].map((r) => ({ ...r, status: 'confirmed' })));
  await openReview(page, file);
  await page.locator('#sr-filter').selectOption('all');
  await expect(box).toContainText('Одна партия: 2 диаграммы, стр. 1–2.');
  await expect(box).toContainText('Собрана сама');
  await expect(box.locator('[data-g=merge]')).toHaveCount(0);
  await page.locator('.sr-act [data-close]').click();
  await expect(items).toHaveCount(3);
  await expect(page.locator('#items .lib-part')).toHaveText(['Партии 1', 'Позиции 2']);
  await expect(items.first()).toContainText('Партия, стр. 1–2');
  await expect(items.first()).toContainText('собрана сама, не проверена');
  // the coach looked at the game: the mark goes, the two records stay
  await openReview(page, file);
  await page.locator('#sr-filter').selectOption('all');
  await box.locator('[data-g=accept]').click();
  await page.locator('.sr-act [data-close]').click();
  await expect(items).toHaveCount(3);
  await expect(items.first()).not.toContainText('не проверен');
  expect(errors).toEqual([]);
});

// A diagram confirmed with moves the page reader had made up for the wrong side (the scan did not
// know whose move it was): opened again, the review puts the printed moves into its record by itself.
test('a confirmed diagram with another game\'s moves gets the printed ones, the doubtful with «?»', async ({ page }) => {
  const errors = await openApp(page);
  const name = 'Синтетическая книга, ход чёрных.pdf', items = page.locator('#items .item');
  const FEN = '8/5pk1/6p1/3r4/8/1P6/P4PK1/3R4 w - - 0 1', made = ['Rxd5', 'Kf6', 'Rd7', 'Ke6'];
  const old = { ...res(0, 0, FEN), sideKnown: false, moves: '1. Rxd5 Kf6 2. Rd7 Ke6', movesList: made.map((san) => ({ san, sure: true })) };
  let file = await putScan(page, name, [''], [old]);
  await openReview(page, file);
  await page.locator('#sr-ok').click();
  await expect(page.locator('#sr-count')).toContainText('подтверждено: 1');
  await page.locator('.sr-act [data-close]').click();
  await goSection(page, 'tetrad');
  await expect(items).toHaveCount(1);
  // the text of the page: Black moves first
  file = await putScan(page, name, ['ⓓ0 ⓜ 1...♖c5 2.♖d7 ♖c2 3.a4 ♖a2 4.♔g3'], [{ ...old, status: 'confirmed' }]);
  await openReview(page, file);
  await expect(page.locator('#toast')).toContainText('Ходы исправлены по тексту книги: 1 диаграмма');
  await page.locator('.sr-act [data-close]').click();
  await expect(items).toHaveCount(1);
  const saved = await page.evaluate((n) => new Promise((ok, no) => {
    const q = indexedDB.open('shakhmatnaya-tetrad'); q.onerror = () => no(q.error);
    q.onsuccess = () => { const g = q.result.transaction('books').objectStore('books').getAll(); g.onsuccess = () => { q.result.close(); ok(g.result.find((b) => b.name === n).items[0]); }; };
  }), name.replace('.pdf', ' (скан)'));
  expect(saved.startFen.split(' ')[1]).toBe('b');
  expect(saved.text).toContain('Rc5 2. Rd7 Rc2 3. a4 Ra2 4. Kg3');
  expect(saved.textWas).toBeUndefined();
  expect(errors).toEqual([]);
});

// A long variation with one word spoiled by the OCR («Na6» for 10...Na5): all of it is in the saved
// game, the moves from the guessed one on carry «?», the moves before it do not (SCRUM-37).
test('long variations of a scanned game are saved into the book, guessed moves with «?»', async ({ page }) => {
  const errors = await openApp(page);
  const shots = process.env.SHOTS;
  const long = '( 8. Nc3 Bg4 9. h3 Bh5 10. d3 Na6 11. a3 Nxb3 12. cxb3 O-O )';
  const file = await putScan(page, 'Синтетическая книга с вариантами.pdf',
    ['1. e4 e5 2. Nf3 Nc6 3. Bb5 a6 ⓓ0 4. Ba4 Nf6 5. O-O Be7 6. Re1 b5 7. Bb3 d6 ' + long, '8. c3 O-O ⓓ0 9. h3 Na5 10. Bc2 c5 1-0'],
    [res(0, 0, AU), res(1, 0, BU)]);
  await openReview(page, file);
  const box = page.locator('#sr-game');
  await expect(box).toContainText('Одна партия: 2 диаграммы, стр. 1–2');
  await expect(box.locator('#sr-links .var')).toContainText('8.Nc3 Bg4 9.h3 Bh5 10.d3 Na5 11.a3 Nxb3 12.cxb3 O-O');
  if (shots) await page.screenshot({ path: shots + '/13_variations_review.png' });
  await page.locator('#sr-ok').click();
  await expect(page.locator('#sr-count')).toContainText('подтверждено: 1');
  await page.locator('.sr-act [data-close]').click();
  await goSection(page, 'tetrad');

  const check = async () => {
    await page.locator('#items .item', { hasText: 'Партия, стр. 1–2' }).locator('.it-main').click();
    await expect(page.locator('#moves .var')).toContainText('8.♘c3 ♗g4 9.h3 ♗h5 10.d3 ♘a5 11.a3 ♘xb3 12.cxb3 O-O');
    await expect(page.locator('#moves .var .mv.doubt')).toHaveText([/♘a5/, /a3/, /♘xb3/, /cxb3/, /O-O/]);
    // the mark is seen, not only in the markup
    const mark = await page.locator('#moves .var .mv.doubt').first().evaluate((el) => getComputedStyle(el, '::after').content);
    expect(mark).toContain('?');
  };
  await check();
  if (shots) await page.screenshot({ path: shots + '/14_variations_saved.png' });
  await page.reload();
  await goSection(page, 'tetrad');
  await check();
  expect(errors).toEqual([]);
});

// A game saved before the rule of the better reading changed: it keeps the reading it was saved with.
test('a game already in the book keeps its reading when the scan is opened again', async ({ page }) => {
  const errors = await openApp(page);
  const old = [res(0, 0, AU), res(1, 0, BU)].map((r) => ({ ...r, status: 'confirmed', tg: 'g', rd: 'links' }));
  old[1].join = 'yes';
  const file = await putScan(page, 'Синтетическая книга, сохранённая.pdf', TEXTS, old);
  await openReview(page, file);
  const box = page.locator('#sr-game');
  await expect(box.locator('.sr-rd')).toContainText('Разборка по связям диаграмм');
  await expect(box).toContainText('Одна партия: 2 позиции');
  // the coach can take the other one; the game stays merged
  await box.locator('[data-g=other]').click();
  await expect(box.locator('.sr-rd')).toContainText('Разборка из текста книги');
  await expect(box).toContainText('Одна партия: 2 диаграммы');
  await page.locator('.sr-act [data-close]').click();
  await goSection(page, 'tetrad');
  await expect(page.locator('#items .item')).toHaveCount(1);
  await expect(page.locator('#items .item')).toContainText('Партия, стр. 1–2');
  expect(errors).toEqual([]);
});
