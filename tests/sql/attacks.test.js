// Attack scenarios of the security audit (reports/2026-12-13_security_audit.md) on PGlite with ALL
// migrations, the security migration 20261213000001 included (applied twice: idempotent).
// isolation.test.js covers «coach A against coach B»; this file covers the rest: a student against a
// classmate, a student who wants to become a coach, a non-admin against admin functions, invitation
// tokens and student codes (reuse, expiry, guessing), the lesson channels, student passwords and
// takeback requests. A known gap (the server does not check that a move is legal) is pinned down at
// the end, so that a fix shows up as a changed test.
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
const SEC = '20261213000001_security.sql';

const uuid = (n) => '00000000-0000-4000-8000-' + String(n).padStart(12, '0');
const U = {
  coach: { sub: uuid(0xa1), email: 'coach@example.com' },
  admin: { sub: uuid(0xc1), email: 'admin@example.com' },
  s1: { sub: uuid(0x11), is_anonymous: true },
  s2: { sub: uuid(0x12), is_anonymous: true },
  s3: { sub: uuid(0x13), is_anonymous: true },
  mail: { sub: uuid(0x21), email: 'kid@example.com' }, // an e-mail account bound as a student
  newbie: { sub: uuid(0x31), email: 'new@example.com' }, // confirmed e-mail, not a coach
  anon1: { sub: uuid(0x41), is_anonymous: true }, // strangers with the public key (anonymous sign-in)
  anon2: { sub: uuid(0x42), is_anonymous: true }
};
const FEN = '6k1/5ppp/8/8/8/8/5PPP/3R2K1 w - - 0 1';
const START = 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1';
const E4 = ['e2e4', 'e4', 'rnbqkbnr/pppppppp/8/8/4P3/8/PPPP1PPP/RNBQKBNR b KQkq e3 0 1'];
const E5 = ['e7e5', 'e5', 'rnbqkbnr/pppp1ppp/8/4p3/4P3/8/PPPP1PPP/RNBQKBNR w KQkq e6 0 2'];
let db;
const X = {};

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
async function student(u, nick) {
  const r = await rpc(U.coach, 'create_student', { p_nick: nick, p_parent_consent: true });
  if (u) expect(await rpc(u, 'redeem_invite_code', { p_code: r.code })).toMatchObject({ ok: true });
  return r.student_id;
}

beforeAll(async () => {
  db = await PGlite.create({ extensions: { pgcrypto } });
  await db.exec(read('./supabase-shim.sql'));
  await db.exec(read('./realtime-shim.sql'));
  for (const f of ALL) await db.exec(MIG(f));
  await db.exec(TOPICS);
  await db.exec(MIG('20261204000001_admin_delete_coach.sql'));
  await db.exec(MIG(SEC)); await db.exec(MIG(SEC)); // twice: idempotent
  for (const u of Object.values(U)) {
    await db.query('insert into auth.users (id, email, is_anonymous, email_confirmed_at) values ($1, $2, $3, $4)', [u.sub, u.email || null, !!u.is_anonymous, u.email ? new Date() : null]);
  }
  await db.exec("insert into public.coach_allowlist (email) values ('coach@example.com'), ('admin@example.com')");
  for (const c of [U.coach, U.admin]) expect(await rpc(c, 'become_coach', {})).toEqual({ ok: true });
  X.s1 = await student(U.s1, 'Тимур');
  X.s2 = await student(U.s2, 'Аружан');
  X.s3 = await student(U.s3, 'Ерлан');
  X.mail = await student(U.mail, 'Почта');
  // one set for s1 only, another for s2 only
  const mk = async (sid, title) => {
    const set = (await rows(U.coach, "insert into public.sets (coach_id, title) values ($1, $2) returning id", [U.coach.sub, title]))[0].id;
    const item = (await rows(U.coach, "insert into public.set_items (set_id, kind, title, start_fen, movetext) values ($1, 'puzzle', 'З', $2, '1. Rd8#') returning id", [set, FEN]))[0].id;
    await as(U.coach, 'insert into public.assignments (set_id, student_id) values ($1, $2)', [set, sid]);
    return { set, item };
  };
  X.a = await mk(X.s1, 'Набор 1');
  X.b = await mk(X.s2, 'Набор 2');
  expect(await rpc(U.s2, 'push_progress', { p_rows: JSON.stringify([{ item_id: X.b.item, n: 1, ok: 0, fail: 1, box: 0, last: Date.now(), res: 'fail' }]) })).toBe(1);
  expect(await rpc(U.s2, 'push_attempts', { p_rows: JSON.stringify([{ id: uuid(501), item_id: X.b.item, result: 'fail', mistakes: 2, at: Date.now() }]) })).toBe(1);
  expect(await rpc(U.s2, 'push_student_games', { p_rows: JSON.stringify([{ id: uuid(502), start_fen: START, movetext: '1. e4', color: 'w', updated_at: Date.now() }]) })).toMatchObject({ saved: 1 });
}, 120000);

