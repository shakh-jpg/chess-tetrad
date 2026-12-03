// The administrator deletes a coach (migration 20261204000001) on PGlite. All earlier migrations are
// applied first (20261203000001 with an administrator e-mail and the mistaken example e-mail in
// app_admins), the new one twice (idempotent).
import { describe, it, expect, beforeAll } from 'vitest';
import fs from 'node:fs';
import { PGlite } from '@electric-sql/pglite';
import { pgcrypto } from '@electric-sql/pglite/contrib/pgcrypto';

const read = (p) => fs.readFileSync(new URL(p, import.meta.url), 'utf8');
const MIG = (n) => read('../../supabase/migrations/' + n);
const ALL = ['20261114000001_init.sql', '20261116000001_student_password.sql', '20261118000001_live_lessons.sql',
  '20261122000001_attempts.sql', '20261122000002_parent_consent.sql', '20261122000003_cleanup.sql', '20261123000001_student_games.sql',
  '20261126000001_play.sql', '20261130000001_takeback.sql'];
const TOPICS = MIG('20261203000001_topics_coaches.sql').replace("'ВПИШИТЕ_СВОЮ_ПОЧТУ'", "'admin@example.com'");
const NEW = MIG('20261204000001_admin_delete_coach.sql');

const U = {
  admin: { sub: '00000000-0000-4000-8000-0000000000c1', email: 'admin@example.com' }, // the administrator, also a coach
  A: { sub: '00000000-0000-4000-8000-0000000000a1', email: 'a@example.com' },          // to be deleted
  B: { sub: '00000000-0000-4000-8000-0000000000b1', email: 'b@example.com' },          // stays
  boom: { sub: '00000000-0000-4000-8000-0000000000d1', email: 'boom@example.com' },    // deletion refused by the database
  a1: { sub: '00000000-0000-4000-8000-0000000000a2', is_anonymous: true },
  a2: { sub: '00000000-0000-4000-8000-0000000000a3', is_anonymous: true },
  kid: { sub: '00000000-0000-4000-8000-0000000000a4', email: 'kid@example.com' },      // an e-mail account bound as A's student
  b1: { sub: '00000000-0000-4000-8000-0000000000b2', is_anonymous: true },
  nobody: { sub: '00000000-0000-4000-8000-0000000000e1', email: 'nobody@example.com' } // signed in, not a coach
};
const FEN = '6k1/5ppp/8/8/8/8/5PPP/3R2K1 w - - 0 1';
const E4 = ['e2e4', 'e4', 'rnbqkbnr/pppppppp/8/8/4P3/8/PPPP1PPP/RNBQKBNR b KQkq e3 0 1'];
let db;
const X = {};

async function as(user, sql, params) {
  await db.exec('reset role');
  const claims = user ? { role: 'authenticated', sub: user.sub, email: user.email || '', is_anonymous: !!user.is_anonymous } : {};
  await db.query("select set_config('request.jwt.claims', $1, false)", [JSON.stringify(claims)]);
  await db.exec(user ? 'set role authenticated' : 'set role anon');
  try { return await db.query(sql, params || []); } finally { await db.exec('reset role'); }
}
const rows = async (user, sql, params) => (await as(user, sql, params)).rows;
const rpc = async (user, fn, args) => {
  const keys = Object.keys(args || {});
  return (await as(user, `select public.${fn}(${keys.map((k, i) => `${k} => $${i + 1}`).join(', ')}) as r`, keys.map((k) => args[k]))).rows[0].r;
};
const count = async (sql, params) => (await db.query('select count(*)::int as n from ' + sql, params || [])).rows[0].n;
async function student(coach, u, nick) {
  const r = await rpc(coach, 'create_student', { p_nick: nick, p_parent_consent: true });
  if (u) expect(await rpc(u, 'redeem_invite_code', { p_code: r.code })).toMatchObject({ ok: true });
  return r.student_id;
}
async function setWithItem(coach, sid) {
  const set = (await rows(coach, "insert into public.sets (coach_id, title, source) values ($1, 'Набор', 'Книга') returning id", [coach.sub]))[0].id;
  const item = (await rows(coach, "insert into public.set_items (set_id, kind, title, start_fen, movetext) values ($1, 'puzzle', 'З1', $2, '1. Rd8#') returning id", [set, FEN]))[0].id;
  await as(coach, 'insert into public.assignments (set_id, student_id) values ($1, $2)', [set, sid]);
  return { set, item };
}
// everything that belongs to one coach (directly or through the students)
async function worldOf(coach) {
  const c = [coach];
  return {
    coaches: await count('public.coaches where user_id = $1', c),
    students: await count('public.students where coach_id = $1', c),
    sets: await count('public.sets where coach_id = $1', c),
    items: await count('public.set_items i join public.sets s on s.id = i.set_id where s.coach_id = $1', c),
    progress: await count('public.progress p join public.students s on s.id = p.student_id where s.coach_id = $1', c),
    attempts: await count('public.attempts a join public.students s on s.id = a.student_id where s.coach_id = $1', c),
    lessons: await count('public.lessons where coach_id = $1', c),
    topics: await count('public.coach_topics where coach_id = $1', c),
    halls: await count('public.play_halls where coach_id = $1', c),
    games: await count('public.play_games where coach_id = $1', c),
    logins: await count('public.student_logins l join public.students s on s.id = l.student_id where s.coach_id = $1', c)
  };
}

