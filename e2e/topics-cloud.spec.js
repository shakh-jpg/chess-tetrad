// «Темы» in the cloud: two devices of one coach share the topics through a fake cloud (the rows live
// in this test process, like coach_topics; push keeps a row only if it is newer, like push_topics).
// Also: before the SQL (no table) the topics stay local without errors; the student sees the topic
// name on an assigned set; the coach-invitation link and the administrator's «Тренеры».
import { test, expect } from '@playwright/test';
import { openApp, fakeCloud, FEN } from './helpers.js';

const PHONE = { viewport: { width: 375, height: 812 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true };
const SHOTS = process.env.TOPICS_SHOTS || '';
const goTopics = async (page) => { await page.locator('.secnav-i[data-sec="topics"]').click(); await expect(page.locator('#sec-topics .tp')).toBeVisible(); };
const row = (page, title) => page.locator('#topics-body .tp-row', { has: page.locator('.tp-t', { hasText: title }) });
const tactics = (page) => page.locator('.tp-sec[data-sec="tactics"] .tp-t').allInnerTexts();

// one shared «cloud» for the devices of a test
function cloudServer() {
  const rows = new Map();
  return {
    rows,
    handle(op, list) {
      if (op === 'fetch') return [...rows.values()];
      let saved = 0;
      for (const r of list) {
        const old = rows.get(r.id);
        if (old && old.changed_at >= r.changed_at) continue;
        rows.set(r.id, r.deleted ? { id: r.id, level: r.level, section: r.section, position: 0, title: '', note: '', tpl: null, links: [], deleted: true, changed_at: r.changed_at }
          : { position: 0, note: '', tpl: null, links: [], ...r, deleted: false });
        saved++;
      }
      return { ok: true, saved, skipped: list.length - saved, limit: false };
    }
  };
}
async function coachDevice(browser, server, opts) {
  const ctx = await browser.newContext(opts || {});
  const page = await ctx.newPage();
  await page.exposeFunction('__topicsServer', (op, list) => server.handle(op, list || []));
  await fakeCloud(page, 'coach');
  await page.addInitScript(() => {
    const a = window.__tetradCloudTest.api;
    a.fetchTopics = async () => window.__topicsServer('fetch');
    a.pushTopics = async (rows) => { window.__cloudLog.push(['pushTopics', rows.length]); return window.__topicsServer('push', rows); };
  });
  const errors = await openApp(page);
  await expect(page.locator('.secnav-i[data-sec="topics"]')).toBeVisible();
  return { ctx, page, errors };
}
async function rename(page, from, to) {
  if (!(await page.locator('[data-tp="edit"].on').count())) await page.locator('[data-tp="edit"]').click();
  await row(page, from).locator('[data-tp="rename"]').click();
  await page.locator('#tp-title').fill(to);
  await page.locator('#tp-save').click();
  await expect(row(page, to)).toBeVisible();
}
// back to «Темы» (the app syncs when the section is opened, as after coming back to the app)
async function reopen(page) {
  await page.locator('.secnav-i[data-sec="tetrad"]').click();
  await goTopics(page);
}
const saved = (page) => expect(page.locator('#tp-cloud')).toContainText('сохранены');

test('two devices of one coach: changes, a conflict (the later one wins), a deletion and the order go both ways', async ({ browser }) => {
  const server = cloudServer();
  const A = await coachDevice(browser, server), B = await coachDevice(browser, server);
  await goTopics(A.page); await goTopics(B.page);
  await saved(A.page); await saved(B.page);
  expect(server.rows.size).toBe(0); // the untouched template is not uploaded

  // A renames a topic and adds one; B gets both, once
  await rename(A.page, 'Мат ферзём', 'Мат ферзём (A)');
  await A.page.locator('.tp-sec[data-sec="tactics"] [data-tp="add"]').click();
  await A.page.locator('#tp-title').fill('Своя тема A');
  await A.page.locator('#tp-save').click();
  await saved(A.page);
  expect(server.rows.size).toBe(2);
  await reopen(B.page);
  await expect(row(B.page, 'Мат ферзём (A)')).toBeVisible();
  await expect(row(B.page, 'Своя тема A')).toHaveCount(1);

  // the same topic on both: B changes it later -> B's title everywhere
  await rename(A.page, 'Мат ферзём (A)', 'Раньше');
  await saved(A.page);
  await rename(B.page, 'Мат ферзём (A)', 'Позже'); // B has not seen «Раньше» yet
  await saved(B.page);
  await reopen(A.page);
  await expect(row(A.page, 'Позже')).toBeVisible();
  await expect(row(A.page, 'Раньше')).toHaveCount(0);

  // B deletes A's topic; A moves a topic down: both see both
  await B.page.locator('[data-tp="edit"].on').waitFor();
  await row(B.page, 'Своя тема A').locator('[data-tp="del"]').click();
  await B.page.locator('#tp-yes').click();
  await saved(B.page);
  if (!(await A.page.locator('[data-tp="edit"].on').count())) await A.page.locator('[data-tp="edit"]').click();
  await row(A.page, 'Позже').locator('[data-tp="down"]').click();
  await saved(A.page);
  await reopen(A.page); await reopen(B.page);
  await expect(row(A.page, 'Своя тема A')).toHaveCount(0);
  await expect(row(B.page, 'Своя тема A')).toHaveCount(0);
  expect(await tactics(A.page)).toEqual(await tactics(B.page));

  // the coach's own records stay on the device: only ids and titles went to the cloud
  for (const r of server.rows.values()) expect(Object.keys(r).sort()).toEqual(['changed_at', 'deleted', 'id', 'level', 'links', 'note', 'position', 'section', 'title', 'tpl']);
  expect(A.errors).toEqual([]); expect(B.errors).toEqual([]);
  await A.ctx.close(); await B.ctx.close();
});

test('phone 375: a linked puzzle reaches the other device with its title; the line about the cloud fits', async ({ browser }) => {
  const server = cloudServer();
  const A = await coachDevice(browser, server, PHONE), B = await coachDevice(browser, server, PHONE);
  await goTopics(A.page);
  await row(A.page, 'Мат ферзём').locator('.tp-open').click();
  await A.page.locator('.tp-card [data-tp="pickitems"]').click();
  await A.page.locator('#tp-q').fill('мат в один');
  await A.page.locator('#tp-pick input[type="checkbox"]').first().check();
  await A.page.locator('#tp-addsel').click();
  await expect(A.page.locator('.tp-card .tp-link')).toHaveCount(1);
  await A.page.locator('.tp-card [data-tp="back"]').click();
  await saved(A.page);
  expect(await A.page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(375);
  if (SHOTS) await A.page.screenshot({ path: SHOTS + '/phone-cloud.png' });
  // the other phone: the sample book exists there too (same ids) -> the link opens; a book only on A would show its title
  await goTopics(B.page);
  await expect(row(B.page, 'Мат ферзём').locator('.tp-badge')).toHaveText('1');
  await row(B.page, 'Мат ферзём').locator('.tp-open').click();
  await expect(B.page.locator('.tp-card .tp-link')).toHaveCount(1);
  await expect(B.page.locator('.tp-card .tp-link')).toContainText('Мат в один');
  const link = [...server.rows.values()][0].links[0];
  expect(link).toMatchObject({ k: 'item', t: expect.stringContaining('Мат в один') });
  expect(Object.keys(link).sort()).toEqual(['b', 'i', 'k', 't']);
  expect(await B.page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(375);
  expect(A.errors).toEqual([]); expect(B.errors).toEqual([]);
  await A.ctx.close(); await B.ctx.close();
});

test('before the SQL: the cloud has no topics table — topics work locally, no errors, a calm line', async ({ page }) => {
  await fakeCloud(page, 'coach');
  await page.addInitScript(() => {
    const a = window.__tetradCloudTest.api;
    a.fetchTopics = async () => null; a.pushTopics = async () => null; // what api.js returns for a missing table / function
  });
  const errors = await openApp(page);
  await goTopics(page);
  await expect(page.locator('#tp-cloud')).toContainText('только на этом устройстве');
  await page.locator('[data-tp="edit"]').click();
  await row(page, 'Мат ферзём').locator('[data-tp="rename"]').click();
  await page.locator('#tp-title').fill('Мат ферзём и королём');
  await page.locator('#tp-save').click();
  await page.reload();
  await goTopics(page);
  await expect(row(page, 'Мат ферзём и королём')).toBeVisible();
  expect(errors).toEqual([]);
});

test('library copy («Данные»): topics are in the file', async ({ page }) => {
  await fakeCloud(page, 'coach');
  const errors = await openApp(page);
  await goTopics(page);
  await page.locator('[data-tp="edit"]').click();
  await row(page, 'Мат ферзём').locator('[data-tp="rename"]').click();
  await page.locator('#tp-title').fill('Для копии');
  await page.locator('#tp-save').click();
  await page.locator('.secnav-i[data-sec="profile"]').click();
  await page.locator('#btn-data').click();
  const [dl] = await Promise.all([page.waitForEvent('download'), page.locator('#dt-backup').click()]);
  const file = JSON.parse(await (await dl.createReadStream()).toArray().then((b) => Buffer.concat(b).toString('utf8')));
  expect(file.topics.id).toBe('__topics');
  expect(file.topics.topics.some((t) => t.title === 'Для копии')).toBe(true);
  expect(file.books.some((b) => b.id === '__topics')).toBe(false);
  expect(errors).toEqual([]);
});

test('student: an assigned set shows the topic it was given from', async ({ browser }) => {
  const ctx = await browser.newContext(PHONE);
  const page = await ctx.newPage();
  await fakeCloud(page, 'student');
  await page.addInitScript((F) => {
    window.__tetradCloudTest.api.fetchAssigned = async () => ({ sets: [{ id: 'T1', title: 'Домашка к среде', source: 'Учебник', topic: 'Связка', created_at: new Date().toISOString(), allow_solution: false,
      set_items: [{ id: 't0', position: 0, kind: 'puzzle', title: 'Задача 1', start_fen: F, movetext: '1. Rd8#' }] }], progress: [] });
  }, FEN);
  const errors = await openApp(page);
  await page.locator('.secnav-i[data-sec="tasks"]').click();
  const card = page.locator('.task-set', { hasText: 'Домашка к среде' });
  await expect(card.locator('.ts-topic')).toHaveText('Тема: Связка');
  if (SHOTS) await page.screenshot({ path: SHOTS + '/phone-student-topic.png' });
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(375);
  expect(errors).toEqual([]);
  await ctx.close();
});

test('coach invitation: the link opens the account dialog; after the sign-in the token is spent and the user is a coach', async ({ page }) => {
  const TOKEN = 'AbCdEfGhIjKlMnOpQrStUvWxYz012345';
  await fakeCloud(page, 'none', { signedOut: true });
  await page.addInitScript(() => {
    const a = window.__tetradCloudTest.api, log = window.__cloudLog;
    let role = 'none', signed = false;
    a.session = async () => (signed ? { user: { id: 'u-new', is_anonymous: false } } : null);
    a.whoami = async () => (role === 'coach' ? { role: 'coach', display_name: 'Айгерим' } : { role: 'none' });
    a.coachSignIn = async () => { signed = true; log.push(['signIn']); return {}; };
    a.becomeCoach = async () => { log.push(['becomeCoach']); return { ok: false, error: 'not_allowed' }; };
    a.acceptCoachInvite = async (t) => { log.push(['accept', t]); role = 'coach'; return { ok: true }; };
    a.isAdmin = async () => false;
  });
  const errors = await openApp(page, './#coach-invite=' + TOKEN);
  await expect(page.locator('#acc-invited')).toBeVisible();
  await expect(page.locator('#acc-invited li')).toHaveCount(3); // the steps for a new coach
  expect(await page.evaluate(() => location.hash)).toBe('#/profile'); // the token left the address bar
  await page.locator('#acc-email').fill('new@example.com');
  await page.locator('#acc-pass').fill('long-password-1');
  await page.locator('#acc-in').click();
  await expect(page.locator('.modal .status.good')).toContainText('Вы тренер');
  expect(await page.evaluate(() => window.__cloudLog.filter((x) => x[0] !== 'overview'))).toEqual([['signIn'], ['accept', TOKEN]]);
  expect(await page.evaluate(() => localStorage.getItem('st.coachInvite'))).toBe(null);
  await expect(page.locator('#btn-coaches')).toBeHidden(); // not the administrator
  expect(errors).toEqual([]);
});

test('coach invitation: the e-mail confirmed in another browser (no token on this device) — the account keeps the invitation', async ({ page }) => {
  const TOKEN = 'AbCdEfGhIjKlMnOpQrStUvWxYz012345';
  await fakeCloud(page, 'none', { signedOut: true });
  await page.addInitScript((T) => {
    const a = window.__tetradCloudTest.api, log = window.__cloudLog;
    let role = 'none', signed = false, meta = { coach_invite: T };
    a.session = async () => (signed ? { user: { id: 'u-new', is_anonymous: false, user_metadata: meta } } : null);
    a.accountInvite = async () => (signed && typeof meta.coach_invite === 'string' ? meta.coach_invite : null);
    a.dropAccountInvite = async () => { log.push(['drop']); meta = {}; };
    a.whoami = async () => (role === 'coach' ? { role: 'coach', display_name: 'Айгерим' } : { role: 'none' });
    a.coachSignIn = async () => { signed = true; log.push(['signIn']); return {}; };
    a.becomeCoach = async () => { log.push(['becomeCoach']); return { ok: false, error: 'not_allowed' }; };
    a.acceptCoachInvite = async (t) => { log.push(['accept', t]); role = 'coach'; return { ok: true }; };
    a.isAdmin = async () => false;
  }, TOKEN);
  const errors = await openApp(page, './#/profile');
  expect(await page.evaluate(() => localStorage.getItem('st.coachInvite'))).toBe(null);
  await page.locator('.secnav-i[data-sec="profile"]').click();
  await page.locator('#btn-account').click();
  await page.locator('#acc-email').fill('new@example.com');
  await page.locator('#acc-pass').fill('long-password-1');
  await page.locator('#acc-in').click();
  await expect(page.locator('.modal .status.good')).toContainText('Вы тренер');
  expect(await page.evaluate(() => window.__cloudLog.filter((x) => x[0] !== 'overview'))).toEqual([['signIn'], ['accept', TOKEN], ['drop']]);
  expect(errors).toEqual([]);
});

test('administrator: «Профиль → Тренеры» — a one-time link, coaches and invitations, revoke', async ({ page }) => {
  await fakeCloud(page, 'coach');
  await page.addInitScript(() => {
    const a = window.__tetradCloudTest.api, log = window.__cloudLog, now = Date.now();
    const invites = [{ id: 'i1', note: 'Клуб', created_ms: now - 864e5, expires_ms: now + 6 * 864e5, used_ms: null, revoked_ms: null, used_by: null, used_email: null, status: 'open' },
      { id: 'i0', note: '', created_ms: now - 3 * 864e5, expires_ms: now + 4 * 864e5, used_ms: now - 2 * 864e5, used_by: 'Айгерим', used_email: 'a@example.com', status: 'used' }];
    a.isAdmin = async () => true;
    a.adminCoaches = async () => ({ ok: true, coaches: [{ name: 'Тренер Тест', email: 'me@example.com', since_ms: now - 30 * 864e5, me: true }, { name: 'Айгерим', email: 'a@example.com', since_ms: now - 2 * 864e5, me: false }], invites: JSON.parse(JSON.stringify(invites)) });
    a.adminCreateInvite = async (note) => { log.push(['create', note]); invites.unshift({ id: 'i2', note, created_ms: Date.now(), expires_ms: Date.now() + 7 * 864e5, status: 'open' }); return { ok: true, id: 'i2', token: 'ZyXwVuTsRqPoNmLkJiHgFeDcBa987654', expires_ms: Date.now() + 7 * 864e5 }; };
    a.adminRevokeInvite = async (id) => { log.push(['revoke', id]); invites.find((i) => i.id === id).status = 'revoked'; return { ok: true }; };
  });
  const errors = await openApp(page);
  page.removeAllListeners('dialog');
  page.on('dialog', (d) => d.accept()); // «Отозвать приглашение?»
  await page.locator('.secnav-i[data-sec="profile"]').click();
  await expect(page.locator('#btn-coaches')).toBeVisible();
  await page.locator('#btn-coaches').click();
  await expect(page.locator('#ci-coaches .ci-row')).toHaveCount(2);
  await expect(page.locator('#ci-invites .ci-row')).toHaveCount(2);
  await expect(page.locator('#ci-invites')).toContainText('Использовано: Айгерим');
  await page.locator('#ci-note').fill('Асель');
  await page.locator('#ci-make').click();
  await expect(page.locator('#ci-url')).toHaveValue(/#coach-invite=ZyXwVuTsRqPoNmLkJiHgFeDcBa987654$/);
  // the message for the new coach: the link and the steps
  const msg = await page.locator('#ci-msg-text').textContent();
  expect(msg).toContain('#coach-invite=ZyXwVuTsRqPoNmLkJiHgFeDcBa987654');
  expect(msg).toMatch(/Зарегистрироваться[\s\S]*Спам[\s\S]*Войти[\s\S]*Первые шаги/);
  await expect(page.locator('#ci-copy-msg')).toBeVisible();
  await expect(page.locator('#ci-invites .ci-row')).toHaveCount(3);
  if (SHOTS) await page.screenshot({ path: SHOTS + '/admin-coaches.png' });
  await page.locator('[data-revoke="i1"]').click();
  await expect(page.locator('#ci-invites [data-inv="i1"]')).toContainText('Отозвано');
  expect(await page.evaluate(() => window.__cloudLog.filter((x) => x[0] === 'create' || x[0] === 'revoke'))).toEqual([['create', 'Асель'], ['revoke', 'i1']]);
  expect(await page.locator('.modal').innerText()).not.toMatch(/Тимур|Алия|Ерлан/); // no students in it
  expect(errors).toEqual([]);
});

test('another coach signs in on the same device: their own topics; the first coach\'s list is kept for them', async ({ page }) => {
  const server = cloudServer();
  await page.exposeFunction('__topicsServer', (op, list) => server.handle(op, list || []));
  await fakeCloud(page, 'coach');
  await page.addInitScript(() => {
    const a = window.__tetradCloudTest.api;
    window.__uid = 'coach-1';
    a.session = async () => ({ user: { id: window.__uid } });
    // each coach has an own cloud: the second one starts empty
    a.fetchTopics = async () => (window.__uid === 'coach-1' ? window.__topicsServer('fetch') : []);
    a.pushTopics = async (rows) => (window.__uid === 'coach-1' ? window.__topicsServer('push', rows) : { ok: true, saved: rows.length, skipped: 0, limit: false });
  });
  const errors = await openApp(page);
  await goTopics(page);
  await rename(page, 'Мат ферзём', 'Тема первого тренера');
  await saved(page);
  // the second coach (the role stays «coach»; only the account changes)
  await page.evaluate(() => { window.__uid = 'coach-2'; });
  await reopen(page);
  await expect(row(page, 'Мат ферзём')).toBeVisible();
  await expect(row(page, 'Тема первого тренера')).toHaveCount(0);
  // the first coach again: their list is back
  await page.evaluate(() => { window.__uid = 'coach-1'; });
  await reopen(page);
  await expect(row(page, 'Тема первого тренера')).toBeVisible();
  expect(server.rows.size).toBe(1);
  expect(errors).toEqual([]);
});

test('administrator: deletes a coach after the confirmation; the list updates; not yourself', async ({ page }) => {
  await fakeCloud(page, 'coach');
  await page.addInitScript(() => {
    const a = window.__tetradCloudTest.api, log = window.__cloudLog, now = Date.now();
    const coaches = [{ user_id: 'u-me', name: 'Тренер Тест', email: 'me@example.com', since_ms: now - 30 * 864e5, me: true, students: 5 },
      { user_id: 'u-t1', name: 'Тест Один', email: 't1@example.com', since_ms: now - 2 * 864e5, me: false, students: 2 },
      { user_id: 'u-t2', name: 'Тест Два', email: 't2@example.com', since_ms: now - 864e5, me: false, students: 0 }];
    a.isAdmin = async () => true;
    a.adminCoaches = async () => ({ ok: true, coaches: JSON.parse(JSON.stringify(coaches)), invites: [] });
    a.adminDeleteCoach = async (id) => {
      log.push(['delete', id]);
      const i = coaches.findIndex((c) => c.user_id === id);
      if (i < 0) return { ok: false, error: 'not_found' };
      const n = coaches[i].students; coaches.splice(i, 1);
      return { ok: true, students: n };
    };
  });
  const errors = await openApp(page);
  page.removeAllListeners('dialog');
  const asked = [];
  let answer = false;
  page.on('dialog', (d) => { asked.push(d.message()); return answer ? d.accept() : d.dismiss(); });
  await page.locator('.secnav-i[data-sec="profile"]').click();
  await page.locator('#btn-coaches').click();
  await expect(page.locator('#ci-coaches .ci-row')).toHaveCount(3);
  await expect(page.locator('#ci-coaches [data-del-coach]')).toHaveCount(2); // not for yourself
  await expect(page.locator('#ci-coaches [data-coach="u-me"] [data-del-coach]')).toHaveCount(0);
  await expect(page.locator('#ci-coaches [data-coach="u-t1"]')).toContainText('учеников: 2');
  // «Отмена»: nothing is sent
  await page.locator('[data-del-coach="u-t1"]').click();
  expect(asked).toEqual(['Удалить тренера Тест Один (t1@example.com)? Удалятся его ученики (2), наборы, темы, уроки и партии. Почта освободится — по ней можно зарегистрироваться заново. Отменить нельзя.']);
  await expect(page.locator('#ci-coaches .ci-row')).toHaveCount(3);
  // «OK»: deleted, a toast, the list without the coach
  answer = true;
  await page.locator('[data-del-coach="u-t1"]').click();
  await expect(page.locator('#ci-coaches .ci-row')).toHaveCount(2);
  await expect(page.locator('#ci-coaches')).not.toContainText('t1@example.com');
  await expect(page.locator('h4', { hasText: 'Тренеры (2)' })).toBeVisible();
  await expect(page.locator('#toast')).toContainText('Тренер Тест Один удалён. Почта t1@example.com свободна.');
  if (SHOTS) await page.screenshot({ path: SHOTS + '/admin-delete-coach.png' });
  expect(await page.evaluate(() => window.__cloudLog.filter((x) => x[0] === 'delete'))).toEqual([['delete', 'u-t1']]);
  expect(errors).toEqual([]);
});

test('administrator: before the SQL the delete function is missing — a clear line, no crash', async ({ page }) => {
  await fakeCloud(page, 'coach');
  await page.addInitScript(() => {
    const a = window.__tetradCloudTest.api;
    a.isAdmin = async () => true;
    a.adminCoaches = async () => ({ ok: true, coaches: [{ user_id: 'u-me', name: 'Я', email: 'me@example.com', me: true, students: 0 },
      { user_id: 'u-t1', name: 'Тест', email: 't1@example.com', me: false, students: 1 }], invites: [] });
    a.adminDeleteCoach = async () => ({ ok: false, error: 'no_delete' }); // what api.js returns for a missing function
  });
  const errors = await openApp(page);
  page.removeAllListeners('dialog');
  page.on('dialog', (d) => d.accept());
  await page.locator('.secnav-i[data-sec="profile"]').click();
  await page.locator('#btn-coaches').click();
  await page.locator('[data-del-coach="u-t1"]').click();
  await expect(page.locator('#ci-st')).toContainText('выполните новый SQL');
  await expect(page.locator('#ci-coaches .ci-row')).toHaveCount(2);
  expect(errors).toEqual([]);
});