describe('a student against a classmate (same coach)', () => {
  it('reads nothing of the classmate: row, set, items, progress, attempts, games', async () => {
    expect((await rows(U.s1, 'select id from public.students')).map((r) => r.id)).toEqual([X.s1]);
    expect(await rows(U.s1, 'select id from public.sets where id = $1', [X.b.set])).toEqual([]);
    expect(await rows(U.s1, 'select id from public.set_items where set_id = $1', [X.b.set])).toEqual([]);
    for (const t of ['progress', 'attempts', 'student_games', 'assignments']) {
      expect(await rows(U.s1, `select * from public.${t} where student_id = $1`, [X.s2])).toEqual([]);
    }
  });
  it('cannot fake progress or attempts for the classmate, or for a puzzle not assigned to him', async () => {
    await expect(as(U.s1, "insert into public.progress (student_id, item_id, n, ok) values ($1, $2, 9, 9)", [X.s2, X.b.item])).rejects.toThrow(/row-level security/);
    await expect(as(U.s1, "insert into public.progress (student_id, item_id, n, ok) values ($1, $2, 9, 9)", [X.s1, X.b.item])).rejects.toThrow(/row-level security/);
    expect((await as(U.s1, 'update public.progress set ok = 9 where student_id = $1', [X.s2])).affectedRows).toBe(0);
    expect((await as(U.s1, 'delete from public.progress where student_id = $1', [X.s2])).affectedRows).toBe(0);
    expect(await rpc(U.s1, 'push_progress', { p_rows: JSON.stringify([{ item_id: X.b.item, n: 50, ok: 50 }]) })).toBe(0);
    expect(await rpc(U.s1, 'push_attempts', { p_rows: JSON.stringify([{ id: uuid(503), item_id: X.b.item, result: 'clean', at: Date.now() }]) })).toBe(0);
    // re-using the classmate's attempt id does not overwrite it
    expect(await rpc(U.s1, 'push_attempts', { p_rows: JSON.stringify([{ id: uuid(501), item_id: X.a.item, result: 'clean', at: Date.now() }]) })).toBe(0);
    await expect(as(U.s1, "insert into public.attempts (id, student_id, item_id, result) values ($1, $2, $3, 'clean')", [uuid(504), X.s2, X.b.item])).rejects.toThrow(/permission denied/);
    expect((await rows(U.coach, 'select n, ok from public.progress where student_id = $1', [X.s2]))[0]).toEqual({ n: 1, ok: 0 });
    expect((await rows(U.coach, 'select result from public.attempts where id = $1', [uuid(501)]))[0].result).toBe('fail');
  });
  it('cannot rename himself or the classmate, nor move himself to another coach', async () => {
    expect((await as(U.s1, "update public.students set nick = 'x' where id in ($1, $2)", [X.s1, X.s2])).affectedRows).toBe(0);
    await expect(as(U.s1, 'update public.students set coach_id = $1 where id = $2', [U.admin.sub, X.s1])).rejects.toThrow(/permission denied/);
    await expect(as(U.s1, 'update public.students set user_id = $1 where id = $2', [U.s1.sub, X.s2])).rejects.toThrow(/permission denied/);
  });
});

