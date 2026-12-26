// Leaderboard of a group (migration 20261226000001_leaders.sql) on PGlite: what a child gets, what the
// coach gets, how points are counted, another coach and another group. Invented data.
import { describe, it, expect, beforeAll } from 'vitest';
import fs from 'node:fs';
import { PGlite } from '@electric-sql/pglite';
import { pgcrypto } from '@electric-sql/pglite/contrib/pgcrypto';

const read = (p) => fs.readFileSync(new URL(p, import.meta.url), 'utf8');
const FILES = fs.readdirSync(new URL('../../supabase/migrations/', import.meta.url)).filter((f) => f.endsWith('.sql')).sort();
const LEADERS = '20261226000001_leaders.sql';
const mig = (n) => read('../../supabase/migrations/' + n).replace("'ВПИШИТЕ_СВОЮ_ПОЧТУ'", "'admin@example.com'");
const uuid = (n) => '00000000-0000-4000-8000-' + String(n).padStart(12, '0');
const coach = (n, email) => ({ sub: uuid(n), email }), kid = (n) => ({ sub: uuid(n), is_anonymous: true });
const U = { A: coach(1, 'a@example.com'), B: coach(2, 'b@example.com'), k1: kid(11), k2: kid(12), k3: kid(13), k4: kid(14), k5: kid(15), kb: kid(16) };
const FEN = '6k1/5ppp/8/8/8/8/5PPP/3R2K1 w - - 0 1';

