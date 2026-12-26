// A group's page, part 2 (E12-2): «Назначить набор», «Задания», «Начать урок». Fake cloud (helpers.js);
// the real calls are tested in tests/group-sets.test.js, the database rules in tests/sql/groups.test.js.
import { test, expect } from '@playwright/test';
import fs from 'node:fs';
import path from 'node:path';
import { openApp, goSection, fakeCloud, consoleErrors } from './helpers.js';

const SHOTS = process.env.GROUPS2_SHOTS || ''; // folder for report screenshots (optional)
const PHONE = { width: 375, height: 812 }, LAPTOP = { width: 1366, height: 768 };
const G = [{ id: 'a', name: 'Начинающие' }, { id: 'b', name: 'Пустая' }];
const M = [{ group_id: 'a', student_id: 's1' }, { group_id: 'a', student_id: 's2' }];

async function start(page, opts, size) {
  await page.setViewportSize(size || PHONE);
  await fakeCloud(page, 'coach', Object.assign({ groups: G, members: M }, opts));
  // the lesson's own test backend: nobody else is there
  await page.addInitScript((students) => { window.__tetradLiveTest = { role: 'coach', profile: { display_name: 'Тренер' }, students, bus: { post: () => {}, subscribe: () => () => {} } }; },
    (opts && opts.lessonStudents) || [{ id: 's3', nick: 'Ерлан', bound_at: null }, { id: 's1', nick: 'Тимур', bound_at: '2026-11-18T10:00:00Z' }, { id: 's2', nick: 'Алия', bound_at: null }]);
  const cerr = consoleErrors(page), errors = await openApp(page);
  await goSection(page, 'students');
  const body = page.locator('#students-body');
  await expect(body.locator('.st-wrap')).toBeVisible();
  await page.evaluate(() => { location.hash = '#/students/g-a'; });
  await expect(body.locator('#gp-assign')).toBeVisible();
  return { body, modal: page.locator('.modal'), clean: () => { expect(errors).toEqual([]); expect(cerr).toEqual([]); } };
}
const calls = (page) => page.evaluate(() => window.__cloudLog.filter((x) => x[0] === 'assignSet').map((x) => x.slice(1)));
const fail = (page, v) => page.evaluate((x) => { window.__cloudFail = x; }, v);

for (const [name, size] of [['phone', PHONE], ['laptop', LAPTOP]]) {
  test(`a set for the group: who gets it is seen, one can be unticked, «Задания» shows it (${name})`, async ({ page }) => {
    const { body, modal, clean } = await start(page, {}, size);
    await body.locator('#gp-assign').click();
    await expect(modal.locator('h3')).toHaveText('Назначить набор: Начинающие');
    await expect(modal.locator('#as-who')).toHaveText('Начинающие · 2 ученика');
    await expect(modal.locator('[data-s]')).toHaveCount(2); // only this group
    await expect(modal.locator('[data-s]:checked')).toHaveCount(2);
    await modal.locator('#as-puz').click();
    await modal.locator('#as-title').fill('Вилки');
    await modal.locator('#as-sol').check();
    await modal.locator('.gr-row', { hasText: 'Алия' }).click();
    await expect(modal.locator('#as-who')).toHaveText('Начинающие · 1 из 2 учеников');
    await modal.locator('#as-go').evaluate((b) => { b.click(); b.click(); });
    await expect(page.locator('#toast')).toContainText('1 ученик');
    await expect(modal).toHaveCount(0);
    const sent = await calls(page);
    expect(sent).toHaveLength(1);
    expect([sent[0][0], sent[0][2], sent[0][3]]).toEqual(['Вилки', ['s1'], true]);
    // the tab with the result is open
    await expect(body.locator('[data-tab="sets"]')).toHaveAttribute('aria-pressed', 'true');
    await expect(body.locator('.gp-set-t')).toHaveText(['Вилки', 'Двойной удар', 'Мат в 1 ход']);
    await expect(body.locator('.gp-set').first()).toContainText('у 1 из 2');
    clean();
  });
}

