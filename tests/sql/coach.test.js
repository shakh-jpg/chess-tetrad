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
const STAGE6 = ['20261122000001_attempts.sql', '20261122000002_parent_consent.sql', '20261122000003_cleanup.sql'];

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

describe('parent consent', () => {
  it('no consent, no student: the new call needs p_parent_consent = true, the old call is refused', async () => {
    const before = (await db.query('select count(*)::int n from public.students')).rows[0].n;
    expect(await rpc(U.coach, 'create_student', { p_nick: 'Без согласия', p_parent_consent: false })).toEqual({ ok: false, error: 'consent_required' });
    expect(await rpc(U.coach, 'create_student', { p_nick: 'Без согласия', p_parent_consent: null })).toEqual({ ok: false, error: 'consent_required' });
    expect(await rpc(U.coach, 'create_student', { p_nick: 'Старый вызов' })).toEqual({ ok: false, error: 'consent_required' });
    expect(await rpc(U.st1, 'create_student', { p_nick: 'x', p_parent_consent: true })).toEqual({ ok: false, error: 'not_a_coach' });
    expect((await db.query('select count(*)::int n from public.students')).rows[0].n).toBe(before);
  });
  it('with consent the student is created and the date is stored', async () => {
    const r = await rpc(U.coach, 'create_student', { p_nick: 'С согласием', p_parent_consent: true });
    expect(r).toMatchObject({ ok: true, nick: 'С согласием' });
    expect(r.code).toMatch(/^[A-Z2-9]{4}-[A-Z2-9]{4}-[A-Z2-9]{4}$/);
    const row = (await rows(U.coach, 'select consent_at from public.students where id = $1', [r.student_id]))[0];
    expect(Math.abs(new Date(row.consent_at).getTime() - Date.now())).toBeLessThan(60000);
  });
  it('set_parent_consent: for own students only, the first date is kept; nobody edits consent_at directly', async () => {
    await db.query('update public.students set consent_at = null where id = $1', [s1]);
    const a = await rpc(U.coach, 'set_parent_consent', { p_student_id: s1 });
    expect(a.ok).toBe(true);
    const b = await rpc(U.coach, 'set_parent_consent', { p_student_id: s1 });
    expect(b.consent_at).toBe(a.consent_at);
    expect(await rpc(U.coach2, 'set_parent_consent', { p_student_id: s1 })).toEqual({ ok: false, error: 'not_found' });
    expect(await rpc(U.st1, 'set_parent_consent', { p_student_id: s1 })).toEqual({ ok: false, error: 'not_found' });
    await expect(as(U.coach, 'update public.students set consent_at = now() where id = $1', [s1])).rejects.toThrow(/permission denied/);
    await expect(as(null, "select public.set_parent_consent('00000000-0000-4000-8000-000000000000')")).rejects.toThrow(/permission denied/);
  });
  it('another coach does not see the students (and their consent dates) of this coach', async () => {
    expect((await rows(U.coach2, 'select nick from public.students')).map((r) => r.nick)).toEqual(['Чужой']);
    expect((await rows(U.st2, 'select nick from public.students')).map((r) => r.nick)).toEqual(['Дана']);
  });
  it('every SECURITY DEFINER function of stage 6 has an empty search_path', async () => {
    const r = (await db.query(`select p.proname, p.proconfig from pg_proc p join pg_namespace n on n.oid = p.pronamespace
      where n.nspname = 'public' and p.prosecdef and p.proname in ('push_attempts', 'create_student', 'set_parent_consent', 'cleanup_abandoned')`)).rows;
    expect(r.length).toBeGreaterThanOrEqual(4);
    for (const f of r) expect((f.proconfig || []).join(',')).toMatch(/search_path=("")?$/);
  });
});

