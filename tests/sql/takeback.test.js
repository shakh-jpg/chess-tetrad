// «Попросить вернуть ход» between two people (migration 20261130000001) on PGlite: only the player who
// has just moved can ask, only the opponent can accept, the rollback is atomic, nobody moves while a
// request is open, a pause after «no», a limit, nobody outside the game can touch it, and the migration
// can be run again. All earlier migrations are applied first.
import { describe, it, expect, beforeAll } from 'vitest';
import fs from 'node:fs';
import { PGlite } from '@electric-sql/pglite';
import { pgcrypto } from '@electric-sql/pglite/contrib/pgcrypto';

const read = (p) => fs.readFileSync(new URL(p, import.meta.url), 'utf8');
const MIG = (n) => read('../../supabase/migrations/' + n);
const ALL = ['20261114000001_init.sql', '20261116000001_student_password.sql', '20261118000001_live_lessons.sql',
  '20261122000001_attempts.sql', '20261122000002_parent_consent.sql', '20261122000003_cleanup.sql', '20261123000001_student_games.sql',
  '20261126000001_play.sql'];
const NEW = '20261130000001_takeback.sql';

const U = {
  coach: { sub: '00000000-0000-4000-8000-0000000000e1', email: 'coach@example.com' },
  coach2: { sub: '00000000-0000-4000-8000-0000000000e2', email: 'coach2@example.com' },
  a: { sub: '00000000-0000-4000-8000-000000000051', is_anonymous: true },
  b: { sub: '00000000-0000-4000-8000-000000000052', is_anonymous: true },
  c: { sub: '00000000-0000-4000-8000-000000000053', is_anonymous: true },
  stranger: { sub: '00000000-0000-4000-8000-000000000057', is_anonymous: true }
};
const START = 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1';
const M = [
  ['e2e4', 'e4', 'rnbqkbnr/pppppppp/8/8/4P3/8/PPPP1PPP/RNBQKBNR b KQkq e3 0 1'],
  ['e7e5', 'e5', 'rnbqkbnr/pppp1ppp/8/4p3/4P3/8/PPPP1PPP/RNBQKBNR w KQkq e6 0 2'],
  ['g1f3', 'Nf3', 'rnbqkbnr/pppp1ppp/8/4p3/4P3/5N2/PPPP1PPP/RNBQKB1R b KQkq - 1 2'],
  ['b8c6', 'Nc6', 'r1bqkbnr/pppp1ppp/2n5/4p3/4P3/5N2/PPPP1PPP/RNBQKB1R w KQkq - 2 3']
];
let db, sa, sb, sc;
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
const mv = (user, game, ply, m) => rpc(user, 'play_move', { p_game: game, p_ply: ply, p_uci: m[0], p_san: m[1], p_fen: m[2], p_end: null });
const tb = (user, game, action) => rpc(user, 'play_takeback', { p_game: game, p_action: action });
async function student(coach, u, nick) {
  const r = await rpc(coach, 'create_student', { p_nick: nick, p_parent_consent: true });
  expect(await rpc(u, 'redeem_invite_code', { p_code: r.code })).toMatchObject({ ok: true });
  return r.student_id;
}
// a new hall game of a (white) and b (black), no clock unless asked
async function newGame(base) {
  const r = await rpc(U.coach, 'play_start_hall', { p_title: 'T', p_base: base || 0, p_inc: 0, p_pairs: JSON.stringify([{ w: sa, b: sb }]), p_bye: null, p_bye_mode: null });
  expect(r.ok).toBe(true);
  return r.games[0].id;
}

beforeAll(async () => {
  db = await PGlite.create({ extensions: { pgcrypto } });
  await db.exec(read('./supabase-shim.sql'));
  await db.exec(read('./realtime-shim.sql'));
  for (const f of ALL) await db.exec(MIG(f));
  await db.exec(MIG(NEW)); await db.exec(MIG(NEW)); // twice: idempotent
  await db.exec(MIG('20261227000001_move_check.sql')); // play_move with the rules
  for (const u of Object.values(U)) await db.query('insert into auth.users (id, email, is_anonymous) values ($1, $2, $3)', [u.sub, u.email || null, !!u.is_anonymous]);
  await db.exec("insert into public.coach_allowlist (email) values ('coach@example.com'), ('coach2@example.com')");
  expect(await rpc(U.coach, 'become_coach', { p_display_name: 'Тренер' })).toEqual({ ok: true });
  expect(await rpc(U.coach2, 'become_coach', {})).toEqual({ ok: true });
  sa = await student(U.coach, U.a, 'Тимур'); sb = await student(U.coach, U.b, 'Аружан'); sc = await student(U.coach, U.c, 'Ерлан');
}, 60000);

