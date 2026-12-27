// Coach isolation (the user's explicit requirement, 03.12): a coach sees and changes ONLY own students
// and everything about them, nothing of another coach's students. «Coach A against coach B» for every
// table and function, the Realtime channels, the new topics and invitations, and the administrator.
// All migrations are applied (the new one with an administrator e-mail).
import { describe, it, expect, beforeAll } from 'vitest';
import fs from 'node:fs';
import { PGlite } from '@electric-sql/pglite';
import { pgcrypto } from '@electric-sql/pglite/contrib/pgcrypto';

const read = (p) => fs.readFileSync(new URL(p, import.meta.url), 'utf8');
const MIG = (n) => read('../../supabase/migrations/' + n);
const ALL = ['20261114000001_init.sql', '20261116000001_student_password.sql', '20261118000001_live_lessons.sql',
  '20261122000001_attempts.sql', '20261122000002_parent_consent.sql', '20261122000003_cleanup.sql', '20261123000001_student_games.sql',
  '20261126000001_play.sql', '20261130000001_takeback.sql'];
const NEW = MIG('20261203000001_topics_coaches.sql').replace("'ВПИШИТЕ_СВОЮ_ПОЧТУ'", "'admin@example.com'");
const DEL = MIG('20261204000001_admin_delete_coach.sql');
const LATER = [MIG('20261213000001_security.sql'), MIG('20261223000001_groups.sql'), MIG('20261227000001_move_check.sql')];

const U = {
  A: { sub: '00000000-0000-4000-8000-0000000000a1', email: 'a@example.com' },
  B: { sub: '00000000-0000-4000-8000-0000000000b1', email: 'b@example.com' },
  admin: { sub: '00000000-0000-4000-8000-0000000000c1', email: 'admin@example.com' }, // the administrator, also a coach
  a1: { sub: '00000000-0000-4000-8000-0000000000a2', is_anonymous: true },
  a2: { sub: '00000000-0000-4000-8000-0000000000a3', is_anonymous: true },
  b1: { sub: '00000000-0000-4000-8000-0000000000b2', is_anonymous: true }
};
const FEN = '6k1/5ppp/8/8/8/8/5PPP/3R2K1 w - - 0 1';
const START = 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1';
const E4 = ['e2e4', 'e4', 'rnbqkbnr/pppppppp/8/8/4P3/8/PPPP1PPP/RNBQKBNR b KQkq e3 0 1'];
const uuid = (n) => '00000000-0000-4000-8000-' + String(n).padStart(12, '0');
let db;
const X = {}; // ids of coach A's world

async function as(user, sql, params, topic) {
  await db.exec('reset role');
  const claims = user ? { role: 'authenticated', sub: user.sub, email: user.email || '', is_anonymous: !!user.is_anonymous } : {};
  await db.query("select set_config('request.jwt.claims', $1, false)", [JSON.stringify(claims)]);
  await db.query("select set_config('realtime.topic', $1, false)", [topic || '']);
  await db.exec(user ? 'set role authenticated' : 'set role anon');
  try { return await db.query(sql, params || []); } finally { await db.exec('reset role'); }
}
const rows = async (user, sql, params) => (await as(user, sql, params)).rows;
const rpc = async (user, fn, args) => {
  const keys = Object.keys(args || {});
  return (await as(user, `select public.${fn}(${keys.map((k, i) => `${k} => $${i + 1}`).join(', ')}) as r`, keys.map((k) => args[k]))).rows[0].r;
};
async function canRead(user, topic, ext) {
  await db.query('insert into realtime.messages (topic, extension, event) values ($1, $2, $3)', [topic, ext, 'probe']);
  return (await as(user, 'select count(*)::int as n from realtime.messages where topic = $1 and extension = $2', [topic, ext], topic)).rows[0].n > 0;
}
async function canWrite(user, topic, ext) {
  try { await as(user, "insert into realtime.messages (topic, extension, event) values ($1, $2, 'x')", [topic, ext], topic); return true; }
  catch (e) { if (/row-level security|permission denied/.test(e.message)) return false; throw e; }
}
async function student(coach, u, nick) {
  const r = await rpc(coach, 'create_student', { p_nick: nick, p_parent_consent: true });
  if (u) expect(await rpc(u, 'redeem_invite_code', { p_code: r.code })).toMatchObject({ ok: true });
  return r.student_id;
}
async function setWithItem(coach, sid) {
  const set = (await rows(coach, "insert into public.sets (coach_id, title, source, topic) values ($1, 'Набор', 'Книга', 'Тема') returning id", [coach.sub]))[0].id;
  const item = (await rows(coach, "insert into public.set_items (set_id, kind, title, start_fen, movetext) values ($1, 'puzzle', 'З1', $2, '1. Rd8#') returning id", [set, FEN]))[0].id;
  await as(coach, 'insert into public.assignments (set_id, student_id) values ($1, $2)', [set, sid]);
  return { set, item };
}