describe('a student (or a stranger) wants to become a coach or an administrator', () => {
  it('the old way, the invitation, direct inserts: all refused', async () => {
    for (const u of [U.s1, U.anon1]) {
      expect(await rpc(u, 'become_coach', {})).toEqual({ ok: false, error: 'not_signed_in' });
      expect(await rpc(u, 'accept_coach_invite', { p_token: 'x'.repeat(32) })).toEqual({ ok: false, error: 'not_signed_in' });
      expect(await rpc(u, 'create_student', { p_nick: 'x', p_parent_consent: true })).toEqual({ ok: false, error: 'not_a_coach' });
      await expect(as(u, 'insert into public.coaches (user_id) values ($1)', [u.sub])).rejects.toThrow(/permission denied/);
      await expect(as(u, 'insert into public.sets (coach_id, title) values ($1, $2)', [U.coach.sub, 'x'])).rejects.toThrow(/row-level security/);
      await expect(as(u, 'insert into public.app_admins (email) values ($1)', ['x@example.com'])).rejects.toThrow(/permission denied/);
      expect(await rpc(u, 'is_coach', {})).toBe(false);
      expect(await rpc(u, 'is_admin', {})).toBe(false);
    }
    // an e-mail account bound as a student cannot turn the student into a coach's account
    const inv = await rpc(U.admin, 'admin_create_coach_invite', { p_note: 'test' });
    expect(await rpc(U.mail, 'accept_coach_invite', { p_token: inv.token })).toEqual({ ok: false, error: 'student_cannot_coach' });
    expect(await rpc(U.admin, 'admin_revoke_coach_invite', { p_id: inv.id })).toEqual({ ok: true });
  });
  it('admin functions answer not_admin to a coach, a student and a stranger', async () => {
    for (const u of [U.coach, U.s1, U.anon1, U.newbie]) {
      expect(await rpc(u, 'admin_create_coach_invite', { p_note: null })).toEqual({ ok: false, error: 'not_admin' });
      expect(await rpc(u, 'admin_revoke_coach_invite', { p_id: uuid(1) })).toEqual({ ok: false, error: 'not_admin' });
      expect(await rpc(u, 'admin_coaches', {})).toEqual({ ok: false, error: 'not_admin' });
      expect(await rpc(u, 'admin_delete_coach', { p_user: U.coach.sub })).toEqual({ ok: false, error: 'not_admin' });
    }
  });
  it('the administrator\'s e-mail without a confirmed address is not an administrator', async () => {
    await db.query('update auth.users set email_confirmed_at = null where id = $1', [U.admin.sub]);
    expect(await rpc(U.admin, 'admin_coaches', {})).toEqual({ ok: false, error: 'not_admin' });
    await db.query('update auth.users set email_confirmed_at = now() where id = $1', [U.admin.sub]);
    expect((await rpc(U.admin, 'admin_coaches', {})).ok).toBe(true);
  });
  it('the anon role (the public key without a session) can call only ping', async () => {
    const r = await db.query(`select p.proname from pg_proc p join pg_namespace n on n.oid = p.pronamespace
      where n.nspname = 'public' and has_function_privilege('anon', p.oid, 'execute') order by 1`);
    expect(r.rows.map((x) => x.proname)).toEqual(['ping']);
    expect((await db.query(`select has_function_privilege('authenticated', 'public._weak_student_password(text, text)', 'execute') as x`)).rows[0].x).toBe(false);
  });
});