beforeAll(async () => {
  db = await PGlite.create({ extensions: { pgcrypto } });
  await db.exec(read('./supabase-shim.sql'));
  await db.exec(read('./realtime-shim.sql'));
  for (const f of ALL) await db.exec(MIG(f));
  await db.exec(TOPICS);
  await db.exec("insert into public.app_admins (email) values ('твоя@почта.com')"); // the user's mistake on 03.12
  await db.exec(NEW);
  await db.exec(NEW); // idempotent
  for (const u of Object.values(U)) {
    await db.query('insert into auth.users (id, email, is_anonymous, email_confirmed_at) values ($1, $2, $3, $4)', [u.sub, u.email || null, !!u.is_anonymous, u.email ? new Date() : null]);
  }
  await db.exec("insert into public.coach_allowlist (email) values ('a@example.com'), ('b@example.com'), ('admin@example.com'), ('boom@example.com')");
  for (const c of [U.admin, U.A, U.B, U.boom]) expect(await rpc(c, 'become_coach', {})).toEqual({ ok: true });

  // coach A: students (two devices, one e-mail account, one without a device), a set, progress, a login,
  // a lesson, a duel, a hall, a topic
  X.s1 = await student(U.A, U.a1, 'Тимур');
  X.s2 = await student(U.A, U.a2, 'Аружан');
  X.s3 = await student(U.A, U.kid, 'Почта');
  X.s4 = await student(U.A, null, 'Без устройства');
  Object.assign(X, await setWithItem(U.A, X.s1));
  expect(await rpc(U.a1, 'push_progress', { p_rows: JSON.stringify([{ item_id: X.item, n: 1, ok: 1, clean: 1, box: 1, last: Date.now(), res: 'clean' }]) })).toBe(1);
  expect(await rpc(U.a1, 'push_attempts', { p_rows: JSON.stringify([{ id: '00000000-0000-4000-8000-000000000901', item_id: X.item, result: 'clean', mistakes: 0, hints: 0, seconds: 5, at: Date.now() }]) })).toBe(1);
  expect(await rpc(U.a2, 'set_student_login', { p_login: 'aruzhan', p_password: 'secret123' })).toMatchObject({ ok: true });
  await rpc(U.A, 'start_lesson', { p_students: '{' + X.s1 + '}' });
  const duel = (await rpc(U.A, 'play_challenge', { p_student: X.s1, p_color: 'b', p_base: 0, p_inc: 0 })).game_id;
  expect(await rpc(U.a1, 'play_respond', { p_game: duel, p_accept: true })).toMatchObject({ ok: true });
  expect((await rpc(U.A, 'play_move', { p_game: duel, p_ply: 0, p_uci: E4[0], p_san: E4[1], p_fen: E4[2], p_end: null })).ok).toBe(true);
  await rpc(U.A, 'play_start_hall', { p_title: 'Зал', p_base: 0, p_inc: 0, p_pairs: JSON.stringify([{ w: X.s1, b: X.s2 }]), p_bye: null, p_bye_mode: null });
  expect(await rpc(U.A, 'push_topics', { p_rows: JSON.stringify([{ id: 'tA', level: 'novice', section: 'tactics', title: 'Тема A', links: [], changed_at: 5 }]) })).toMatchObject({ saved: 1 });

  // coach B: an own world that must survive
  X.sb = await student(U.B, U.b1, 'Ерлан');
  Object.assign(X, { B: await setWithItem(U.B, X.sb) });
  expect(await rpc(U.B, 'push_topics', { p_rows: JSON.stringify([{ id: 'tB', level: 'novice', section: 'tactics', title: 'Тема B', links: [], changed_at: 5 }]) })).toMatchObject({ saved: 1 });
  X.worldB = await worldOf(U.B.sub);
  X.worldA = await worldOf(U.A.sub);
}, 120000);

