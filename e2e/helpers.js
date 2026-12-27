// Shared helpers for the end-to-end tests.
import { expect } from '@playwright/test';

// Opens the app with a clean profile state and waits until the sample book is loaded.
export async function openApp(page, path) {
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('dialog', (d) => { errors.push('dialog: ' + d.message()); d.dismiss(); });
  await page.goto(path || './');
  await expect(page.locator('#items .item').first()).toBeAttached();
  await expect(page.locator('#board svg use.pc').first()).toBeAttached();
  return errors;
}

// Sections of the app (ui/router.js). A tab of the section bar is clicked when the role has it;
// otherwise (e.g. «Ученики» without an account) the address is opened.
export async function goSection(page, sec) {
  const link = page.locator(`.secnav-i[data-sec="${sec}"]`);
  if (await link.isVisible()) await link.click();
  else await page.evaluate((s) => { location.hash = '#/' + s; }, sec);
  await expect(page.locator('#sec-' + sec)).toBeVisible();
}

// Buttons that live in a section: the section is opened first.
const SECTION_OF = {
  '#btn-import': 'add', '#btn-diagram': 'add', '#btn-setup': 'add', '#btn-paste': 'add',
  '#btn-data': 'profile', '#btn-progress': 'profile', '#btn-account': 'profile', '#btn-theme': 'profile',
  '#btn-live': 'students'
};
export async function tap(page, sel) {
  if (SECTION_OF[sel]) await goSection(page, SECTION_OF[sel]);
  await page.locator(sel).click();
}

// One step up in «Ученики»: the header's arrow on a phone, the path above the title on a computer.
export async function up(page) {
  const arrow = page.locator('#sec-back');
  await (await arrow.isVisible() ? arrow : page.locator('#students-body [data-up]')).click();
}

// The «Закрыть» button at the bottom of the open dialog (every dialog also has «×» in its corner).
export async function closeModal(page) {
  await page.locator('.modal .modal-act [data-close]').last().click();
}

// Clicks the centre of a square, e.g. 'd2', on the main board (respects board flipping).
export async function clickSquare(page, sq, flipped) {
  const svg = page.locator('#board svg');
  await expect(svg, `clickSquare(${sq}): board #board svg is not visible`).toBeVisible();
  // measured inside the page in one step: the app replaces the svg when it draws, and an element found
  // first and measured later (boundingBox) could be gone by then on a busy computer
  let box = null;
  await expect.poll(async () => {
    box = await page.evaluate(() => {
      const e = document.querySelector('#board svg'), b = e && e.getBoundingClientRect();
      return b ? { x: b.x, y: b.y, width: b.width, height: b.height } : null;
    });
    return !!box && box.width > 0 && box.height > 0;
  }, { message: `clickSquare(${sq}): board #board svg has no non-zero bounding box` }).toBe(true);
  const f = 'abcdefgh'.indexOf(sq[0]), r = parseInt(sq[1], 10);
  const col = flipped ? 7 - f : f, row = flipped ? r - 1 : 8 - r;
  await page.mouse.click(box.x + (col + 0.5) * box.width / 8, box.y + (row + 0.5) * box.height / 8);
}

export async function move(page, from, to, flipped) {
  await clickSquare(page, from, flipped);
  await clickSquare(page, to, flipped);
}

// Opens a record of the current book from the library («Тетрадь»; on a phone its «Библиотека» pane).
export async function openItem(page, titleStart) {
  if (!(await page.locator('#sec-tetrad').isVisible())) await goSection(page, 'tetrad');
  const libTab = page.locator('.tab[data-pane="lib"]');
  if (await libTab.isVisible()) await libTab.click();
  await page.locator('#items .it-main', { hasText: titleStart }).first().click();
}

export const FEN = '6k1/5ppp/8/8/8/8/5PPP/3R2K1 w - - 0 1';
export const GAME1 = '3f2a1b4c-5d6e-4f70-8a9b-0c1d2e3f4a5b';
export const GAME2 = '4e3b2c5d-6e7f-4a81-9bac-1d2e3f4a5b6c';