test('the same set again: only those who do not have it; when everybody has it, it is said', async ({ page }) => {
  const { body, modal, clean } = await start(page);
  const assign = async (untick) => {
    await body.locator('#gp-assign').click();
    await modal.locator('#as-puz').click();
    if (untick) await modal.locator('.gr-row', { hasText: untick }).click();
    await modal.locator('#as-go').click();
    await expect(modal).toHaveCount(0);
  };
  await assign('Алия');
  await assign();
  await expect(page.locator('#toast')).toContainText('1 ученик. Уже был: 1 ученик.');
  await expect(body.locator('.gp-set')).toHaveCount(3);
  await expect(body.locator('.gp-set').first()).toContainText('у 2 из 2');
  await assign();
  await expect(page.locator('#toast')).toContainText('Этот набор уже есть у всех отмеченных');
  await expect(body.locator('.gp-set')).toHaveCount(3);
  clean();
});

test('a lost connection: it is said who has the set, the retry sends the rest', async ({ page }) => {
  const { body, modal, clean } = await start(page);
  await body.locator('#gp-assign').click();
  const st = modal.locator('#as-st'), go = modal.locator('#as-go');
  await modal.locator('#as-puz').click();
  await fail(page, 'assignSet');
  await go.click();
  await expect(st).toContainText('Нет связи с облаком. Проверьте интернет. Набор пока никому не назначен.');
  await expect(st).toBeInViewport();
  await fail(page, 'assignSet:half');
  await go.click();
  await expect(st).toContainText('Набор уже есть: Тимур. Ещё не назначен: Алия.');
  await expect(modal.locator('#as-who')).toHaveText('Начинающие · 2 ученика'); // the form stays
  await fail(page, '');
  await go.click();
  await expect(modal).toHaveCount(0);
  await expect(body.locator('.gp-set')).toHaveCount(3); // one new set, not two
  await expect(body.locator('.gp-set').first()).toContainText('у 2 из 2');
  // everything arrived, only the answer was lost: it is a success
  await body.locator('#gp-assign').click();
  await modal.locator('#as-puz').click();
  await modal.locator('#as-title').fill('Ещё один');
  await fail(page, 'assignSet:answer');
  await go.click();
  await expect(modal).toHaveCount(0);
  await expect(page.locator('#toast')).toContainText('2 ученика');
  clean();
});

test('«Задания»: at how many, solved by the group, a press opens the students; a new member has none of the old sets', async ({ page }) => {
  const { body, modal, clean } = await start(page);
  const tab = body.locator('[data-tab="sets"]');
  await expect(tab).toHaveText('Задания · 2');
  await tab.click();
  await expect(body.locator('.gp-body .acc-row')).toHaveCount(0);
  await expect(body.locator('.gp-body')).toContainText('Новый участник получит только те наборы, которые вы назначите после его добавления.');
  const mate = body.locator('.gp-set', { hasText: 'Мат в 1 ход' }), fork = body.locator('.gp-set', { hasText: 'Двойной удар' });
  await expect(mate.locator('summary')).toContainText('у 2 из 2 · решено 8 из 20');
  await expect(fork.locator('summary')).toContainText('у 1 из 2 · решено 2 из 6');
  await expect(mate.locator('li').first()).toBeHidden();
  await mate.locator('summary').click();
  await expect(mate.locator('li')).toHaveText([
    /Тимур.*решено 7 из 10 · сразу 4 · с ошибками 3/,
    /Алия.*решено 1 из 10 · сразу 1 · не решено 1/
  ]);
  await fork.locator('summary').click();
  await expect(fork.locator('li').nth(1)).toHaveText(/Алия.*не назначен/);
  // a brand new set for the group shows «не начинал» for students who have not touched it yet
  await body.locator('#gp-assign').click();
  await modal.locator('#as-puz').click();
  await modal.locator('#as-title').fill('Новые задачи');
  await modal.locator('#as-go').click();
  await expect(modal).toHaveCount(0);
  const fresh = body.locator('.gp-set', { hasText: 'Новые задачи' });
  await fresh.locator('summary').click();
  await expect(fresh.locator('li')).toHaveText([/Тимур.*не начинал/, /Алия.*не начинал/]);
  // a new member
  await body.locator('[data-tab=""]').click();
  await body.locator('#gp-add').click();
  await expect(modal).toContainText('уже назначенные ему наборы останутся');
  await modal.locator('.gr-row', { hasText: 'Ерлан' }).click();
  await modal.locator('.gr-save').click();
  await tab.click();
  await expect(mate.locator('summary')).toContainText('у 2 из 3');
  expect(await calls(page)).toHaveLength(1);
  clean();
});