beforeAll(async () => {
  db = await PGlite.create({ extensions: { pgcrypto } });
  await db.exec(read('./supabase-shim.sql'));
  await db.exec(read('./realtime-shim.sql'));
  for (const f of ALL) await db.exec(MIG(f));
  await db.exec(NEW);
  await db.exec(DEL);
  for (const sql of LATER) await db.exec(sql);
  for (const u of Object.values(U)) {
    await db.query('insert into auth.users (id, email, is_anonymous, email_confirmed_at) values ($1, $2, $3, $4)', [u.sub, u.email || null, !!u.is_anonymous, u.email ? new Date() : null]);
  }
  await db.exec("insert into public.coach_allowlist (email) values ('a@example.com'), ('b@example.com'), ('admin@example.com')");
  for (const c of [U.A, U.B, U.admin]) expect(await rpc(c, 'become_coach', {})).toEqual({ ok: true });

  // coach A's world: two students with a set, progress, attempts, games, a lesson, games and a hall
  X.s1 = await student(U.A, U.a1, 'Тимур');
  X.s2 = await student(U.A, U.a2, 'Аружан');
  X.sNo = await student(U.A, null, 'Без устройства');
  Object.assign(X, await setWithItem(U.A, X.s1));
  await as(U.A, 'insert into public.assignments (set_id, student_id) values ($1, $2)', [X.set, X.s2]);
  expect(await rpc(U.a1, 'push_progress', { p_rows: JSON.stringify([{ item_id: X.item, n: 1, ok: 1, clean: 1, box: 1, last: Date.now(), res: 'clean' }]) })).toBe(1);
  expect(await rpc(U.a1, 'push_attempts', { p_rows: JSON.stringify([{ id: uuid(901), item_id: X.item, result: 'clean', mistakes: 0, hints: 0, seconds: 5, at: Date.now() }]) })).toBe(1);
  X.game = uuid(902);
  expect(await rpc(U.a1, 'push_student_games', { p_rows: JSON.stringify([{ id: X.game, start_fen: START, movetext: '1. e4', color: 'w', result: '*', updated_at: Date.now() }]) })).toMatchObject({ saved: 1 });
  X.lesson = (await rpc(U.A, 'start_lesson', { p_students: '{' + X.s1 + '}' })).lesson_id;
  X.duel = (await rpc(U.A, 'play_challenge', { p_student: X.s1, p_color: 'b', p_base: 0, p_inc: 0 })).game_id;
  expect(await rpc(U.a1, 'play_respond', { p_game: X.duel, p_accept: true })).toMatchObject({ ok: true });
  expect((await rpc(U.A, 'play_move', { p_game: X.duel, p_ply: 0, p_uci: E4[0], p_san: E4[1], p_fen: E4[2], p_end: null })).ok).toBe(true);
  const hall = await rpc(U.A, 'play_start_hall', { p_title: 'Зал', p_base: 0, p_inc: 0, p_pairs: JSON.stringify([{ w: X.s1, b: X.s2 }]), p_bye: null, p_bye_mode: null });
  X.hall = hall.hall_id; X.hallGame = hall.games[0].id;
  expect((await rpc(U.a1, 'play_move', { p_game: X.hallGame, p_ply: 0, p_uci: E4[0], p_san: E4[1], p_fen: E4[2], p_end: null })).ok).toBe(true);
  expect(await rpc(U.A, 'push_topics', { p_rows: JSON.stringify([{ id: 'tA', level: 'novice', section: 'tactics', title: 'Тема A', links: [], changed_at: 5 }]) })).toMatchObject({ saved: 1 });
  X.group = (await rows(U.A, "insert into public.groups (name) values ('Группа A') returning id"))[0].id;
  await as(U.A, 'insert into public.group_members (group_id, student_id) values ($1, $2)', [X.group, X.s1]);

  // coach B's own world (so «nothing» is not just an empty database)
  X.sb = await student(U.B, U.b1, 'Ерлан');
  Object.assign(X, { setB: (await setWithItem(U.B, X.sb)).set });
}, 120000);