// Installs the fake cloud (window.__tetradCloudTest = { api }) before the app starts. The app's own
// logic and UI are tested with it; there is no real Supabase project in the tests. Data are invented.
// role: 'coach' | 'student'. Everything the API receives is logged in window.__cloudLog.
export async function fakeCloud(page, role, opts) {
  await page.addInitScript(({ role, FEN, GAME1, GAME2, opts }) => {
    const DAY = 864e5, now = Date.now(), iso = (t) => new Date(t).toISOString();
    // a played_on date as the app shows it: the browser's local day (not UTC — between 0 and 5 at night
    // in Kazakhstan the UTC day is still yesterday)
    const ymd = (t) => { const d = new Date(t); return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0'); };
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
    // two games Timur recorded himself (not reviewed yet); without the moves, as in the overview
    const games = (opts && opts.noGames) ? null : [
      { id: GAME1, student_id: 's1', opponent: 'Айдана', event: 'Первенство клуба, 3 тур', result: '0-1', color: 'w', played_on: ymd(now), created_at: iso(now - 3600e3), updated_at: iso(now - 3600e3), reviewed_at: null },
      { id: GAME2, student_id: 's1', opponent: 'Ерлан', event: 'Первенство клуба, 2 тур', result: '1/2-1/2', color: 'b', played_on: ymd(now - DAY), created_at: iso(now - DAY), updated_at: iso(now - DAY), reviewed_at: null }
    ];
    const moves = { [GAME1]: '1. e4 e5 2. Bc4 Nc6 3. Qh5 Nf6 4. Qxf7#', [GAME2]: '1. d4 d5 2. c4 e6' };

    // opts.groups: the cloud has the groups' SQL (null: not yet); window.__cloudFail = the name of a call
    // that loses the connection; opts.moreStudents: extra nicks (screenshots)
    const groups = (opts && opts.groups) || null;
    let members = (opts && opts.members) || [];
    ((opts && opts.moreStudents) || []).forEach((nick, i) => students.push({ id: 'm' + i, nick, bound_at: iso(now - 9 * DAY), last_seen_at: iso(now - i * DAY), has_password: true, consent_at: iso(now - 9 * DAY) }));
    const step = (name, ...a) => { if (window.__cloudFail === name) throw new TypeError('Failed to fetch'); log.push([name, ...a]); };
    // «Назначить набор», as in sync/api.js: one set, nobody twice. window.__cloudFail:
    // 'assignSet' — nothing arrives; 'assignSet:half' — the connection is lost after the first student;
    // 'assignSet:answer' — everything arrives, the answer is lost
    const assignApi = {
      assignSet: async (coachId, set, sids, plan) => {
        step('assignSet', set.title, set.rows.length, sids, !!set.allowSolution);
        const twin = sets.find((s) => s.title === set.title && s.source === set.source && !!s.allow_solution === !!set.allowSolution && items.filter((i) => i.set_id === s.id).length === set.rows.length);
        if (!plan.setId) plan.setId = twin ? twin.id : 'new' + sets.length;
        if (!sets.some((s) => s.id === plan.setId)) {
          sets.push({ id: plan.setId, title: set.title, source: set.source, created_at: iso(now), allow_solution: !!set.allowSolution });
          set.rows.forEach((r, i) => items.push(Object.assign({ id: plan.setId + '-' + i, set_id: plan.setId }, r)));
        }
        const have = assignments.filter((a) => a.set_id === plan.setId).map((a) => a.student_id);
        for (const sid of sids.filter((x) => !have.includes(x))) {
          assignments.push({ set_id: plan.setId, student_id: sid });
          if (window.__cloudFail === 'assignSet:half') throw new TypeError('Failed to fetch');
        }
        if (window.__cloudFail === 'assignSet:answer') throw new TypeError('Failed to fetch');
        return { setId: plan.setId, already: sids.filter((x) => have.includes(x)) };
      },
      setStudents: async (id) => { step('setStudents', id); return assignments.filter((a) => a.set_id === id).map((a) => a.student_id); },
      renameSet: async (id, title) => {
        step('renameSet', id, title);
        const s = sets.find((x) => x.id === id);
        if (s) {
          s.title = title;
          if (opts && opts.syncKey) localStorage.setItem(opts.syncKey, JSON.stringify(sets.map((x) => [x.id, x.title])));
        }
        return !!s;
      }
    };
    const groupsApi = groups ? {
      createGroup: async (name) => { step('createGroup', name); const g = { id: 'n' + (groups.length + 1), name }; groups.push(g); return Object.assign({}, g); },
      setGroupLeaders: async (id, on) => { step('setGroupLeaders', id, on); const g = groups.find((x) => x.id === id); if (g) g.leaders = on; return !!g; },
      groupLeaders: async (id) => { step('groupLeaders', id); return opts.leaders; },
      renameGroup: async (id, name) => { step('renameGroup', id, name); const g = groups.find((x) => x.id === id); if (g) g.name = name; return !!g; },
      deleteGroup: async (id) => { step('deleteGroup', id); groups.splice(groups.findIndex((x) => x.id === id), 1); members = members.filter((m) => m.group_id !== id); return null; },
      addGroupMembers: async (rows) => { step('addGroupMembers', rows); members = members.concat(rows); return null; },
      removeGroupMembers: async (gs, ss) => { step('removeGroupMembers', gs, ss); members = members.filter((m) => !(gs.includes(m.group_id) && ss.includes(m.student_id))); return null; }
    } : {};

    const api = Object.assign({
      session: async () => ({ user: { id: 'coach-1' } }),
      onAuthChange: () => {},
      whoami: async () => role === 'coach' ? { role: 'coach', display_name: 'Тренер Тест' } : { role: 'student', student_id: 's1', nick: 'Тимур', coach_name: 'Тренер Тест', leaders: !!(opts && opts.myLeaders) },
      myLeaders: async () => { step('myLeaders'); return opts.myLeaders; },
      coachOverview: async () => { if (window.__cloudFail === 'overview') throw new TypeError('Failed to fetch'); log.push(['overview']); return JSON.parse(JSON.stringify({ students, sets, assignments, items, progress, attempts, games: games || [], groups, members, leaders: !!(opts && opts.leaders), missing: games ? [] : ['games'] })); },
      coachBackup: async () => ({ coach: { display_name: 'Тренер Тест' }, students: students.map((s) => Object.assign({ user_id: 'DEVICE-' + s.id }, s)), sets, items, assignments, progress, attempts, lessons: [],
        games: (games || []).map((g) => Object.assign({ start_fen: 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1', movetext: moves[g.id] }, g)) }),
      studentGame: async (id) => { log.push(['studentGame', id]); const g = (games || []).find((x) => x.id === id); return Object.assign({ start_fen: 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1', movetext: moves[id] }, g); },
      markGameReviewed: async (id, on) => { log.push(['reviewed', id, on]); const g = games.find((x) => x.id === id); g.reviewed_at = on ? new Date().toISOString() : null; return { ok: true, reviewed_at: g.reviewed_at }; },
      createStudent: async (nick, consent) => { log.push(['createStudent', nick, consent]); if (groups && consent === true) students.push({ id: 's9', nick, bound_at: null, last_seen_at: null, has_password: false, consent_at: iso(now) }); return consent === true ? { ok: true, student_id: 's9', nick, code: 'ABCD-EFGH-JKMN' } : { ok: false, error: 'consent_required' }; },
      setParentConsent: async (sid) => { log.push(['consent', sid]); students.find((s) => s.id === sid).consent_at = new Date().toISOString(); return { ok: true }; },
      reissueInvite: async () => ({ ok: true, code: 'ABCD-EFGH-JKMN' }),
      deleteStudent: async () => null,
      signOut: async () => null,
      // student side
      fetchAssigned: async () => {
        if (opts && opts.syncKey) {
          try {
            const saved = JSON.parse(localStorage.getItem(opts.syncKey) || '[]');
            saved.forEach(([id, title]) => { const s = sets.find((x) => x.id === id); if (s) s.title = title; });
          } catch { /* ignore */ }
        }
        const setA = sets.find((x) => x.id === 'A') || sets[0];
        return { sets: [{ id: setA.id, title: setA.title, source: setA.source, created_at: setA.created_at, allow_solution: false,
          set_items: [{ id: 'a0', position: 0, kind: 'puzzle', title: 'Задача 1', start_fen: FEN, movetext: '1. Rd8#' }] }], progress: [] };
      },
      pushProgress: async (rows) => { log.push(['progress', rows]); return rows.length; },
      pushAttempts: async (rows) => { log.push(['attempts', rows]); return rows.length; },
      pushGames: async (rows) => { log.push(['games', rows]); return { ok: true, saved: rows.length, skipped: 0, limit: false }; },
      myStudentLogin: async () => null
    }, assignApi, groupsApi);
    window.__tetradCloudTest = { api };
    // a returning user: the app connects at start and learns the role (opts.signedOut: the sign-in screen)
    if (!(opts && opts.signedOut)) localStorage.setItem('st.cloud', 'true');
  }, { role, FEN, GAME1, GAME2, opts: opts || {} });
}

// console errors of the page (the app must not log any during these flows)
export function consoleErrors(page) {
  const list = [];
  page.on('console', (m) => { if (m.type() === 'error') list.push(m.text()); });
  return list;
}