test('«Начать урок»: the group is ticked and first, the list can be changed', async ({ page }) => {
  const { body, modal, clean } = await start(page);
  await body.locator('#gp-lesson').click();
  await expect(modal.locator('h3')).toHaveText('Онлайн-урок: Начинающие');
  await expect(modal.locator('.lv-pick label')).toHaveText([/Тимур/, /Алия/, /Ерлан/]);
  await expect(modal.locator('[data-s]:checked')).toHaveCount(2);
  await modal.locator('[data-s="s2"]').uncheck();
  await modal.locator('[data-s="s3"]').check();
  await modal.locator('#lv-go').click();
  await expect(page.locator('#livebar')).toContainText('Урок идёт');
  expect(await page.evaluate(() => window.__tetradLiveTest.invited)).toEqual(['s1', 's3']);
  // a lesson is on: a second one is not started over it
  await goSection(page, 'students');
  await page.evaluate(() => { location.hash = '#/students/g-a'; });
  await body.locator('#gp-lesson').click();
  await expect(page.locator('#toast')).toContainText('Урок уже идёт');
  await expect(modal).toHaveCount(0);
  clean();
});

test('a group larger than a lesson (30): said at once, the lesson starts after unticking', async ({ page }) => {
  const nicks = Array.from({ length: 32 }, (_, i) => 'Ученик ' + (i + 1));
  const { body, modal, clean } = await start(page, {
    moreStudents: nicks, members: nicks.map((_, i) => ({ group_id: 'a', student_id: 'm' + i })),
    lessonStudents: nicks.map((nick, i) => ({ id: 'm' + i, nick, bound_at: '2026-11-18T10:00:00Z' }))
  });
  await body.locator('#gp-lesson').click();
  await expect(modal.locator('#lv-st')).toHaveText('Отмечено 32 ученика, а на один урок можно позвать не больше 30. Снимите лишние галочки: 2.');
  await expect(modal.locator('#lv-go')).toBeDisabled();
  await modal.locator('[data-s="m0"]').uncheck();
  await modal.locator('[data-s="m1"]').uncheck();
  await expect(modal.locator('#lv-st')).toHaveText('');
  await modal.locator('#lv-go').click();
  await expect(page.locator('#livebar')).toContainText('Урок идёт');
  expect(await page.evaluate(() => window.__tetradLiveTest.invited.length)).toBe(30);
  clean();
});

test('an empty group: nothing to assign, the reason is written; markup in names is only text', async ({ page }) => {
  const evil = '<img src=x onerror=alert(1)>';
  const { body, modal, clean } = await start(page, { groups: [{ id: 'a', name: evil }, G[1]] });
  await body.locator('#gp-assign').click();
  await expect(modal.locator('#as-who')).toHaveText(evil + ' · 2 ученика');
  await modal.locator('#as-cancel').click();
  await expect(modal).toHaveCount(0);
  await body.locator('#gp-lesson').click();
  await expect(modal.locator('h3')).toHaveText('Онлайн-урок: ' + evil);
  await expect(page.locator('.modal img, #students-body img')).toHaveCount(0);
  await page.keyboard.press('Escape');
  await page.evaluate(() => { location.hash = '#/students/g-b'; });
  await expect(body.locator('.gp-why')).toContainText('В группе пока никого нет');
  await expect(body.locator('#gp-assign')).toBeDisabled();
  await expect(body.locator('#gp-lesson')).toBeDisabled();
  await body.locator('[data-tab="sets"]').click();
  await expect(body.locator('.gp-body')).toContainText('Этой группе ещё ничего не назначено');
  clean();
});

