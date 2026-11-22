// Student games (migration 20261123000001) on PGlite: who reads, who writes, limits, cascade,
// cleanup. All earlier migrations are applied first; the new one twice (must be idempotent).
import { describe, it, expect, beforeAll } from 'vitest';
import fs from 'node:fs';
import { PGlite } from '@electric-sql/pglite';
import { pgcrypto } from '@electric-sql/pglite/contrib/pgcrypto';

const read = (p) => fs.readFileSync(new URL(p, import.meta.url), 'utf8');
const MIG = (n) => read('../../supabase/migrations/' + n);
const ALL = ['20261114000001_init.sql', '20261116000001_student_password.sql', '20261118000001_live_lessons.sql',
  '20261122000001_attempts.sql', '20261122000002_parent_consent.sql', '20261122000003_cleanup.sql'];
const NEW = '20261123000001_student_games.sql';

const U = {
  coach: { sub: '00000000-0000-4000-8000-0000000000c1', email: 'coach@example.com' },
  coach2: { sub: '00000000-0000-4000-8000-0000000000c2', email: 'coach2@example.com' },
  st1: { sub: '00000000-0000-4000-8000-000000000031', is_anonymous: true },
  st2: { sub: '00000000-0000-4000-8000-000000000032', is_anonymous: true },
  other: { sub: '00000000-0000-4000-8000-000000000033', is_anonymous: true }, // coach2's student
  stranger: { sub: '00000000-0000-4000-8000-000000000034', is_anonymous: true }
};
const START = 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1';
const G = (n) => '20000000-0000-4000-8000-' + String(n).padStart(12, '0');

let db, s1, s2, sOther;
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
const push = (user, list) => rpc(user, 'push_student_games', { p_rows: JSON.stringify(list) });
const game = (n, over) => Object.assign({ id: G(n), start_fen: START, movetext: '1. e4 e5 2. Nf3', opponent: 'Айдана', event: 'Клуб, 3 тур', result: '0-1', color: 'b', played_on: '2026-11-23', updated_at: Date.now() - 60000 }, over || {});

async function student(coach, u, nick) {
  const r = await rpc(coach, 'create_student', { p_nick: nick, p_parent_consent: true });
  expect(await rpc(u, 'redeem_invite_code', { p_code: r.code })).toMatchObject({ ok: true });
  return r.student_id;
}

beforeAll(async () => {
  db = await PGlite.create({ extensions: { pgcrypto } });
  await db.exec(read('./supabase-shim.sql'));
  await db.exec(read('./realtime-shim.sql'));
  for (const f of ALL) await db.exec(MIG(f));
  await db.exec(MIG(NEW)); await db.exec(MIG(NEW));
  for (const u of Object.values(U)) await db.query('insert into auth.users (id, email, is_anonymous) values ($1, $2, $3)', [u.sub, u.email || null, !!u.is_anonymous]);
  await db.exec("insert into public.coach_allowlist (email) values ('coach@example.com'), ('coach2@example.com')");
  expect(await rpc(U.coach, 'become_coach', {})).toEqual({ ok: true });
  expect(await rpc(U.coach2, 'become_coach', {})).toEqual({ ok: true });
  s1 = await student(U.coach, U.st1, 'Тимур');
  s2 = await student(U.coach, U.st2, 'Аружан');
  sOther = await student(U.coach2, U.other, 'Чужой');
}, 60000);