describe('the mistaken example e-mail', () => {
  it('is removed from app_admins; the real administrator stays', async () => {
    expect((await db.query('select email from public.app_admins order by 1')).rows).toEqual([{ email: 'admin@example.com' }]);
  });
});

describe('admin_coaches: user_id and the number of students, no names', () => {
  it('each coach has user_id and students', async () => {
    const r = await rpc(U.admin, 'admin_coaches', {});
    expect(r.ok).toBe(true);
    const a = r.coaches.find((c) => c.email === 'a@example.com');
    expect(a).toMatchObject({ user_id: U.A.sub, students: 4, me: false });
    expect(r.coaches.find((c) => c.me)).toMatchObject({ user_id: U.admin.sub, students: 0 });
    expect(JSON.stringify(r)).not.toMatch(/Тимур|Аружан|Почта|Ерлан|Набор|aruzhan/);
  });
});

describe('who may delete', () => {
  it('a coach, a student, a signed-in non-coach: not_admin, nothing changes', async () => {
    for (const u of [U.B, U.A, U.a1, U.nobody]) {
      expect(await rpc(u, 'admin_delete_coach', { p_user: U.A.sub === u.sub ? U.B.sub : U.A.sub })).toEqual({ ok: false, error: 'not_admin' });
    }
    expect(await worldOf(U.A.sub)).toEqual(X.worldA);
    expect(await worldOf(U.B.sub)).toEqual(X.worldB);
  });
  it('anon cannot call it at all', async () => {
    await expect(as(null, 'select public.admin_delete_coach($1)', [U.A.sub])).rejects.toThrow(/permission denied/);
  });
  it('the administrator cannot delete self, a non-coach or a missing user', async () => {
    expect(await rpc(U.admin, 'admin_delete_coach', { p_user: U.admin.sub })).toEqual({ ok: false, error: 'self' });
    expect(await rpc(U.admin, 'admin_delete_coach', { p_user: U.nobody.sub })).toEqual({ ok: false, error: 'not_found' });
    expect(await rpc(U.admin, 'admin_delete_coach', { p_user: U.a1.sub })).toEqual({ ok: false, error: 'not_found' });
    expect(await rpc(U.admin, 'admin_delete_coach', { p_user: '00000000-0000-4000-8000-000000000999' })).toEqual({ ok: false, error: 'not_found' });
    expect(await count('public.coaches')).toBe(4);
  });
  it('another administrator is not deleted', async () => {
    await db.exec("insert into public.app_admins (email) values ('b@example.com')");
    try {
      expect(await rpc(U.admin, 'admin_delete_coach', { p_user: U.B.sub })).toEqual({ ok: false, error: 'admin' });
    } finally { await db.exec("delete from public.app_admins where email = 'b@example.com'"); }
  });
  it('the database refuses the deletion: nothing changes, a clear answer', async () => {
    await db.exec(`create or replace function public._test_refuse() returns trigger language plpgsql as $$
      begin raise exception 'refused' using errcode = '42501'; end $$;
      create trigger test_refuse before delete on auth.users for each row when (old.email = 'boom@example.com') execute function public._test_refuse();`);
    try {
      expect(await rpc(U.admin, 'admin_delete_coach', { p_user: U.boom.sub })).toEqual({ ok: false, error: 'delete_failed', code: '42501' });
      expect(await count('public.coaches where user_id = $1', [U.boom.sub])).toBe(1);
      expect(await count("public.coach_allowlist where email = 'boom@example.com'")).toBe(1); // rolled back too
    } finally { await db.exec('drop trigger test_refuse on auth.users; drop function public._test_refuse();'); }
  });
});

