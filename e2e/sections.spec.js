// Sections of the app (approved prototype): tabs on top on a computer, a bottom bar on a phone,
// addresses in the hash, the browser's «Назад», who sees what. Plus design-review fixes that are
// about moving around: dialogs close on a phone, focus stays in a dialog, «Вернуть» after deleting.
import { test, expect } from '@playwright/test';
import { openApp, goSection, tap, fakeCloud, openItem, move } from './helpers.js';

const PHONE = { viewport: { width: 375, height: 812 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true };
const visibleTabs = (page) => page.locator('.secnav-i:visible');

test('no account, computer: four tabs on top, addresses, browser «Назад» and «Вперёд»', async ({ page }) => {
  const errors = await openApp(page);
  await expect(visibleTabs(page)).toHaveText(['Тетрадь', 'Добавить', 'Играть', 'Профиль']);
  await expect(page.locator('#sec-tetrad')).toBeVisible();
  await expect(page.locator('.secnav-i[data-sec="tetrad"]')).toHaveAttribute('aria-current', 'page');
  const nav = await page.locator('#secnav').boundingBox();
  expect(nav.y).toBeLessThan(80); // on top
  await expect(page.locator('#role-chip')).toBeHidden();

  await goSection(page, 'add');
  await expect(page).toHaveURL(/#\/add$/);
  await expect(page.locator('#sec-tetrad')).toBeHidden();
  await expect(page.locator('#sec-add .add-card')).toHaveCount(4);
  await goSection(page, 'profile');
  await expect(page).toHaveURL(/#\/profile$/);
  await expect(page.locator('#pf-nocloud')).toContainText('Облако не подключено');
  await expect(page.locator('#btn-account')).toBeHidden();

  await page.goBack();
  await expect(page.locator('#sec-add')).toBeVisible();
  await expect(page.locator('.secnav-i[data-sec="add"]')).toHaveAttribute('aria-current', 'page');
  await page.goBack();
  await expect(page.locator('#sec-tetrad')).toBeVisible();
  await page.goForward();
  await expect(page.locator('#sec-add')).toBeVisible();

  // «Новая партия»: its own screen with a «Назад» in the header; «Назад» returns where we were
  await page.locator('#btn-newgame').click();
  await expect(page).toHaveURL(/#\/new$/);
  await expect(page.locator('#sec-title')).toHaveText('Новая партия');
  await expect(page.locator('#sec-back')).toBeVisible();
  await page.locator('#sec-back').click();
  await expect(page.locator('#sec-add')).toBeVisible();
  await expect(page.locator('#sec-back')).toBeHidden();
  expect(errors).toEqual([]);
});

test('old links and foreign addresses open the default section; «Ученики» without an account explains the cloud', async ({ page }) => {
  const errors = await openApp(page, './#junk');
  await expect(page.locator('#sec-tetrad')).toBeVisible();
  await page.goto('./#/tasks'); // a student's section, no account: the default one, the address is fixed
  await expect(page.locator('#sec-tetrad')).toBeVisible();
  await expect(page).toHaveURL(/#\/tetrad$/);
  await page.goto('./#/students');
  await expect(page.locator('#sec-students')).toBeVisible();
  await expect(page.locator('#students-body')).toContainText('облако не подключено');
  await expect(page.locator('#btn-live')).toBeHidden();
  // a page opened by a link: the header «Назад» goes to the parent section
  await page.goto('./#/new');
  await expect(page.locator('#sec-new')).toBeVisible();
  await page.locator('#sec-back').click();
  await expect(page.locator('#sec-tetrad')).toBeVisible();
  expect(errors).toEqual([]);
});

test('phone: bottom bar with icons and labels, tap targets ≥44 px, fields 16 px, nothing sticks out', async ({ browser }) => {
  const ctx = await browser.newContext(PHONE);
  const page = await ctx.newPage();
  const errors = await openApp(page);
  const bar = await page.locator('#secnav').boundingBox();
  expect(bar.y + bar.height).toBeGreaterThan(800); // at the bottom
  for (const a of await visibleTabs(page).all()) {
    const b = await a.boundingBox();
    expect(b.height).toBeGreaterThanOrEqual(44);
    await expect(a.locator('svg')).toBeVisible();
  }
  for (const sec of ['add', 'profile', 'tetrad']) {
    await goSection(page, sec);
    await expect(page.locator('#sec-title')).toHaveText({ add: 'Добавить', profile: 'Профиль', tetrad: 'Тетрадь' }[sec]);
    const r = await page.evaluate((s) => {
      const root = document.querySelector('#sec-' + s), small = [];
      root.querySelectorAll('button, a.btn, .pf-row, .add-card, .tab').forEach((el) => {
        const b = el.getBoundingClientRect();
        if (b.width && b.height < 44) small.push(el.className + ':' + (el.textContent || '').trim().slice(0, 20) + ' ' + Math.round(b.height));
      });
      return { scroll: document.documentElement.scrollWidth - 375, small };
    }, sec);
    expect(r).toEqual({ scroll: 0, small: [] });
  }
  // «Новая партия» on a phone: from the library pane, fields are 16 px (no zoom in iOS Safari)
  await page.locator('.tab[data-pane="lib"]').click();
  await page.locator('.lib-head [data-act="newgame"]').click();
  await expect(page.locator('#sec-new')).toBeVisible();
  for (const id of ['#rh-white', '#rh-black', '#rh-event', '#rh-date']) {
    expect(parseFloat(await page.locator(id).evaluate((el) => getComputedStyle(el).fontSize))).toBeGreaterThanOrEqual(16);
  }
  await page.goBack();
  await expect(page.locator('#sec-tetrad')).toBeVisible();
  expect(errors).toEqual([]);
  await ctx.close();
});

test('phone: «Загрузить книгу» closes by «×» and by «Закрыть»; Tab stays in the dialog; focus comes back (design review P0/P1)', async ({ browser }) => {
  const ctx = await browser.newContext(PHONE);
  const page = await ctx.newPage();
  const errors = await openApp(page);
  await tap(page, '#btn-import');
  const modal = page.locator('.modal');
  await expect(modal).toBeVisible();
  await expect(modal).toHaveAttribute('aria-labelledby', /modal-h-/);
  await expect(modal.locator('.modal-x')).toBeVisible();
  const x = await modal.locator('.modal-x').boundingBox();
  expect(Math.min(x.width, x.height)).toBeGreaterThanOrEqual(44);
  await modal.locator('.modal-x').tap();
  await expect(modal).toHaveCount(0);

  await page.locator('#btn-import').tap();
  await expect(modal).toBeVisible();
  await expect(modal.locator('.modal-act [data-close]')).toHaveText('Закрыть');
  await modal.locator('.modal-act [data-close]').tap();
  await expect(modal).toHaveCount(0);

  // keyboard: focus goes into the dialog and Tab never leaves it; Esc closes and focus returns
  await page.locator('#btn-import').focus();
  await page.keyboard.press('Enter');
  await expect(modal).toBeVisible();
  for (let i = 0; i < 12; i++) {
    await page.keyboard.press('Tab');
    expect(await page.evaluate(() => !!document.activeElement.closest('.modal'))).toBe(true);
  }
  await page.keyboard.press('Shift+Tab');
  expect(await page.evaluate(() => !!document.activeElement.closest('.modal'))).toBe(true);
  // the file input (inside «Перетащите файл…») can be focused from the keyboard (it is not display:none)
  expect(await page.locator('#imp-file').evaluate((el) => el.tabIndex >= 0 && getComputedStyle(el).display !== 'none' && !el.hidden)).toBe(true);
  await page.locator('#imp-file').focus();
  await expect(page.locator('#imp-file')).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(modal).toHaveCount(0);
  await expect(page.locator('#btn-import')).toBeFocused();
  expect(errors).toEqual([]);
  await ctx.close();
});

test('deleting a record: «Вернуть» in the toast brings it back', async ({ page }) => {
  const errors = await openApp(page);
  await openItem(page, 'Задача 3');
  const row = page.locator('#items .item', { hasText: 'Задача 3' });
  await row.locator('[data-delitem]').click();
  await expect(row).toHaveCount(0);
  await expect(page.locator('#toast')).toContainText('Удалено: «Задача 3');
  await page.locator('#toast .toast-act').click();
  await expect(row).toHaveCount(1);
  await page.waitForTimeout(600);
  await page.reload();
  await expect(page.locator('#items .item', { hasText: 'Задача 3' })).toHaveCount(1);
  expect(errors).toEqual([]);
});

test('student: four sections, «Задания» first, no coach tools even by address', async ({ page }) => {
  await fakeCloud(page, 'student');
  const errors = await openApp(page);
  await expect(visibleTabs(page)).toHaveText(['Задания', 'Тетрадь', 'Играть', 'Профиль']);
  await expect(page.locator('#sec-tasks')).toBeVisible();
  await expect(page.locator('#tasks-body')).toContainText('Наборы от тренера');
  await expect(page.locator('#sec-add')).toBeHidden();
  for (const h of ['#/add', '#/students', '#/students/s1']) {
    await page.evaluate((x) => { location.hash = x; }, h);
    await expect(page.locator('#sec-tasks')).toBeVisible();
    await expect(page).toHaveURL(/#\/tasks$/);
  }
  await goSection(page, 'profile');
  await expect(page.locator('#pf-tiles .cv-tile')).toHaveCount(2);
  await expect(page.locator('#btn-account')).toBeVisible();
  // the lesson bar would be over any section: it lives outside the sections
  expect(await page.evaluate(() => !document.querySelector('#livebar').closest('.sec'))).toBe(true);
  expect(errors).toEqual([]);
});

test('student on a phone: «Повторить N задач» opens the board; the set has no «×»', async ({ browser }) => {
  const ctx = await browser.newContext(PHONE);
  const page = await ctx.newPage();
  await fakeCloud(page, 'student');
  const errors = await openApp(page);
  await expect(page.locator('#sec-tasks')).toBeVisible();
  // a failed attempt makes the puzzle due: «Пропустить»
  await page.locator('.task-set', { hasText: 'Мат в 1 ход' }).click();
  await expect(page.locator('#sec-tetrad')).toBeVisible();
  await expect(page.locator('#pane-board')).toBeVisible();
  await page.locator('[data-act="skip"]').click();
  await goSection(page, 'tasks');
  const hero = page.locator('#tk-repeat');
  await expect(hero).toContainText('Повторить 1 задачу');
  const hb = await hero.boundingBox();
  expect(hb.height).toBeGreaterThanOrEqual(44);
  await hero.click();
  await expect(page.locator('#sec-tetrad')).toBeVisible();
  await expect(page.locator('#itemtitle')).toHaveText('Задача 1');
  await expect(page.locator('#banner')).toContainText('Белые начинают');
  await expect(page.locator('#items .item')).toHaveCount(1);
  await expect(page.locator('#items [data-delitem]')).toHaveCount(0);
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(375);
  expect(errors).toEqual([]);
  await ctx.close();
});

test('coach, computer: the pages of a student by address; an unknown student or part', async ({ page }) => {
  await fakeCloud(page, 'coach');
  const errors = await openApp(page);
  await expect(visibleTabs(page)).toHaveText(['Тетрадь', 'Добавить', 'Играть', 'Ученики', 'Темы', 'Профиль']);
  await page.evaluate(() => { location.hash = '#/students/s2'; });
  await expect(page.locator('#students-body .sp-title')).toHaveText('Алия');
  await expect(page.locator('#students-body .acc-row')).toHaveCount(0); // one page at a time
  await page.evaluate(() => { location.hash = '#/students/s2/access'; });
  await expect(page.locator('#students-body .sp-title')).toHaveText('Данные и вход');
  await page.evaluate(() => { location.hash = '#/students/s2/nothing'; }); // an unknown part: the student
  await expect(page).toHaveURL(/#\/students\/s2$/);
  await expect(page.locator('.secnav-i[data-sec="students"]')).toHaveAttribute('aria-current', 'page');
  await page.evaluate(() => { location.hash = '#/students/nobody'; }); // an unknown student: the list
  await expect(page).toHaveURL(/#\/students$/);
  await expect(page.locator('#sec-tasks')).toBeHidden();
  await page.evaluate(() => { location.hash = '#/tasks'; }); // not for a coach
  await expect(page.locator('#sec-tetrad')).toBeVisible();
  expect(errors).toEqual([]);
});

test('tablet coach: six sections stay on one row from 768 px, with and without «←» (SCRUM-42)', async ({ page }) => {
  await fakeCloud(page, 'coach', {
    groups: [{ id: 'a', name: 'Начинающие' }],
    members: [{ group_id: 'a', student_id: 's1' }, { group_id: 'a', student_id: 's2' }]
  });
  const errors = await openApp(page);
  for (const [width, height] of [[768, 1024], [820, 1180], [999, 800], [1000, 800], [1024, 768], [1219, 800], [1220, 800], [1440, 900]]) {
    await page.setViewportSize({ width, height });
    for (const hash of ['#/tetrad', '#/new']) {
      await page.evaluate((h) => { location.hash = h; }, hash);
      if (hash === '#/new') await expect(page.locator('#sec-back')).toBeVisible();
      else await expect(page.locator('#sec-back')).toBeHidden();
      await expect(visibleTabs(page)).toHaveText(['Тетрадь', 'Добавить', 'Играть', 'Ученики', 'Темы', 'Профиль']);
      const m = await page.evaluate((w) => {
        const tabs = [...document.querySelectorAll('.secnav-i')].filter((el) => el.offsetParent);
        const rects = tabs.map((el) => ({ r: el.getBoundingClientRect(), clipped: el.scrollWidth > el.clientWidth + 1 }));
        const ys = rects.map((x) => x.r.y);
        const minH = Math.min(...rects.map((x) => x.r.height));
        const back = document.querySelector('#sec-back');
        const backH = back && back.offsetParent ? back.getBoundingClientRect().height : 44;
        return {
          ySpread: Math.max(...ys) - Math.min(...ys),
          minH,
          backH,
          topH: document.querySelector('.top').getBoundingClientRect().height,
          clipped: rects.some((x) => x.clipped),
          overflow: document.documentElement.scrollWidth - w
        };
      }, width);
      expect(m.ySpread, `${width}px ${hash} tabs wrapped`).toBeLessThanOrEqual(2);
      expect(m.minH, `${width}px ${hash} tab height`).toBeGreaterThanOrEqual(43.5);
      expect(m.backH, `${width}px ${hash} back button height`).toBeGreaterThanOrEqual(43.5);
      expect(m.clipped, `${width}px ${hash} clipped label`).toBe(false);
      // from 1000 px the sections share the row with the brand: the page under them is not pushed down
      if (width >= 1000) expect(m.topH, `${width}px ${hash} header height`).toBeLessThanOrEqual(50);
      expect(m.overflow, `${width}px ${hash} horizontal overflow`).toBeLessThanOrEqual(0);
    }
  }
  expect(errors).toEqual([]);
});

test('tablet: toast does not overlap buttons of an open modal (SCRUM-42)', async ({ page }) => {
  await fakeCloud(page, 'coach', {
    groups: [{ id: 'a', name: 'Начинающие' }],
    members: [{ group_id: 'a', student_id: 's1' }, { group_id: 'a', student_id: 's2' }]
  });
  const errors = await openApp(page);
  await page.evaluate(() => { location.hash = '#/students/g-a'; });
  await expect(page.locator('#gp-assign')).toBeVisible();
  for (const [width, height] of [[768, 1024], [820, 1180], [1024, 768]]) {
    await page.setViewportSize({ width, height });
    // Trigger a real toast by assigning a set, then immediately open «Назначить набор» while the toast is visible
    await page.locator('#gp-assign').click();
    await page.locator('.modal #as-puz').click();
    await page.locator('.modal #as-title').fill('Вилки ' + width);
    await page.locator('.modal #as-go').click();
    await expect(page.locator('#toast')).toHaveClass(/\bshow\b/);
    await page.locator('#gp-assign').click();
    await expect(page.locator('.modal #as-go')).toBeVisible();
    const check = await page.evaluate(() => {
      const t = document.querySelector('#toast');
      const m = document.querySelector('.modal');
      const tr = t.getBoundingClientRect();
      const overlaps = [];
      for (const b of m.querySelectorAll('button')) {
        if (!b.offsetParent) continue;
        const br = b.getBoundingClientRect();
        const ix = Math.max(0, Math.min(tr.right, br.right) - Math.max(tr.left, br.left));
        const iy = Math.max(0, Math.min(tr.bottom, br.bottom) - Math.max(tr.top, br.top));
        if (ix > 0.5 && iy > 0.5) overlaps.push((b.textContent || b.getAttribute('aria-label') || b.className).trim());
      }
      return { show: t.classList.contains('show'), top: tr.top, overlaps };
    });
    expect(check.show, `${width}px toast visible`).toBe(true);
    expect(check.top, `${width}px toast positioned at top`).toBeLessThan(80);
    expect(check.overlaps, `${width}px modal button overlaps`).toEqual([]);
    await page.keyboard.press('Escape');
    await expect(page.locator('.modal')).toHaveCount(0);
  }
  expect(errors).toEqual([]);
});

test('laptop: the board fills the free height, the buttons under it stay on the screen, its size is steady while solving', async ({ page }) => {
  const errors = await openApp(page);
  const measure = () => page.evaluate(() => {
    const pane = document.querySelector('#pane-board'), box = (q) => document.querySelector(q).getBoundingClientRect();
    const board = box('#board svg');
    return { board: Math.round(board.width), square: Math.abs(board.width - board.height), free: pane.getBoundingClientRect().bottom - box('.controls').bottom,
      scroll: pane.scrollHeight - pane.clientHeight, over: document.documentElement.scrollWidth - innerWidth };
  });
  // [width, height, the smallest board]: before, a puzzle had 358, 356, 261, 331 and 581 px
  for (const [width, height, least] of [[1024, 768, 355], [1280, 720, 350], [1366, 625, 295], [1536, 695, 385], [1920, 945, 635]]) {
    await page.setViewportSize({ width, height });
    await openItem(page, 'Задача 2'); await openItem(page, 'Задача 1');
    await expect(page.locator('#banner')).toContainText('Найдите лучший ход.');
    const start = await measure(), at = `${width}x${height}`;
    expect(start.board, at).toBeGreaterThanOrEqual(least);
    expect(start.square, at).toBeLessThan(1);
    expect(start.scroll, `${at} the buttons are cut off`).toBeLessThanOrEqual(0);
    expect(start.free, `${at} empty space under the buttons`).toBeLessThan(40);
    expect(start.over, at).toBeLessThanOrEqual(0);
    await move(page, 'd1', 'd2');
    await expect(page.locator('#banner')).toContainText('Не тот ход.');
    const wrong = await measure();
    expect(Math.abs(wrong.board - start.board), `${at} the board jumped after a wrong move`).toBeLessThanOrEqual(2);
    expect(wrong.scroll, at).toBeLessThanOrEqual(0);
  }
  expect(errors).toEqual([]);
});
