// Groups of students («Ученики», E12-1) with a fake cloud (helpers.js); the database rules are tested in
// tests/sql/groups.test.js. Names and data are invented.
import { test, expect } from '@playwright/test';
import fs from 'node:fs';
import path from 'node:path';
import { openApp, goSection, fakeCloud, consoleErrors, up } from './helpers.js';

const SHOTS = process.env.GROUPS_SHOTS || ''; // folder for report screenshots (optional)
const PHONE = { width: 375, height: 812 };
const G = [{ id: 'a', name: 'Начинающие' }, { id: 'b', name: 'Суббота, 10:00' }];
const M = [{ group_id: 'a', student_id: 's1' }, { group_id: 'b', student_id: 's1' }, { group_id: 'a', student_id: 's2' }];

async function start(page, opts, size) {
  if (size) await page.setViewportSize(size);
  await fakeCloud(page, 'coach', opts);
  const cerr = consoleErrors(page);
  const errors = await openApp(page);
  await expect(page.locator('.secnav-i[data-sec="students"]')).toBeVisible();
  await goSection(page, 'students');
  const body = page.locator('#students-body');
  await expect(body.locator('.st-wrap')).toBeVisible();
  if (opts && opts.groups) await body.locator('.sp-tabs a', { hasText: 'Группы' }).click();
  return { body, clean: () => { expect(errors).toEqual([]); expect(cerr).toEqual([]); } };
}
const sent = (page) => page.evaluate(() => window.__cloudLog.filter((x) => /Group/.test(x[0])));
const hash = (page, h) => expect.poll(() => page.evaluate(() => location.hash)).toBe(h);

for (const [name, size] of [['laptop', { width: 1366, height: 768 }], ['phone', PHONE]]) {
  test(`before the SQL: no groups anywhere (${name})`, async ({ page }) => {
    const { body, clean } = await start(page, {}, size);
    await expect(body.locator('h2.page-sub').first()).toHaveText('Ученики · 3');
    await expect(body.locator('.acc-list .acc-row')).toHaveCount(3);
    await expect(body.locator('.gr-switch, .gr-card, .gr-empty, #gr-new, .st-tag, #cv-groups')).toHaveCount(0);
    await body.locator('#acc-add').click();
    await expect(body.locator('#acc-nick')).toBeVisible();
    await expect(body.locator('#acc-mode')).toHaveCount(0);
    await body.locator('.acc-row[data-sid="s1"]').click();
    await expect(body.locator('.sp-title')).toHaveText('Тимур');
    await body.locator('[data-to="s1/access"]').click();
    await expect(body.locator('#cv-code')).toBeVisible();
    await expect(body.locator('#cv-groups, .gr-switch')).toHaveCount(0);
    clean();
  });
}

test('phone: the first group, two students at once, its page, rename, remove a student, delete', async ({ page }) => {
  const { body, clean } = await start(page, { groups: [] }, PHONE);
  const modal = page.locator('.modal');
  // no groups yet: a hint
  await expect(body.locator('.gr-empty')).toContainText('Соберите первую группу');
  await body.locator('#gr-new').click();
  await modal.locator('.gr-title').fill('Начинающие');
  await modal.locator('.gr-row', { hasText: 'Тимур' }).click();
  await modal.locator('.gr-row', { hasText: 'Алия' }).click();
  await modal.getByRole('button', { name: 'Создать группу · 2 ученика' }).click();
  // its page opens
  await expect(page.locator('#sec-title')).toHaveText('Начинающие');
  await expect(body.locator('#st-card .acc-row')).toHaveCount(2);
  expect(await sent(page)).toEqual([['createGroup', 'Начинающие'], ['addGroupMembers', [{ group_id: 'n1', student_id: 's1' }, { group_id: 'n1', student_id: 's2' }]]]);

  await body.locator('#gp-rename').click();
  await modal.locator('.gr-title').fill('Средняя');
  await modal.locator('.gr-save').click();
  await expect(page.locator('#sec-title')).toHaveText('Средняя');
  // remove one: untick
  await body.locator('#gp-add').click();
  await modal.locator('.gr-row', { hasText: 'Алия' }).click();
  await modal.locator('.gr-save').click();
  await expect(body.locator('#st-card .acc-row')).toHaveCount(1);
  await expect(body.locator('#st-card .acc-row')).toContainText('Тимур');

  // «Назад»: the groups; the data come from the cloud again after «Обновить» (as on another device)
  await page.locator('#sec-back').click();
  await expect(body.locator('.gr-card').first()).toContainText('1 ученик · за неделю занимались 1');
  await body.locator('#acc-refresh').click();
  await expect(body.locator('.gr-card').first()).toContainText('Средняя');

  // delete: a question, then only the group is gone
  await body.locator('.gr-card').first().click();
  await body.locator('#gp-del').click();
  await expect(modal).toContainText('Удалится только сама группа. Ученики и их прогресс останутся, уже назначенные наборы не отзываются.');
  await modal.getByRole('button', { name: 'Отмена' }).click();
  await expect(body.locator('#gp-del')).toBeVisible();
  await body.locator('#gp-del').click();
  await modal.locator('.gr-save').click();
  await expect(body.locator('.gr-empty')).toBeVisible();
  await hash(page, '#/students/groups');
  await body.locator('.sp-tabs a', { hasText: 'Ученики · 3' }).click();
  await expect(body.locator('.acc-row')).toHaveCount(3);
  clean();
});