describe('student games: writing', () => {
  it('a student uploads own games; bad rows are skipped; texts are clipped', async () => {
    const r = await push(U.st1, [
      game(1),
      game(2, { opponent: '  ' + 'О'.repeat(100) + '  ', event: 'Е'.repeat(200), result: 'evil', played_on: '2026-13-45' }),
      game(3, { start_fen: 'not a fen' }),
      game(4, { color: 'x' }),
      game(5, { movetext: 'x'.repeat(20001) }),
      { id: 'not-a-uuid', start_fen: START, color: 'w' },
      'garbage'
    ]);
    expect(r).toEqual({ ok: true, saved: 2, skipped: 5, limit: false });
    const got = await rows(U.st1, 'select id, opponent, event, result, color, played_on::text as d, movetext from public.student_games order by id');
    expect(got[0]).toMatchObject({ id: G(1), opponent: 'Айдана', event: 'Клуб, 3 тур', result: '0-1', color: 'b', d: '2026-11-23', movetext: '1. e4 e5 2. Nf3' });
    expect(got[1]).toMatchObject({ id: G(2), result: '*', d: null });
    expect(got[1].opponent.length).toBe(60);
    expect(got[1].event.length).toBe(80);
  });
  it('re-sending updates; an older copy never overwrites a newer one; a clock in the future becomes now', async () => {
    expect(await push(U.st1, [game(1, { movetext: '1. e4 e5 2. Nf3 Nc6', updated_at: Date.now() - 30000 })])).toMatchObject({ saved: 1 });
    expect(await push(U.st1, [game(1, { movetext: '1. d4', updated_at: Date.now() - 50000 })])).toMatchObject({ saved: 0, skipped: 1 });
    expect((await rows(U.st1, 'select movetext from public.student_games where id = $1', [G(1)]))[0].movetext).toBe('1. e4 e5 2. Nf3 Nc6');
    expect(await push(U.st1, [game(6, { updated_at: Date.now() + 365 * 864e5 })])).toMatchObject({ saved: 1 });
    expect((await db.query('select updated_at <= now() as past from public.student_games where id = $1', [G(6)])).rows[0].past).toBe(true);
  });
  it('another student cannot overwrite or delete a game id of someone else', async () => {
    expect(await push(U.st2, [game(1, { movetext: '1. a4', updated_at: Date.now() })])).toMatchObject({ saved: 0, skipped: 1 });
    expect(await push(U.st2, [{ id: G(1), deleted: true }])).toMatchObject({ saved: 0 });
    const r = (await db.query('select student_id, movetext from public.student_games where id = $1', [G(1)])).rows[0];
    expect(r).toEqual({ student_id: s1, movetext: '1. e4 e5 2. Nf3 Nc6' });
  });
  it('nobody writes the table directly; only students may call push_student_games', async () => {
    await expect(as(U.st1, 'insert into public.student_games (id, student_id, start_fen) values ($1, $2, $3)', [G(90), s1, START])).rejects.toThrow(/permission denied/);
    await expect(as(U.st1, "update public.student_games set movetext = ''")).rejects.toThrow(/permission denied/);
    await expect(as(U.st1, 'delete from public.student_games')).rejects.toThrow(/permission denied/);
    await expect(as(U.coach, "update public.student_games set reviewed_at = now()")).rejects.toThrow(/permission denied/);
    await expect(as(U.coach, 'delete from public.student_games')).rejects.toThrow(/permission denied/);
    await expect(push(U.coach, [])).rejects.toThrow(/not_a_student/);
    await expect(push(U.stranger, [])).rejects.toThrow(/not_a_student/);
    await expect(as(null, "select public.push_student_games('[]'::jsonb)")).rejects.toThrow(/permission denied/);
  });
  it('at most 50 rows per call', async () => {
    await expect(push(U.st1, Array.from({ length: 51 }, (_, i) => game(500 + i)))).rejects.toThrow(/bad_rows/);
  });
});