describe('the administrator deletes coach A', () => {
  it('ok with the number of students; everything of A is gone', async () => {
    expect(X.worldA).toMatchObject({ students: 4, sets: 1, topics: 1, lessons: 1, halls: 1, logins: 1 });
    expect(X.worldA.games).toBeGreaterThan(1);
    expect(await rpc(U.admin, 'admin_delete_coach', { p_user: U.A.sub })).toEqual({ ok: true, students: 4 });
    expect(Object.values(await worldOf(U.A.sub)).every((n) => n === 0)).toBe(true);
    for (const t of ['students where id = any($1)', 'assignments where student_id = any($1)', 'progress where student_id = any($1)',
      'attempts where student_id = any($1)', 'student_invites where student_id = any($1)', 'student_logins where student_id = any($1)']) {
      expect(await count('public.' + t, [[X.s1, X.s2, X.s3, X.s4]])).toBe(0);
    }
    expect(await count('public.set_items where id = $1', [X.item])).toBe(0);
    expect(await rpc(U.admin, 'admin_delete_coach', { p_user: U.A.sub })).toEqual({ ok: false, error: 'not_found' });
  });
  it('the e-mail is gone from auth.users and coach_allowlist; the students\' anonymous devices too; the e-mail student stays', async () => {
    expect(await count("auth.users where lower(email) = 'a@example.com'")).toBe(0);
    expect(await count("public.coach_allowlist where email = 'a@example.com'")).toBe(0);
    expect(await count('auth.users where id = any($1)', [[U.a1.sub, U.a2.sub]])).toBe(0);
    expect(await count('public.redeem_attempts where user_id = any($1)', [[U.A.sub, U.a1.sub, U.a2.sub]])).toBe(0);
    expect(await count('auth.users where id = $1', [U.kid.sub])).toBe(1);
    expect(await rpc(U.kid, 'my_student_id', {})).toBe(null);
  });
  it('coach B, the administrator and their data are untouched', async () => {
    expect(await worldOf(U.B.sub)).toEqual(X.worldB);
    expect(await count('auth.users where id = any($1)', [[U.B.sub, U.b1.sub, U.admin.sub]])).toBe(3);
    expect(await rpc(U.b1, 'my_student_id', {})).toBe(X.sb);
    expect(await count("public.coach_allowlist where email = 'b@example.com'")).toBe(1);
    const r = await rpc(U.admin, 'admin_coaches', {});
    expect(r.coaches.map((c) => c.email).sort()).toEqual(['admin@example.com', 'b@example.com', 'boom@example.com']);
  });
  it('a new sign-up with the same e-mail is a fresh account: not a coach by itself, a coach by a new invitation, no old data', async () => {
    const A2 = { sub: '00000000-0000-4000-8000-0000000000a9', email: 'a@example.com' };
    await db.query('insert into auth.users (id, email, email_confirmed_at) values ($1, $2, now())', [A2.sub, A2.email]);
    expect(await rpc(A2, 'become_coach', {})).toEqual({ ok: false, error: 'not_allowed' });
    expect(await rpc(A2, 'is_coach', {})).toBe(false);
    const inv = await rpc(U.admin, 'admin_create_coach_invite', {});
    expect(await rpc(A2, 'accept_coach_invite', { p_token: inv.token })).toEqual({ ok: true });
    expect(await rows(A2, 'select * from public.students')).toEqual([]);
    expect(await rows(A2, 'select * from public.sets')).toEqual([]);
    expect(await rows(A2, 'select * from public.coach_topics')).toEqual([]);
    // the deleted coach's invitation stays in the list; deleting the new one leaves no used_by behind
    expect(await rpc(U.admin, 'admin_delete_coach', { p_user: A2.sub })).toEqual({ ok: true, students: 0 });
    const r = await rpc(U.admin, 'admin_coaches', {});
    expect(r.invites[0]).toMatchObject({ status: 'used', used_email: null });
  });
});
