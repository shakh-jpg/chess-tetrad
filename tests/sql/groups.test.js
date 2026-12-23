// Groups of students (migration 20261223000001_groups.sql) on PGlite: who sees and changes what,
// «coach A against coach B», limits, deletion of a group / student / coach, and the migration itself
// (twice, and before or after the security migration, which the user may not have applied yet).
import { describe, it, expect, beforeAll } from 'vitest';
import fs from 'node:fs';
import { PGlite } from '@electric-sql/pglite';
import { pgcrypto } from '@electric-sql/pglite/contrib/pgcrypto';

const read = (p) => fs.readFileSync(new URL(p, import.meta.url), 'utf8');
const MIG = (n) => read('../../supabase/migrations/' + n);
const BASE = ['20261114000001_init.sql', '20261116000001_student_password.sql', '20261118000001_live_lessons.sql',
  '20261122000001_attempts.sql', '20261122000002_parent_consent.sql', '20261122000003_cleanup.sql', '20261123000001_student_games.sql',
  '20261126000001_play.sql', '20261130000001_takeback.sql', '20261203000001_topics_coaches.sql', '20261204000001_admin_delete_coach.sql'];
const SEC = '20261213000001_security.sql';
const GROUPS = '20261223000001_groups.sql';
const mig = (n) => MIG(n).replace("'ВПИШИТЕ_СВОЮ_ПОЧТУ'", "'admin@example.com'");

const uuid = (n) => '00000000-0000-4000-8000-' + String(n).padStart(12, '0');
const U = {
  A: { sub: uuid(1), email: 'a@example.com' },
  B: { sub: uuid(2), email: 'b@example.com' },
  admin: { sub: uuid(3), email: 'admin@example.com' },
  a1: { sub: uuid(11), is_anonymous: true },
  b1: { sub: uuid(12), is_anonymous: true },
  nobody: { sub: uuid(13), is_anonymous: true }
};
const FEN = '6k1/5ppp/8/8/8/8/5PPP/3R2K1 w - - 0 1';