test('tap targets are at least 44 px and nothing sticks out (375 px)', async ({ page }) => {
  const { body, modal } = await start(page);
  const small = (sel) => page.locator(sel).evaluateAll((els) => els.filter((e) => e.offsetParent && (e.getBoundingClientRect().height < 43.5 || e.getBoundingClientRect().width < 43.5)).map((e) => e.outerHTML.slice(0, 90)));
  const wide = (sel) => page.locator(sel).evaluate((s) => s.scrollWidth - s.clientWidth);
  const sel = '#students-body a, #students-body button, #students-body summary, .modal button, .modal label.chk, .modal input[type=text], .modal input[type=number]';
  await body.locator('[data-tab="sets"]').click();
  await body.locator('.gp-set summary').first().click();
  expect(await small(sel)).toEqual([]);
  expect(await wide('#sec-students')).toBeLessThanOrEqual(0);
  for (const b of ['#gp-assign', '#gp-lesson']) {
    await body.locator(b).click();
    await expect(modal.locator('[data-s]').first()).toBeVisible();
    expect(await small(sel)).toEqual([]);
    expect(await wide('.modal')).toBeLessThanOrEqual(0);
    await page.keyboard.press('Escape');
  }
});

test('screenshots', async ({ page }) => {
  test.skip(!SHOTS, 'GROUPS2_SHOTS is not set');
  fs.mkdirSync(SHOTS, { recursive: true });
  const { body, modal } = await start(page, { moreStudents: ['Дана', 'Санжар', 'Мира'], members: M.concat(['m0', 'm1', 'm2'].map((id) => ({ group_id: 'a', student_id: id }))),
    lessonStudents: [['s1', 'Тимур'], ['s2', 'Алия'], ['s3', 'Ерлан'], ['m0', 'Дана'], ['m1', 'Санжар'], ['m2', 'Мира']].map(([id, nick]) => ({ id, nick, bound_at: id === 's3' ? null : '2026-11-18T10:00:00Z' })) });
  await page.evaluate(() => { localStorage.setItem('st.coachTips', '{"hidden":true}'); });
  for (const [dev, size] of [['phone', PHONE], ['laptop', LAPTOP]]) {
    await page.setViewportSize(size);
    for (const theme of ['light', 'dark']) {
      await page.evaluate((t) => { document.documentElement.setAttribute('data-theme', t); }, theme);
      const shot = async (n) => { await page.waitForTimeout(200); await page.screenshot({ path: path.join(SHOTS, `${dev}-${n}-${theme}.png`) }); };
      await page.evaluate(() => { location.hash = '#/profile'; location.hash = '#/students/g-b'; });
      await expect(body.locator('.gp-why')).toBeVisible(); await shot('empty');
      await page.evaluate(() => { location.hash = '#/students/g-a'; });
      await expect(body.locator('.gp-body .acc-row').first()).toBeVisible(); await shot('students');
      await body.locator('[data-tab="sets"]').click();
      await body.locator('.gp-set summary').last().click(); await shot('sets');
      await body.locator('#gp-assign').click();
      await modal.locator('#as-puz').click(); await shot('assign-top');
      await modal.locator('#as-go').scrollIntoViewIfNeeded(); await shot('assign-bottom');
      await fail(page, 'assignSet'); await modal.locator('#as-go').click(); await expect(modal.locator('#as-st')).toContainText('никому'); await shot('assign-error');
      await fail(page, ''); await page.keyboard.press('Escape');
      await body.locator('#gp-lesson').click(); await expect(modal.locator('.lv-pick')).toBeVisible(); await shot('lesson');
      await page.keyboard.press('Escape');
      await body.locator('#gp-del').click(); await shot('delete');
      await page.keyboard.press('Escape');
    }
  }
});