describe('coach invitation tokens', () => {
  it('a token works once; reuse, a revoked and an expired token are refused', async () => {
    const inv = await rpc(U.admin, 'admin_create_coach_invite', {});
    expect(inv.token).toMatch(/^[A-Za-z0-9_-]{32}$/);
    // only the hash is stored
    expect((await db.query('select count(*)::int as n from public.coach_invites where token_hash = $1', [inv.token])).rows[0].n).toBe(0);
    expect(await rpc(U.newbie, 'accept_coach_invite', { p_token: inv.token })).toEqual({ ok: true });
    const other = { sub: uuid(0x32), email: 'other@example.com' };
    await db.query('insert into auth.users (id, email, email_confirmed_at) values ($1, $2, now())', [other.sub, other.email]);
    expect(await rpc(other, 'accept_coach_invite', { p_token: inv.token })).toEqual({ ok: false, error: 'invite_used' });
    const rev = await rpc(U.admin, 'admin_create_coach_invite', {});
    await rpc(U.admin, 'admin_revoke_coach_invite', { p_id: rev.id });
    expect(await rpc(other, 'accept_coach_invite', { p_token: rev.token })).toEqual({ ok: false, error: 'invite_revoked' });
    const old = await rpc(U.admin, 'admin_create_coach_invite', {});
    await db.query("update public.coach_invites set expires_at = now() - interval '1 second' where id = $1", [old.id]);
    expect(await rpc(other, 'accept_coach_invite', { p_token: old.token })).toEqual({ ok: false, error: 'invite_expired' });
    expect(await rpc(other, 'is_coach', {})).toBe(false);
  });
  it('guessing: after 10 wrong tokens in an hour even a right one is refused', async () => {
    const g = { sub: uuid(0x33), email: 'guess@example.com' };
    await db.query('insert into auth.users (id, email, email_confirmed_at) values ($1, $2, now())', [g.sub, g.email]);
    const inv = await rpc(U.admin, 'admin_create_coach_invite', {});
    for (let i = 0; i < 10; i++) expect((await rpc(g, 'accept_coach_invite', { p_token: 'wrongtoken' + String(i).padStart(22, '0') })).ok).toBe(false);
    expect(await rpc(g, 'accept_coach_invite', { p_token: inv.token })).toEqual({ ok: false, error: 'too_many_attempts' });
  });
  it('an unconfirmed e-mail cannot use a token', async () => {
    const u = { sub: uuid(0x34), email: 'unconfirmed@example.com' };
    await db.query('insert into auth.users (id, email) values ($1, $2)', [u.sub, u.email]);
    const inv = await rpc(U.admin, 'admin_create_coach_invite', {});
    expect(await rpc(u, 'accept_coach_invite', { p_token: inv.token })).toEqual({ ok: false, error: 'email_not_confirmed' });
  });
});

describe('student codes (XXXX-XXXX-XXXX)', () => {
  it('5 wrong tries lock the code; the right code is refused afterwards', async () => {
    const r = await rpc(U.coach, 'create_student', { p_nick: 'Код', p_parent_consent: true });
    const wrong = r.code.slice(0, 5) + (r.code[5] === 'A' ? 'B' : 'A') + r.code.slice(6);
    for (let i = 0; i < 5; i++) expect((await rpc(U.anon1, 'redeem_invite_code', { p_code: wrong })).ok).toBe(false);
    expect(await rpc(U.anon2, 'redeem_invite_code', { p_code: r.code })).toEqual({ ok: false, error: 'code_locked' });
  });
  it('an expired code is refused; a used code cannot be used twice', async () => {
    const r = await rpc(U.coach, 'create_student', { p_nick: 'Срок', p_parent_consent: true });
    await db.query("update public.student_invites set expires_at = now() - interval '1 second' where student_id = $1", [r.student_id]);
    expect(await rpc(U.anon2, 'redeem_invite_code', { p_code: r.code })).toEqual({ ok: false, error: 'code_expired' });
    const r2 = await rpc(U.coach, 'reissue_invite', { p_student_id: r.student_id });
    expect((await rpc(U.anon2, 'redeem_invite_code', { p_code: r2.code })).ok).toBe(true);
    const u = { sub: uuid(0x43), is_anonymous: true };
    await db.query('insert into auth.users (id, is_anonymous) values ($1, true)', [u.sub]);
    expect((await rpc(u, 'redeem_invite_code', { p_code: r2.code })).ok).toBe(false);
  });
  it('one device: 10 wrong codes an hour, then too_many_attempts', async () => {
    const u = { sub: uuid(0x44), is_anonymous: true };
    await db.query('insert into auth.users (id, is_anonymous) values ($1, true)', [u.sub]);
    for (let i = 0; i < 10; i++) await rpc(u, 'redeem_invite_code', { p_code: 'ZZZZ-ZZZZ-ZZZ' + 'ABCDEFGHJK'[i] });
    expect(await rpc(u, 'redeem_invite_code', { p_code: 'ZZZZ-ZZZZ-ZZZZ' })).toEqual({ ok: false, error: 'too_many_attempts' });
  });
});