describe('cleanup of abandoned anonymous accounts', () => {
  const OLD = { // anonymous users made "old" directly in the database
    gone: { sub: '00000000-0000-4000-8000-000000000041', is_anonymous: true },    // student, not seen for 200 days
    recent: { sub: '00000000-0000-4000-8000-000000000042', is_anonymous: true },  // student, seen 10 days ago
    lost: { sub: '00000000-0000-4000-8000-000000000043', is_anonymous: true },    // never became a student, 8 days old
    fresh: { sub: '00000000-0000-4000-8000-000000000044', is_anonymous: true }    // never became a student, 2 days old
  };
  let sGone, sRecent;
  const users = async () => (await db.query('select id from auth.users')).rows.map((r) => r.id);
  beforeAll(async () => {
    for (const u of Object.values(OLD)) await db.query('insert into auth.users (id, is_anonymous) values ($1, true)', [u.sub]);
    sGone = await student(U.coach, OLD.gone, 'Давно');
    sRecent = await student(U.coach, OLD.recent, 'Недавно');
    await db.query("update public.students set last_seen_at = now() - interval '200 days', bound_at = now() - interval '300 days' where id = $1", [sGone]);
    await db.query("update public.students set last_seen_at = now() - interval '10 days' where id = $1", [sRecent]);
    await db.query("update auth.users set created_at = now() - interval '400 days' where id in ($1, $2)", [OLD.gone.sub, OLD.recent.sub]);
    await db.query("update auth.users set created_at = now() - interval '8 days' where id = $1", [OLD.lost.sub]);
    await db.query("update auth.users set created_at = now() - interval '2 days' where id = $1", [OLD.fresh.sub]);
    await db.query("update auth.users set created_at = now() - interval '900 days' where id = $1", [U.coach.sub]); // old coach: never touched
    await db.query("insert into public.redeem_attempts (user_id, at, ok) values ($1, now() - interval '40 days', false), ($1, now(), false)", [OLD.lost.sub]);
    await db.query("insert into public.attempts (id, student_id, item_id, result, at) values ($1, $2, $3, 'clean', now() - interval '500 days')", [A(90), s1, item1]);
  });
  it('nobody can call it through the API', async () => {
    await expect(as(U.coach, 'select public.cleanup_abandoned()')).rejects.toThrow(/permission denied/);
    await expect(as(U.st1, 'select public.cleanup_abandoned()')).rejects.toThrow(/permission denied/);
    await expect(as(null, 'select public.cleanup_abandoned()')).rejects.toThrow(/permission denied/);
  });
  it('guards against a typo that would sign out everybody', async () => {
    await expect(db.query('select public.cleanup_abandoned(1)')).rejects.toThrow(/at least 30/);
    await expect(db.query('select public.cleanup_abandoned(180, 0)')).rejects.toThrow(/at least 1/);
  });
  it('dry run only counts', async () => {
    const before = await users();
    const r = (await db.query('select public.cleanup_abandoned(p_dry_run => true) as r')).rows[0].r;
    expect(r).toMatchObject({ dry_run: true, inactive_student_devices: 1, unbound_anonymous_users: 1, old_code_tries: 1, old_attempts: 1 });
    expect(await users()).toEqual(before);
  });
  it('deletes the device of a long-inactive student (the student and progress stay) and old unbound anonymous users', async () => {
    const r = (await db.query('select public.cleanup_abandoned() as r')).rows[0].r;
    expect(r).toMatchObject({ dry_run: false, inactive_student_devices: 1, unbound_anonymous_users: 1 });
    const left = await users();
    expect(left).not.toContain(OLD.gone.sub);
    expect(left).not.toContain(OLD.lost.sub);
    for (const u of [OLD.recent, OLD.fresh, U.coach, U.coach2, U.st1, U.st2, U.other]) expect(left).toContain(u.sub);
    const g = (await db.query('select nick, user_id from public.students where id = $1', [sGone])).rows[0];
    expect(g).toEqual({ nick: 'Давно', user_id: null }); // the coach keeps the student
    expect((await db.query("select count(*)::int n from public.redeem_attempts where at < now() - interval '30 days'")).rows[0].n).toBe(0);
    expect((await db.query('select count(*)::int n from public.attempts where id = $1', [A(90)])).rows[0].n).toBe(0);
    expect((await db.query('select count(*)::int n from public.attempts')).rows[0].n).toBeGreaterThan(0); // recent attempts stay
  });
  it('the student signs in again with a new code: progress is still there', async () => {
    const re = await rpc(U.coach, 'reissue_invite', { p_student_id: sGone });
    const back = { sub: '00000000-0000-4000-8000-000000000045', is_anonymous: true };
    await db.query('insert into auth.users (id, is_anonymous) values ($1, true)', [back.sub]);
    expect(await rpc(back, 'redeem_invite_code', { p_code: re.code })).toMatchObject({ ok: true, student_id: sGone });
  });
  it('running it again changes nothing', async () => {
    const r = (await db.query('select public.cleanup_abandoned() as r')).rows[0].r;
    expect(r).toMatchObject({ inactive_student_devices: 0, unbound_anonymous_users: 0, old_code_tries: 0, old_attempts: 0 });
  });
});