test('phone: a student without a group is in «Индивидуально» and among all students; after joining a group leaves «Индивидуально»', async ({ page }) => {
  const { body, clean } = await start(page, { groups: G, members: M }, PHONE);
  await expect(body.locator('.gr-card-t')).toHaveText(['Начинающие', 'Суббота, 10:00', 'Индивидуально']);
  await body.locator('.gr-card.solo').click();
  await expect(page.locator('#sec-title')).toHaveText('Индивидуально');
  await expect(body.locator('#st-card .acc-row')).toHaveCount(1);
  await expect(body.locator('#st-card .acc-row')).toContainText('Ерлан');
  await expect(body.locator('#gp-rename, #gp-del, #gp-add, #gp-assign, #gp-lesson, .gp-tabs')).toHaveCount(0); // it is not a group in the cloud
  await page.locator('#sec-back').click();

  await body.locator('.sp-tabs a', { hasText: 'Ученики · 3' }).click();
  // «Данные и вход» of the student: into a group; «Назад» leads to the student, then to all students
  await body.locator('.acc-row[data-sid="s3"]').click();
  await expect(body.locator('.sp-top')).toContainText('индивидуально');
  await body.locator('[data-to="s3/access"]').click();
  await expect(body.locator('#cv-groups')).toContainText('Занимается индивидуально');
  await body.locator('#cv-gr').click();
  await page.locator('.modal .gr-row', { hasText: 'Начинающие' }).click();
  await page.locator('.modal').getByRole('button', { name: 'Готово' }).click();
  await expect(body.locator('#cv-groups')).toContainText('Начинающие');
  await page.locator('#sec-back').click();
  await hash(page, '#/students/s3');
  await expect(body.locator('.sp-top')).toContainText('Начинающие');
  await page.locator('#sec-back').click();
  await hash(page, '#/students');
  await body.locator('.sp-tabs a', { hasText: 'Группы' }).click();
  await expect(body.locator('.gr-card')).toHaveCount(2);
  await expect(body.locator('.gr-card.solo')).toHaveCount(0);
  clean();
});

test('a new student: alone by default, or into groups at once; a lost connection keeps the student and the code', async ({ page }) => {
  const { body, clean } = await start(page, { groups: G, members: M }, PHONE);
  await body.locator('.sp-tabs a', { hasText: 'Ученики' }).click();
  await body.locator('#acc-add').click();
  const mode = body.locator('#acc-mode'), solo = mode.locator('[data-solo]');
  await expect(solo).toBeChecked();
  await mode.locator('.gr-row', { hasText: 'Начинающие' }).click();
  await expect(solo).not.toBeChecked();
  await mode.locator('.gr-row', { hasText: 'Индивидуально' }).click();
  await expect(mode.locator('[data-id="a"]')).not.toBeChecked();
  await mode.locator('.gr-row', { hasText: 'Суббота' }).click();
  await body.locator('#acc-nick').fill('Новенький');
  await expect(body.locator('#acc-create')).toBeDisabled(); // the parent's consent is still needed
  await body.locator('#acc-consent').check();
  await page.evaluate(() => { window.__cloudFail = 'addGroupMembers'; });
  await body.locator('#acc-create').click();
  await expect(body.locator('.acc-code')).toContainText('ABCD-EFGH-JKMN');
  await expect(body.locator('.acc-code .warn')).toContainText('Ученик создан, но в группу не добавлен. Нет связи с облаком.');
  await body.locator('#acc-done').click();
  await expect(body.locator('.acc-row[data-sid="s9"]').first()).toBeVisible();
  // the same with the connection
  await page.evaluate(() => { window.__cloudFail = ''; });
  await body.locator('#acc-add').click();
  await mode.locator('.gr-row', { hasText: 'Суббота' }).click();
  await body.locator('#acc-nick').fill('Новенький');
  await body.locator('#acc-consent').check();
  await body.locator('#acc-create').click();
  await expect(body.locator('.acc-code')).toContainText('ABCD-EFGH-JKMN');
  await expect(body.locator('.acc-code .warn')).toHaveCount(0);
  expect(await sent(page)).toEqual([['addGroupMembers', [{ group_id: 'b', student_id: 's9' }]]]);
  clean();
});

