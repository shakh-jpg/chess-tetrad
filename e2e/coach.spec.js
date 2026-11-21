// Coach tools (stage 6) end to end, without a real Supabase project: the app gets a fake cloud API
// (window.__tetradCloudTest = { api }) injected before it starts. What is tested is the app's own
// logic and UI: statistics, parents' report, cloud copy, consent, first-steps tips, phone layout,
// and on the student side that a finished attempt is queued and uploaded.
// Names and data are invented.
import { test, expect } from '@playwright/test';
import fs from 'node:fs';
import path from 'node:path';
import { openApp, move } from './helpers.js';

const FEN = '6k1/5ppp/8/8/8/8/5PPP/3R2K1 w - - 0 1';
const SHOTS = process.env.STAGE6_SHOTS || ''; // folder for report screenshots (optional)

// Installs the fake cloud. role: 'coach' | 'student'. Everything the API receives is logged in window.__cloudLog.
async function fakeCloud(page, role) {
  await page.addInitScript(({ role, FEN }) => {
    const DAY = 864e5, now = Date.now(), iso = (t) => new Date(t).toISOString();
    const log = window.__cloudLog = [];
    const students = [
      { id: 's1', nick: 'Тимур', bound_at: iso(now - 30 * DAY), last_seen_at: iso(now - DAY), has_password: true, consent_at: iso(now - 30 * DAY) },
      { id: 's2', nick: 'Алия', bound_at: iso(now - 20 * DAY), last_seen_at: iso(now - 3 * DAY), has_password: false, consent_at: null },
      { id: 's3', nick: 'Ерлан', bound_at: null, last_seen_at: null, has_password: false, consent_at: iso(now - DAY) }
    ];
    const sets = [{ id: 'A', title: 'Мат в 1 ход', source: 'Учебник', created_at: iso(now - 25 * DAY) }, { id: 'B', title: 'Двойной удар', source: 'Учебник', created_at: iso(now - 10 * DAY) }];
    const items = [];
    for (let i = 0; i < 10; i++) items.push({ id: 'a' + i, set_id: 'A', position: i, kind: 'puzzle', title: 'Задача ' + (i + 1), start_fen: FEN, movetext: '1. Rd8#' });
    for (let i = 0; i < 6; i++) items.push({ id: 'b' + i, set_id: 'B', position: i, kind: 'puzzle', title: 'Вилка ' + (i + 1), start_fen: FEN, movetext: '1. Rd8#' });
    const assignments = [{ set_id: 'A', student_id: 's1' }, { set_id: 'B', student_id: 's1' }, { set_id: 'A', student_id: 's2' }];
    const progress = [], attempts = [];
    let k = 0;
    const add = (sid, item, res, daysAgo, mistakes) => {
      progress.push({ student_id: sid, item_id: item, n: 1, ok: res === 'fail' ? 0 : 1, res, due_at: iso(now + (res === 'fail' ? 0 : (daysAgo > 5 ? -DAY : 3 * DAY))), last_at: iso(now - daysAgo * DAY) });
      attempts.push({ id: 'x' + (k++), student_id: sid, item_id: item, result: res, mistakes, hints: 0, seconds: 30 + mistakes * 20, at: iso(now - daysAgo * DAY - 3600e3) });
    };
    ['a0', 'a1', 'a2', 'a3', 'a4', 'a5', 'a6'].forEach((it, i) => add('s1', it, i % 3 ? 'clean' : 'help', i * 3, i % 3 ? 0 : 2));
    add('s1', 'b0', 'fail', 2, 3); add('s1', 'b1', 'clean', 1, 0); add('s1', 'b2', 'help', 0, 1);
    add('s2', 'a0', 'clean', 4, 0); add('s2', 'a1', 'fail', 12, 4);

    const api = {
      session: async () => ({ user: { id: 'coach-1' } }),
      onAuthChange: () => {},
      whoami: async () => role === 'coach' ? { role: 'coach', display_name: 'Тренер Тест' } : { role: 'student', student_id: 's1', nick: 'Тимур', coach_name: 'Тренер Тест' },
      coachOverview: async () => { log.push(['overview']); return JSON.parse(JSON.stringify({ students, sets, assignments, items, progress, attempts, missing: [] })); },
      coachBackup: async () => ({ coach: { display_name: 'Тренер Тест' }, students: students.map((s) => Object.assign({ user_id: 'DEVICE-' + s.id }, s)), sets, items, assignments, progress, attempts, lessons: [] }),
      createStudent: async (nick, consent) => { log.push(['createStudent', nick, consent]); return consent === true ? { ok: true, student_id: 's9', nick, code: 'ABCD-EFGH-JKMN' } : { ok: false, error: 'consent_required' }; },
      setParentConsent: async (sid) => { log.push(['consent', sid]); students.find((s) => s.id === sid).consent_at = new Date().toISOString(); return { ok: true }; },
      reissueInvite: async () => ({ ok: true, code: 'ABCD-EFGH-JKMN' }),
      deleteStudent: async () => null,
      signOut: async () => null,
      // student side
      fetchAssigned: async () => ({ sets: [{ id: 'A', title: 'Мат в 1 ход', source: 'Учебник', created_at: iso(now - 25 * DAY), allow_solution: false,
        set_items: [{ id: 'a0', position: 0, kind: 'puzzle', title: 'Задача 1', start_fen: FEN, movetext: '1. Rd8#' }] }], progress: [] }),
      pushProgress: async (rows) => { log.push(['progress', rows]); return rows.length; },
      pushAttempts: async (rows) => { log.push(['attempts', rows]); return rows.length; },
      myStudentLogin: async () => null
    };
    window.__tetradCloudTest = { api };
    if (role === 'student') localStorage.setItem('st.cloud', 'true');
  }, { role, FEN });
}

