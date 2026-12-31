// Phone & tablet layout fixes (ag/phone-fixes):
// 1) toast in «Проверка скана» on phones stays clear of the piece palette and buttons;
// 2) student top nav on 768 px stays on a single row;
// 3) board on phone/tablet (<900 px) is centered when the engine is off and keeps exact width when on;
// 4) «С страницы» / «По страницу» inputs >= 44 px with spacing above action buttons;
// 5) «Перечитать текст» explanation sits below the button.
import { test, expect } from '@playwright/test';
import { openApp, tap, goSection, fakeCloud } from './helpers.js';

// one white page made here: the test needs no file of its own
function blankPdf() {
  const objs = ['<< /Type /Catalog /Pages 2 0 R >>', '<< /Type /Pages /Kids [3 0 R] /Count 1 >>', '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 432 576] /Resources << >> >>'];
  let out = '%PDF-1.4\n', xref = 'xref\n0 4\n0000000000 65535 f \n';
  objs.forEach((o, i) => { xref += String(out.length).padStart(10, '0') + ' 00000 n \n'; out += (i + 1) + ' 0 obj\n' + o + '\nendobj\n'; });
  return Buffer.from(out + xref + 'trailer\n<< /Size 4 /Root 1 0 R >>\nstartxref\n' + out.length + '\n%%EOF\n');
}
const FIX_PDF = { name: 'Синтетический скан, телефон.pdf', mimeType: 'application/pdf', buffer: blankPdf() };

// Pre-seed a completed 1-page scan in IndexedDB so the scan/review tests run in milliseconds without OCR.
async function seedCompletedScan(page, file) {
  const name = file.name, fp = name + '|' + file.buffer.length;
  const state = {
    fingerprint: fp,
    name,
    pages: 1,
    done: [0],
    updated: Date.now(),
    results: [{
      id: '0:0', page: 0, index: 0,
      fen: '6k1/5ppp/8/8/8/8/5PPP/3R2K1 w - - 0 1',
      side: 'w', sideKnown: true, task: false, valid: true, problems: [], low: [], conf: 0.9, alts: {}
    }]
  };
  await page.evaluate((st) => new Promise((ok, bad) => {
    const rq = indexedDB.open('shakhmatnaya-tetrad-scan', 1);
    rq.onupgradeneeded = () => { if (!rq.result.objectStoreNames.contains('books')) rq.result.createObjectStore('books', { keyPath: 'id' }); };
    rq.onerror = () => bad(rq.error);
    rq.onsuccess = () => {
      const tx = rq.result.transaction('books', 'readwrite');
      tx.objectStore('books').put({ id: 'job:' + st.fingerprint, state: st });
      tx.objectStore('books').put({ id: 'txt:' + st.fingerprint + ':0', text: '1. Rd8#' });
      tx.oncomplete = () => { rq.result.close(); ok(); };
    };
  }), state);
}

for (const size of [{ width: 375, height: 812 }, { width: 412, height: 915 }, { width: 768, height: 1024 }]) {
  test(`scan modal inputs >=44px, gap to buttons, reread text below, review toast clear (${size.width}x${size.height})`, async ({ page }) => {
    await page.setViewportSize(size);
    const errors = await openApp(page);
    await seedCompletedScan(page, FIX_PDF);

    await tap(page, '#btn-import');
    await page.locator('#imp-file').setInputFiles(FIX_PDF);
    await page.locator('#imp-scan').click();
    await expect(page.locator('#sc-from')).toBeVisible();

    const scanMetrics = await page.evaluate(() => {
      const from = document.querySelector('#sc-from').getBoundingClientRect();
      const to = document.querySelector('#sc-to').getBoundingClientRect();
      const box = document.querySelector('#sc-reread-box');
      const btn = document.querySelector('#sc-reread');
      const btnR = btn.getBoundingClientRect();
      const range = document.createRange();
      range.selectNodeContents(box);
      range.setStartAfter(btn);
      const txtR = range.getBoundingClientRect();
      const act = document.querySelector('#sc-body .modal-act').getBoundingClientRect();
      return {
        fromH: from.height,
        toH: to.height,
        gapBelowRange: box.getBoundingClientRect().top - to.bottom,
        gapAboveAct: act.top - box.getBoundingClientRect().bottom,
        textBelowBtn: txtR.top >= btnR.bottom - 1
      };
    });
    expect(scanMetrics.fromH).toBeGreaterThanOrEqual(43.5);
    expect(scanMetrics.toH).toBeGreaterThanOrEqual(43.5);
    expect(scanMetrics.gapBelowRange).toBeGreaterThanOrEqual(8);
    expect(scanMetrics.gapAboveAct).toBeGreaterThanOrEqual(8);
    expect(scanMetrics.textBelowBtn).toBe(true);

    // Open «Проверка скана»: toast must not overlap piece palette or buttons
    await page.locator('#sc-review').click();
    await expect(page.locator('#sr-ok')).toBeVisible();
    await expect(page.locator('#toast')).toHaveClass(/show/);
    const rev = await page.evaluate(() => {
      const t = document.querySelector('#toast').getBoundingClientRect();
      const hit = (sel) => {
        const el = document.querySelector(sel);
        if (!el || !el.offsetParent) return false;
        const r = el.getBoundingClientRect();
        return !(t.right < r.left || t.left > r.right || t.bottom < r.top || t.top > r.bottom);
      };
      return {
        pal: hit('.palette'),
        ok: hit('#sr-ok'),
        skip: hit('#sr-skip'),
        closeX: hit('.sr-modal .modal-x')
      };
    });
    expect(rev).toEqual({ pal: false, ok: false, skip: false, closeX: false });
    expect(errors).toEqual([]);
  });
}

test('board centered on phone/tablet when engine is off and keeps exact width when engine is on', async ({ page }) => {
  const errors = await openApp(page);
  for (const size of [{ width: 375, height: 812 }, { width: 412, height: 915 }, { width: 768, height: 1024 }]) {
    await page.setViewportSize(size);
    await goSection(page, 'tetrad');
    const boardTab = page.locator('.tab[data-pane="board"]');
    if (await boardTab.isVisible()) await boardTab.click();
    await expect(page.locator('#board svg')).toBeVisible();

    const measure = () => page.evaluate(() => {
      const card = document.querySelector('#pane-board').getBoundingClientRect();
      const bw = document.querySelector('.board-wrap').getBoundingClientRect();
      return { w: bw.width, leftGap: bw.left - card.left, rightGap: card.right - bw.right };
    });

    await page.evaluate(() => document.querySelector('#evalbar').classList.add('off'));
    const off = await measure();
    expect(Math.abs(off.leftGap - off.rightGap)).toBeLessThanOrEqual(1);

    await page.evaluate(() => document.querySelector('#evalbar').classList.remove('off'));
    const on = await measure();
    expect(Math.abs(on.w - off.w)).toBeLessThanOrEqual(0.5);
  }
  expect(errors).toEqual([]);
});

test('student navigation stays on one row at 768 px and 1280 px', async ({ page }) => {
  await fakeCloud(page, 'student');
  const errors = await openApp(page);
  for (const size of [{ width: 768, height: 1024 }, { width: 1280, height: 800 }]) {
    await page.setViewportSize(size);
    await expect(page.locator('#sec-tasks')).toBeVisible();
    const rows = await page.evaluate(() => {
      const links = Array.from(document.querySelectorAll('.secnav-i')).filter((e) => e.offsetParent);
      return new Set(links.map((e) => Math.round(e.getBoundingClientRect().top))).size;
    });
    expect(rows).toBe(1);
  }
  expect(errors).toEqual([]);
});
