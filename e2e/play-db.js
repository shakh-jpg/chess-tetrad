// The cloud for «Играть» tests: the real migrations on PGlite (in-process Postgres, no network).
// Used by the unit test of the online game (tests/play-online.test.js) and by the end-to-end tests
// (e2e/play.spec.js), where it answers the app's rpc() calls through a Playwright binding.
// Supabase Auth and Realtime authorization are replaced by the shims in tests/sql. Data are invented.
import fs from 'node:fs';
import { PGlite } from '@electric-sql/pglite';
import { pgcrypto } from '@electric-sql/pglite/contrib/pgcrypto';

const read = (p) => fs.readFileSync(new URL(p, import.meta.url), 'utf8');
const MIGRATIONS = ['20261114000001_init.sql', '20261116000001_student_password.sql', '20261118000001_live_lessons.sql',
  '20261122000001_attempts.sql', '20261122000002_parent_consent.sql', '20261122000003_cleanup.sql', '20261123000001_student_games.sql',
  '20261126000001_play.sql', '20261130000001_takeback.sql',
  // the security fixes of 13.12 (takeback pause after a cancel, the request time given back)
  '20261213000001_security.sql', '20261227000001_move_check.sql', '20270101000001_play_modes.sql', '20270102000001_consult.sql'];

export async function createPlayDb() {
  const db = await PGlite.create({ extensions: { pgcrypto } });
  await db.exec(read('../tests/sql/supabase-shim.sql'));
  await db.exec(read('../tests/sql/realtime-shim.sql'));
  for (const f of MIGRATIONS) await db.exec(read('../supabase/migrations/' + f));
  // one request at a time: role and claims are session settings
  let chain = Promise.resolve();
  const lock = (fn) => { const p = chain.then(fn, fn); chain = p.catch(() => {}); return p; };

  async function asNow(user, sql, params, topic) {
    await db.exec('reset role');
    const claims = user ? { role: 'authenticated', sub: user.sub, email: user.email || '', is_anonymous: !!user.is_anonymous } : {};
    await db.query("select set_config('request.jwt.claims', $1, false)", [JSON.stringify(claims)]);
    await db.query("select set_config('realtime.topic', $1, false)", [topic || '']);
    await db.exec(user ? 'set role authenticated' : 'set role anon');
    try { return await db.query(sql, params || []); } finally { await db.exec('reset role'); }
  }
  const as = (user, sql, params, topic) => lock(() => asNow(user, sql, params, topic));
  const NAME = /^[a-z_]+$/;
  // like supabase-js: rpc('fn', { p_x: 1 }) -> the function's jsonb answer
  const rpc = (user, fn, args) => lock(async () => {
    if (!NAME.test(fn)) throw new Error('bad function name');
    const keys = Object.keys(args || {});
    if (!keys.every((k) => NAME.test(k))) throw new Error('bad argument name');
    const vals = keys.map((k) => { const v = args[k]; return v !== null && typeof v === 'object' ? JSON.stringify(v) : v; });
    const r = await asNow(user, `select public.${fn}(${keys.map((k, i) => `${k} => $${i + 1}`).join(', ')}) as r`, vals);
    return r.rows[0].r;
  });
  // Realtime: may this user receive / send on the topic? (the policies on realtime.messages)
  const canRead = (user, topic, ext) => lock(async () => {
    await db.query('insert into realtime.messages (topic, extension, event) values ($1, $2, $3)', [topic, ext || 'broadcast', 'probe']);
    const r = await asNow(user, 'select count(*)::int as n from realtime.messages where topic = $1 and extension = $2', [topic, ext || 'broadcast'], topic);
    return r.rows[0].n > 0;
  });
  const canWrite = (user, topic, ext) => lock(async () => {
    try { await asNow(user, "insert into realtime.messages (topic, extension, event) values ($1, $2, 'x')", [topic, ext || 'broadcast'], topic); return true; }
    catch (e) { if (/row-level security|permission denied/.test(e.message)) return false; throw e; }
  });
  const sql = (q, params) => lock(() => db.query(q, params || []));

  async function addUser(u) { await sql('insert into auth.users (id, email, is_anonymous) values ($1, $2, $3)', [u.sub, u.email || null, !!u.is_anonymous]); }
  async function addCoach(u, name) {
    await addUser(u);
    await sql('insert into public.coach_allowlist (email) values ($1) on conflict do nothing', [u.email]);
    await rpc(u, 'become_coach', { p_display_name: name });
  }
  async function addStudent(coach, u, nick) {
    await addUser(u);
    const r = await rpc(coach, 'create_student', { p_nick: nick, p_parent_consent: true });
    const j = await rpc(u, 'redeem_invite_code', { p_code: r.code });
    if (!j || !j.ok) throw new Error('redeem failed');
    return r.student_id;
  }
  // the server's clock moves on for this game: its last move happened `ms` earlier
  const age = (game, ms) => sql('update public.play_games set last_move_at = last_move_at - make_interval(secs => $2::double precision / 1000) where id = $1', [game, ms]);

  return { db, as, rpc, canRead, canWrite, sql, addUser, addCoach, addStudent, age, close: () => db.close() };
}