test('laptop: a student opened from a group returns to it; a code shown on the page survives a change of groups', async ({ page }) => {
  const { body, clean } = await start(page, { groups: G, members: M }, { width: 1366, height: 768 });
  await expect(body.locator('.gr-card')).toHaveCount(3);
  await body.locator('.gr-card', { hasText: 'Суббота' }).click();
  await expect(body.locator('.gp-head h4')).toHaveText('Суббота, 10:00');
  await expect(page.locator('#sec-back')).toBeHidden(); // the path above the title does it
  await body.locator('.acc-row[data-sid="s1"]').click();
  await expect(body.locator('.sp-title')).toHaveText('Тимур');
  await expect(body.locator('[data-up]')).toHaveText('Суббота, 10:00');
  await body.locator('[data-to="s1/access"]').click();
  await body.locator('#cv-code').click();
  await body.locator('#cv-newcode').click();
  await expect(body.locator('.acc-code')).toContainText('ABCD-EFGH-JKMN');
  await body.locator('#cv-gr').click();
  await page.locator('.modal .gr-row', { hasText: 'Начинающие' }).click();
  await page.locator('.modal').getByRole('button', { name: 'Готово' }).click();
  await expect(body.locator('#cv-groups .hint-note')).toHaveText('Суббота, 10:00');
  await expect(body.locator('.acc-code')).toContainText('ABCD-EFGH-JKMN');
  await up(page);
  await up(page);
  await expect(body.locator('.gp-head h4')).toHaveText('Суббота, 10:00');
  await up(page);
  await hash(page, '#/students/groups');
  await expect(body.locator('.gr-card', { hasText: 'Начинающие' })).toContainText('1 ученик');
  // the browser's «Назад» and an old address of the list
  await page.goBack();
  await expect(body.locator('.gp-head h4')).toHaveText('Суббота, 10:00');
  await page.evaluate(() => { location.hash = '#/students/all'; });
  await hash(page, '#/students');
  await expect(body.locator('.acc-row')).toHaveCount(3);
  clean();
});

test('no network: said in the dialog, nothing is lost; a name with markup is only text', async ({ page }) => {
  const evil = '<img src=x onerror=alert(1)>';
  const { body, clean } = await start(page, { groups: [{ id: 'x', name: evil }], members: [] }, PHONE);
  await expect(body.locator('.gr-card-t').first()).toHaveText(evil);
  await page.evaluate(() => { window.__cloudFail = 'createGroup'; });
  await body.locator('#gr-new').click();
  await page.locator('.modal .gr-title').fill('Клуб');
  await page.locator('.modal .gr-save').click();
  await expect(page.locator('.modal .gr-st')).toHaveText('Нет связи с облаком. Проверьте интернет.');
  await page.evaluate(() => { window.__cloudFail = ''; });
  await page.locator('.modal .gr-save').click();
  await expect(page.locator('#sec-title')).toHaveText('Клуб');
  // an address of a group that does not exist any more: the groups
  await page.evaluate(() => { location.hash = '#/students/g-gone'; });
  await hash(page, '#/students/groups');
  await expect(body.locator('.gr-card')).toHaveCount(3);
  await body.locator('.gr-card').first().click();
  await expect(body.locator('.gp-head h4')).toHaveText(evil);
  await expect(body.locator('img')).toHaveCount(0);
  clean();
});