// every coach-side reader: coach B and the administrator (also a coach of nobody)
const OTHERS = [['coach B', 'B'], ['administrator', 'admin']];

describe.each(OTHERS)('%s cannot read anything of coach A', (_, key) => {
  const who = () => U[key];
  it('tables: students, sets, set_items, assignments, progress, attempts, student_games, lessons, coach_topics, groups, group_members, coaches', async () => {
    const mine = { B: true, admin: false }[key];
    const ids = (await rows(who(), 'select id from public.students')).map((r) => r.id);
    expect(ids).toEqual(mine ? [X.sb] : []);
    expect((await rows(who(), 'select id from public.sets')).map((r) => r.id)).toEqual(mine ? [X.setB] : []);
    expect(await rows(who(), 'select * from public.set_items where set_id = $1', [X.set])).toEqual([]);
    expect(await rows(who(), 'select * from public.assignments where set_id = $1', [X.set])).toEqual([]);
    for (const t of ['progress', 'attempts', 'student_games']) {
      expect(await rows(who(), `select * from public.${t} where student_id in ($1, $2)`, [X.s1, X.s2])).toEqual([]);
    }
    expect(await rows(who(), 'select * from public.lessons')).toEqual([]);
    for (const t of ['coach_topics', 'groups', 'group_members']) expect(await rows(who(), `select * from public.${t}`)).toEqual([]);
    expect((await rows(who(), 'select user_id from public.coaches')).map((r) => r.user_id)).toEqual([who().sub]);
  });
  it('closed tables stay closed', async () => {
    for (const t of ['coach_allowlist', 'student_invites', 'redeem_attempts', 'student_logins', 'login_attempts', 'play_halls', 'play_games',
      'app_admins', 'coach_invites', 'coach_invite_attempts']) {
      await expect(as(who(), `select * from public.${t}`)).rejects.toThrow(/permission denied/);
    }
  });
  it('direct writes do nothing to coach A\'s rows', async () => {
    expect((await as(who(), "update public.students set nick = 'x' where id = $1", [X.s1])).affectedRows).toBe(0);
    expect((await as(who(), 'delete from public.students where id = $1', [X.s1])).affectedRows).toBe(0);
    expect((await as(who(), "update public.sets set title = 'x', topic = 'x' where id = $1", [X.set])).affectedRows).toBe(0);
    expect((await as(who(), 'delete from public.sets where id = $1', [X.set])).affectedRows).toBe(0);
    expect((await as(who(), "update public.set_items set title = 'x' where set_id = $1", [X.set])).affectedRows).toBe(0);
    expect((await as(who(), 'delete from public.set_items where set_id = $1', [X.set])).affectedRows).toBe(0);
    expect((await as(who(), 'delete from public.assignments where set_id = $1', [X.set])).affectedRows).toBe(0);
    expect((await as(who(), 'delete from public.progress where student_id = $1', [X.s1])).affectedRows).toBe(0);
    expect((await as(who(), 'delete from public.groups where id = $1', [X.group])).affectedRows).toBe(0);
    expect((await as(who(), 'delete from public.group_members where group_id = $1', [X.group])).affectedRows).toBe(0);
    await expect(as(who(), 'insert into public.group_members (group_id, student_id) values ($1, $2)', [X.group, X.sb])).rejects.toThrow(/row-level security/);
    await expect(as(who(), "insert into public.set_items (set_id, kind, start_fen) values ($1, 'puzzle', $2)", [X.set, FEN])).rejects.toThrow(/row-level security/);
    await expect(as(who(), 'insert into public.sets (coach_id, title) values ($1, $2)', [U.A.sub, 'x'])).rejects.toThrow(/row-level security/);
    // give a set to coach A's student: neither own set → A's student nor A's set → anyone
    const own = (await rows(who(), "insert into public.sets (coach_id, title) values ($1, 'mine') returning id", [who().sub]))[0].id;
    await expect(as(who(), 'insert into public.assignments (set_id, student_id) values ($1, $2)', [own, X.s1])).rejects.toThrow(/row-level security/);
    await expect(as(who(), 'insert into public.assignments (set_id, student_id) values ($1, $2)', [X.set, X.sb])).rejects.toThrow(/row-level security/);
    await as(who(), 'delete from public.sets where id = $1', [own]);
    for (const t of ['attempts', 'student_games', 'lessons', 'coach_topics']) {
      await expect(as(who(), `delete from public.${t}`)).rejects.toThrow(/permission denied/);
    }
  });
  it('functions about students answer «not found» for coach A\'s students', async () => {
    expect(await rpc(who(), 'owns_student', { p_student_id: X.s1 })).toBe(false);
    expect(await rpc(who(), 'owns_set', { p_set_id: X.set })).toBe(false);
    expect(await rpc(who(), 'reissue_invite', { p_student_id: X.s1 })).toEqual({ ok: false, error: 'not_found' });
    expect(await rpc(who(), 'set_parent_consent', { p_student_id: X.sNo })).toEqual({ ok: false, error: 'not_found' });
    expect(await rpc(who(), 'mark_game_reviewed', { p_id: X.game, p_reviewed: true })).toEqual({ ok: false, error: 'not_found' });
    expect(await rpc(who(), 'start_lesson', { p_students: '{' + X.s1 + '}' })).toEqual({ ok: false, error: 'not_found' });
    expect(await rpc(who(), 'end_lesson', { p_lesson: X.lesson })).toEqual({ ok: false, error: 'not_found' });
    expect(await rpc(who(), 'play_challenge', { p_student: X.s1, p_color: 'w', p_base: 0, p_inc: 0 })).toEqual({ ok: false, error: 'not_found' });
    expect(await rpc(who(), 'play_start_hall', { p_title: 'x', p_base: 0, p_inc: 0, p_pairs: JSON.stringify([{ w: X.s1, b: X.s2 }]), p_bye: null, p_bye_mode: null }))
      .toEqual({ ok: false, error: 'not_found' });
    for (const g of [X.duel, X.hallGame]) {
      expect(await rpc(who(), 'play_get', { p_game: g })).toBe(null);
      expect(await rpc(who(), 'play_move', { p_game: g, p_ply: 1, p_uci: 'e7e5', p_san: 'e5', p_fen: START.replace(' w ', ' w '), p_end: null })).toEqual({ ok: false, error: 'not_found' });
      expect(await rpc(who(), 'play_resign', { p_game: g })).toEqual({ ok: false, error: 'not_found' });
      expect(await rpc(who(), 'play_draw', { p_game: g, p_action: 'offer' })).toEqual({ ok: false, error: 'not_found' });
      expect(await rpc(who(), 'play_flag', { p_game: g })).toEqual({ ok: false, error: 'not_found' });
      expect(await rpc(who(), 'play_takeback', { p_game: g, p_action: 'ask' })).toMatchObject({ ok: false, error: 'not_found' });
      expect(await rpc(who(), 'play_cancel', { p_game: g })).toEqual({ ok: false, error: 'not_found' });
    }
    const my = await rpc(who(), 'my_play', {});
    expect(JSON.stringify(my)).not.toMatch(/Тимур|Аружан|Зал/);
    expect(my.halls).toEqual([]);
  });
  it('student-only functions refuse a coach (no writing into a student\'s data)', async () => {
    await expect(rpc(who(), 'push_progress', { p_rows: '[]' })).rejects.toThrow(/not_a_student/);
    await expect(rpc(who(), 'push_attempts', { p_rows: '[]' })).rejects.toThrow(/not_a_student/);
    await expect(rpc(who(), 'push_student_games', { p_rows: '[]' })).rejects.toThrow(/not_a_student/);
    expect(await rpc(who(), 'redeem_invite_code', { p_code: 'AAAA-BBBB-CCCC' })).toEqual({ ok: false, error: 'coach_cannot_join' });
    expect(await rpc(who(), 'student_login', { p_login: 'x', p_password: 'y' })).toEqual({ ok: false, error: 'coach_cannot_join' });
    expect(await rpc(who(), 'play_respond', { p_game: X.duel, p_accept: false })).toEqual({ ok: false, error: 'not_a_student' });
  });
  it('Realtime: no channel of coach A\'s lesson or games', async () => {
    for (const t of ['lesson:' + X.lesson + ':c', 'lesson:' + X.lesson + ':s']) {
      for (const ext of ['broadcast', 'presence']) {
        expect(await canRead(who(), t, ext)).toBe(false);
        expect(await canWrite(who(), t, ext)).toBe(false);
      }
    }
    for (const g of [X.duel, X.hallGame]) {
      for (const ext of ['broadcast', 'presence']) {
        expect(await canRead(who(), 'play:' + g, ext)).toBe(false);
        expect(await canWrite(who(), 'play:' + g, ext)).toBe(false);
      }
    }
  });
  it('topics: pushing the same id makes an own row; coach A\'s row is unchanged', async () => {
    await rpc(who(), 'push_topics', { p_rows: JSON.stringify([{ id: 'tA', level: 'novice', section: 'tactics', title: 'Чужая правка', deleted: false, changed_at: 99999 }]) });
    expect((await rows(U.A, "select title from public.coach_topics where id = 'tA'"))[0].title).toBe('Тема A');
    await as(null, 'select 1');
  });
});

