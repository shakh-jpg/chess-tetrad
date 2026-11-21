// Stage 6 (coach tools) on PGlite: attempts log, parent consent, cleanup of abandoned anonymous users.
// All earlier migrations are applied first, each new one twice (must be idempotent).
import { describe, it, expect, beforeAll } from 'vitest';
import fs from 'node:fs';
import { PGlite } from '@electric-sql/pglite';
import { pgcrypto } from '@electric-sql/pglite/contrib/pgcrypto';

const read = (p) => fs.readFileSync(new URL(p, import.meta.url), 'utf8');
const SHIM = read('./supabase-shim.sql');
const RT = read('./realtime-shim.sql');
const MIG = (n) => read('../../supabase/migrations/' + n);
const EARLIER = ['20261114000001_init.sql', '20261116000001_student_password.sql', '20261118000001_live_lessons.sql'];
const STAGE6 = ['20261122000001_attempts.sql'];

const U = {
  coach: { sub: '00000000-0000-4000-8000-0000000000c1', email: 'coach@example.com' },
  coach2: { sub: '00000000-0000-4000-8000-0000000000c2', email: 'coach2@example.com' },
  st1: { sub: '00000000-0000-4000-8000-000000000031', is_anonymous: true },
  st2: { sub: '00000000-0000-4000-8000-000000000032', is_anonymous: true },
  other: { sub: '00000000-0000-4000-8000-000000000033', is_anonymous: true }, // coach2's student
  stranger: { sub: '00000000-0000-4000-8000-000000000034', is_anonymous: true }
};
const FEN = '6k1/5ppp/8/8/8/8/5PPP/3R2K1 w - - 0 1';
const A = (n) => '10000000-0000-4000-8000-' + String(n).padStart(12, '0');

let db, s1, sOther, setA, item1, item2, setB, itemB;
async function as(user, sql, params) {
  await db.exec('reset role');
  const claims = user ? { role: 'authenticated', sub: user.sub, email: user.email || '', is_anonymous: !!user.is_anonymous } : {};
  await db.query("select set_config('request.jwt.claims', $1, false)", [JSON.stringify(claims)]);
  await db.exec(user ? 'set role authenticated' : 'set role anon');
  try { return await db.query(sql, params || []); } finally { await db.exec('reset role'); }
}
const rpc = async (user, fn, args) => {
  const keys = Object.keys(args || {});
  return (await as(user, `select public.${fn}(${keys.map((k, i) => `${k} => $${i + 1}`).join(', ')}) as r`, keys.map((k) => args[k]))).rows[0].r;
};
const rows = async (user, sql, params) => (await as(user, sql, params)).rows;
const push = (user, list) => rpc(user, 'push_attempts', { p_rows: JSON.stringify(list) });

let createStudent = (coach, nick) => rpc(coach, 'create_student', { p_nick: nick });
// creates a student of `coach` bound to the anonymous user `u`
async function student(coach, u, nick) {
  const r = await createStudent(coach, nick);
  expect(await rpc(u, 'redeem_invite_code', { p_code: r.code })).toMatchObject({ ok: true });
  return r.student_id;
}

beforeAll(async () => {
  db = await PGlite.create({ extensions: { pgcrypto } });
  await db.exec(SHIM);
  await db.exec(RT);
  for (const f of EARLIER) await db.exec(MIG(f));
  for (const f of STAGE6) { await db.exec(MIG(f)); await db.exec(MIG(f)); }
  for (const u of Object.values(U)) {
    await db.query('insert into auth.users (id, email, is_anonymous) values ($1, $2, $3)', [u.sub, u.email || null, !!u.is_anonymous]);
  }
  await db.exec("insert into public.coach_allowlist (email) values ('coach@example.com'), ('coach2@example.com')");
  expect(await rpc(U.coach, 'become_coach', {})).toEqual({ ok: true });
  expect(await rpc(U.coach2, 'become_coach', {})).toEqual({ ok: true });
  if (STAGE6.some((f) => /consent/.test(f))) createStudent = (coach, nick) => rpc(coach, 'create_student', { p_nick: nick, p_parent_consent: true });
  s1 = await student(U.coach, U.st1, 'Арман');
  await student(U.coach, U.st2, 'Дана');
  sOther = await student(U.coach2, U.other, 'Чужой');
  setA = (await rows(U.coach, "insert into public.sets (coach_id, title) values ($1, 'Мат в 1') returning id", [U.coach.sub]))[0].id;
  [item1, item2] = (await rows(U.coach, `insert into public.set_items (set_id, position, kind, start_fen, movetext)
    values ($1, 0, 'puzzle', $2, '1. Rd8#'), ($1, 1, 'puzzle', $2, '1. Rd8#') returning id`, [setA, FEN])).map((r) => r.id);
  await as(U.coach, 'insert into public.assignments (set_id, student_id) values ($1, $2)', [setA, s1]);
  setB = (await rows(U.coach2, "insert into public.sets (coach_id, title) values ($1, 'Чужой') returning id", [U.coach2.sub]))[0].id;
  itemB = (await rows(U.coach2, "insert into public.set_items (set_id, kind, start_fen) values ($1, 'puzzle', $2) returning id", [setB, FEN]))[0].id;
  await as(U.coach2, 'insert into public.assignments (set_id, student_id) values ($1, $2)', [setB, sOther]);
}, 60000);