describe('student games: reading and «разобрана»', () => {
  beforeAll(async () => {
    expect(await push(U.other, [game(70, { opponent: 'Кто-то' })])).toMatchObject({ saved: 1 });
    expect(await push(U.st2, [game(71)])).toMatchObject({ saved: 1 });
  });
  it('the student sees own games, the coach the games of own students, nobody else anything', async () => {
    expect((await rows(U.st1, 'select student_id from public.student_games')).every((r) => r.student_id === s1)).toBe(true);
    expect((await rows(U.st2, 'select id from public.student_games')).map((r) => r.id)).toEqual([G(71)]);
    const mine = await rows(U.coach, 'select distinct student_id from public.student_games order by 1');
    expect(mine.map((r) => r.student_id).sort()).toEqual([s1, s2].sort());
    expect((await rows(U.coach2, 'select student_id from public.student_games')).map((r) => r.student_id)).toEqual([sOther]);
    expect(await rows(U.stranger, 'select * from public.student_games')).toEqual([]);
    await expect(as(null, 'select * from public.student_games')).rejects.toThrow(/permission denied/);
  });
  it('the coach marks own students\' games only; students cannot', async () => {
    const a = await rpc(U.coach, 'mark_game_reviewed', { p_id: G(1) });
    expect(a.ok).toBe(true);
    expect(a.reviewed_at).toBeTruthy();
    const b = await rpc(U.coach, 'mark_game_reviewed', { p_id: G(1), p_reviewed: true });
    expect(b.reviewed_at).toBe(a.reviewed_at); // the first date is kept
    expect(await rpc(U.coach2, 'mark_game_reviewed', { p_id: G(1) })).toEqual({ ok: false, error: 'not_found' });
    expect(await rpc(U.st1, 'mark_game_reviewed', { p_id: G(1) })).toEqual({ ok: false, error: 'not_found' });
    await expect(as(null, "select public.mark_game_reviewed('" + G(1) + "')")).rejects.toThrow(/permission denied/);
    expect(await rpc(U.coach, 'mark_game_reviewed', { p_id: G(1), p_reviewed: false })).toEqual({ ok: true, reviewed_at: null });
    await rpc(U.coach, 'mark_game_reviewed', { p_id: G(1) });
  });
  it('new moves after the review make the game new again; the same moves keep the mark', async () => {
    await push(U.st1, [game(1, { movetext: '1. e4 e5 2. Nf3 Nc6', updated_at: Date.now() - 20000, event: 'Клуб, 4 тур' })]);
    expect((await rows(U.coach, 'select reviewed_at from public.student_games where id = $1', [G(1)]))[0].reviewed_at).not.toBe(null);
    await push(U.st1, [game(1, { movetext: '1. e4 e5 2. Nf3 Nc6 3. Bb5', updated_at: Date.now() - 10000 })]);
    expect((await rows(U.coach, 'select reviewed_at from public.student_games where id = $1', [G(1)]))[0].reviewed_at).toBe(null);
  });
  it('the student deletes an own game', async () => {
    expect(await push(U.st1, [{ id: G(6), deleted: true }])).toMatchObject({ saved: 1 });
    expect(await rows(U.coach, 'select id from public.student_games where id = $1', [G(6)])).toEqual([]);
  });
  it('both functions are SECURITY DEFINER with an empty search_path', async () => {
    const r = (await db.query(`select p.proname, p.prosecdef, p.proconfig from pg_proc p join pg_namespace n on n.oid = p.pronamespace
      where n.nspname = 'public' and p.proname in ('push_student_games', 'mark_game_reviewed')`)).rows;
    expect(r.length).toBe(2);
    for (const f of r) { expect(f.prosecdef).toBe(true); expect((f.proconfig || []).join(',')).toMatch(/search_path=("")?$/); }
  });
});

describe('student games: limits, deletion, cleanup', () => {
  it('at most 300 games per student; updating an existing one still works at the limit', async () => {
    const have = (await db.query('select count(*)::int n from public.student_games where student_id = $1', [s2])).rows[0].n;
    for (let k = 0; k < 300 - have; k += 50) {
      const batch = Array.from({ length: Math.min(50, 300 - have - k) }, (_, i) => game(1000 + k + i));
      expect((await push(U.st2, batch)).saved).toBe(batch.length);
    }
    expect((await db.query('select count(*)::int n from public.student_games where student_id = $1', [s2])).rows[0].n).toBe(300);
    expect(await push(U.st2, [game(2000)])).toEqual({ ok: true, saved: 0, skipped: 1, limit: true });
    expect(await push(U.st2, [game(71, { movetext: '1. c4', updated_at: Date.now() })])).toMatchObject({ saved: 1, limit: false });
  });
  it('cleanup_abandoned removes the device of a long-inactive student, not the games', async () => {
    await db.query("update public.students set last_seen_at = now() - interval '200 days', bound_at = now() - interval '300 days' where id = $1", [s1]);
    await db.query("update auth.users set created_at = now() - interval '400 days' where id = $1", [U.st1.sub]);
    const before = (await db.query('select count(*)::int n from public.student_games where student_id = $1', [s1])).rows[0].n;
    const r = (await db.query('select public.cleanup_abandoned() as r')).rows[0].r;
    expect(r.inactive_student_devices).toBeGreaterThanOrEqual(1);
    expect((await db.query('select user_id from public.students where id = $1', [s1])).rows[0].user_id).toBe(null);
    expect((await db.query('select count(*)::int n from public.student_games where student_id = $1', [s1])).rows[0].n).toBe(before);
    expect(before).toBeGreaterThan(0);
  });
  it('deleting the student deletes the games (cascade)', async () => {
    expect((await db.query('select count(*)::int n from public.student_games where student_id = $1', [s2])).rows[0].n).toBe(300);
    await as(U.coach, 'delete from public.students where id = $1', [s2]);
    expect((await db.query('select count(*)::int n from public.student_games where student_id = $1', [s2])).rows[0].n).toBe(0);
    expect((await db.query('select count(*)::int n from public.student_games where student_id = $1', [sOther])).rows[0].n).toBe(1);
  });
});
