// Coach tools («Ученики») end to end, without a real Supabase project: the app gets a fake cloud API
// (window.__tetradCloudTest = { api }, see helpers.js) injected before it starts. What is tested is the
// app's own logic and UI: statistics, the student's card and games, parents' report, cloud copy,
// consent, first-steps tips, phone layout, and on the student side that a finished attempt and a
// recorded game are queued and uploaded. Names and data are invented.
import { test, expect } from '@playwright/test';
import fs from 'node:fs';
import path from 'node:path';
import { openApp, move, goSection, tap, closeModal, fakeCloud, consoleErrors, GAME1 } from './helpers.js';

const SHOTS = process.env.STAGE6_SHOTS || ''; // folder for report screenshots (optional)

async function shot(page, name) {
  if (!SHOTS) return;
  fs.mkdirSync(SHOTS, { recursive: true });
  await page.screenshot({ path: path.join(SHOTS, name), fullPage: false });
}

// «Ученики» of a signed-in coach (the tab appears when the cloud says «coach»)
async function openStudents(page) {
  await expect(page.locator('.secnav-i[data-sec="students"]')).toBeVisible();
  await goSection(page, 'students');
  await expect(page.locator('#students-body .st-wrap')).toBeVisible();
  return page.locator('#students-body');
}

test('coach: tips, group and student statistics, parents report, consent, cloud copy', async ({ page }, info) => {
  await fakeCloud(page, 'coach');
  const cerr = consoleErrors(page);
  const errors = await openApp(page);
  await page.evaluate(() => { navigator.clipboard.writeText = async (t) => { window.__copied = t; }; });
  const body = await openStudents(page);
  await expect(page.locator('#role-chip')).toHaveText('Тренер');
  // («Начать онлайн-урок» on top of this section is tested in live.spec.js: the fake cloud has no lesson backend)

  // first steps: shown, three of four done (students, a student joined, a set assigned)
  await expect(body.locator('#cv-tips')).toBeVisible();
  await expect(body.locator('#cv-tips li.done')).toHaveCount(3);
  // group summary with a 28-day chart
  await expect(body.locator('.cv-group')).toContainText('Группа');
  await expect(body.locator('.cv-group svg g')).toHaveCount(28);
  await expect(body.locator('.cv-group')).toContainText('пора повторить');
  // students list: progress, new games and the missing consent
  await expect(body.locator('.acc-row')).toHaveCount(3);
  await expect(body.locator('.acc-row[data-sid="s1"]')).toContainText('решено 9 из 16');
  await expect(body.locator('.acc-row[data-sid="s1"]')).toContainText('2 новые партии');
  await expect(body.locator('.acc-row[data-sid="s2"]')).toContainText('согласие не отмечено');
  await expect(body.locator('.acc-row[data-sid="s1"]')).not.toContainText('согласие не отмечено');
  await shot(page, 'coach-overview-' + info.project.name + '.png');

  // tips: hide -> gone, «Показать подсказки снова» -> back
  await body.locator('#cv-tips-close').click();
  await expect(body.locator('#cv-tips')).toHaveCount(0);
  await body.locator('#cv-tips-show').click();
  await expect(body.locator('#cv-tips')).toBeVisible();
  await body.locator('#cv-tips-close').click();

  // mark consent for a student added earlier (in the student's card)
  await page.evaluate(() => { window.confirm = () => true; }); // openApp() dismisses real dialogs
  await body.locator('.acc-row[data-sid="s2"]').click();
  await expect(page).toHaveURL(/#\/students\/s2$/);
  await body.locator('#cv-consent').click();
  await expect(body.locator('.acc-row[data-sid="s2"]')).not.toContainText('согласие не отмечено');
  await expect(body.locator('#cv-consent')).toHaveCount(0);

  // add a student: no consent tick -> the button is disabled; with it -> code
  await body.locator('#acc-add').click();
  await expect(body.locator('#acc-create')).toBeDisabled();
  await body.locator('#acc-nick').fill('Новенький');
  await body.locator('#acc-consent').check();
  await body.locator('#acc-create').click();
  await expect(body.locator('.acc-code')).toContainText('ABCD-EFGH-JKMN');
  expect(await page.evaluate(() => window.__cloudLog.filter((x) => x[0] === 'createStudent'))).toEqual([['createStudent', 'Новенький', true]]);
  await body.locator('#acc-done').click();

  // one student's card: statistics by address
  await body.locator('.acc-row[data-sid="s1"]').click();
  await expect(page).toHaveURL(/#\/students\/s1$/);
  await expect(body.locator('.cv-head h4')).toHaveText('Тимур');
  await expect(body.locator('#st-card .cv-chart svg g')).toHaveCount(28); // the card's chart (the group chart is beside it on a wide screen)
  await expect(body).toContainText('По наборам');
  await expect(body).toContainText('Двойной удар');
  await expect(body).toContainText('Пора повторить');
  await expect(body).toContainText('Где больше всего ошибок');
  await shot(page, 'coach-student-' + info.project.name + '.png');

  // «Код и пароль для входа»: explanation, a new code on request
  await body.locator('#cv-code').click();
  await expect(body.locator('#cv-panel')).toContainText('Пароль знает только ученик');
  await body.locator('#cv-newcode').click();
  await expect(body.locator('.acc-code')).toContainText('ABCD-EFGH-JKMN');
  await body.locator('#acc-done').click();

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

  // back to the list (header «Назад»), then the cloud copy in «Профиль → Данные»
  await page.locator('#sec-back').click();
  await expect(page).toHaveURL(/#\/students$/);
  await tap(page, '#btn-data');
  const modal = page.locator('.modal');
  const [download] = await Promise.all([page.waitForEvent('download'), modal.locator('#acc-backup').click()]);
  const file = path.join(info.outputDir, 'cloud-copy.json');
  await download.saveAs(file);
  const copy = fs.readFileSync(file, 'utf8');
  expect(JSON.parse(copy)).toMatchObject({ app: 'shakhmatnaya-tetrad-cloud', version: 1 });
  expect(JSON.parse(copy).games.map((g) => g.movetext)).toContain('1. e4 e5 2. Bc4 Nc6 3. Qh5 Nf6 4. Qxf7#');
  expect(copy).not.toContain('DEVICE-');
  expect(copy).not.toContain('user_id');

  // open the copy: statistics in view mode, sets go to the library
  const chooser = page.waitForEvent('filechooser');
  await modal.locator('#acc-restore').click();
  await (await chooser).setFiles(file);
  await expect(modal.locator('.cv-copy')).toContainText('Учеников: 3, наборов: 2 (записей 16)');
  await expect(modal.locator('.cv-copy')).toContainText('партий учеников: 2');
  await expect(modal.locator('.cv-copy [data-stat]')).toHaveCount(0);
  await modal.locator('#cc-import').click();
  await closeModal(page);
  await expect(page.locator('#books')).toContainText('Мат в 1 ход (из копии облака)');
  expect(errors).toEqual([]);
  expect(cerr).toEqual([]);
});

test('coach: the student\'s games in the card open on the board and can be marked as reviewed', async ({ page }) => {
  await fakeCloud(page, 'coach');
  const cerr = consoleErrors(page);
  const errors = await openApp(page);
  const body = await openStudents(page);
  await body.locator('.acc-row[data-sid="s1"]').click();
  const games = body.locator('#cv-games');
  await expect(games.locator('.badge')).toHaveText('2 новые');
  await expect(games.locator('.sg-row.new')).toHaveCount(2);
  await expect(games.locator('.sg-row').first()).toContainText('Тимур — Айдана, 0-1');
  await expect(games.locator('.sg-row').first()).toContainText('Первенство клуба, 3 тур · сегодня · не разобрана');
  await expect(games.locator('.sg-row').nth(1)).toContainText('Ерлан — Тимур, ½-½');

  // open: the game is on the board («Тетрадь»), in the coach's book «Партии учеников»
  await games.locator(`[data-game="${GAME1}"]`).click();
  await expect(page.locator('#sec-tetrad')).toBeVisible();
  await expect(page).toHaveURL(/#\/tetrad$/);
  await expect(page.locator('#itemtitle')).toContainText('Тимур — Айдана · Первенство клуба, 3 тур');
  await expect(page.locator('#moves .mv')).toHaveCount(7);
  await expect(page.locator('#books .book.on')).toContainText('Партии учеников');
  expect(await page.evaluate(() => window.__cloudLog.filter((x) => x[0] === 'studentGame').map((x) => x[1]))).toEqual([GAME1]);

  // browser «Назад»: the card again; mark the game as reviewed
  await page.goBack();
  await expect(page).toHaveURL(/#\/students\/s1$/);
  await body.locator(`[data-review="${GAME1}"]`).click();
  await expect(games.locator('.badge')).toHaveText('1 новая');
  await expect(body.locator(`[data-review="${GAME1}"]`)).toHaveAttribute('aria-pressed', 'true');
  await expect(games.locator('.sg-row').first()).toContainText('разобрана');
  await expect(body.locator('.acc-row[data-sid="s1"]')).toContainText('1 новая партия');
  expect(await page.evaluate(() => window.__cloudLog.filter((x) => x[0] === 'reviewed'))).toEqual([['reviewed', GAME1, true]]);
  expect(errors).toEqual([]);
  expect(cerr).toEqual([]);
});

test('coach: a cloud without the games migration says so in the card', async ({ page }) => {
  await fakeCloud(page, 'coach', { noGames: true });
  const errors = await openApp(page);
  const body = await openStudents(page);
  await body.locator('.acc-row[data-sid="s1"]').click();
  await expect(body.locator('#cv-games')).toContainText('после обновления облака');
  expect(errors).toEqual([]);
});

test('coach on a phone (375×812): bottom bar, list -> card -> back, nothing is cut off', async ({ browser }) => {
  const context = await browser.newContext({ viewport: { width: 375, height: 812 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true });
  const page = await context.newPage();
  await fakeCloud(page, 'coach');
  const errors = await openApp(page);
  const tabs = page.locator('.secnav-i:visible');
  await expect(tabs).toHaveText(['Тетрадь', 'Добавить', 'Играть', 'Ученики', 'Темы', 'Профиль']);
  const body = await openStudents(page);
  await expect(page.locator('#sec-title')).toHaveText('Ученики');
  await expect(body.locator('.cv-group')).toBeVisible();
  // no horizontal overflow in the section, every button fits and is at least 44 px high
  const check = async () => page.evaluate(() => {
    const sec = document.querySelector('#sec-students'), bad = [], small = [];
    sec.querySelectorAll('button, a, .cv-tile, .cv-set, .acc-row, svg, pre').forEach((el) => {
      const r = el.getBoundingClientRect();
      if (!r.width) return;
      if (r.right > 376 || r.left < -1) bad.push(el.tagName + '.' + el.className + ':' + (el.textContent || '').slice(0, 30));
      if ((el.matches('button') || el.matches('a.btn, a.acc-row')) && r.height < 44) small.push(el.tagName + '.' + el.className + ':' + (el.textContent || '').slice(0, 30) + ' ' + Math.round(r.height));
    });
    return { scroll: document.documentElement.scrollWidth - 375, bad, small };
  });
  expect(await check()).toEqual({ scroll: 0, bad: [], small: [] });
  // the card replaces the list; the header shows the nick and «Назад»
  await body.locator('.acc-row[data-sid="s1"]').click();
  await expect(page.locator('#sec-title')).toHaveText('Тимур');
  await expect(body.locator('.st-listcol')).toBeHidden();
  await expect(body.locator('#cv-games')).toBeVisible();
  await body.locator('#cv-report').click();
  expect(await check()).toEqual({ scroll: 0, bad: [], small: [] });
  await page.locator('#sec-back').click();
  await expect(page.locator('#sec-title')).toHaveText('Ученики');
  await expect(body.locator('.st-listcol')).toBeVisible();
  expect(errors).toEqual([]);
  await context.close();
});

test('student: a finished attempt in a coach set is uploaded with mistakes and time', async ({ page }) => {
  await fakeCloud(page, 'student');
  const cerr = consoleErrors(page);
  const errors = await openApp(page);
  // «Задания» is the student's first section; the assigned set arrives by the automatic sync
  await expect(page.locator('#sec-tasks')).toBeVisible();
  const set = page.locator('.task-set', { hasText: 'Мат в 1 ход' });
  await expect(set).toContainText('0 / 1');
  await expect(set).toContainText('Ещё не начат');
  await set.click();
  await expect(page.locator('#sec-tetrad')).toBeVisible();
  await expect(page.locator('#itemtitle')).toHaveText('Задача 1');
  await expect(page.locator('#items [data-delitem]')).toHaveCount(0); // the coach's puzzles cannot be deleted
  await move(page, 'd1', 'd7'); // wrong
  await expect(page.locator('.ban:not(#livebar):not(#playbar)')).toContainText('Ошибок: 1');
  await move(page, 'd1', 'd8'); // mate
  await expect(page.locator('.ban:not(#livebar):not(#playbar)')).toContainText('решена');
  await expect.poll(() => page.evaluate(() => (window.__cloudLog.find((x) => x[0] === 'attempts') || [])[1] || null), { timeout: 10000 })
    .toMatchObject([{ item_id: 'a0', result: 'help', mistakes: 1, hints: 0 }]);
  const row = await page.evaluate(() => window.__cloudLog.find((x) => x[0] === 'attempts')[1][0]);
  expect(row.id).toMatch(/^[0-9a-f-]{36}$/);
  expect(row.seconds).toBeGreaterThanOrEqual(0);
  expect(Object.keys(row).sort()).toEqual(['at', 'hints', 'id', 'item_id', 'mistakes', 'result', 'seconds']);
  // progress went first
  const order = await page.evaluate(() => window.__cloudLog.map((x) => x[0]).filter((x) => x === 'progress' || x === 'attempts'));
  expect(order).toEqual(['progress', 'attempts']);
  // «Задания» shows the set as solved
  await goSection(page, 'tasks');
  await expect(set).toContainText('1 / 1');
  expect(errors).toEqual([]);
  expect(cerr).toEqual([]);
});

test('student: a recorded game goes to the coach; the screen says so; deleting is undone by «Вернуть»', async ({ page }) => {
  await fakeCloud(page, 'student');
  const cerr = consoleErrors(page);
  const errors = await openApp(page);
  await expect(page.locator('#role-chip')).toHaveText('Ученик');
  await goSection(page, 'tetrad');
  await expect(page.locator('#lib-shared')).toContainText('Записанные партии сами уходят тренеру');
  await page.locator('#btn-newgame').click();
  await expect(page).toHaveURL(/#\/new$/);
  await expect(page.locator('#rh-shared-note')).toContainText('она сама придёт тренеру');
  await page.locator('#rh-opp').fill('Айдана');
  await page.locator('#rh-event').fill('Первенство клуба, 3 тур');
  await page.locator('[data-color="b"]').click();
  await expect(page.locator('[data-color="b"]')).toHaveAttribute('aria-pressed', 'true');
  await page.locator('#rh-start').click();
  await expect(page).toHaveURL(/#\/tetrad$/);
  await expect(page.locator('#itemtitle')).toContainText('Айдана — Тимур · Первенство клуба, 3 тур');
  await expect(page.locator('#books .book', { hasText: 'Мои партии' })).toContainText('видит тренер');
  await move(page, 'e2', 'e4');
  await move(page, 'e7', 'e5');
  await expect.poll(() => page.evaluate(() => { const g = window.__cloudLog.filter((x) => x[0] === 'games').pop(); return g ? g[1][0].movetext : null; }), { timeout: 15000 }).toBe('1. e4 e5');
  const sent = await page.evaluate(() => window.__cloudLog.filter((x) => x[0] === 'games').pop()[1][0]);
  expect(Object.keys(sent).sort()).toEqual(['color', 'engine_level', 'event', 'id', 'movetext', 'opponent', 'played_on', 'result', 'source', 'start_fen', 'updated_at']);
  expect(sent).toMatchObject({ color: 'b', opponent: 'Айдана', event: 'Первенство клуба, 3 тур', result: '*', source: 'otb', engine_level: null });
  expect(JSON.stringify(sent)).not.toContain('Тимур'); // the student's name is not sent

  // delete with «×»: removed and the cloud copy is deleted; «Вернуть» brings it back
  const item = page.locator('#items .item', { hasText: 'Айдана — Тимур' });
  await expect(item).toContainText('видит тренер');
  await item.locator('[data-delitem]').click();
  await expect(item).toHaveCount(0);
  await expect(page.locator('#toast')).toContainText('Удалено');
  await expect.poll(() => page.evaluate(() => { const g = window.__cloudLog.filter((x) => x[0] === 'games').pop(); return g[1][0].deleted || false; }), { timeout: 15000 }).toBe(true);
  await page.locator('#toast .toast-act').click();
  await expect(item).toHaveCount(1);
  await expect.poll(() => page.evaluate(() => { const g = window.__cloudLog.filter((x) => x[0] === 'games').pop(); return g[1][0].movetext || null; }), { timeout: 15000 }).toBe('1. e4 e5');
  expect(errors).toEqual([]);
  expect(cerr).toEqual([]);
});

// internal audit 2026-11-26: a second tap while the cloud answers created a second student / a second set
test('coach: a double tap creates one student and assigns one set', async ({ page }) => {
  await fakeCloud(page, 'coach');
  const cerr = consoleErrors(page);
  const errors = await openApp(page);
  await page.evaluate(() => {
    const a = window.__tetradCloudTest.api, log = window.__cloudLog;
    // a slow cloud (a phone on a weak network)
    const slow = (f) => (...x) => new Promise((r) => setTimeout(() => r(f(...x)), 400));
    a.createStudent = slow(a.createStudent);
    a.assignSet = slow(async (coachId, set, sids, plan) => { log.push(['assign', set.rows.length, sids]); return { setId: (plan && plan.setId) || 'set-new', already: [] }; });
  });
  const body = await openStudents(page);
  await body.locator('#acc-add').click();
  await body.locator('#acc-nick').fill('Новенький');
  await body.locator('#acc-consent').check();
  await body.locator('#acc-create').evaluate((b) => { b.click(); b.click(); });
  await expect(body.locator('.acc-code')).toContainText('ABCD-EFGH-JKMN');
  expect(await page.evaluate(() => window.__cloudLog.filter((x) => x[0] === 'createStudent').length)).toBe(1);
  await body.locator('#acc-done').click();

  // «Назначить набор» from the open book (the sample book), one student ticked in the card
  await body.locator('.acc-row[data-sid="s1"]').click();
  await body.locator('#cv-assign').click();
  await body.locator('#as-puz').click();
  await body.locator('#as-go').evaluate((b) => { b.click(); b.click(); });
  await expect(page.locator('#toast')).toContainText('Назначено');
  expect(await page.evaluate(() => window.__cloudLog.filter((x) => x[0] === 'assign').length)).toBe(1);
  expect(errors).toEqual([]);
  expect(cerr).toEqual([]);
});

test('coach: assigning the same set again in a student card makes no duplicate and survives a lost connection (SCRUM-38)', async ({ page }) => {
  await fakeCloud(page, 'coach');
  const cerr = consoleErrors(page);
  const errors = await openApp(page);
  const body = await openStudents(page);
  await body.locator('.acc-row[data-sid="s1"]').click();
  const cardSets = body.locator('.st-cardcol .cv-set');
  await expect(cardSets).toHaveCount(2);

  // First assignment with a lost connection before saving, then retry -> creates only one set
  await body.locator('#cv-assign').click();
  await body.locator('#as-puz').click();
  await body.locator('#as-title').fill('Повтор');
  await page.evaluate(() => { window.__cloudFail = 'assignSet'; });
  await body.locator('#as-go').click();
  await expect(body.locator('#as-st')).toContainText('Набор пока никому не назначен');
  await page.evaluate(() => { window.__cloudFail = ''; });
  await body.locator('#as-go').click();
  await expect(page.locator('#toast')).toContainText('Назначено: 3 записи · 1 ученик');
  await expect(cardSets).toHaveCount(3);

  // Second identical assignment to the same student -> no duplicate set, clear toast
  await body.locator('#cv-assign').click();
  await body.locator('#as-puz').click();
  await body.locator('#as-title').fill('Повтор');
  await body.locator('#as-go').click();
  await expect(page.locator('#toast')).toContainText('Этот набор уже есть у всех отмеченных');
  await expect(cardSets).toHaveCount(3);
  expect(errors).toEqual([]);
  expect(cerr).toEqual([]);
});

// internal audit 2026-11-26: «Собрать игровой зал» before the cloud of «Играть» was connected threw an error
test('coach: the hall setup opened before the cloud is connected waits instead of failing', async ({ page }) => {
  await fakeCloud(page, 'coach'); // the fake cloud has no «Играть» backend: the same as the first moments after the start
  const errors = await openApp(page);
  await goSection(page, 'play');
  await page.locator('#pl-hall-new').click();
  await expect(page.locator('#play-body')).toContainText('Загружаю учеников');
  await page.waitForTimeout(300);
  expect(errors).toEqual([]);
});

// internal audit B4: the colour of a recorded game is not gendered («Я играл…» -> «Мои фигуры»)
test('student: «Новая партия» asks «Мои фигуры: Белые / Чёрные»', async ({ page }) => {
  await fakeCloud(page, 'student');
  const errors = await openApp(page);
  await page.locator('#btn-newgame').click();
  const group = page.getByRole('group', { name: 'Мои фигуры' });
  await expect(group.locator('[data-color="w"]')).toHaveText('Белые');
  await expect(group.locator('[data-color="b"]')).toHaveText('Чёрные');
  await expect(page.locator('#sec-new')).not.toContainText(/Я играл/);
  expect(errors).toEqual([]);
});

// internal audit A7 (user's decision): on sign-out the coach is asked whether to delete the students' games
for (const del of [true, false]) {
  test(`coach: «Выйти» asks about the students' games on this device — ${del ? 'delete' : 'keep'}`, async ({ page }) => {
    await fakeCloud(page, 'coach');
    const cerr = consoleErrors(page);
    const errors = await openApp(page);
    const body = await openStudents(page);
    await body.locator('.acc-row[data-sid="s1"]').click();
    await body.locator(`#cv-games [data-game="${GAME1}"]`).click();
    await expect(page.locator('#books .book.on')).toContainText('Партии учеников');
    await tap(page, '#btn-account');
    await expect(page.locator('#acc-body')).toContainText('приложение спросит, удалить ли их');
    await page.locator('#acc-out').click();
    await expect(page.locator('#acc-out-ask h4')).toHaveText('Удалить партии учеников с этого устройства?');
    await expect(page.locator('#acc-out-ask')).toContainText('«Партии учеников» (1)');
    await page.locator('#acc-out-cancel').click(); // «Отмена»: still signed in
    await expect(page.locator('#acc-out')).toBeVisible();
    await page.locator('#acc-out').click();
    await page.locator(del ? '#acc-out-del' : '#acc-out-keep').click();
    await expect(page.locator('#acc-tab-code')).toBeVisible(); // the sign-in screen
    const names = () => page.evaluate(() => window.__app.S.books.map((b) => b.name));
    if (del) await expect.poll(names).not.toContain('Партии учеников');
    else expect(await names()).toContain('Партии учеников');
    await page.waitForTimeout(500);
    await page.reload();
    await expect(page.locator('#items .item').first()).toBeAttached();
    expect((await names()).includes('Партии учеников')).toBe(!del);
    expect(errors).toEqual([]);
    expect(cerr).toEqual([]);
  });
}

// internal audit A8 (user's decision): the student's «Выйти»
test('student: «Выйти из аккаунта» asks, signs out, removes the coach\'s sets, keeps own books', async ({ page }) => {
  await fakeCloud(page, 'student');
  const cerr = consoleErrors(page);
  const errors = await openApp(page);
  await expect(page.locator('.task-set', { hasText: 'Мат в 1 ход' })).toBeVisible();
  await page.evaluate(() => { window.__tetradCloudTest.api.signOut = async () => { window.__cloudLog.push(['signOut']); return null; }; });
  await tap(page, '#btn-account');
  await page.locator('#acc-st-out').click();
  const ask = page.locator('#acc-st-out-ask');
  await expect(ask.locator('h4')).toHaveText('Выйти из аккаунта ученика?');
  await expect(ask).toContainText('войти снова можно только по новому коду от тренера');
  await page.locator('#acc-st-out-no').click(); // «Отмена»
  await expect(page.locator('#acc-st-out')).toBeVisible();
  await page.locator('#acc-st-out').click();
  await page.locator('#acc-st-out-yes').click();
  await expect(page.locator('#acc-tab-code')).toBeVisible();
  expect(await page.evaluate(() => window.__cloudLog.some((x) => x[0] === 'signOut'))).toBe(true);
  await expect(page.locator('#role-chip')).toBeHidden();
  const names = await page.evaluate(() => window.__app.S.books.map((b) => b.name));
  expect(names).not.toContain('Мат в 1 ход');
  expect(names).toContain('Пример (можно удалить)');
  expect(await page.evaluate(() => [localStorage.getItem('st.cloud'), localStorage.getItem('st.syncq'), localStorage.getItem('st.attq'), localStorage.getItem('st.gameq')]))
    .toEqual(['false', '{}', '{}', '{}']);
  expect(errors).toEqual([]);
  expect(cerr).toEqual([]);
});