describe('the same checks are positive for coach A (the tests above are not empty by accident)', () => {
  it('coach A sees own students, data and channels', async () => {
    expect((await rows(U.A, 'select id from public.students order by created_at')).map((r) => r.id)).toEqual([X.s1, X.s2, X.sNo]);
    for (const t of ['progress', 'attempts', 'student_games', 'groups', 'group_members']) expect((await rows(U.A, `select * from public.${t}`)).length).toBeGreaterThan(0);
    expect(await rpc(U.A, 'play_get', { p_game: X.hallGame })).not.toBe(null);
    expect(await canWrite(U.A, 'lesson:' + X.lesson + ':c', 'broadcast')).toBe(true);
    expect(await canRead(U.A, 'play:' + X.hallGame, 'broadcast')).toBe(true);
    expect((await rows(U.A, "select title from public.coach_topics"))[0].title).toBe('Тема A');
  });
});

describe('students of one coach against the other coach', () => {
  it('coach B\'s student sees nothing of coach A and cannot join A\'s channels', async () => {
    expect(await rows(U.b1, 'select id from public.sets where id = $1', [X.set])).toEqual([]);
    expect(await rows(U.b1, 'select * from public.set_items where set_id = $1', [X.set])).toEqual([]);
    expect((await rows(U.b1, 'select id from public.students')).map((r) => r.id)).toEqual([X.sb]);
    for (const t of ['progress', 'attempts', 'student_games']) {
      expect(await rows(U.b1, `select * from public.${t} where student_id = $1`, [X.s1])).toEqual([]);
    }
    for (const t of ['coach_topics', 'groups', 'group_members']) expect(await rows(U.b1, `select * from public.${t}`)).toEqual([]);
    expect(await canRead(U.b1, 'lesson:' + X.lesson + ':c', 'broadcast')).toBe(false);
    expect(await canWrite(U.b1, 'lesson:' + X.lesson + ':s', 'presence')).toBe(false);
    expect(await canRead(U.b1, 'play:' + X.hallGame, 'broadcast')).toBe(false);
    expect(await rpc(U.b1, 'play_get', { p_game: X.duel })).toBe(null);
    expect(await rpc(U.b1, 'push_progress', { p_rows: JSON.stringify([{ item_id: X.item, n: 9, ok: 9 }]) })).toBe(0);
    expect(await rpc(U.b1, 'push_attempts', { p_rows: JSON.stringify([{ id: uuid(903), item_id: X.item, result: 'clean', at: Date.now() }]) })).toBe(0);
    // another student's game id: never touched
    expect(await rpc(U.b1, 'push_student_games', { p_rows: JSON.stringify([{ id: X.game, start_fen: START, movetext: '1. d4', color: 'w', updated_at: Date.now() + 1000 }]) })).toMatchObject({ saved: 0 });
    expect(await rpc(U.b1, 'push_student_games', { p_rows: JSON.stringify([{ id: X.game, deleted: true }]) })).toMatchObject({ saved: 0 });
    expect((await rows(U.A, 'select movetext from public.student_games where id = $1', [X.game]))[0].movetext).toBe('1. e4');
  });
});

