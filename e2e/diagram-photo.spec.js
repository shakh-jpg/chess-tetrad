// "Диаграмма" from a phone photo of a screen (drawn: e2e/photo-fixture.js, no real photos): the
// board is found by itself (not the small previews below it, not the frame with coordinates), the
// grid and 4 corner handles are shown, a corner can be dragged with a magnifier, and the
// straightened board gives the right position. On a phone: the camera button and the tip.
import { test, expect } from '@playwright/test';
import { photoPng, FEN } from './photo-fixture.js';
import { openApp, tap } from './helpers.js';

const fenRe = new RegExp('^' + FEN.replace(/\//g, '\\/') + ' w ');

test('a photo: the board is found, the grid is shown, the position is read', async ({ page }) => {
  const errors = await openApp(page);
  await tap(page, '#btn-diagram');
  await page.locator('#dg-file').setInputFiles({ name: 'photo.png', mimeType: 'image/png', buffer: photoPng() });
  await expect(page.locator('#dg-status')).toContainText('Доска найдена');
  await expect(page.locator('#dg-go')).toBeEnabled();
  const handles = page.locator('.dg-h');
  await expect(handles).toHaveCount(4);
  for (let i = 0; i < 4; i++) {
    const b = await handles.nth(i).boundingBox();
    expect(b.width).toBeGreaterThanOrEqual(44); expect(b.height).toBeGreaterThanOrEqual(44);
  }
  await expect(page.locator('.dg-grid path.dg-lines')).toHaveCount(1);
  await page.locator('#dg-go').click();
  await expect(page.locator('#pe-fen')).toHaveValue(fenRe);
  expect(errors).toEqual([]);
});

test('a corner is dragged with a magnifier; a frame drawn by hand snaps to the cells', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 1200 }); // a bigger picture: room to draw outside the corner handles
  const errors = await openApp(page);
  await tap(page, '#btn-diagram');
  await page.locator('#dg-file').setInputFiles({ name: 'photo.png', mimeType: 'image/png', buffer: photoPng() });
  await expect(page.locator('#dg-status')).toContainText('Доска найдена');
  const h = page.locator('.dg-h').nth(1), b = await h.boundingBox();
  await page.mouse.move(b.x + b.width / 2, b.y + b.height / 2);
  await page.mouse.down();
  await page.mouse.move(b.x + b.width / 2 + 20, b.y + b.height / 2 + 15, { steps: 4 });
  await expect(page.locator('.dg-loupe')).toBeVisible();
  await page.mouse.up();
  await expect(page.locator('.dg-loupe')).toBeHidden();
  await expect(page.locator('#dg-status')).toContainText('Угол передвинут');
  const b2 = await h.boundingBox();
  expect(b2.x - b.x).toBeGreaterThan(10);
  // a new frame drawn by hand around the board with its frame: snapped to the cells, read right
  const cv = await page.locator('#dg-cv').boundingBox();
  const k = cv.width / 900; // the drawn photo is 900 px wide; the field is about 130..710 x 195..800
  await page.mouse.move(cv.x + 94 * k, cv.y + 166 * k); // outside the corner handle (22 px)
  await page.mouse.down();
  await page.mouse.move(cv.x + 748 * k, cv.y + 820 * k, { steps: 6 });
  await page.mouse.up();
  await expect(page.locator('#dg-status')).toContainText('Сетка подогнана');
  await page.locator('#dg-go').click();
  await expect(page.locator('#pe-fen')).toHaveValue(fenRe);
  expect(errors).toEqual([]);
});

test.describe('phone', () => {
  test.use({ viewport: { width: 375, height: 812 }, hasTouch: true, isMobile: true });
  test('camera button, shooting tip, handles inside the screen', async ({ page }) => {
    const errors = await openApp(page);
    await tap(page, '#btn-diagram');
    await expect(page.locator('#dg-cam-l')).toBeVisible();
    await expect(page.locator('#dg-cam')).toHaveAttribute('capture', 'environment');
    await expect(page.locator('#dg-cam-tip')).toContainText('доска целиком в кадре');
    await page.locator('#dg-cam').setInputFiles({ name: 'photo.png', mimeType: 'image/png', buffer: photoPng() });
    await expect(page.locator('#dg-status')).toContainText('Доска найдена');
    for (let i = 0; i < 4; i++) {
      const b = await page.locator('.dg-h').nth(i).boundingBox();
      expect(b.x + b.width / 2).toBeGreaterThanOrEqual(0); expect(b.x + b.width / 2).toBeLessThanOrEqual(375);
    }
    await page.locator('#dg-go').click();
    await expect(page.locator('#pe-fen')).toHaveValue(fenRe);
    expect(errors).toEqual([]);
  });
});