test('a group\'s page has its own lesson button; the common one is on the main page only', async ({ page }) => {
  const { body, clean } = await start(page);
  const common = page.locator('#btn-live');
  await expect(body.locator('#gp-lesson')).toBeVisible();
  await expect(common).toBeHidden();
  await page.evaluate(() => { location.hash = '#/students'; });
  await expect(common).toBeVisible();
  await page.evaluate(() => { location.hash = '#/students/g-b'; });
  await expect(body.locator('#gp-lesson')).toBeDisabled();
  await expect(common).toBeHidden();
  await page.evaluate(() => { location.hash = '#/students'; }); // drawn again: the button is still there
  await expect(common).toBeVisible();
  clean();
});

test('assigning records with «?» warns, updates on selection, unchecks only «?», and still allows assigning — group, student, and topics (SCRUM-43)', async ({ page }) => {
  const { body, modal, clean } = await start(page, {}, PHONE);
  // Seed an invented book with clean and doubtful («?») records in IndexedDB, then select it
  await page.evaluate(async () => {
    const FEN = '6k1/5ppp/8/8/8/8/5PPP/3R2K1 w - - 0 1';
    const book = {
      id: 'b-doubt-test', name: 'Выдуманный сборник', created: Date.now() + 1000,
      items: [
        { id: 'it-ok', type: 'puzzle', title: 'Задача чистая', fen: FEN, text: '1. Rd8#' },
        { id: 'it-d1', type: 'puzzle', title: 'Задача с 1 вопросом', fen: FEN, text: '1. Rd8#', doubt: [{ line: 0, path: ['Rd8#'] }] },
        { id: 'it-d3', type: 'puzzle', title: 'Задача с 3 вопросами', fen: FEN, text: '1. Rd8#', doubt: [{ line: 0, path: ['a'] }, { line: 0, path: ['b'] }, { line: 0, path: ['c'] }] }
      ]
    };
    await new Promise((res, rej) => {
      const rq = indexedDB.open('shakhmatnaya-tetrad', 1);
      rq.onsuccess = () => {
        const tx = rq.result.transaction('books', 'readwrite');
        tx.objectStore('books').put(book);
        tx.oncomplete = () => res();
        tx.onerror = () => rej(tx.error);
      };
      rq.onerror = () => rej(rq.error);
    });
  });
  await page.reload();
  await expect(page.locator('#items .item').first()).toBeAttached();
  // Select the invented book in «Тетрадь»
  await goSection(page, 'tetrad');
  const libTab = page.locator('.tab[data-pane="lib"]');
  if (await libTab.isVisible()) await libTab.click();
  await page.locator('#books .book-main', { hasText: 'Выдуманный сборник' }).click();

  // 1. Group assignment modal (375 px)
  await page.evaluate(() => { location.hash = '#/students/g-a'; });
  await expect(body.locator('#gp-assign')).toBeVisible();
  await body.locator('#gp-assign').click();
  await expect(modal.locator('.as-doubt-tag')).toHaveCount(2);
  await expect(modal.locator('.pv-row[data-pv="0"] .as-doubt-tag')).toHaveCount(0);
  await expect(modal.locator('.pv-row[data-pv="1"] .as-doubt-tag')).toContainText('? 1');
  await expect(modal.locator('.pv-row[data-pv="1"] .as-doubt-tag .sr-only')).toContainText('не проверено: 1 ход');
  await expect(modal.locator('.pv-row[data-pv="2"] .as-doubt-tag')).toContainText('? 3');
  await expect(modal.locator('.pv-row[data-pv="2"] .as-doubt-tag .sr-only')).toContainText('не проверено: 3 хода');
  await expect(modal.locator('#as-doubt-warn')).toBeHidden();

  // Clean item only -> no warning
  await modal.locator('input[data-i="0"]').check();
  await expect(modal.locator('#as-doubt-warn')).toBeHidden();

  // Add 1-doubt item -> warning appears; add 3-doubt item -> counts update
  await modal.locator('input[data-i="1"]').check();
  await expect(modal.locator('#as-doubt-warn')).toBeVisible();
  await expect(modal.locator('#as-doubt-text')).toHaveText('В 1 выбранной записи не проверен 1 ход (помечен «?»). Ученик увидит его как верный.');
  await modal.locator('input[data-i="2"]').check();
  await expect(modal.locator('#as-doubt-text')).toHaveText('В 2 выбранных записях не проверено 4 хода (помечены «?»). Ученик увидит их как верные.');

  // Phone layout check: «Снять записи с «?»» >= 44 px and no horizontal overflow
  const dropBox = await modal.locator('#as-drop-doubt').boundingBox();
  expect(dropBox.height).toBeGreaterThanOrEqual(43.5);
  expect(await modal.evaluate((m) => m.scrollWidth - m.clientWidth)).toBeLessThanOrEqual(0);

  // «Снять записи с «?»» keeps clean item checked and hides warning
  await modal.locator('#as-drop-doubt').click();
  await expect(modal.locator('input[data-i="0"]')).toBeChecked();
  await expect(modal.locator('input[data-i="1"]')).not.toBeChecked();
  await expect(modal.locator('input[data-i="2"]')).not.toBeChecked();
  await expect(modal.locator('#as-doubt-warn')).toBeHidden();

  // Re-check a doubtful item and assign anyway -> succeeds (no block)
  await modal.locator('input[data-i="1"]').check();
  await expect(modal.locator('#as-doubt-warn')).toBeVisible();
  await modal.locator('#as-title').fill('Набор с вопросом');
  await modal.locator('#as-go').click();
  await expect(modal).toHaveCount(0);
  await expect(page.locator('#toast')).toContainText('Назначено: 2 записи');

  // 2. Single student card («Назначить набор») shows the exact same warning and button
  await page.evaluate(() => { location.hash = '#/students/s1'; });
  await expect(body.locator('#cv-assign')).toBeVisible();
  await body.locator('#cv-assign').click();
  await body.locator('#as-all').click();
  await expect(body.locator('#as-doubt-warn')).toBeVisible();
  await expect(body.locator('#as-doubt-text')).toContainText('В 2 выбранных записях не проверено 4 хода');
  await body.locator('#as-drop-doubt').click();
  await expect(body.locator('#as-doubt-warn')).toBeHidden();
  await expect(body.locator('input[data-i="0"]')).toBeChecked();
  await body.locator('#as-cancel').click();

  // 3. «Темы» («Назначить ученику») shows the exact same warning and button
  await goSection(page, 'topics');
  await page.locator('#topics-body .tp-open', { hasText: 'Мат на последней горизонтали' }).click();
  await page.locator('.tp-card [data-tp="pickitems"]').click();
  await page.locator('#tp-q').fill('Задача с 1 вопросом');
  await page.locator('#tp-pick input[type="checkbox"]').first().check();
  await page.locator('#tp-addsel').click();
  await page.locator('.tp-card [data-tp="assign"]').click();
  const tpModal = page.locator('.modal', { has: page.locator('#tp-assign') });
  await expect(tpModal.locator('.as-doubt-tag')).toContainText('? 1');
  await tpModal.locator('#as-all').click();
  await expect(tpModal.locator('#as-doubt-warn')).toBeVisible();
  await expect(tpModal.locator('#as-doubt-text')).toContainText('В 1 выбранной записи не проверен 1 ход');
  await tpModal.locator('#as-drop-doubt').click();
  await expect(tpModal.locator('#as-doubt-warn')).toBeHidden();
  await page.keyboard.press('Escape');
  clean();
});