describe('student passwords (migration 20261213000001)', () => {
  it('weak passwords are refused, a normal one is saved', async () => {
    for (const p of ['12345678', '87654321', '11111111', 'aaaaaaaa', 'qwerty123', 'PASSWORD', 'timur2014']) {
      expect(await rpc(U.s1, 'set_student_login', { p_login: 'timur2014', p_password: p })).toEqual({ ok: false, error: 'weak_password' });
    }
    expect(await rpc(U.s1, 'set_student_login', { p_login: 'timur2014', p_password: 'konb4kf3' })).toEqual({ ok: true, login: 'timur2014' });
  });
  it('an unknown login and a wrong password give the same answer (no list of logins)', async () => {
    expect(await rpc(U.anon1, 'student_login', { p_login: 'nobody99', p_password: 'whatever1' })).toEqual({ ok: false, error: 'invalid_login' });
    expect(await rpc(U.anon1, 'student_login', { p_login: 'timur2014', p_password: 'whatever1' })).toEqual({ ok: false, error: 'invalid_login' });
  });
  it('new anonymous sessions do not give more tries: 30 wrong tries a day per login', async () => {
    await db.exec('delete from public.login_attempts');
    // 29 failures earlier today from many devices (older than the 15-minute window)
    await db.query("insert into public.login_attempts (login, user_id, ok, at) select 'timur2014', gen_random_uuid(), false, now() - interval '2 hours' from generate_series(1, 29)");
    expect(await rpc(U.anon2, 'student_login', { p_login: 'timur2014', p_password: 'wrong-one' })).toEqual({ ok: false, error: 'invalid_login' });
    // the 31st try: refused before the password is even checked, also with the right password
    expect(await rpc(U.anon2, 'student_login', { p_login: 'timur2014', p_password: 'konb4kf3' })).toEqual({ ok: false, error: 'too_many_attempts' });
    // a day later the student can sign in again
    await db.exec("update public.login_attempts set at = now() - interval '25 hours'");
    expect((await rpc(U.anon2, 'student_login', { p_login: 'timur2014', p_password: 'konb4kf3' })).ok).toBe(true);
    // give the device back to s1 for the next tests
    expect((await rpc(U.s1, 'student_login', { p_login: 'timur2014', p_password: 'konb4kf3' })).ok).toBe(true);
  });
});

describe('lesson channels', () => {
  it('a classmate who is not invited, a stranger: no access; invited students only read the coach and send proposals', async () => {
    const l = (await rpc(U.coach, 'start_lesson', { p_students: '{' + X.s1 + '}' })).lesson_id;
    const C = 'lesson:' + l + ':c', S = 'lesson:' + l + ':s';
    for (const u of [U.s2, U.anon1, U.newbie]) {
      for (const t of [C, S]) for (const ext of ['broadcast', 'presence']) {
        expect(await canRead(u, t, ext)).toBe(false);
        expect(await canWrite(u, t, ext)).toBe(false);
      }
    }
    expect(await canRead(U.s1, C, 'broadcast')).toBe(true);
    expect(await canWrite(U.s1, C, 'broadcast')).toBe(false); // only the coach drives the board
    expect(await canWrite(U.s1, S, 'broadcast')).toBe(true);
    expect(await canRead(U.s1, S, 'broadcast')).toBe(false); // proposals of other students are not visible
    expect(await rpc(U.s2, 'my_live_lesson', {})).toBe(null);
    // after the end nobody has access, the coach included
    expect(await rpc(U.coach, 'end_lesson', { p_lesson: l })).toEqual({ ok: true });
    expect(await canRead(U.s1, C, 'broadcast')).toBe(false);
    expect(await canWrite(U.coach, C, 'broadcast')).toBe(false);
  });
  it('a malformed topic is refused', async () => {
    for (const t of ['lesson:*:c', "lesson:' or 1=1 --:c", 'lesson::s', 'play:x']) expect(await canRead(U.s1, t, 'broadcast')).toBe(false);
  });
});