describe('takeback: who may ask and answer', () => {
  let g;
  it('play_get tells the app that the update is there; nobody can ask before a move', async () => {
    g = await newGame();
    expect(await rpc(U.a, 'play_get', { p_game: g })).toMatchObject({ tb_ok: true, tb_by: null, tb_w: 0, tb_b: 0, tb_wait_ms: 0 });
    expect(await tb(U.a, g, 'ask')).toEqual({ ok: false, error: 'not_last' });
  });
  it('only the player who has just moved can ask', async () => {
    expect((await mv(U.a, g, 0, M[0])).ok).toBe(true);
    expect(await tb(U.b, g, 'ask')).toEqual({ ok: false, error: 'not_last' }); // the opponent did not move
    expect(await tb(U.a, g, 'ask')).toEqual({ ok: true });
    expect(await tb(U.a, g, 'ask')).toEqual({ ok: true }); // the same request again: still one
    expect((await rpc(U.b, 'play_get', { p_game: g })).tb_by).toBe('w');
  });
  it('nobody moves while the request is open (not even the one who must answer)', async () => {
    expect(await mv(U.b, g, 1, M[1])).toEqual({ ok: false, error: 'takeback_pending' });
  });
  it('only the opponent can accept or decline; the asker cannot accept his own request', async () => {
    expect(await tb(U.a, g, 'accept')).toEqual({ ok: false, error: 'no_request' });
    expect(await tb(U.a, g, 'decline')).toEqual({ ok: false, error: 'no_request' });
  });
  it('nobody outside the game: another student, a stranger, the coach of the hall who only watches, another coach', async () => {
    for (const u of [U.c, U.stranger, U.coach, U.coach2]) {
      for (const a of ['ask', 'accept', 'decline', 'cancel']) expect(await tb(u, g, a)).toEqual({ ok: false, error: 'not_found' });
    }
    expect(await rpc(null, 'play_get', { p_game: g }).catch((e) => e.message)).toMatch(/permission denied/);
    await expect(as(null, "select public.play_takeback(gen_random_uuid(), 'ask')")).rejects.toThrow(/permission denied/);
    // the table itself is closed: no direct rollback by a client
    await expect(as(U.a, "update public.play_games set moves = '{}' where id = $1", [g])).rejects.toThrow(/permission denied/);
    expect((await rpc(U.a, 'play_get', { p_game: g })).moves).toEqual(['e2e4']);
  });
  it('decline: nothing changes; a pause of 10 s before the next request', async () => {
    expect(await tb(U.b, g, 'decline')).toEqual({ ok: true });
    const r = await rpc(U.a, 'play_get', { p_game: g });
    expect(r).toMatchObject({ tb_by: null, moves: ['e2e4'], tb_w: 0 });
    expect(r.tb_wait_ms).toBeGreaterThan(8000);
    expect(await tb(U.a, g, 'ask')).toMatchObject({ ok: false, error: 'wait' });
    await db.query("update public.play_games set tb_wait_until = now() - interval '1 second' where id = $1", [g]);
    expect(await tb(U.a, g, 'ask')).toEqual({ ok: true });
  });
  it('cancel by the asker; then the opponent can move again', async () => {
    expect(await tb(U.b, g, 'cancel')).toEqual({ ok: true }); // not his request: nothing happens
    expect((await rpc(U.a, 'play_get', { p_game: g })).tb_by).toBe('w');
    expect(await tb(U.a, g, 'cancel')).toEqual({ ok: true });
    expect((await rpc(U.a, 'play_get', { p_game: g })).tb_by).toBe(null);
  });
  it('accept: the move is taken back for both at once (moves, notation, position, turn); the counter goes up', async () => {
    expect(await tb(U.a, g, 'ask')).toEqual({ ok: true });
    expect(await tb(U.b, g, 'accept')).toEqual({ ok: true, ply: 0 });
    for (const u of [U.a, U.b]) {
      expect(await rpc(u, 'play_get', { p_game: g })).toMatchObject({ moves: [], sans: [], fen: START, tb_by: null, tb_w: 1, tb_b: 0 });
    }
    // white moves again; an accepted request cannot be accepted twice
    expect(await tb(U.b, g, 'accept')).toEqual({ ok: false, error: 'no_request' });
    expect((await mv(U.a, g, 0, M[0])).ok).toBe(true);
  });
  it('a deeper rollback: the position before the last move comes from the history', async () => {
    expect((await mv(U.b, g, 1, M[1])).ok).toBe(true);
    expect((await mv(U.a, g, 2, M[2])).ok).toBe(true);
    expect(await tb(U.a, g, 'ask')).toEqual({ ok: true });
    expect(await tb(U.b, g, 'accept')).toEqual({ ok: true, ply: 2 });
    expect(await rpc(U.b, 'play_get', { p_game: g })).toMatchObject({ moves: ['e2e4', 'e7e5'], sans: ['e4', 'e5'], fen: M[1][2] });
    // black can take back his own move as well (he moved last)
    expect(await tb(U.b, g, 'ask')).toEqual({ ok: true });
    expect(await tb(U.a, g, 'accept')).toEqual({ ok: true, ply: 1 });
    expect(await rpc(U.a, 'play_get', { p_game: g })).toMatchObject({ moves: ['e2e4'], fen: M[0][2], tb_w: 2, tb_b: 1 });
  });
  it('a request is void if the last move of the asker is no longer the last', async () => {
    // moves now: e4 (white last). Black answers; then a stale request of white (as if it survived) cannot be accepted
    expect((await mv(U.b, g, 1, M[1])).ok).toBe(true);
    await db.query("update public.play_games set tb_by = 'w', tb_at = now() where id = $1", [g]);
    expect(await tb(U.b, g, 'accept')).toEqual({ ok: false, error: 'no_request' });
    expect((await rpc(U.a, 'play_get', { p_game: g })).tb_by).toBe(null);
    expect((await rpc(U.a, 'play_get', { p_game: g })).moves).toEqual(['e2e4', 'e7e5']);
  });
  it('a request expires after 60 s and then does not block; at most 3 takebacks per player', async () => {
    expect((await mv(U.a, g, 2, M[2])).ok).toBe(true);
    expect(await tb(U.a, g, 'ask')).toEqual({ ok: true });
    await db.query("update public.play_games set tb_at = now() - interval '61 seconds' where id = $1", [g]);
    expect(await tb(U.b, g, 'accept')).toEqual({ ok: false, error: 'no_request' });
    expect((await rpc(U.b, 'play_get', { p_game: g })).tb_by).toBe(null);
    expect((await mv(U.b, g, 3, M[3])).ok).toBe(true); // an expired request does not block
    // black has used 2 of 3, takes the 3rd back; after the 3rd the 4th is refused
    await db.query('update public.play_games set b_tbs = 2 where id = $1', [g]);
    expect(await tb(U.b, g, 'ask')).toEqual({ ok: true });
    expect(await tb(U.a, g, 'accept')).toEqual({ ok: true, ply: 3 });
    expect((await mv(U.b, g, 3, M[3])).ok).toBe(true);
    expect(await tb(U.b, g, 'ask')).toEqual({ ok: false, error: 'too_many' });
  });
  it('a game begun before the update has no history: only the first move can be taken back', async () => {
    const old = await newGame();
    expect((await mv(U.a, old, 0, M[0])).ok).toBe(true);
    expect((await mv(U.b, old, 1, M[1])).ok).toBe(true);
    await db.query("update public.play_games set fen_hist = '{}' where id = $1", [old]); // as if it began earlier
    expect(await tb(U.b, old, 'ask')).toEqual({ ok: false, error: 'no_history' });
    expect((await mv(U.a, old, 2, M[2])).ok).toBe(true); // history is incomplete: it stays so, nothing is invented
    expect(await tb(U.a, old, 'ask')).toEqual({ ok: false, error: 'no_history' });
  });
  it('the clock: the asker\'s clock runs again after the rollback; a finished game cannot be changed', async () => {
    const t = await newGame(300);
    expect((await mv(U.a, t, 0, M[0])).ok).toBe(true);
    expect(await tb(U.a, t, 'ask')).toEqual({ ok: true });
    expect(await tb(U.b, t, 'accept')).toEqual({ ok: true, ply: 0 });
    const r = await rpc(U.a, 'play_get', { p_game: t });
    expect(Math.abs(r.now_ms - r.last_move_ms)).toBeLessThan(5000);
    expect(await rpc(U.a, 'play_resign', { p_game: t })).toEqual({ ok: true });
    expect(await tb(U.a, t, 'ask')).toEqual({ ok: false, error: 'over' });
    expect(await tb(U.b, t, 'accept')).toEqual({ ok: false, error: 'over' });
  });
  it('a game against the coach: the coach asks and answers as a player', async () => {
    const r = await rpc(U.coach, 'play_challenge', { p_student: sc, p_color: 'b', p_base: 0, p_inc: 0 });
    expect(await rpc(U.c, 'play_respond', { p_game: r.game_id, p_accept: true })).toMatchObject({ ok: true });
    expect((await mv(U.coach, r.game_id, 0, M[0])).ok).toBe(true);
    expect(await tb(U.coach, r.game_id, 'ask')).toEqual({ ok: true });
    expect(await tb(U.coach, r.game_id, 'accept')).toEqual({ ok: false, error: 'no_request' });
    expect(await tb(U.c, r.game_id, 'accept')).toEqual({ ok: true, ply: 0 });
  });
});
