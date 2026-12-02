// «Темы» in the cloud, sets.topic and coach invitations (migration 20261203000001) on PGlite.
// All earlier migrations are applied first; the new one twice (idempotent), first with the e-mail
// placeholder (no administrator), then with an e-mail (as the user does in step 1).
import { describe, it, expect, beforeAll } from 'vitest';
import fs from 'node:fs';
import { PGlite } from '@electric-sql/pglite';
import { pgcrypto } from '@electric-sql/pglite/contrib/pgcrypto';

const read = (p) => fs.readFileSync(new URL(p, import.meta.url), 'utf8');
const MIG = (n) => read('../../supabase/migrations/' + n);
const ALL = ['20261114000001_init.sql', '20261116000001_student_password.sql', '20261118000001_live_lessons.sql',
  '20261122000001_attempts.sql', '20261122000002_parent_consent.sql', '20261122000003_cleanup.sql', '20261123000001_student_games.sql',
  '20261126000001_play.sql', '20261130000001_takeback.sql'];
const NEW = MIG('20261203000001_topics_coaches.sql');
const withEmail = (e) => NEW.replace("'ВПИШИТЕ_СВОЮ_ПОЧТУ'", "'" + e + "'");

const U = {
  admin: { sub: '00000000-0000-4000-8000-0000000000f1', email: 'Admin@Example.com' },
  coach2: { sub: '00000000-0000-4000-8000-0000000000f2', email: 'coach2@example.com' },
  newbie: { sub: '00000000-0000-4000-8000-0000000000f3', email: 'new@example.com' },
  late: { sub: '00000000-0000-4000-8000-0000000000f4', email: 'late@example.com' },
  unconfirmed: { sub: '00000000-0000-4000-8000-0000000000f5', email: 'unconf@example.com', unconfirmed: true },
  emailStudent: { sub: '00000000-0000-4000-8000-0000000000f6', email: 'kid@example.com' },
  fake: { sub: '00000000-0000-4000-8000-0000000000f7', email: 'admin@example.com', unconfirmed: true }, // the admin's address, not confirmed
  anon: { sub: '00000000-0000-4000-8000-000000000061', is_anonymous: true },
  st: { sub: '00000000-0000-4000-8000-000000000062', is_anonymous: true }
};
let db;
async function as(user, sql, params) {
  await db.exec('reset role');
  const claims = user ? { role: 'authenticated', sub: user.sub, email: (user.email || '').toLowerCase(), is_anonymous: !!user.is_anonymous } : {};
  await db.query("select set_config('request.jwt.claims', $1, false)", [JSON.stringify(claims)]);
  await db.exec(user ? 'set role authenticated' : 'set role anon');
  try { return await db.query(sql, params || []); } finally { await db.exec('reset role'); }
}
const rpc = async (user, fn, args) => {
  const keys = Object.keys(args || {});
  return (await as(user, `select public.${fn}(${keys.map((k, i) => `${k} => $${i + 1}`).join(', ')}) as r`, keys.map((k) => args[k]))).rows[0].r;
};
const rows = async (user, sql, params) => (await as(user, sql, params)).rows;
const push = (user, list) => rpc(user, 'push_topics', { p_rows: JSON.stringify(list) });
const topic = (o) => Object.assign({ id: 't1', level: 'novice', section: 'tactics', position: 0, title: 'Связка', note: '', links: [], changed_at: 1000 }, o);

beforeAll(async () => {
  db = await PGlite.create({ extensions: { pgcrypto } });
  await db.exec(read('./supabase-shim.sql'));
  await db.exec(read('./realtime-shim.sql'));
  for (const f of ALL) await db.exec(MIG(f));
  await db.exec(NEW); // placeholder: no administrator yet
  for (const u of Object.values(U)) {
    await db.query('insert into auth.users (id, email, is_anonymous, email_confirmed_at) values ($1, $2, $3, $4)',
      [u.sub, u.email || null, !!u.is_anonymous, u.email && !u.unconfirmed ? new Date() : null]);
  }
  await db.exec("insert into public.coach_allowlist (email) values ('admin@example.com'), ('coach2@example.com')");
  expect(await rpc(U.admin, 'become_coach', { p_display_name: 'Админ' })).toEqual({ ok: true });
  expect(await rpc(U.coach2, 'become_coach', { p_display_name: 'Второй' })).toEqual({ ok: true });
}, 60000);