test('offline: the groups of the last visit are shown, nothing can be changed', async ({ page }) => {
  const { body, clean } = await start(page, { groups: G, members: M }, PHONE);
  await page.evaluate(() => { window.__cloudFail = 'overview'; });
  await body.locator('#acc-refresh').click();
  await expect(body).toContainText('Нет связи с облаком. Показаны данные');
  await expect(body.locator('.gr-card')).toHaveCount(3);
  await expect(body.locator('#gr-new')).toBeDisabled();
  await body.locator('.gr-card').first().click();
  for (const b of ['#gp-assign', '#gp-lesson', '#gp-rename', '#gp-add', '#gp-del']) await expect(body.locator(b)).toBeDisabled();
  await body.locator('#st-card .acc-row').first().click();
  for (const b of ['#cv-assign', '#cv-play']) await expect(body.locator(b)).toBeDisabled();
  await body.locator('[data-to="s1/access"]').click();
  for (const b of ['#cv-gr', '#cv-code', '#cv-del']) await expect(body.locator(b)).toBeDisabled();
  clean();
});

test('tap targets of the groups are at least 44 px and nothing sticks out (375 px)', async ({ page }) => {
  await start(page, { groups: [{ id: 'l', name: 'Ж'.repeat(40) }, ...G], members: M }, PHONE);
  const small = (sel) => page.locator(sel).evaluateAll((els) => els.filter((e) => e.offsetParent && (e.getBoundingClientRect().height < 43.5 || e.getBoundingClientRect().width < 43.5)).map((e) => e.outerHTML.slice(0, 80)));
  const wide = () => page.evaluate(() => { const s = document.querySelector('#sec-students'); return s.scrollWidth - s.clientWidth; });
  const sel = '#students-body a, #students-body button, .modal button, .modal label, .modal input[type=text]';
  for (const h of ['#/students', '#/students/groups', '#/students/g-l', '#/students/g-a', '#/students/solo', '#/students/stats', '#/students/games', '#/students/s1', '#/students/s1/access']) {
    await page.evaluate((x) => { location.hash = x; }, h);
    await hash(page, h);
    expect(await small(sel)).toEqual([]);
    expect(await wide()).toBeLessThanOrEqual(0);
  }
  await page.locator('#cv-gr').click();
  expect(await small(sel)).toEqual([]);
  await page.locator('.gr-more').click();
  expect(await small(sel)).toEqual([]);
});

test('screenshots', async ({ page }) => {
  test.skip(!SHOTS, 'GROUPS_SHOTS is not set');
  fs.mkdirSync(SHOTS, { recursive: true });
  const more = ['Дана', 'Санжар', 'Мира', 'Алишер', 'Камила'];
  const members = M.concat(['m0', 'm1', 'm2', 'm3', 'm4'].map((id) => ({ group_id: 'a', student_id: id })));
  const only = members.filter((m) => m.student_id !== 'm4');
  const { body } = await start(page, { groups: G, members: only, moreStudents: more }, PHONE);
  await page.evaluate(() => { localStorage.setItem('st.coachTips', '{"hidden":true}'); });
  const views = [['groups', '#/students/groups'], ['all', '#/students'], ['group', '#/students/g-a'], ['solo', '#/students/solo'], ['access', '#/students/s1/access']];
  for (const [dev, size] of [['phone', PHONE], ['laptop', { width: 1366, height: 768 }]]) {
    await page.setViewportSize(size);
    for (const theme of ['light', 'dark']) {
      await page.evaluate((t) => { document.documentElement.setAttribute('data-theme', t); }, theme);
      const shot = (n) => page.screenshot({ path: path.join(SHOTS, `${dev}-${n}-${theme}.png`) });
      for (const [n, h] of views) {
        await page.evaluate(() => { location.hash = '#/profile'; });
        await page.evaluate((x) => { location.hash = x; }, h);
        await expect(body.locator('.st-wrap')).toBeVisible();
        await page.waitForTimeout(250);
        await shot(n);
      }
      await body.locator('#cv-gr').click(); await shot('dialog-student');
      await page.locator('.gr-more').click();
      await page.locator('.modal .gr-title').last().fill('Клуб');
      await shot('dialog-new');
      await page.keyboard.press('Escape'); await page.keyboard.press('Escape');
      await page.evaluate(() => { location.hash = '#/students/g-a'; });
      await body.locator('#gp-del').click(); await shot('dialog-delete');
      await page.keyboard.press('Escape');
      await page.evaluate(() => { location.hash = '#/students'; });
      await body.locator('#acc-add').click();
      await body.locator('#acc-mode .gr-row').nth(1).click();
      await body.locator('#acc-mode').scrollIntoViewIfNeeded();
      await shot('new-student');
    }
  }
});