describe('takeback requests (migration 20261213000001)', () => {
  let g;
  const tb = (u, a) => rpc(U[u], 'play_takeback', { p_game: g, p_action: a });
  const mv = (u, ply, m) => rpc(U[u], 'play_move', { p_game: g, p_ply: ply, p_uci: m[0], p_san: m[1], p_fen: m[2], p_end: null });
  it('ask → cancel → ask: a 10-second pause after a cancel as well', async () => {
    g = (await rpc(U.coach, 'play_start_hall', { p_title: 'Зал', p_base: 300, p_inc: 0, p_pairs: JSON.stringify([{ w: X.s1, b: X.s2 }]), p_bye: null, p_bye_mode: null })).games[0].id;
    expect((await mv('s1', 0, E4)).ok).toBe(true);
    expect(await tb('s1', 'ask')).toEqual({ ok: true });
    expect(await tb('s1', 'cancel')).toEqual({ ok: true });
    expect(await tb('s1', 'ask')).toMatchObject({ ok: false, error: 'wait' });
    // the opponent can move in the pause
    expect((await mv('s2', 1, E5)).ok).toBe(true);
  });
  it('the time a request was open is given back to the player to move after a refusal', async () => {
    // white moved last; black is to move
    expect((await mv('s1', 2, ['g1f3', 'Nf3', 'rnbqkbnr/pppp1ppp/8/4p3/4P3/5N2/PPPP1PPP/RNBQKB1R b KQkq - 1 2'])).ok).toBe(true);
    await db.query('update public.play_games set tb_wait_until = null where id = $1', [g]);
    expect(await tb('s1', 'ask')).toEqual({ ok: true });
    // the request was open for 40 s (black's clock was running all that time)
    await db.query("update public.play_games set last_move_at = now() - interval '45 seconds', tb_at = now() - interval '40 seconds' where id = $1", [g]);
    expect(await tb('s2', 'decline')).toEqual({ ok: true });
    const r = await rpc(U.s2, 'play_get', { p_game: g });
    // black is charged about 5 s, not 45 s
    expect(r.now_ms - r.last_move_ms).toBeGreaterThan(3000);
    expect(r.now_ms - r.last_move_ms).toBeLessThan(10000);
  });
  it('at most 10 requests per player and game, even if none is accepted', async () => {
    await db.query('update public.play_games set w_tb_asks = 10, tb_wait_until = null where id = $1', [g]);
    expect(await tb('s1', 'ask')).toEqual({ ok: false, error: 'too_many' });
  });
});

describe('KNOWN GAP: the server does not check that a move is legal (open item, see the audit report)', () => {
  it('a player can send an impossible move and claim mate; the game ends with his win', async () => {
    const h = (await rpc(U.coach, 'play_start_hall', { p_title: 'Зал 2', p_base: 0, p_inc: 0, p_pairs: JSON.stringify([{ w: X.s3, b: X.s2 }]), p_bye: null, p_bye_mode: null })).games[0].id;
    // white «plays» Qd1-h5 on move 1 through the pawn and says it is mate
    const r = await rpc(U.s3, 'play_move', { p_game: h, p_ply: 0, p_uci: 'd1h5', p_san: 'Qh5#', p_fen: 'rnbqkbnr/pppppppp/8/7Q/8/8/PPPPPPPP/RNB1KBNR b KQkq - 1 1', p_end: 'mate' });
    expect(r.ok).toBe(true);
    const g = await rpc(U.s2, 'play_get', { p_game: h });
    expect(g).toMatchObject({ status: 'over', result: '1-0', reason: 'mate' });
    // and the forged result is stored in both students' game lists, where the students cannot edit it
    expect((await rows(U.coach, "select result, source from public.student_games where student_id = $1 and source = 'room'", [X.s2]))[0]).toEqual({ result: '1-0', source: 'room' });
  });
});