describe('coach_topics: own rows, last change wins', () => {
  it('a coach pushes topics and reads only own ones; a student and a stranger read nothing', async () => {
    expect(await push(U.admin, [topic({ links: [{ k: 'item', b: 'bk1', i: 'it1', t: 'Задача 1' }, { k: 'sec', b: 'bk1', s: 'Глава 2', extra: 'x' }, { k: 'book', b: 'bk1', t: 'Книга' }, { k: 'evil', b: 'x' }, 'str'] })]))
      .toEqual({ ok: true, saved: 1, skipped: 0, limit: false, too_big: [] });
    expect(await push(U.coach2, [topic({ title: 'Чужая', changed_at: 5 })])).toMatchObject({ ok: true, saved: 1 });
    const mine = await rows(U.admin, 'select id, title, links, deleted, changed_at from public.coach_topics');
    expect(mine).toHaveLength(1);
    expect(mine[0].title).toBe('Связка');
    expect(mine[0].links).toEqual([{ k: 'item', b: 'bk1', i: 'it1', t: 'Задача 1' }, { k: 'sec', b: 'bk1', s: 'Глава 2' }, { k: 'book', b: 'bk1', t: 'Книга' }]);
    expect((await rows(U.coach2, 'select title from public.coach_topics')).map((r) => r.title)).toEqual(['Связка'.replace('Связка', 'Чужая')]);
    expect(await rows(U.anon, 'select * from public.coach_topics')).toEqual([]);
    expect(await push(U.anon, [topic()])).toEqual({ ok: false, error: 'not_a_coach' });
    await expect(as(null, 'select * from public.coach_topics')).rejects.toThrow(/permission denied/);
  });
  it('nobody writes the table directly', async () => {
    await expect(as(U.admin, "insert into public.coach_topics (coach_id, id, level, section, title) values ($1, 'x', 'novice', 'tactics', 'x')", [U.admin.sub])).rejects.toThrow(/permission denied/);
    await expect(as(U.admin, "update public.coach_topics set title = 'x'")).rejects.toThrow(/permission denied/);
    await expect(as(U.admin, 'delete from public.coach_topics')).rejects.toThrow(/permission denied/);
  });
  it('an older change does not overwrite a newer one; a newer one does; equal time is a no-op', async () => {
    expect(await push(U.admin, [topic({ title: 'Старое', changed_at: 900 })])).toMatchObject({ saved: 0, skipped: 1 });
    expect(await push(U.admin, [topic({ title: 'Связка', changed_at: 1000 })])).toMatchObject({ saved: 0, skipped: 1 });
    expect(await push(U.admin, [topic({ title: 'Новое', changed_at: 2000, section: 'endgame', position: 3 })])).toMatchObject({ saved: 1 });
    expect(await rows(U.admin, 'select title, section, position from public.coach_topics')).toEqual([{ title: 'Новое', section: 'endgame', position: 3 }]);
  });
  it('a deletion is a row with deleted = true and no content; a later edit brings the topic back', async () => {
    expect(await push(U.admin, [{ id: 't1', level: 'novice', section: 'endgame', deleted: true, changed_at: 3000, title: 'секрет', links: [{ k: 'book', b: 'b' }] }])).toMatchObject({ saved: 1 });
    expect(await rows(U.admin, 'select title, links, deleted from public.coach_topics')).toEqual([{ title: '', links: [], deleted: true }]);
    expect(await push(U.admin, [topic({ changed_at: 2500, title: 'Позже?' })])).toMatchObject({ saved: 0 }); // older than the deletion
    expect(await push(U.admin, [topic({ changed_at: 4000, title: 'Снова' })])).toMatchObject({ saved: 1 });
  });
  it('bad rows are skipped, the good ones in the same call are saved', async () => {
    const r = await push(U.admin, [topic({ id: 'bad id!' }), topic({ id: 'x2', level: 'gm' }), topic({ id: 'x3', changed_at: -1 }), topic({ id: 'x4', title: '  ' }), 'str', topic({ id: 'ok-2', changed_at: 1 })]);
    expect(r).toEqual({ ok: true, saved: 1, skipped: 5, limit: false, too_big: [] });
    expect(await push(U.admin, { not: 'array' })).toEqual({ ok: false, error: 'bad_rows' });
    expect(await push(U.admin, Array.from({ length: 601 }, (_, i) => topic({ id: 'm' + i })))).toEqual({ ok: false, error: 'bad_rows' });
  });
  it('limits: 300 links per topic, 500 live topics per coach', async () => {
    const links = Array.from({ length: 350 }, (_, i) => ({ k: 'item', b: 'b', i: 'i' + i }));
    await push(U.coach2, [topic({ id: 'many', links: links })]);
    expect((await rows(U.coach2, "select jsonb_array_length(links) as n from public.coach_topics where id = 'many'"))[0].n).toBe(300);
    const batch = Array.from({ length: 499 }, (_, i) => topic({ id: 'n' + i, changed_at: 10 }));
    const r = await push(U.coach2, batch);
    expect(r.limit).toBe(true);
    expect((await rows(U.coach2, 'select count(*)::int as n from public.coach_topics where not deleted'))[0].n).toBe(500);
    // a deletion is still accepted at the limit, and frees a place
    expect(await push(U.coach2, [{ id: 'n0', level: 'novice', section: 'tactics', deleted: true, changed_at: 20 }])).toMatchObject({ saved: 1 });
    expect(await push(U.coach2, [topic({ id: 'fresh', changed_at: 20 })])).toMatchObject({ saved: 1, limit: false });
  });
  it('a topic whose links are over 128 KB is skipped and named; the other topics of the call are saved', async () => {
    const big = Array.from({ length: 300 }, (_, i) => ({ k: 'sec', b: 'b'.repeat(100), s: 'Раздел ' + 'ж'.repeat(280) + i, t: 'Т'.repeat(120) }));
    const r = await push(U.admin, [topic({ id: 'small1', changed_at: 7 }), topic({ id: 'huge', links: big, changed_at: 7 }), topic({ id: 'small2', changed_at: 7 })]);
    expect(r).toEqual({ ok: true, saved: 2, skipped: 1, limit: false, too_big: ['huge'] });
    expect((await rows(U.admin, "select id from public.coach_topics where id in ('small1', 'huge', 'small2') order by id")).map((x) => x.id)).toEqual(['small1', 'small2']);
    // the same topic with fewer links fits
    expect(await push(U.admin, [topic({ id: 'huge', links: big.slice(0, 100), changed_at: 8 })])).toMatchObject({ saved: 1, too_big: [] });
  });
  it('coach A cannot touch coach B\'s topic with the same id (the key is coach + id)', async () => {
    await push(U.coach2, [{ id: 'n1', level: 'novice', section: 'tactics', deleted: true, changed_at: 20 }, topic({ id: 'shared', title: 'B', changed_at: 10 })]);
    await push(U.admin, [topic({ id: 'shared', title: 'A', changed_at: 99999 })]);
    expect((await rows(U.coach2, "select title from public.coach_topics where id = 'shared'"))[0].title).toBe('B');
  });
});