// the three states the user's cloud can be in
describe.each([
  ['the security migration is not applied', [...BASE, GROUPS, GROUPS]],
  ['security, then groups', [...BASE, SEC, GROUPS, GROUPS]],
  ['groups, then security', [...BASE, GROUPS, SEC, GROUPS]]
])('groups: %s', (_, order) => {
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
  const group = async (user, name) => (await rows(user, 'insert into public.groups (name) values ($1) returning id', [name]))[0].id;
  // as the app sends it: an upsert that skips the rows which are there already
  const addTo = (user, g, ids) => as(user, 'insert into public.group_members (group_id, student_id) select $1, unnest($2::uuid[]) on conflict (group_id, student_id) do nothing', [g, '{' + ids.join(',') + '}']);
  const members = async (g) => (await db.query('select student_id from public.group_members where group_id = $1 order by 1', [g])).rows.map((r) => r.student_id);
  async function student(coach, u, nick) {
    const r = await rpc(coach, 'create_student', { p_nick: nick, p_parent_consent: true });
    if (u) expect(await rpc(u, 'redeem_invite_code', { p_code: r.code })).toMatchObject({ ok: true });
    return r.student_id;
  }

  beforeAll(async () => {
    db = await PGlite.create({ extensions: { pgcrypto } });
    await db.exec(read('./supabase-shim.sql'));
    await db.exec(read('./realtime-shim.sql'));
    const first = order.indexOf(GROUPS);
    for (const f of order.slice(0, first)) await db.exec(mig(f));
    for (const u of Object.values(U)) {
      await db.query('insert into auth.users (id, email, is_anonymous, email_confirmed_at) values ($1, $2, $3, $4)', [u.sub, u.email || null, !!u.is_anonymous, u.email ? new Date() : null]);
    }
    await db.exec("insert into public.coach_allowlist (email) values ('a@example.com'), ('b@example.com'), ('admin@example.com')");
    for (const c of [U.A, U.B, U.admin]) expect(await rpc(c, 'become_coach', {})).toEqual({ ok: true });
    // data from before the migration
    X.s1 = await student(U.A, U.a1, 'Тимур');
    X.s2 = await student(U.A, null, 'Алия');
    X.sb = await student(U.B, U.b1, 'Ерлан');
    X.set = (await rows(U.A, "insert into public.sets (coach_id, title) values ($1, 'Набор') returning id", [U.A.sub]))[0].id;
    X.item = (await rows(U.A, "insert into public.set_items (set_id, kind, start_fen) values ($1, 'puzzle', $2) returning id", [X.set, FEN]))[0].id;
    await as(U.A, 'insert into public.assignments (set_id, student_id) values ($1, $2)', [X.set, X.s1]);
    expect(await rpc(U.a1, 'push_progress', { p_rows: JSON.stringify([{ item_id: X.item, n: 1, ok: 1, clean: 1, box: 1, last: Date.now(), res: 'clean' }]) })).toBe(1);
    expect((await rpc(U.A, 'whoami', {})).groups).toBeUndefined(); // how the app knows that the SQL is not applied

    const last = await db.exec(mig(GROUPS));
    expect(Object.values(last[last.length - 1].rows[0])).toEqual(['Группы учеников: готово', 2]);
    X.gA = await group(U.A, 'Начинающие');
    await addTo(U.A, X.gA, [X.s1, X.s2]);
    for (const f of order.slice(first + 1)) await db.exec(mig(f)); // again: the groups stay
    X.gB = await group(U.B, 'Начинающие'); // the same name with another coach
    await addTo(U.B, X.gB, [X.sb]);
  }, 120000);

  it('the migration changes no old data, and whoami says «groups» to a coach only', async () => {
    expect(await count('public.students')).toBe(3);
    expect(await count('public.progress')).toBe(1);
    expect(await members(X.gA)).toEqual([X.s1, X.s2].sort());
    expect(await rpc(U.A, 'whoami', {})).toEqual({ role: 'coach', groups: true, display_name: 'Тренер' });
    expect(await rpc(U.a1, 'whoami', {})).toEqual({ role: 'student', student_id: X.s1, nick: 'Тимур', coach_name: 'Тренер' });
    expect(await rpc(U.nobody, 'whoami', {})).toEqual({ role: 'none', anonymous: true });
    await expect(rpc(null, 'whoami', {})).rejects.toThrow(/permission denied/);
  });

  // «Назначить набор» for a group (api.assignSet): the app chooses the ids and skips the rows that arrived
  it('a set for the group: the same requests twice give one set; another coach and a new member get nothing', async () => {
    const set = uuid(900), item = uuid(901);
    const send = async (user, ids) => {
      await as(user, "insert into public.sets (id, coach_id, title, source, allow_solution) values ($1, $2, 'Вилки', 'Книга', true) on conflict (id) do nothing", [set, user.sub]);
      await as(user, "insert into public.set_items (id, set_id, position, kind, title, start_fen, movetext) values ($1, $2, 0, 'puzzle', 'З', $3, '1. Rd8#') on conflict (id) do nothing", [item, set, FEN]);
      await as(user, 'insert into public.assignments (set_id, student_id) select $1, unnest($2::uuid[]) on conflict (set_id, student_id) do nothing', [set, '{' + ids.join(',') + '}']);
    };
    await send(U.A, [X.s1]);
    await send(U.A, [X.s1, X.s2]);
    const have = async () => (await rows(U.A, 'select student_id from public.assignments where set_id = $1 order by 1', [set])).map((r) => r.student_id);
    expect(await have()).toEqual([X.s1, X.s2].sort());
    expect(await count('public.sets where id = $1', [set])).toBe(1);
    expect(await count('public.set_items where set_id = $1', [set])).toBe(1);
    await expect(send(U.B, [X.sb])).rejects.toThrow(/row-level security/);
    await expect(as(U.A, 'insert into public.assignments (set_id, student_id) values ($1, $2) on conflict (set_id, student_id) do nothing', [set, X.sb])).rejects.toThrow(/row-level security/);
    // joining the group later brings no old sets; leaving it takes nothing away
    const s3 = await student(U.A, null, 'Дана'), g = await group(U.A, 'Набор');
    await addTo(U.A, g, [X.s1, s3]);
    await as(U.A, 'delete from public.group_members where group_id = $1 and student_id = $2', [g, X.s1]);
    await as(U.A, 'delete from public.groups where id = $1', [g]);
    expect(await have()).toEqual([X.s1, X.s2].sort());
    await as(U.A, 'delete from public.students where id = $1', [s3]);
    await as(U.A, 'delete from public.sets where id = $1', [set]);
  });

  it('the coach: create, rename, several groups per student, remove, add twice', async () => {
    const g = await group(U.A, 'Вторая');
    await addTo(U.A, g, [X.s1]);
    await addTo(U.A, g, [X.s1, X.s2]); // one is there already
    expect(await members(g)).toEqual([X.s1, X.s2].sort());
    expect(await rows(U.A, 'select group_id from public.group_members where student_id = $1', [X.s1])).toHaveLength(2);
    expect((await as(U.A, "update public.groups set name = 'Средняя' where id = $1", [g])).affectedRows).toBe(1);
    expect((await as(U.A, 'delete from public.group_members where group_id = $1 and student_id = $2', [g, X.s1])).affectedRows).toBe(1);
    expect(await members(g)).toEqual([X.s2]);
    expect(await members(X.gA)).toHaveLength(2);
  });

  it('a group is deleted without its students, their sets and progress', async () => {
    const g = await group(U.A, 'На удаление');
    await addTo(U.A, g, [X.s1, X.s2]);
    const before = [await count('public.students'), await count('public.assignments'), await count('public.progress')];
    expect((await as(U.A, 'delete from public.groups where id = $1', [g])).affectedRows).toBe(1);
    expect(await members(g)).toEqual([]);
    expect([await count('public.students'), await count('public.assignments'), await count('public.progress')]).toEqual(before);
  });

  it.each([['coach B', 'B'], ['the administrator', 'admin']])('%s sees and changes nothing of coach A', async (__, key) => {
    const who = U[key];
    expect(await rows(who, 'select * from public.groups where id = $1', [X.gA])).toEqual([]);
    expect(await rows(who, 'select * from public.group_members where group_id = $1', [X.gA])).toEqual([]);
    expect((await rows(who, 'select id from public.groups')).map((r) => r.id)).toEqual(key === 'B' ? [X.gB] : []);
    expect((await as(who, "update public.groups set name = 'x' where id = $1", [X.gA])).affectedRows).toBe(0);
    expect((await as(who, 'delete from public.groups where id = $1', [X.gA])).affectedRows).toBe(0);
    expect((await as(who, 'delete from public.group_members where group_id = $1', [X.gA])).affectedRows).toBe(0);
    await expect(addTo(who, X.gA, [X.sb])).rejects.toThrow(/row-level security/);
    await expect(addTo(who, X.gA, [X.s1])).rejects.toThrow(/row-level security/); // a row that exists: no hint either
  });

  it('another coach\'s student cannot be put into an own group', async () => {
    await expect(addTo(U.A, X.gA, [X.sb])).rejects.toThrow(/row-level security/);
    await expect(addTo(U.B, X.gB, [X.s1])).rejects.toThrow(/row-level security/);
    // one foreign id in the list: nothing is added
    const g = await group(U.A, 'Все или никто');
    await expect(addTo(U.A, g, [X.s1, X.sb])).rejects.toThrow(/row-level security/);
    expect(await members(g)).toEqual([]);
    // and there is no way to move a row or to give a group away
    await expect(as(U.A, 'update public.group_members set student_id = $1', [X.sb])).rejects.toThrow(/permission denied/);
    await expect(as(U.A, 'update public.groups set coach_id = $1', [U.B.sub])).rejects.toThrow(/permission denied/);
    await expect(as(U.A, "insert into public.groups (coach_id, name) values ($1, 'x')", [U.B.sub])).rejects.toThrow(/permission denied/);
  });

  it('students see neither the names nor the members, and cannot write; anon has no access at all', async () => {
    for (const who of [U.a1, U.b1, U.nobody]) {
      expect(await rows(who, 'select * from public.groups')).toEqual([]);
      expect(await rows(who, 'select * from public.group_members')).toEqual([]);
      expect((await as(who, "update public.groups set name = 'x'")).affectedRows).toBe(0);
      expect((await as(who, 'delete from public.groups')).affectedRows).toBe(0);
      expect((await as(who, 'delete from public.group_members')).affectedRows).toBe(0);
      await expect(group(who, 'Моя')).rejects.toThrow(/row-level security/);
      await expect(addTo(who, X.gA, [X.s1])).rejects.toThrow(/row-level security/);
    }
    for (const t of ['groups', 'group_members']) {
      await expect(as(null, 'select * from public.' + t)).rejects.toThrow(/permission denied/);
      await expect(as(null, 'delete from public.' + t)).rejects.toThrow(/permission denied/);
    }
    await expect(as(null, "insert into public.groups (name) values ('x')")).rejects.toThrow(/permission denied/);
  });

  it('names: 1–40 characters, no control characters, one per coach (case does not matter)', async () => {
    for (const bad of ['', ' ', ' x', 'x'.repeat(41), 'a\nb']) await expect(group(U.A, bad)).rejects.toThrow(/check constraint/);
    await group(U.A, 'x'.repeat(40));
    await group(U.A, 'Club');
    await expect(group(U.A, 'CLUB')).rejects.toThrow(/groups_coach_name_idx/);
    // text is only text: it is stored as it is, the app escapes it
    await group(U.A, '<b>1</b>');
  });

  it('limits: 50 groups per coach, 100 students per group', async () => {
    const C = { sub: uuid(4), email: 'c@example.com' };
    await db.query('insert into auth.users (id, email, email_confirmed_at) values ($1, $2, now())', [C.sub, C.email]);
    await db.query('insert into public.coaches (user_id) values ($1)', [C.sub]);
    await as(C, "insert into public.groups (name) select 'Г' || n from generate_series(1, 49) n");
    const g = await group(C, 'Пятидесятая');
    await expect(group(C, 'Лишняя')).rejects.toThrow(/too_many_groups/);
    expect(await count('public.groups where coach_id = $1', [C.sub])).toBe(50);
    // more students than create_student allows, to reach the limit of a group
    const ids = (await db.query("insert into public.students (coach_id, nick) select $1, 'У' || n from generate_series(1, 101) n returning id", [C.sub])).rows.map((r) => r.id);
    await expect(addTo(C, g, ids)).rejects.toThrow(/too_many_members/);
    await addTo(C, g, ids.slice(0, 100));
    await addTo(C, g, ids.slice(0, 5)); // a full group: adding the same ones again is not an error
    await expect(addTo(C, g, [ids[100]])).rejects.toThrow(/too_many_members/);
    expect(await members(g)).toHaveLength(100);
  });

  it('a deleted student leaves the groups; the group and the others stay', async () => {
    const s = await student(U.A, null, 'Временный');
    await addTo(U.A, X.gA, [s]);
    expect((await as(U.A, 'delete from public.students where id = $1', [s])).affectedRows).toBe(1);
    expect(await members(X.gA)).toEqual([X.s1, X.s2].sort());
  });

  it('a coach deleted by the administrator: the groups go too, another coach\'s stay', async () => {
    expect(await rpc(U.admin, 'admin_delete_coach', { p_user: U.A.sub })).toMatchObject({ ok: true, students: 2 });
    expect(await count('public.groups where coach_id = $1', [U.A.sub])).toBe(0);
    expect(await count('public.group_members m where not exists (select 1 from public.groups g where g.id = m.group_id)')).toBe(0);
    expect(await members(X.gA)).toEqual([]);
    expect(await members(X.gB)).toEqual([X.sb]);
  });
});

it('the file for the SQL Editor is the migration (reports/ is outside the repository: checked when it is there)', () => {
  const f = new URL('../../../reports/SQL_для_вставки_2026-12-23_groups.sql', import.meta.url);
  const lf = (s) => s.replace(/\r\n/g, '\n');
  if (fs.existsSync(f)) expect(lf(fs.readFileSync(f, 'utf8'))).toBe(lf(MIG(GROUPS)));
});