describe('attempts (coach statistics)', () => {
  const t = Date.now() - 3600e3;
  it('a student uploads own attempts for assigned puzzles only; re-sending is harmless', async () => {
    expect(await push(U.st1, [
      { id: A(1), item_id: item1, result: 'clean', mistakes: 0, hints: 0, seconds: 30, at: t },
      { id: A(2), item_id: item1, result: 'help', mistakes: 2, hints: 1, seconds: 75, at: t + 1000 },
      { id: A(3), item_id: itemB, result: 'clean', at: t }, // not assigned to this student
      { id: A(4), item_id: item2, result: 'bogus', at: t }, // bad result
      { id: 'not-a-uuid', item_id: item2, result: 'clean', at: t },
      { id: A(5), item_id: item2, result: 'fail', mistakes: 'x', at: t }, // bad number
      'garbage'
    ])).toBe(2);
    expect(await push(U.st1, [{ id: A(1), item_id: item1, result: 'fail', at: t }])).toBe(0); // same id: ignored
    expect((await rows(U.st1, 'select id, result, mistakes, hints, seconds from public.attempts order by at'))).toEqual([
      { id: A(1), result: 'clean', mistakes: 0, hints: 0, seconds: 30 },
      { id: A(2), result: 'help', mistakes: 2, hints: 1, seconds: 75 }
    ]);
  });
  it('values are clamped; a clock in the future becomes now', async () => {
    expect(await push(U.st1, [{ id: A(6), item_id: item2, result: 'fail', mistakes: 500, hints: 50, seconds: 999999, at: Date.now() + 365 * 864e5 }])).toBe(1);
    const r = (await db.query('select mistakes, hints, seconds, at <= now() as past from public.attempts where id = $1', [A(6)])).rows[0];
    expect(r).toEqual({ mistakes: 99, hints: 9, seconds: 86400, past: true });
  });
  it('the coach reads attempts of own students only; other students and coaches see nothing', async () => {
    expect(await push(U.other, [{ id: A(7), item_id: itemB, result: 'clean', at: t }])).toBe(1);
    expect((await rows(U.coach, 'select student_id from public.attempts')).every((r) => r.student_id === s1)).toBe(true);
    expect((await rows(U.coach, 'select count(*)::int n from public.attempts'))[0].n).toBe(3);
    expect((await rows(U.coach2, 'select student_id from public.attempts'))).toEqual([{ student_id: sOther }]);
    expect(await rows(U.st2, 'select * from public.attempts')).toEqual([]);
    expect(await rows(U.stranger, 'select * from public.attempts')).toEqual([]);
    await expect(as(null, 'select * from public.attempts')).rejects.toThrow(/permission denied/);
  });
  it('nobody writes the table directly; only students may call push_attempts', async () => {
    await expect(as(U.st1, "insert into public.attempts (id, student_id, item_id, result) values ($1, $2, $3, 'clean')", [A(8), s1, item1])).rejects.toThrow(/permission denied/);
    await expect(as(U.coach, 'delete from public.attempts')).rejects.toThrow(/permission denied/);
    await expect(as(U.st1, 'update public.attempts set mistakes = 0')).rejects.toThrow(/permission denied/);
    await expect(push(U.coach, [])).rejects.toThrow(/not_a_student/);
    await expect(push(U.stranger, [])).rejects.toThrow(/not_a_student/);
    await expect(as(null, "select public.push_attempts('[]'::jsonb)")).rejects.toThrow(/permission denied/);
  });
  it('push_attempts runs with an empty search_path (SECURITY DEFINER rule)', async () => {
    const r = (await db.query("select prosecdef, proconfig from pg_proc where proname = 'push_attempts'")).rows[0];
    expect(r.prosecdef).toBe(true);
    expect(r.proconfig.join(',')).toMatch(/search_path=("")?$/);
  });
});