describe('sets.topic', () => {
  it('the coach writes the topic name with the set; the assigned student reads it', async () => {
    const r = await rpc(U.admin, 'create_student', { p_nick: 'Тимур', p_parent_consent: true });
    expect(await rpc(U.st, 'redeem_invite_code', { p_code: r.code })).toMatchObject({ ok: true });
    const set = (await rows(U.admin, "insert into public.sets (coach_id, title, source, topic) values ($1, 'Набор', 'Книга', 'Связка') returning id", [U.admin.sub]))[0].id;
    await as(U.admin, 'insert into public.assignments (set_id, student_id) values ($1, $2)', [set, r.student_id]);
    expect(await rows(U.st, 'select title, topic from public.sets')).toEqual([{ title: 'Набор', topic: 'Связка' }]);
    await as(U.admin, "update public.sets set topic = 'Вилка' where id = $1", [set]);
    expect((await rows(U.st, 'select topic from public.sets'))[0].topic).toBe('Вилка');
    await expect(as(U.admin, 'insert into public.sets (coach_id, title, topic) values ($1, $2, $3)', [U.admin.sub, 'x', 'я'.repeat(121)])).rejects.toThrow(/sets_topic_check/);
    expect(await rows(U.coach2, 'select topic from public.sets')).toEqual([]);
  });
});