describe('leaders of a group', () => {
  let db;
  const X = { s: {}, items: [] };
  async function as(user, sql, params) {
    await db.exec('reset role');
    await db.query("select set_config('request.jwt.claims', $1, false)", [JSON.stringify(user ? { role: 'authenticated', sub: user.sub, email: user.email || '', is_anonymous: !!user.is_anonymous } : {})]);
    await db.exec(user ? 'set role authenticated' : 'set role anon');
    try { return await db.query(sql, params || []); } finally { await db.exec('reset role'); }
  }
  const rpc = async (user, fn, args) => {
    const keys = Object.keys(args || {});
    return (await as(user, `select public.${fn}(${keys.map((k, i) => `${k} => $${i + 1}`).join(', ')}) as r`, keys.map((k) => args[k]))).rows[0].r;
  };
  let n = 100;
  // an attempt on a day of this week (0 = Monday) or before it, 12:00 in Kazakhstan; written by the
  // owner of the database: the app itself never writes in the future
  const solve = (who, item, day, result) => db.query(`insert into public.attempts (id, student_id, item_id, result, at) values ($1, $2, $3, $4,
    ((date_trunc('week', (now() at time zone 'UTC') + interval '5 hours') + make_interval(days => $5, hours => 7)) at time zone 'UTC'))`, [uuid(n++), X.s[who], X.items[item], result || 'clean', day]);
  const list = async (unit) => (await rpc(U.A, 'group_leaders', { p_group: X.g }))[unit].map((r) => [Object.keys(X.s).find((k) => X.s[k] === r.student_id), r.points]);
  const on = (user, g, v) => as(user, 'update public.groups set leaders = $2 where id = $1', [g, v]);

  beforeAll(async () => {
    db = await PGlite.create({ extensions: { pgcrypto } });
    await db.exec(read('./supabase-shim.sql'));
    await db.exec(read('./realtime-shim.sql'));
    for (const f of FILES.filter((f) => f < LEADERS)) await db.exec(mig(f));
    for (const u of Object.values(U)) await db.query('insert into auth.users (id, email, is_anonymous, email_confirmed_at) values ($1, $2, $3, $4)', [u.sub, u.email || null, !!u.is_anonymous, u.email ? new Date() : null]);
    await db.exec("insert into public.coach_allowlist (email) values ('a@example.com'), ('b@example.com')");
    for (const c of [U.A, U.B]) await rpc(c, 'become_coach', {});
    for (const [k, c, nick] of [['k1', U.A, 'Тимур'], ['k2', U.A, 'Алия'], ['k3', U.A, 'Ерлан'], ['k4', U.A, 'Дана'], ['k5', U.A, 'Санжар'], ['kb', U.B, 'Чужой']]) {
      const r = await rpc(c, 'create_student', { p_nick: nick, p_parent_consent: true });
      await rpc(U[k], 'redeem_invite_code', { p_code: r.code });
      X.s[k] = r.student_id;
    }
    X.g = (await as(U.A, "insert into public.groups (name) values ('Слабые') returning id")).rows[0].id;
    X.gB = (await as(U.B, "insert into public.groups (name) values ('Клуб') returning id")).rows[0].id;
    const join = (u, g, ks) => as(u, 'insert into public.group_members (group_id, student_id) select $1, unnest($2::uuid[])', [g, '{' + ks.map((k) => X.s[k]).join(',') + '}']);
    await join(U.A, X.g, ['k1', 'k2', 'k3', 'k4', 'k5']);
    await join(U.B, X.gB, ['kb']);
    const set = (await as(U.A, "insert into public.sets (coach_id, title) values ($1, 'Набор') returning id", [U.A.sub])).rows[0].id;
    for (let i = 0; i < 40; i++) X.items.push((await as(U.A, "insert into public.set_items (set_id, position, kind, start_fen) values ($1, $2, 'puzzle', $3) returning id", [set, i, FEN])).rows[0].id);
    expect((await rpc(U.A, 'whoami', {})).leaders).toBeUndefined();
    const last = await db.exec(mig(LEADERS));
    expect(Object.values(last[last.length - 1].rows[0])).toEqual(['Таблица лидеров: готово', 0]);

    // Timur: 3 new on Monday (6 + 5), one of them again on Tuesday (1), the same day twice counts once
    for (const i of [0, 1, 2]) await solve('k1', i, 0, i ? 'clean' : 'help');
    await solve('k1', 0, 0); await solve('k1', 0, 1); await solve('k1', 0, 1);
    // Aliya: 40 new in a day: 60, not 80, and 5 for the day
    for (let i = 0; i < 40; i++) await solve('k2', i, 2);
    // Erlan: one new puzzle, one not solved; three were last week (6 + 5)
    await solve('k3', 5, 1); await solve('k3', 6, 1, 'fail');
    for (const i of [0, 1, 2]) await solve('k3', i, -3);
    // Dana: the last one with points
    await solve('k4', 7, 3); await solve('k4', 7, 4);
  }, 120000);

  it('off by default: a child gets nothing, the coach sees the list', async () => {
    expect(await rpc(U.k1, 'my_leaders', {})).toEqual([]);
    expect(await list('week')).toEqual([['k2', 65], ['k1', 12], ['k4', 3], ['k3', 2], ['k5', 0]]);
    expect((await rpc(U.A, 'group_leaders', { p_group: X.g })).week[1]).toEqual({ student_id: X.s.k1, points: 12, fresh: 3, again: 1, days: 1 });
  });

  it('on: three nicks and the own points only; no name of the group, no number, id or place of others', async () => {
    await on(U.A, X.g, true);
    const top = (me) => ['Алия', 'Тимур', 'Дана'].map((nick) => ({ nick, me: nick === me }));
    const [t] = await rpc(U.k1, 'my_leaders', {});
    expect(Object.keys(t).sort()).toEqual(['month', 'week']);
    expect(t.week).toEqual({ top: top('Тимур'), mine: 12, before: 0 });
    // below the third: only the own points and the last week
    const e = (await rpc(U.k3, 'my_leaders', {}))[0];
    expect(e.week).toEqual({ top: top(null), mine: 2, before: 11 });
    expect(JSON.stringify(e.week)).not.toMatch(/Ерлан|Санжар|65/);
    expect(JSON.stringify(e)).not.toMatch(/Слабые|[0-9a-f]{8}-/);
    for (const u of ['week', 'month']) { expect(Object.keys(e[u]).sort()).toEqual(['before', 'mine', 'top']); e[u].top.forEach((r) => expect(Object.keys(r).sort()).toEqual(['me', 'nick'])); }
  });

  it('a group of three: the own points, not the table', async () => {
    await as(U.A, 'delete from public.group_members where group_id = $1 and student_id = any ($2::uuid[])', [X.g, '{' + X.s.k4 + ',' + X.s.k5 + '}']);
    expect((await rpc(U.k1, 'my_leaders', {}))[0].week).toEqual({ top: null, mine: 12, before: 0 });
    expect(await rpc(U.k4, 'my_leaders', {})).toEqual([]); // no longer in the group
    await as(U.A, 'insert into public.group_members (group_id, student_id) select $1, unnest($2::uuid[])', [X.g, '{' + X.s.k4 + ',' + X.s.k5 + '}']);
  });

  it('nobody else gets anything', async () => {
    await on(U.B, X.g, false); // another coach: no row is changed
    expect((await rpc(U.k1, 'my_leaders', {}))).toHaveLength(1);
    await on(U.k1, X.g, false); // a student neither
    expect((await rpc(U.k1, 'my_leaders', {}))).toHaveLength(1);
    expect(await rpc(U.kb, 'my_leaders', {})).toEqual([]);
    await expect(rpc(U.B, 'group_leaders', { p_group: X.g })).rejects.toThrow(/not_your_group/);
    await expect(rpc(U.k1, 'group_leaders', { p_group: X.g })).rejects.toThrow(/not_your_group/);
    await expect(rpc(U.A, 'my_leaders', {})).rejects.toThrow(/not_a_student/);
    for (const u of [null, U.k1, U.A]) await expect(as(u, 'select * from public._leader_points(array[$1]::uuid[], current_date - 7, current_date + 7)', [X.s.k2])).rejects.toThrow(/permission denied/);
    for (const f of ['my_leaders()', 'group_leaders(null)']) await expect(as(null, 'select public.' + f)).rejects.toThrow(/permission denied/);
    // the table of attempts itself: a child still reads only the own rows
    expect((await as(U.k1, 'select distinct student_id from public.attempts')).rows).toEqual([{ student_id: X.s.k1 }]);
    expect((await as(U.k1, 'select * from public.groups')).rows).toEqual([]);
  });

  it('run again: the switch stays; whoami tells both that the table is here', async () => {
    await db.exec(mig(LEADERS));
    expect((await rpc(U.k1, 'my_leaders', {}))).toHaveLength(1);
    expect(await rpc(U.A, 'whoami', {})).toEqual({ role: 'coach', groups: true, leaders: true, display_name: 'Тренер' });
    expect(await rpc(U.k1, 'whoami', {})).toMatchObject({ role: 'student', nick: 'Тимур', leaders: true });
  });
});
