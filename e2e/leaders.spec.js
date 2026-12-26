// «Лидеры группы» (E12-3) with a fake cloud; points and rights: tests/sql/leaders.test.js. Invented data.
import { test, expect } from '@playwright/test';
import path from 'node:path';
import { openApp, goSection, fakeCloud, consoleErrors } from './helpers.js';

const SHOTS = process.env.LEADERS_SHOTS || '';
const shot = async (page, name) => { if (SHOTS) await page.screenshot({ path: path.join(SHOTS, name + '.png'), fullPage: true }); };
const G = [{ id: 'a', name: 'Начинающие', leaders: false }], M = ['s1', 's2', 's3', 'm0'].map((s) => ({ group_id: 'a', student_id: s }));
const row = (student_id, points, fresh, again, days) => ({ student_id, points, fresh, again, days });
const ALL = { week: [row('s2', 65, 40, 0, 1), row('s1', 12, 3, 1, 1), row('m0', 3, 1, 1, 0), row('s3', 0, 0, 0, 0)], month: [row('s1', 90, 30, 10, 4), row('s2', 65, 40, 0, 1), row('m0', 3, 1, 1, 0), row('s3', 0, 0, 0, 0)] };
const top = (...n) => n.map((nick) => ({ nick, me: nick === 'Тимур' }));
const MINE = [{ week: { top: top('Алия', 'Тимур', 'Дана'), mine: 12, before: 5 }, month: { top: top('Тимур', 'Алия', 'Дана'), mine: 90, before: 0 } }];
const noOverflow = (page) => page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth);

for (const [name, size] of [['laptop', { width: 1366, height: 768 }], ['phone', { width: 375, height: 812 }]]) {
  test(`coach: the list, week and month, on and off (${name})`, async ({ page }) => {
    await page.setViewportSize(size);
    await fakeCloud(page, 'coach', { groups: G, members: M, leaders: ALL, moreStudents: ['Дана'] });
    const cerr = consoleErrors(page), errors = await openApp(page);
    await page.evaluate(() => { location.hash = '#/students/g-a'; });
    const body = page.locator('#students-body');
    await body.locator('[data-tab="leaders"]').click();
    await expect(body.locator('.ld-all li')).toHaveCount(4);
    await expect(body.locator('.ld-all li').first()).toContainText('Алия');
    await expect(body.locator('.ld-all li').first()).toContainText('65 очков');
    await body.locator('[data-lead="month"]').click();
    await expect(body.locator('.ld-all li').first()).toContainText('90 очков');
    await expect(body.locator('#ld-on')).not.toBeChecked(); // off until the coach decides
    await body.locator('#ld-on').click();
    await expect(page.locator('#toast')).toContainText('Таблица включена');
    await expect(body.locator('#ld-on')).toBeChecked();
    expect(await noOverflow(page)).toBe(true);
    await shot(page, 'coach-' + name);
    // no connection: the switch goes back
    await page.evaluate(() => { window.__cloudFail = 'setGroupLeaders'; });
    await body.locator('#ld-on').click();
    await expect(page.locator('#toast')).toContainText('Нет связи');
    await expect(body.locator('#ld-on')).toBeChecked();
    expect(await page.evaluate(() => window.__cloudLog.filter((x) => /Leaders/.test(x[0])))).toEqual([['groupLeaders', 'a'], ['setGroupLeaders', 'a', true]]);
    expect(errors).toEqual([]); expect(cerr).toEqual([]);
  });

  test(`student: three nicks and the own points in «Задания» (${name})`, async ({ page }) => {
    await page.setViewportSize(size);
    await fakeCloud(page, 'student', { myLeaders: MINE });
    const cerr = consoleErrors(page), errors = await openApp(page);
    await goSection(page, 'tasks');
    const card = page.locator('.ld-card');
    await expect(card.locator('.ld-top li')).toHaveText([/Алия/, /Тимур.*это вы/, /Дана/]);
    await expect(card.locator('.ld-mine')).toHaveText('Ваши очки: 12. На 7 больше, чем на прошлой неделе!');
    await card.locator('[data-lead="month"]').click();
    await expect(card.locator('.ld-top li').first()).toContainText('Тимур');
    await expect(card.locator('.ld-mine')).toContainText('90');
    expect(await noOverflow(page)).toBe(true);
    await shot(page, 'student-' + name);
    // the nicks of others are not kept on the device
    expect(await page.evaluate(() => JSON.stringify(Object.values(localStorage)))).not.toContain('Дана');
    expect(errors).toEqual([]); expect(cerr).toEqual([]);
  });
}

test('before the SQL: no tab for the coach', async ({ page }) => {
  await fakeCloud(page, 'coach', { groups: G, members: M });
  await openApp(page);
  await page.evaluate(() => { location.hash = '#/students/g-a'; });
  await expect(page.locator('#students-body [data-tab="sets"]')).toBeVisible();
  await expect(page.locator('#students-body [data-tab="leaders"]')).toHaveCount(0);
});

test('table off or before the SQL: the student sees no card and nothing is asked', async ({ page }) => {
  await fakeCloud(page, 'student', {});
  await openApp(page);
  await goSection(page, 'tasks');
  await expect(page.locator('#tk-repeat, #tk-repeat-none')).toBeVisible();
  await expect(page.locator('.ld-card')).toHaveCount(0);
  expect(await page.evaluate(() => window.__cloudLog.filter((x) => x[0] === 'myLeaders'))).toEqual([]);
});