// console errors of the page (the app must not log any during these flows)
function consoleErrors(page) {
  const list = [];
  page.on('console', (m) => { if (m.type() === 'error') list.push(m.text()); });
  return list;
}

async function openAccount(page) {
  const vp = page.viewportSize();
  if (vp && vp.width < 900) await page.locator('#btn-menu').click();
  await page.locator('#btn-account').click();
  await expect(page.locator('#acc-body')).toBeVisible();
}

async function shot(page, name) {
  if (!SHOTS) return;
  fs.mkdirSync(SHOTS, { recursive: true });
  await page.screenshot({ path: path.join(SHOTS, name), fullPage: false });
}

test('coach: tips, group and student statistics, parents report, consent, cloud copy', async ({ page }, info) => {
  await fakeCloud(page, 'coach');
  const cerr = consoleErrors(page);
  const errors = await openApp(page);
  await page.evaluate(() => { navigator.clipboard.writeText = async (t) => { window.__copied = t; }; });
  await openAccount(page);
  const body = page.locator('#acc-body');

  // first steps: shown, three of four done (students, a student joined, a set assigned)
  await expect(body.locator('#cv-tips')).toBeVisible();
  await expect(body.locator('#cv-tips li.done')).toHaveCount(3);
  // group summary with a 28-day chart
  await expect(body.locator('.cv-group')).toContainText('Группа');
  await expect(body.locator('.cv-group svg g')).toHaveCount(28);
  await expect(body.locator('.cv-group')).toContainText('пора повторить');
  // students list: progress and the missing consent
  await expect(body.locator('.acc-row')).toHaveCount(3);
  await expect(body.locator('.acc-row[data-sid="s1"]')).toContainText('решено 9 из 16');
  await expect(body.locator('.acc-row[data-sid="s2"]')).toContainText('согласие не отмечено');
  await expect(body.locator('.acc-row[data-sid="s1"]')).not.toContainText('согласие не отмечено');
  await shot(page, 'coach-overview-' + info.project.name + '.png');

  // tips: close -> gone, «Показать подсказки снова» -> back
  await body.locator('#cv-tips-close').click();
  await expect(body.locator('#cv-tips')).toHaveCount(0);
  await body.locator('#cv-tips-show').click();
  await expect(body.locator('#cv-tips')).toBeVisible();
  await body.locator('#cv-tips-close').click();

  // mark consent for a student added earlier
  await page.evaluate(() => { window.confirm = () => true; }); // openApp() dismisses real dialogs
  await body.locator('[data-consent="s2"]').click();
  await expect(body.locator('.acc-row[data-sid="s2"]')).not.toContainText('согласие не отмечено');

  // add a student: no consent tick -> the button is disabled; with it -> code
  await body.locator('#acc-add').click();
  await expect(body.locator('#acc-create')).toBeDisabled();
  await body.locator('#acc-nick').fill('Новенький');
  await body.locator('#acc-consent').check();
  await body.locator('#acc-create').click();
  await expect(body.locator('.acc-code')).toContainText('ABCD-EFGH-JKMN');
  expect(await page.evaluate(() => window.__cloudLog.filter((x) => x[0] === 'createStudent'))).toEqual([['createStudent', 'Новенький', true]]);
  await body.locator('#acc-done').click();

  // one student's statistics
  await body.locator('[data-stat="s1"]').click();
  await expect(body.locator('.cv-head h4')).toHaveText('Тимур');
  await expect(body.locator('.cv-chart svg g')).toHaveCount(28);
  await expect(body).toContainText('По наборам');
  await expect(body).toContainText('Двойной удар');
  await expect(body).toContainText('Пора повторить');
  await expect(body).toContainText('Где больше всего ошибок');
  await shot(page, 'coach-student-' + info.project.name + '.png');

  // parents report: text with the comment, copy
  await body.locator('#cv-report').click();
  await body.locator('#rp-comment').fill('Хорошо считает варианты.');
  const text = await body.locator('#rp-text').innerText();
  expect(text).toContain('отчёт за неделю — Тимур');
  expect(text).toContain('Комментарий тренера:\nХорошо считает варианты.');
  expect(text).toContain('Тренер Тренер Тест');
  await expect(body.locator('#rp-tg')).toHaveAttribute('href', /^https:\/\/t\.me\/share\/url\?url=.*&text=/);
  await expect(body.locator('#rp-wa')).toHaveAttribute('href', /^https:\/\/wa\.me\/\?text=/);
  await body.locator('#rp-copy').click();
  await expect.poll(() => page.evaluate(() => window.__copied || '')).toContain('Хорошо считает варианты.');
  await shot(page, 'coach-report-' + info.project.name + '.png');

  // back to the list, download the cloud copy
  await body.locator('#cv-back').click();
  const [download] = await Promise.all([page.waitForEvent('download'), body.locator('#acc-backup').click()]);
  const file = path.join(info.outputDir, 'cloud-copy.json');
  await download.saveAs(file);
  const copy = fs.readFileSync(file, 'utf8');
  expect(JSON.parse(copy)).toMatchObject({ app: 'shakhmatnaya-tetrad-cloud', version: 1 });
  expect(copy).not.toContain('DEVICE-');
  expect(copy).not.toContain('user_id');

  // open the copy: statistics in view mode, sets go to the library
  const chooser = page.waitForEvent('filechooser');
  await body.locator('#acc-restore').click();
  await (await chooser).setFiles(file);
  await expect(body.locator('.cv-copy')).toContainText('Учеников: 3, наборов: 2 (записей 16)');
  await expect(body.locator('.cv-copy [data-stat]')).toHaveCount(0);
  await body.locator('#cc-import').click();
  await page.locator('.modal [data-close]').last().click();
  await expect(page.locator('#books')).toContainText('Мат в 1 ход (из копии облака)');
  expect(errors).toEqual([]);
  expect(cerr).toEqual([]);
});

