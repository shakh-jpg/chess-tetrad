// "Диаграмма" from a picture on a SYNTHETIC screenshot of a chess app (drawn in the test with the
// app's own cburnett pieces on green squares, Black at the bottom, coordinates in the corners).
// Checks: the network loads on demand, recognizes every square, finds that the board is turned,
// and the position editor opens with the right FEN. No book pages are used.
import fs from 'node:fs';
import { test, expect } from '@playwright/test';
import { Resvg } from '@resvg/resvg-js';
import { PIECES } from '../src/board/pieces.js';
import { openApp } from './helpers.js';

const FEN = 'r1bqk2r/pppp1ppp/2n2n2/2b1p3/2B1P3/2N2N2/PPPP1PPP/R1BQK2R';

function screenshotPng() {
  const cells = {}, rows = FEN.split('/');
  rows.forEach((row, r) => { let f = 0; for (const ch of row) { if (/\d/.test(ch)) f += +ch; else { cells['abcdefgh'[f] + (8 - r)] = (ch === ch.toUpperCase() ? 'w' : 'b') + ch.toUpperCase(); f++; } } });
  const sq = 80, parts = [];
  for (let row = 0; row < 8; row++) for (let col = 0; col < 8; col++) {
    // Black at the bottom: the top-left square is h1
    const file = 'abcdefgh'[7 - col], rank = row + 1, light = (row + col) % 2 === 0;
    parts.push(`<rect x="${col * sq}" y="${row * sq}" width="${sq}" height="${sq}" fill="${light ? '#eeeed2' : '#769656'}"/>`);
    if (file + rank === 'e2' || file + rank === 'e4') parts.push(`<rect x="${col * sq}" y="${row * sq}" width="${sq}" height="${sq}" fill="#f6f669" opacity="0.6"/>`);
    const p = cells[file + rank];
    if (p) parts.push(`<svg x="${col * sq + 4}" y="${row * sq + 4}" width="${sq - 8}" height="${sq - 8}" viewBox="0 0 45 45">${PIECES[p]}</svg>`);
  }
  // coordinates in the corners of the edge squares
  for (let i = 0; i < 8; i++) {
    parts.push(`<text x="4" y="${i * sq + 16}" font-family="sans-serif" font-weight="bold" font-size="14" fill="${i % 2 ? '#eeeed2' : '#769656'}">${i + 1}</text>`);
    parts.push(`<text x="${i * sq + sq - 12}" y="${8 * sq - 4}" font-family="sans-serif" font-weight="bold" font-size="14" fill="${i % 2 ? '#769656' : '#eeeed2'}">${'hgfedcba'[i]}</text>`);
  }
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${8 * sq}" height="${8 * sq}">${parts.join('')}</svg>`;
  return Buffer.from(new Resvg(svg, { font: { loadSystemFonts: true } }).render().asPng());
}

test('diagram from a screenshot: network recognizes the board and turns it', async ({ page }) => {
  const errors = await openApp(page);
  const models = [];
  page.on('request', (r) => { if (/squarenet.*\.onnx|ort-wasm.*\.wasm/.test(r.url())) models.push(r.url()); });
  await page.locator('#btn-diagram').click();
  await page.locator('#dg-file').setInputFiles({ name: 'screenshot.png', mimeType: 'image/png', buffer: screenshotPng() });
  await expect(page.locator('#dg-go')).toBeEnabled();
  await expect(page.locator('#dg-orient')).toHaveValue('auto');
  expect(models).toEqual([]); // nothing of the network is loaded before it is needed
  await page.locator('#dg-go').click();
  await expect(page.locator('#pe-fen')).toHaveValue(new RegExp('^' + FEN.replace(/\//g, '\\/') + ' w '));
  await expect(page.locator('#toast')).toContainText('доска повёрнута');
  expect(models.some((u) => /\.onnx/.test(u))).toBe(true);
  expect(models.some((u) => /\.wasm/.test(u))).toBe(true);
  expect(errors).toEqual([]);
});

test('a confirmed diagram becomes a recognition reference: counter, download, clear', async ({ page }) => {
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('dialog', (d) => d.accept()); // «Очистить» asks for confirmation
  await page.goto('./');
  await expect(page.locator('#items .item').first()).toBeAttached();
  await page.locator('#btn-data').click();
  await expect(page.locator('#dt-refs')).toHaveText('Эталоны распознавания: 0 досок.');
  await expect(page.locator('#dt-refs-dl')).toBeDisabled();
  await page.locator('.modal [data-close]').click();

  await page.locator('#btn-diagram').click();
  await page.locator('#dg-file').setInputFiles({ name: 'screenshot.png', mimeType: 'image/png', buffer: screenshotPng() });
  await page.locator('#dg-go').click();
  await expect(page.locator('#pe-fen')).toHaveValue(new RegExp('^' + FEN.replace(/\//g, '\\/') + ' w '));
  // the coach corrects one square (removes the pawn on a2) and saves: one corrected square
  await page.locator('#pe-fen').fill(FEN.replace('PPPP1PPP', '1PPP1PPP') + ' w KQkq - 0 1');
  await page.locator('#pe-save').click();
  await expect(page.locator('.modal')).toHaveCount(0);

  await page.locator('#btn-data').click();
  // 32 pieces in the network's reading, 31 in the confirmed position, all 31 read right
  await expect(page.locator('#dt-refs')).toHaveText('Эталоны распознавания: 1 доска, сеть была права в 100% фигур.');
  const [dl] = await Promise.all([page.waitForEvent('download'), page.locator('#dt-refs-dl').click()]);
  const json = JSON.parse(fs.readFileSync(await dl.path(), 'utf8'));
  expect(json.format).toBe('tetrad-recognition-refs');
  expect(json.refs).toHaveLength(1);
  expect(json.refs[0]).toMatchObject({ src: 'diagram', fixed: ['a2'], net: FEN, cnn: true });
  expect(Object.keys(json.refs[0].cells)).toContain('a2');
  expect(json.refs[0].cells.a2.length).toBe(3072); // 48x48 bytes in base64

  await page.locator('#dt-refs-clear').click();
  await expect(page.locator('#dt-refs')).toHaveText('Эталоны распознавания: 0 досок.');
  await page.locator('.modal [data-close]').click();
  expect(errors).toEqual([]);
});

test.describe('without the network', () => {
  // requests of a service worker bypass page.route: block the worker so the model request can fail
  test.use({ serviceWorkers: 'block' });
  test('diagram from a picture still works when the network cannot be loaded (old classifier)', async ({ page }) => {
    await page.route(/\.onnx$/, (r) => r.abort());
    const errors = await openApp(page);
    await page.locator('#btn-diagram').click();
    await page.locator('#dg-file').setInputFiles({ name: 'screenshot.png', mimeType: 'image/png', buffer: screenshotPng() });
    await page.locator('#dg-orient').selectOption('b');
    await page.locator('#dg-go').click();
    await expect(page.locator('#pe-fen')).toHaveValue(/^[1-8pnbrqkPNBRQK/]+ w /);
    const used = await page.evaluate(() => performance.getEntriesByName('tetrad:recognize').map((e) => e.detail && e.detail.cnn));
    expect(used).toEqual([false]); // the old classifier did the work
    expect(errors).toEqual([]);
  });
});