describe('the administrator', () => {
  it('sees coaches and invitations, but no student, set or game of any coach', async () => {
    const r = await rpc(U.admin, 'admin_coaches', {});
    expect(r.ok).toBe(true);
    expect(r.coaches).toHaveLength(3);
    // only the NUMBER of students per coach (20261204000001); no name, set, lesson or id of a student
    expect(r.coaches.map((c) => c.students)).toEqual([3, 1, 0]);
    expect(JSON.stringify(r).replace(/"students":\d+/g, '')).not.toMatch(/Тимур|Аружан|Ерлан|Набор|student|lesson/i);
    expect(JSON.stringify(r)).not.toContain(X.s1);
    expect(await rpc(U.admin, 'owns_student', { p_student_id: X.sb })).toBe(false);
  });
  it('coach B cannot delete coach A (only the administrator can)', async () => {
    expect(await rpc(U.B, 'admin_delete_coach', { p_user: U.A.sub })).toEqual({ ok: false, error: 'not_admin' });
    expect(await rpc(U.a1, 'admin_delete_coach', { p_user: U.A.sub })).toEqual({ ok: false, error: 'not_admin' });
    expect(await rows(U.A, 'select id from public.students')).toHaveLength(3);
  });
  it('a coach who joined by an invitation is isolated as well', async () => {
    const C = { sub: uuid(950), email: 'c@example.com' };
    await db.query('insert into auth.users (id, email, email_confirmed_at) values ($1, $2, now())', [C.sub, C.email]);
    const inv = await rpc(U.admin, 'admin_create_coach_invite', {});
    expect(await rpc(C, 'accept_coach_invite', { p_token: inv.token })).toEqual({ ok: true });
    expect(await rows(C, 'select * from public.students')).toEqual([]);
    expect(await rows(C, 'select * from public.sets')).toEqual([]);
    expect(await rpc(C, 'reissue_invite', { p_student_id: X.s1 })).toEqual({ ok: false, error: 'not_found' });
    expect(await canRead(C, 'lesson:' + X.lesson + ':c', 'broadcast')).toBe(false);
  });
});