test('coach on a phone (375×812): nothing is cut off', async ({ browser }, info) => {
  const context = await browser.newContext({ viewport: { width: 375, height: 812 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true });
  const page = await context.newPage();
  await fakeCloud(page, 'coach');
  const errors = await openApp(page);
  await openAccount(page);
  const modal = page.locator('.modal');
  await expect(modal.locator('.cv-group')).toBeVisible();
  // no horizontal overflow inside the dialog, every button fits
  const overflow = async () => page.evaluate(() => {
    const m = document.querySelector('.modal');
    const bad = [];
    m.querySelectorAll('button, .cv-tile, .cv-set, .acc-row, svg, pre, a.btn').forEach((el) => {
      const r = el.getBoundingClientRect(), mr = m.getBoundingClientRect();
      if (r.width && (r.right > mr.right + 1 || r.left < mr.left - 1)) bad.push(el.tagName + '.' + el.className + ':' + (el.textContent || '').slice(0, 30));
    });
    return { scroll: m.scrollWidth - m.clientWidth, bad };
  });
  expect(await overflow()).toEqual({ scroll: 0, bad: [] });
  await shot(page, 'phone-coach-overview.png');
  await modal.locator('.cv-group').scrollIntoViewIfNeeded();
  await shot(page, 'phone-coach-group.png');
  await modal.locator('.acc-list').scrollIntoViewIfNeeded();
  await shot(page, 'phone-coach-list.png');
  await modal.locator('[data-stat="s1"]').click();
  await modal.locator('#cv-report').click();
  expect(await overflow()).toEqual({ scroll: 0, bad: [] });
  await modal.locator('#cv-panel').scrollIntoViewIfNeeded();
  await shot(page, 'phone-coach-report.png');
  await modal.locator('#rp-close').click();
  await modal.evaluate((m) => { m.scrollTop = 0; });
  await shot(page, 'phone-coach-student.png');
  await page.emulateMedia({ colorScheme: 'dark' });
  await shot(page, 'phone-coach-student-dark.png');
  expect(errors).toEqual([]);
  await context.close();
  void info;
});

test('student: a finished attempt in a coach set is uploaded with mistakes and time', async ({ page }) => {
  await fakeCloud(page, 'student');
  const cerr = consoleErrors(page);
  const errors = await openApp(page);
  // the assigned set arrives by the automatic sync
  await expect(page.locator('#books')).toContainText('Мат в 1 ход');
  await page.locator('#books .book-main', { hasText: 'Мат в 1 ход' }).click();
  await page.locator('#items .it-main', { hasText: 'Задача 1' }).click();
  await move(page, 'd1', 'd7'); // wrong
  await expect(page.locator('.ban:not(#livebar)')).toContainText('Ошибок: 1');
  await move(page, 'd1', 'd8'); // mate
  await expect(page.locator('.ban:not(#livebar)')).toContainText('решена');
  await expect.poll(() => page.evaluate(() => (window.__cloudLog.find((x) => x[0] === 'attempts') || [])[1] || null), { timeout: 10000 })
    .toMatchObject([{ item_id: 'a0', result: 'help', mistakes: 1, hints: 0 }]);
  const row = await page.evaluate(() => window.__cloudLog.find((x) => x[0] === 'attempts')[1][0]);
  expect(row.id).toMatch(/^[0-9a-f-]{36}$/);
  expect(row.seconds).toBeGreaterThanOrEqual(0);
  expect(Object.keys(row).sort()).toEqual(['at', 'hints', 'id', 'item_id', 'mistakes', 'result', 'seconds']);
  // progress went first
  const order = await page.evaluate(() => window.__cloudLog.map((x) => x[0]).filter((x) => x === 'progress' || x === 'attempts'));
  expect(order).toEqual(['progress', 'attempts']);
  expect(errors).toEqual([]);
  expect(cerr).toEqual([]);
});