describe('coach invitations', () => {
  let tok, inviteId;
  it('without the e-mail in step 1 nobody is the administrator', async () => {
    expect(await rpc(U.admin, 'is_admin', {})).toBe(false);
    expect(await rpc(U.admin, 'admin_create_coach_invite', { p_note: 'x' })).toEqual({ ok: false, error: 'not_admin' });
  });
  it('step 1 with an e-mail: the confirmed owner of that address is the administrator, nobody else', async () => {
    await db.exec(withEmail('  Admin@Example.com ')); await db.exec(withEmail('admin@example.com')); // again: still one row
    expect((await db.query('select email from public.app_admins')).rows).toEqual([{ email: 'admin@example.com' }]);
    expect(await rpc(U.admin, 'is_admin', {})).toBe(true);
    expect(await rpc(U.coach2, 'is_admin', {})).toBe(false);
    expect(await rpc(U.fake, 'is_admin', {})).toBe(false); // the same address, not confirmed
    expect(await rpc(U.anon, 'is_admin', {})).toBe(false);
    for (const t of ['app_admins', 'coach_invites', 'coach_invite_attempts']) {
      await expect(as(U.admin, `select * from public.${t}`)).rejects.toThrow(/permission denied/);
      await expect(as(U.anon, `select * from public.${t}`)).rejects.toThrow(/permission denied/);
    }
    await expect(as(U.coach2, "insert into public.app_admins (email) values ('coach2@example.com')")).rejects.toThrow(/permission denied/);
  });
  it('the administrator creates a link: a long random token, only its hash is stored, 7 days', async () => {
    const r = await rpc(U.admin, 'admin_create_coach_invite', { p_note: 'Для Айгерим' });
    expect(r.ok).toBe(true);
    tok = r.token; inviteId = r.id;
    expect(tok).toMatch(/^[A-Za-z0-9_-]{32}$/);
    const row = (await db.query('select token_hash, note, expires_at - created_at as left from public.coach_invites where id = $1', [inviteId])).rows[0];
    expect(row.token_hash).toMatch(/^[0-9a-f]{64}$/);
    expect(JSON.stringify(row)).not.toContain(tok);
    expect(row.note).toBe('Для Айгерим');
    expect(Math.abs(r.expires_ms - Date.now() - 7 * 864e5)).toBeLessThan(60000);
    expect(await rpc(U.coach2, 'admin_create_coach_invite', {})).toEqual({ ok: false, error: 'not_admin' });
    expect(await rpc(U.coach2, 'admin_coaches', {})).toEqual({ ok: false, error: 'not_admin' });
  });
  it('a new coach: anonymous / unconfirmed / wrong token fail; the right one makes a coach once', async () => {
    expect(await rpc(U.anon, 'accept_coach_invite', { p_token: tok })).toEqual({ ok: false, error: 'not_signed_in' });
    expect(await rpc(U.unconfirmed, 'accept_coach_invite', { p_token: tok })).toEqual({ ok: false, error: 'email_not_confirmed' });
    expect(await rpc(U.newbie, 'accept_coach_invite', { p_token: 'A'.repeat(32) })).toEqual({ ok: false, error: 'invite_invalid' });
    expect(await rpc(U.newbie, 'is_coach', {})).toBe(false);
    expect(await rpc(U.newbie, 'accept_coach_invite', { p_token: tok, p_display_name: 'Айгерим' })).toEqual({ ok: true });
    expect(await rpc(U.newbie, 'whoami', {})).toMatchObject({ role: 'coach', display_name: 'Айгерим' });
    expect(await rpc(U.newbie, 'accept_coach_invite', { p_token: tok })).toEqual({ ok: true, already: true });
    expect(await rpc(U.late, 'accept_coach_invite', { p_token: tok })).toEqual({ ok: false, error: 'invite_used' });
    expect(await rpc(U.late, 'is_coach', {})).toBe(false);
  });
  it('an expired or revoked link does not work; only unused links can be revoked', async () => {
    const a = await rpc(U.admin, 'admin_create_coach_invite', {});
    await db.query("update public.coach_invites set expires_at = now() - interval '1 second' where id = $1", [a.id]);
    expect(await rpc(U.late, 'accept_coach_invite', { p_token: a.token })).toEqual({ ok: false, error: 'invite_expired' });
    const b = await rpc(U.admin, 'admin_create_coach_invite', {});
    expect(await rpc(U.coach2, 'admin_revoke_coach_invite', { p_id: b.id })).toEqual({ ok: false, error: 'not_admin' });
    expect(await rpc(U.admin, 'admin_revoke_coach_invite', { p_id: b.id })).toEqual({ ok: true });
    expect(await rpc(U.admin, 'admin_revoke_coach_invite', { p_id: b.id })).toEqual({ ok: false, error: 'not_found' });
    expect(await rpc(U.admin, 'admin_revoke_coach_invite', { p_id: inviteId })).toEqual({ ok: false, error: 'not_found' }); // used
    expect(await rpc(U.late, 'accept_coach_invite', { p_token: b.token })).toEqual({ ok: false, error: 'invite_revoked' });
  });
  it('a student\'s device cannot become a coach (by a link or the old allowlist)', async () => {
    const r = await rpc(U.admin, 'create_student', { p_nick: 'Почта', p_parent_consent: true });
    expect(await rpc(U.emailStudent, 'redeem_invite_code', { p_code: r.code })).toMatchObject({ ok: true });
    const c = await rpc(U.admin, 'admin_create_coach_invite', {});
    expect(await rpc(U.emailStudent, 'accept_coach_invite', { p_token: c.token })).toEqual({ ok: false, error: 'student_cannot_coach' });
    await db.exec("insert into public.coach_allowlist (email) values ('kid@example.com')");
    expect(await rpc(U.emailStudent, 'become_coach', {})).toEqual({ ok: false, error: 'student_cannot_coach' });
    expect(await rpc(U.emailStudent, 'is_coach', {})).toBe(false);
    await rpc(U.admin, 'admin_revoke_coach_invite', { p_id: c.id });
  });
  it('too many wrong tries: the user is stopped for an hour', async () => {
    const left = 10 - Number((await db.query('select count(*)::int as n from public.coach_invite_attempts where user_id = $1 and not ok', [U.late.sub])).rows[0].n);
    for (let i = 0; i < left; i++) await rpc(U.late, 'accept_coach_invite', { p_token: 'B'.repeat(30) + i });
    const fresh = await rpc(U.admin, 'admin_create_coach_invite', {});
    expect(await rpc(U.late, 'accept_coach_invite', { p_token: fresh.token })).toEqual({ ok: false, error: 'too_many_attempts' });
    await rpc(U.admin, 'admin_revoke_coach_invite', { p_id: fresh.id });
  });
  it('the administrator\'s list: coaches and invitations with their state; nothing about students', async () => {
    const r = await rpc(U.admin, 'admin_coaches', {});
    expect(r.ok).toBe(true);
    expect(r.coaches.map((c) => c.name)).toEqual(['Админ', 'Второй', 'Айгерим']);
    expect(r.coaches[0]).toMatchObject({ me: true, email: 'Admin@Example.com' });
    const used = r.invites.find((i) => i.id === inviteId);
    expect(used).toMatchObject({ status: 'used', used_by: 'Айгерим', used_email: 'new@example.com', note: 'Для Айгерим' });
    expect(r.invites.map((i) => i.status).sort()).toEqual(['expired', 'revoked', 'revoked', 'revoked', 'used']);
    expect(JSON.stringify(r)).not.toMatch(/Тимур|Почта|student|token/);
  });
  it('limits: at most 20 open links', async () => {
    let last;
    for (let i = 0; i < 21; i++) last = await rpc(U.admin, 'admin_create_coach_invite', {});
    expect(last).toEqual({ ok: false, error: 'too_many' });
  });
  it('the old way needs a confirmed e-mail for a NEW coach; a coach already there keeps working', async () => {
    await db.exec("insert into public.coach_allowlist (email) values ('unconf@example.com')");
    expect(await rpc(U.unconfirmed, 'become_coach', {})).toEqual({ ok: false, error: 'email_not_confirmed' });
    expect(await rpc(U.unconfirmed, 'is_coach', {})).toBe(false);
    // a coach whose address is not marked confirmed (e.g. registered before the check): still signs in
    await db.query('update auth.users set email_confirmed_at = null where id = $1', [U.coach2.sub]);
    expect(await rpc(U.coach2, 'become_coach', { p_display_name: 'Второй' })).toEqual({ ok: true });
    await db.query('update auth.users set email_confirmed_at = now() where id = $1', [U.coach2.sub]);
  });
  it('the old way through coach_allowlist still works', async () => {
    await db.exec("insert into public.coach_allowlist (email) values ('late@example.com')");
    expect(await rpc(U.late, 'become_coach', { p_display_name: 'По списку' })).toEqual({ ok: true });
  });
});