describe('what the API roles may call at all', () => {
  it('anon: only ping (and nothing that reads or writes data)', async () => {
    const r = await db.query(`select p.proname from pg_proc p join pg_namespace n on n.oid = p.pronamespace
      where n.nspname = 'public' and has_function_privilege('anon', p.oid, 'execute') order by 1`);
    expect(r.rows.map((x) => x.proname)).toEqual(['ping']);
  });
  it('anon: no table of the app at all', async () => {
    const r = await db.query(`select c.relname from pg_class c join pg_namespace n on n.oid = c.relnamespace
      where n.nspname = 'public' and c.relkind = 'r' and (has_table_privilege('anon', c.oid, 'select') or has_table_privilege('anon', c.oid, 'insert')
        or has_table_privilege('anon', c.oid, 'update') or has_table_privilege('anon', c.oid, 'delete'))`);
    expect(r.rows).toEqual([]);
  });
  it('every table of the app has Row Level Security on', async () => {
    const r = await db.query(`select c.relname from pg_class c join pg_namespace n on n.oid = c.relnamespace
      where n.nspname = 'public' and c.relkind = 'r' and not c.relrowsecurity`);
    expect(r.rows).toEqual([]);
  });
  // groups (20261223000001) add no callable function: the coach works with the tables under RLS
  it('authenticated: the known list (a new function must be added here on purpose)', async () => {
    const r = await db.query(`select distinct p.proname from pg_proc p join pg_namespace n on n.oid = p.pronamespace
      where n.nspname = 'public' and has_function_privilege('authenticated', p.oid, 'execute') order by 1`);
    expect(r.rows.map((x) => x.proname)).toEqual([
      '_lesson_live', 'accept_coach_invite', 'admin_coaches', 'admin_create_coach_invite', 'admin_delete_coach', 'admin_revoke_coach_invite',
      'become_coach', 'create_student', 'end_lesson', 'is_admin', 'is_anonymous', 'is_coach', 'item_assigned_to_me',
      'lesson_topic_ok', 'mark_game_reviewed', 'my_live_lesson', 'my_play', 'my_student_id', 'my_student_login', 'owns_set',
      'owns_student', 'ping', 'play_cancel', 'play_challenge', 'play_draw', 'play_flag', 'play_get', 'play_move', 'play_resign',
      'play_respond', 'play_start_hall', 'play_takeback', 'play_topic_ok', 'push_attempts', 'push_progress', 'push_student_games',
      'push_topics', 'redeem_invite_code', 'reissue_invite', 'set_assigned_to_me', 'set_parent_consent', 'set_student_login',
      'start_lesson', 'student_login', 'whoami']);
  });
});
