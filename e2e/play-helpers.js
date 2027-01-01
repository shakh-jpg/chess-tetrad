// «Играть» end to end: several browsers (coach, students) against ONE server that runs the real SQL
// of the migrations on PGlite (e2e/play-db.js) in the test runner. Every rpc() of a page is executed as
// that page's user; every channel message is relayed only if the Realtime policies (play_topic_ok)
// let the sender write and the receiver read the topic. No real Supabase, no network. Data are invented.
import { expect } from '@playwright/test';
import { createPlayDb } from './play-db.js';

export const PHONE = { viewport: { width: 375, height: 812 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true };

export const USERS = {
  coach: { sub: '00000000-0000-4000-8000-0000000000f1', email: 'coach@example.com' },
  a: { sub: '00000000-0000-4000-8000-000000000061', is_anonymous: true },
  b: { sub: '00000000-0000-4000-8000-000000000062', is_anonymous: true },
  c: { sub: '00000000-0000-4000-8000-000000000063', is_anonymous: true },
  d: { sub: '00000000-0000-4000-8000-000000000064', is_anonymous: true },
  // only in the worlds that ask for them (two teams)
  e: { sub: '00000000-0000-4000-8000-000000000065', is_anonymous: true },
  f: { sub: '00000000-0000-4000-8000-000000000066', is_anonymous: true },
  g: { sub: '00000000-0000-4000-8000-000000000067', is_anonymous: true }
};
export const NICKS = { a: 'Тимур', b: 'Аружан', c: 'Ерлан', d: 'Алия', e: 'Санжар', f: 'Дана', g: 'Мирас' };

const iso = (v) => (v instanceof Date ? v.toISOString() : v);
const isoRow = (r) => Object.fromEntries(Object.entries(r).map(([k, v]) => [k, iso(v)]));

export async function playWorld(keys = ['a', 'b', 'c', 'd']) {
  const P = await createPlayDb();
  await P.addCoach(USERS.coach, 'Тренер Тест');
  const sid = {};
  for (const k of keys) sid[k] = await P.addStudent(USERS.coach, USERS[k], NICKS[k]);
  const pages = []; // { page, user, topics: Set }
  const log = [];

  async function relay(fromPage, msg) {
    const from = pages.find((p) => p.page === fromPage);
    if (!from || !msg || typeof msg.topic !== 'string') return;
    const ext = msg.kind === 'presence' ? 'presence' : 'broadcast';
    if (!(await P.canWrite(from.user, msg.topic, ext))) { log.push('denied:' + msg.topic); return; }
    if (msg.evt) log.push(msg.evt);
    for (const p of pages) {
      if (p === from || !p.topics.has(msg.topic) || p.offline) continue;
      if (!(await P.canRead(p.user, msg.topic, ext))) continue;
      await p.page.evaluate((m) => window.__playDeliver(m), msg).catch(() => {});
    }
  }

  // a page of the app signed in as `who` ('coach' | 'a' | 'b' | 'c' | 'd')
  async function open(browser, who, opts) {
    const context = await browser.newContext(opts && opts.phone ? PHONE : {});
    const page = await context.newPage();
    const user = USERS[who];
    const entry = { page, user, topics: new Set(), context };
    pages.push(entry);
    const coach = who === 'coach';
    const profile = coach ? { role: 'coach', display_name: 'Тренер Тест' } : { role: 'student', student_id: sid[who], nick: NICKS[who], coach_name: 'Тренер Тест' };
    await context.exposeBinding('__playRpc', async (_src, fn, args) => {
      if (fn === '__students') return (await P.as(user, 'select id, nick, bound_at, created_at from public.students order by created_at, nick')).rows.map(isoRow);
      return P.rpc(user, fn, args);
    });
    await context.exposeBinding('__playPost', (src, msg) => relay(src.page, msg));
    await context.exposeBinding('__playJoin', (_src, topic) => { entry.topics.add(topic); });
    // the coach's «Ученики» reads the students and their games from the same database
    await context.exposeBinding('__playOverview', async () => {
      const students = (await P.as(user, 'select id, nick, bound_at, last_seen_at, created_at, consent_at from public.students order by created_at')).rows.map(isoRow);
      const games = (await P.as(user, 'select id, student_id, opponent, event, result, color, played_on::text as played_on, created_at, updated_at, reviewed_at, source, engine_level from public.student_games order by created_at')).rows.map(isoRow);
      return { students, sets: [], assignments: [], items: [], progress: [], attempts: [], games, missing: [] };
    });
    await context.exposeBinding('__playGame', async (_src, id) => isoRow((await P.as(user, 'select id, student_id, start_fen, movetext, opponent, event, result, color, played_on::text as played_on, created_at, updated_at, reviewed_at, source, engine_level from public.student_games where id = $1', [id])).rows[0]));
    await page.addInitScript(({ profile, botMoves }) => {
      const subs = [];
      window.__pushed = [];
      window.__playDeliver = (m) => subs.slice().forEach((s) => { if (s.topic === m.topic) s.cb(m); });
      window.__tetradPlayTest = {
        ...(botMoves ? { botMoves } : {}),
        rpc: (fn, args) => window.__playRpc(fn, args),
        listStudents: () => window.__playRpc('__students', {}),
        bus: {
          post: (m) => { window.__playPost(m); },
          subscribe: (cb, topic) => { const s = { cb, topic }; subs.push(s); window.__playJoin(topic); return () => { const i = subs.indexOf(s); if (i >= 0) subs.splice(i, 1); }; }
        }
      };
      window.__tetradCloudTest = { api: {
        session: async () => ({ user: { id: 'x' } }), onAuthChange: () => {}, whoami: async () => profile,
        fetchAssigned: async () => ({ sets: [], progress: [] }), pushProgress: async (r) => r.length, pushAttempts: async (r) => r.length,
        pushGames: async (rows) => { window.__pushed.push(rows); return { ok: true, saved: rows.length, skipped: 0, limit: false }; },
        coachOverview: () => window.__playOverview(), studentGame: (id) => window.__playGame(id),
        markGameReviewed: async () => ({ ok: true, reviewed_at: new Date().toISOString() }), myStudentLogin: async () => null, signOut: async () => null
      } };
      localStorage.setItem('st.cloud', 'true');
    }, { profile, botMoves: (opts && opts.botMoves) || null });
    const errors = [];
    page.on('pageerror', (e) => errors.push(e.message));
    page.on('dialog', (d) => { errors.push('dialog: ' + d.message()); d.dismiss(); });
    await page.goto('./');
    await expect(page.locator('#items .item').first()).toBeAttached();
    await expect(page.locator(`#app[data-role="${coach ? 'coach' : 'student'}"]`)).toBeAttached();
    return { page, context, errors, entry };
  }

  return { P, sid, pages, log, open, close: async () => { for (const p of pages) await p.context.close().catch(() => {}); await P.close(); } };
}

// «Играть», the home screen: choose a way to play (on a phone the list may be behind the settings)
export async function pickMode(page, id) {
  const back = page.locator('[data-mode-back]');
  await expect(page.locator('.pm')).toBeVisible();
  if (await back.isVisible()) await back.click();
  await page.locator(`[data-mode="${id}"]`).click();
  await expect(page.locator('.pm-set')).toBeVisible();
}

// a square of the play board (respects flipping)
export async function playSquare(page, sq, flipped) {
  // the board is redrawn on every change of the game: read its box from a fresh element
  const svg = page.locator('#gm-wrap .pb-board svg');
  let box = null;
  for (let i = 0; i < 50 && !box; i++) { await expect(svg).toBeVisible(); box = await svg.boundingBox().catch(() => null); }
  const f = 'abcdefgh'.indexOf(sq[0]), r = parseInt(sq[1], 10);
  const col = flipped ? 7 - f : f, row = flipped ? r - 1 : 8 - r;
  return { x: box.x + (col + 0.5) * box.width / 8, y: box.y + (row + 0.5) * box.height / 8 };
}
export async function playMove(page, from, to, flipped) {
  const a = await playSquare(page, from, flipped), b = await playSquare(page, to, flipped);
  await page.mouse.click(a.x, a.y);
  await page.mouse.click(b.x, b.y);
}
export const playMoves = (page) => page.locator('#gm-moves .gm-mv').allInnerTexts();
// the app polls by itself every few seconds; tests ask at once
export const poll = (page) => page.evaluate(() => window.__tetradPlayTest.poll());
