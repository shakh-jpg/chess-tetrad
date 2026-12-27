// «Играть» (migration 20261126000001) on PGlite: challenges, the hall, moves and the server clock,
// flag, resignation, draw offers, results stored in student_games, who sees what, Realtime topics.
// All earlier migrations are applied first; the new one twice (must be idempotent).
import { describe, it, expect, beforeAll } from 'vitest';
import fs from 'node:fs';
import { PGlite } from '@electric-sql/pglite';
import { pgcrypto } from '@electric-sql/pglite/contrib/pgcrypto';

const read = (p) => fs.readFileSync(new URL(p, import.meta.url), 'utf8');
const MIG = (n) => read('../../supabase/migrations/' + n);
const ALL = ['20261114000001_init.sql', '20261116000001_student_password.sql', '20261118000001_live_lessons.sql',
  '20261122000001_attempts.sql', '20261122000002_parent_consent.sql', '20261122000003_cleanup.sql', '20261123000001_student_games.sql'];
const NEW = '20261126000001_play.sql';

const U = {
  coach: { sub: '00000000-0000-4000-8000-0000000000d1', email: 'coach@example.com' },
  coach2: { sub: '00000000-0000-4000-8000-0000000000d2', email: 'coach2@example.com' },
  a: { sub: '00000000-0000-4000-8000-000000000041', is_anonymous: true },
  b: { sub: '00000000-0000-4000-8000-000000000042', is_anonymous: true },
  c: { sub: '00000000-0000-4000-8000-000000000043', is_anonymous: true },
  d: { sub: '00000000-0000-4000-8000-000000000044', is_anonymous: true },
  e: { sub: '00000000-0000-4000-8000-000000000045', is_anonymous: true },
  other: { sub: '00000000-0000-4000-8000-000000000046', is_anonymous: true }, // coach2's student
  stranger: { sub: '00000000-0000-4000-8000-000000000047', is_anonymous: true }
};
const START = 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1';
// Fool's mate, with the positions after each move
const FOOL = [
  ['f2f3', 'f3', 'rnbqkbnr/pppppppp/8/8/8/5P2/PPPPP1PP/RNBQKBNR b KQkq - 0 1'],
  ['e7e5', 'e5', 'rnbqkbnr/pppp1ppp/8/4p3/8/5P2/PPPPP1PP/RNBQKBNR w KQkq e6 0 2'],
  ['g2g4', 'g4', 'rnbqkbnr/pppp1ppp/8/4p3/6P1/5P2/PPPPP2P/RNBQKBNR b KQkq g3 0 2'],
  ['d8h4', 'Qh4#', 'rnb1kbnr/pppp1ppp/8/4p3/6Pq/5P2/PPPPP2P/RNBQKBNR w KQkq - 1 3']
];

let db, sa, sb, sc, sd, se, sOther;
async function as(user, sql, params, topic) {
  await db.exec('reset role');
  const claims = user ? { role: 'authenticated', sub: user.sub, email: user.email || '', is_anonymous: !!user.is_anonymous } : {};
  await db.query("select set_config('request.jwt.claims', $1, false)", [JSON.stringify(claims)]);
  await db.query("select set_config('realtime.topic', $1, false)", [topic || '']);
  await db.exec(user ? 'set role authenticated' : 'set role anon');
  try { return await db.query(sql, params || []); } finally { await db.exec('reset role'); }
}
const rpc = async (user, fn, args) => {
  const keys = Object.keys(args || {});
  return (await as(user, `select public.${fn}(${keys.map((k, i) => `${k} => $${i + 1}`).join(', ')}) as r`, keys.map((k) => args[k]))).rows[0].r;
};
const mv = (user, game, ply, m, end) => rpc(user, 'play_move', { p_game: game, p_ply: ply, p_uci: m[0], p_san: m[1] || '', p_fen: m[2] || '', p_end: end || null });
// the server's clock moves on: the last move happened `ms` earlier
const age = (game, ms) => db.query("update public.play_games set last_move_at = last_move_at - make_interval(secs => $2::double precision / 1000) where id = $1", [game, ms]);
async function canRead(user, topic, ext) {
  await db.query('insert into realtime.messages (topic, extension, event) values ($1, $2, $3)', [topic, ext, 'probe']);
  const r = await as(user, 'select count(*)::int as n from realtime.messages where topic = $1 and extension = $2', [topic, ext], topic);
  return r.rows[0].n > 0;
}
async function canWrite(user, topic, ext) {
  try { await as(user, "insert into realtime.messages (topic, extension, event) values ($1, $2, 'x')", [topic, ext], topic); return true; }
  catch (e) { if (/row-level security|permission denied/.test(e.message)) return false; throw e; }
}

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
  // the later versions of play_move: takeback, then the check by the rules (twice)
  for (const f of ['20261130000001_takeback.sql', '20261227000001_move_check.sql', '20261227000001_move_check.sql']) await db.exec(MIG(f));
  for (const u of Object.values(U)) await db.query('insert into auth.users (id, email, is_anonymous) values ($1, $2, $3)', [u.sub, u.email || null, !!u.is_anonymous]);
  await db.exec("insert into public.coach_allowlist (email) values ('coach@example.com'), ('coach2@example.com')");
  expect(await rpc(U.coach, 'become_coach', { p_display_name: 'Тренер Тест' })).toEqual({ ok: true });
  expect(await rpc(U.coach2, 'become_coach', {})).toEqual({ ok: true });
  sa = await student(U.coach, U.a, 'Тимур');
  sb = await student(U.coach, U.b, 'Аружан');
  sc = await student(U.coach, U.c, 'Ерлан');
  sd = await student(U.coach, U.d, 'Алия');
  se = await student(U.coach, U.e, 'Данияр');
  sOther = await student(U.coach2, U.other, 'Чужой');
}, 60000);

describe('play: tables are closed, helpers are not callable', () => {
  it('nobody reads or writes play_games / play_halls directly', async () => {
    for (const u of [U.coach, U.a, U.stranger]) {
      await expect(as(u, 'select * from public.play_games')).rejects.toThrow(/permission denied/);
      await expect(as(u, 'select * from public.play_halls')).rejects.toThrow(/permission denied/);
      await expect(as(u, "insert into public.play_games (coach_id, kind) values ($1, 'coach')", [U.coach.sub])).rejects.toThrow(/permission denied/);
    }
    await expect(as(null, 'select public.my_play()')).rejects.toThrow(/permission denied/);
  });
  it('internal helpers are not callable by users', async () => {
    await expect(as(U.coach, "select public._play_finish(gen_random_uuid(), '1-0', 'resign')")).rejects.toThrow(/permission denied/);
    await expect(as(U.a, 'select public._play_store(gen_random_uuid())')).rejects.toThrow(/permission denied/);
    await expect(as(U.a, 'select public._play_check_flag(gen_random_uuid())')).rejects.toThrow(/permission denied/);
  });
  it('material rule and movetext', async () => {
    const q = async (sql) => (await db.query(sql)).rows[0].r;
    expect(await q("select public._play_can_mate('8/8/8/4k3/8/8/8/4K3 w - - 0 1', 'w') as r")).toBe(false);
    expect(await q("select public._play_can_mate('8/8/8/4k3/8/8/8/3NK3 w - - 0 1', 'w') as r")).toBe(false);
    expect(await q("select public._play_can_mate('8/8/8/4k3/4p3/8/8/3NK3 w - - 0 1', 'w') as r")).toBe(true); // a helpmate exists
    expect(await q("select public._play_can_mate('8/8/8/4k3/8/8/8/2NNK3 w - - 0 1', 'w') as r")).toBe(true);
    expect(await q("select public._play_can_mate('8/8/8/4k3/8/8/8/3RK3 w - - 0 1', 'b') as r")).toBe(false);
    expect(await q("select public._play_movetext(array['e4','e5','Nf3']) as r")).toBe('1. e4 e5 2. Nf3');
  });
});

describe('play: the coach challenges a student', () => {
  let game;
  it('only a coach, only own students, only allowed time controls', async () => {
    expect(await rpc(U.a, 'play_challenge', { p_student: sb, p_color: 'w', p_base: 300, p_inc: 3 })).toEqual({ ok: false, error: 'not_a_coach' });
    expect(await rpc(U.coach, 'play_challenge', { p_student: sOther, p_color: 'w', p_base: 300, p_inc: 3 })).toEqual({ ok: false, error: 'not_found' });
    expect(await rpc(U.coach, 'play_challenge', { p_student: sa, p_color: 'w', p_base: 30, p_inc: 0 })).toEqual({ ok: false, error: 'bad_time' });
    expect(await rpc(U.coach, 'play_challenge', { p_student: sa, p_color: 'w', p_base: 0, p_inc: 5 })).toEqual({ ok: false, error: 'bad_time' });
    expect(await rpc(U.coach, 'play_challenge', { p_student: sa, p_color: 'w', p_base: 999999, p_inc: 0 })).toEqual({ ok: false, error: 'bad_time' });
  });
  it('a new invitation replaces the pending one; the student sees it with the coach name only', async () => {
    const first = await rpc(U.coach, 'play_challenge', { p_student: sa, p_color: 'w', p_base: 600, p_inc: 5 });
    const r = await rpc(U.coach, 'play_challenge', { p_student: sa, p_color: 'b', p_base: 600, p_inc: 5 });
    expect(r).toMatchObject({ ok: true, student_color: 'b' });
    game = r.game_id;
    const mine = await rpc(U.a, 'my_play', {});
    expect(mine.role).toBe('student');
    expect(mine.invites).toHaveLength(1);
    expect(mine.invites[0]).toMatchObject({ id: game, color: 'b', base_s: 600, inc_s: 5, coach_name: 'Тренер Тест' });
    expect(await rpc(U.a, 'play_respond', { p_game: first.game_id, p_accept: true })).toEqual({ ok: false, error: 'expired' });
    // others see nothing
    expect((await rpc(U.b, 'my_play', {})).invites).toEqual([]);
    expect(await rpc(U.b, 'play_respond', { p_game: game, p_accept: true })).toEqual({ ok: false, error: 'not_found' });
    expect(await rpc(U.b, 'play_get', { p_game: game })).toBe(null);
    expect(await rpc(U.coach2, 'play_get', { p_game: game })).toBe(null);
    expect(await rpc(U.stranger, 'my_play', {})).toBe(null);
  });
  it('the Realtime topic is closed before the game starts', async () => {
    expect(await canRead(U.a, 'play:' + game, 'broadcast')).toBe(false);
  });
  it('accepted: the game is live, white (the coach) moves first, the clock is the server\'s', async () => {
    expect(await rpc(U.a, 'play_respond', { p_game: game, p_accept: true })).toMatchObject({ ok: true, status: 'live' });
    const g = await rpc(U.a, 'play_get', { p_game: game });
    expect(g).toMatchObject({ status: 'live', live: true, my_side: 'b', white_name: 'Тренер Тест', black_name: 'Тимур', white_ms: 600000, black_ms: 600000, moves: [] });
    expect(Math.abs(g.now_ms - g.last_move_ms)).toBeLessThan(5000);
    expect((await rpc(U.coach, 'play_get', { p_game: game })).my_side).toBe('w');
    // wrong side, wrong ply, bad data
    expect(await mv(U.a, game, 0, FOOL[0])).toEqual({ ok: false, error: 'not_your_turn' });
    expect(await mv(U.coach, game, 1, FOOL[0])).toMatchObject({ ok: false, error: 'bad_ply', ply: 0 });
    expect(await mv(U.coach, game, 0, ['f2f9', 'f3', FOOL[0][2]])).toEqual({ ok: false, error: 'bad_move' });
    // the position, notation and end sent by an app are not used (attacks.test.js): only the move counts
    expect(await mv(U.coach, game, 0, ['f2f5', 'f3', FOOL[0][2]], 'mate')).toEqual({ ok: false, error: 'bad_move' });
    // 7 seconds pass on the server before white moves; increment 5 s
    await age(game, 7000);
    const r = await mv(U.coach, game, 0, FOOL[0]);
    expect(r.ok).toBe(true);
    expect(r.white_ms).toBeGreaterThan(600000 - 7000 + 5000 - 1500);
    expect(r.white_ms).toBeLessThanOrEqual(600000 - 7000 + 5000);
    expect(r.black_ms).toBe(600000);
  });
  it('the Realtime topic: both players read and send; the coach of the game is a player here; strangers cannot join', async () => {
    const t = 'play:' + game;
    expect(await canRead(U.a, t, 'broadcast')).toBe(true);
    expect(await canWrite(U.a, t, 'broadcast')).toBe(true);
    expect(await canWrite(U.coach, t, 'presence')).toBe(true);
    for (const u of [U.b, U.other, U.coach2, U.stranger]) {
      expect(await canRead(u, t, 'broadcast')).toBe(false);
      expect(await canWrite(u, t, 'broadcast')).toBe(false);
      expect(await canRead(u, t, 'presence')).toBe(false);
    }
    expect(await canWrite(U.a, 'play:not-a-uuid', 'broadcast')).toBe(false);
    expect(await canWrite(U.a, t, 'postgres_changes')).toBe(false);
  });
  it('mate ends the game; it goes to the student\'s games as «coach»', async () => {
    expect((await mv(U.a, game, 1, FOOL[1])).ok).toBe(true);
    expect((await mv(U.coach, game, 2, FOOL[2])).ok).toBe(true);
    expect((await mv(U.a, game, 3, FOOL[3], 'mate')).ok).toBe(true);
    const g = await rpc(U.coach, 'play_get', { p_game: game });
    expect(g).toMatchObject({ status: 'over', live: false, result: '0-1', reason: 'mate', sans: ['f3', 'e5', 'g4', 'Qh4#'] });
    expect(await mv(U.coach, game, 4, FOOL[0])).toEqual({ ok: false, error: 'over' });
    const sg = (await as(U.a, 'select id, movetext, opponent, event, result, color, source from public.student_games')).rows;
    expect(sg).toEqual([{ id: game, movetext: '1. f3 e5 2. g4 Qh4#', opponent: 'Тренер Тест', event: 'Партия с тренером', result: '0-1', color: 'b', source: 'coach' }]);
    // the student cannot rewrite a game recorded by the server (only delete it)
    expect(await rpc(U.a, 'push_student_games', { p_rows: JSON.stringify([{ id: game, start_fen: START, movetext: '1. e4', result: '1-0', color: 'b', updated_at: Date.now() }]) })).toMatchObject({ saved: 0, skipped: 1 });
    expect((await as(U.coach, 'select movetext from public.student_games where id = $1', [game])).rows[0].movetext).toBe('1. f3 e5 2. g4 Qh4#');
  });
  it('declining and cancelling', async () => {
    const r = await rpc(U.coach, 'play_challenge', { p_student: sb, p_color: 'r', p_base: 0, p_inc: 0 });
    expect(['w', 'b']).toContain(r.student_color);
    expect(await rpc(U.b, 'play_respond', { p_game: r.game_id, p_accept: false })).toMatchObject({ ok: true, status: 'declined' });
    const inv = (await rpc(U.coach, 'my_play', {})).invites.find((x) => x.id === r.game_id);
    expect(inv).toMatchObject({ status: 'declined', nick: 'Аружан' });
    const r2 = await rpc(U.coach, 'play_challenge', { p_student: sb, p_color: 'w', p_base: 0, p_inc: 0 });
    expect(await rpc(U.coach2, 'play_cancel', { p_game: r2.game_id })).toEqual({ ok: false, error: 'not_found' });
    expect(await rpc(U.coach, 'play_cancel', { p_game: r2.game_id })).toEqual({ ok: true });
    expect(await rpc(U.b, 'play_respond', { p_game: r2.game_id, p_accept: true })).toEqual({ ok: false, error: 'expired' });
  });
  it('an invitation older than 30 minutes cannot be accepted', async () => {
    const r = await rpc(U.coach, 'play_challenge', { p_student: sc, p_color: 'w', p_base: 300, p_inc: 3 });
    await db.query("update public.play_games set created_at = now() - interval '31 minutes' where id = $1", [r.game_id]);
    expect(await rpc(U.c, 'play_respond', { p_game: r.game_id, p_accept: true })).toEqual({ ok: false, error: 'expired' });
  });
});

describe('play: the hall', () => {
  let hall, g1, g2;
  it('pairs are checked: own students, each once, 1..15 pairs', async () => {
    const start = (pairs, bye, mode) => rpc(U.coach, 'play_start_hall', { p_title: 'Среда', p_base: 300, p_inc: 3, p_pairs: JSON.stringify(pairs), p_bye: bye || null, p_bye_mode: mode || null });
    expect(await rpc(U.a, 'play_start_hall', { p_title: 'x', p_base: 300, p_inc: 3, p_pairs: JSON.stringify([{ w: sa, b: sb }]) })).toEqual({ ok: false, error: 'not_a_coach' });
    expect(await start([])).toEqual({ ok: false, error: 'bad_pairs' });
    expect(await start([{ w: sa, b: 'x' }])).toEqual({ ok: false, error: 'bad_pairs' });
    expect(await start([{ w: sa, b: sa }])).toEqual({ ok: false, error: 'twice' });
    expect(await start([{ w: sa, b: sb }, { w: sc, b: sa }])).toEqual({ ok: false, error: 'twice' });
    expect(await start([{ w: sa, b: sb }], sa)).toEqual({ ok: false, error: 'twice' });
    expect(await start([{ w: sa, b: sOther }])).toEqual({ ok: false, error: 'not_found' });
    expect(await rpc(U.coach, 'play_start_hall', { p_title: 'x', p_base: 1, p_inc: 0, p_pairs: JSON.stringify([{ w: sa, b: sb }]) })).toEqual({ ok: false, error: 'bad_time' });
    const r = await start([{ w: sa, b: sb }, { w: sc, b: sd }], se, 'engine');
    expect(r.ok).toBe(true);
    hall = r.hall_id; g1 = r.games[0].id; g2 = r.games[1].id;
  });
  it('students see only their own game and the opponent\'s nick; the resting student sees the hall', async () => {
    const a = await rpc(U.a, 'my_play', {});
    expect(a.games).toHaveLength(1);
    expect(a.games[0]).toMatchObject({ id: g1, kind: 'room', color: 'w', opponent: 'Аружан', hall_id: hall });
    expect((await rpc(U.d, 'my_play', {})).games[0]).toMatchObject({ id: g2, color: 'b', opponent: 'Ерлан' });
    expect((await rpc(U.e, 'my_play', {})).bye).toMatchObject({ hall_id: hall, mode: 'engine', title: 'Среда' });
    expect((await rpc(U.e, 'my_play', {})).games).toEqual([]);
    // a student of another pair cannot read this game, nor join its channel
    expect(await rpc(U.c, 'play_get', { p_game: g1 })).toBe(null);
    expect(await canRead(U.c, 'play:' + g1, 'broadcast')).toBe(false);
    expect(await canRead(U.e, 'play:' + g1, 'presence')).toBe(false);
    expect(await mv(U.c, g1, 0, FOOL[0])).toEqual({ ok: false, error: 'not_found' });
  });
  it('the coach watches: reads every game of the hall and its channel, cannot move or send', async () => {
    const c = await rpc(U.coach, 'my_play', {});
    const h = c.halls.find((x) => x.id === hall);
    expect(h).toMatchObject({ title: 'Среда', base_s: 300, inc_s: 3, bye: { name: 'Данияр', mode: 'engine' } });
    expect(h.games.map((g) => [g.white_name, g.black_name, g.status])).toEqual([['Тимур', 'Аружан', 'live'], ['Ерлан', 'Алия', 'live']]);
    expect((await rpc(U.coach, 'play_get', { p_game: g1 })).my_side).toBe(null);
    expect(await mv(U.coach, g1, 0, FOOL[0])).toEqual({ ok: false, error: 'not_found' });
    expect(await rpc(U.coach, 'play_resign', { p_game: g1 })).toEqual({ ok: false, error: 'not_found' });
    expect(await canRead(U.coach, 'play:' + g1, 'broadcast')).toBe(true);
    expect(await canRead(U.coach, 'play:' + g1, 'presence')).toBe(true);
    expect(await canWrite(U.coach, 'play:' + g1, 'broadcast')).toBe(false);
    expect(await canWrite(U.coach, 'play:' + g1, 'presence')).toBe(false);
    expect(await canRead(U.coach2, 'play:' + g1, 'broadcast')).toBe(false);
    expect(await rpc(U.coach2, 'my_play', {})).toMatchObject({ halls: [] });
  });
  it('draw offers: answer, decline by a move, at most 3, then agreement', async () => {
    expect((await mv(U.a, g1, 0, FOOL[0])).ok).toBe(true);
    expect(await rpc(U.a, 'play_draw', { p_game: g1, p_action: 'accept' })).toEqual({ ok: false, error: 'no_offer' });
    expect(await rpc(U.b, 'play_draw', { p_game: g1, p_action: 'offer' })).toEqual({ ok: true });
    expect((await rpc(U.a, 'play_get', { p_game: g1 })).draw_offer).toBe('b');
    expect(await rpc(U.a, 'play_draw', { p_game: g1, p_action: 'offer' })).toEqual({ ok: false, error: 'answer_first' });
    expect(await rpc(U.a, 'play_draw', { p_game: g1, p_action: 'decline' })).toEqual({ ok: true });
    expect((await rpc(U.a, 'play_get', { p_game: g1 })).draw_offer).toBe(null);
    expect(await rpc(U.b, 'play_draw', { p_game: g1, p_action: 'offer' })).toEqual({ ok: true });
    expect((await mv(U.b, g1, 1, FOOL[1])).ok).toBe(true); // the offer stays after the offering side's move
    expect((await rpc(U.a, 'play_get', { p_game: g1 })).draw_offer).toBe('b');
    expect((await mv(U.a, g1, 2, FOOL[2])).ok).toBe(true); // a move of the other side declines it
    expect((await rpc(U.a, 'play_get', { p_game: g1 })).draw_offer).toBe(null);
    expect(await rpc(U.b, 'play_draw', { p_game: g1, p_action: 'offer' })).toEqual({ ok: true });
    expect(await rpc(U.a, 'play_draw', { p_game: g1, p_action: 'decline' })).toEqual({ ok: true });
    expect(await rpc(U.b, 'play_draw', { p_game: g1, p_action: 'offer' })).toEqual({ ok: false, error: 'too_many' });
    expect(await rpc(U.a, 'play_draw', { p_game: g1, p_action: 'offer' })).toEqual({ ok: true });
    expect(await rpc(U.b, 'play_draw', { p_game: g1, p_action: 'accept' })).toEqual({ ok: true });
    const g = await rpc(U.b, 'play_get', { p_game: g1 });
    expect(g).toMatchObject({ status: 'over', result: '1/2-1/2', reason: 'agreed' });
  });
  it('flag: the server decides by its own clock; a move after the flag is refused', async () => {
    expect((await mv(U.c, g2, 0, FOOL[0])).ok).toBe(true);
    // black has 300 s; claiming early changes nothing
    expect(await rpc(U.c, 'play_flag', { p_game: g2 })).toEqual({ ok: true, ended: false });
    await age(g2, 301000);
    expect(await mv(U.d, g2, 1, FOOL[1])).toEqual({ ok: false, error: 'flag' });
    const g = await rpc(U.coach, 'play_get', { p_game: g2 });
    expect(g).toMatchObject({ status: 'over', result: '1-0', reason: 'flag', black_ms: 0 });
    expect(g.white_ms).toBeGreaterThan(290000); // white's clock stood while black thought
    expect(await rpc(U.c, 'play_flag', { p_game: g2 })).toEqual({ ok: true, ended: false });
  });
  it('both students of each pair got the game in student_games («room»); the coach sees them', async () => {
    const mine = (await as(U.a, 'select id, opponent, event, result, color, source from public.student_games')).rows.find((r) => r.id === g1);
    expect(mine).toMatchObject({ opponent: 'Аружан', event: 'Игровой зал · Среда', result: '1/2-1/2', color: 'w', source: 'room' });
    const theirs = (await as(U.b, 'select opponent, result, color, source, movetext from public.student_games')).rows;
    expect(theirs).toEqual([{ opponent: 'Тимур', result: '1/2-1/2', color: 'b', source: 'room', movetext: '1. f3 e5 2. g4' }]);
    expect((await as(U.d, 'select result, color from public.student_games')).rows).toEqual([{ result: '1-0', color: 'b' }]);
    const coachSees = (await as(U.coach, "select student_id from public.student_games where source = 'room'")).rows.map((r) => r.student_id).sort();
    expect(coachSees).toEqual([sa, sb, sc, sd].sort());
    expect((await as(U.coach2, 'select * from public.student_games')).rows).toEqual([]);
    expect((await as(U.e, 'select * from public.student_games')).rows).toEqual([]);
  });
  it('flag against a bare king is a draw', async () => {
    const r = await rpc(U.coach, 'play_start_hall', { p_title: '', p_base: 60, p_inc: 0, p_pairs: JSON.stringify([{ w: sa, b: sb }]) });
    const g = r.games[0].id;
    // white is left with a bare king
    await db.query("update public.play_games set fen = '4k3/8/8/8/8/8/8/q3K3 w - - 0 1' where id = $1", [g]);
    expect((await mv(U.a, g, 0, ['e1e2'])).ok).toBe(true);
    await age(g, 61000);
    expect(await rpc(U.a, 'play_flag', { p_game: g })).toEqual({ ok: true, ended: true });
    expect(await rpc(U.b, 'play_get', { p_game: g })).toMatchObject({ result: '1/2-1/2', reason: 'flag_draw' });
  });
  it('resign; a game without a clock never flags; a game older than 12 hours is closed', async () => {
    const r = await rpc(U.coach, 'play_start_hall', { p_title: '', p_base: 0, p_inc: 0, p_pairs: JSON.stringify([{ w: sc, b: sd }]) });
    const g = r.games[0].id;
    await age(g, 99 * 3600e3);
    expect(await rpc(U.c, 'play_flag', { p_game: g })).toEqual({ ok: true, ended: false });
    expect((await mv(U.c, g, 0, FOOL[0])).ok).toBe(true);
    expect(await rpc(U.d, 'play_resign', { p_game: g })).toEqual({ ok: true });
    expect(await rpc(U.c, 'play_get', { p_game: g })).toMatchObject({ result: '1-0', reason: 'resign' });
    expect(await rpc(U.d, 'play_resign', { p_game: g })).toEqual({ ok: false, error: 'over' });
    const old = (await rpc(U.coach, 'play_start_hall', { p_title: '', p_base: 0, p_inc: 0, p_pairs: JSON.stringify([{ w: sc, b: sd }]) })).games[0].id;
    await db.query("update public.play_games set started_at = now() - interval '13 hours' where id = $1", [old]);
    expect(await mv(U.c, old, 0, FOOL[0])).toEqual({ ok: false, error: 'over' });
    expect(await canRead(U.c, 'play:' + old, 'broadcast')).toBe(false);
    expect((await rpc(U.c, 'my_play', {})).games.map((x) => x.id)).not.toContain(old);
  });
  it('deleting a student deletes the games', async () => {
    const n = async () => (await db.query('select count(*)::int as n from public.play_games where white_sid = $1 or black_sid = $1', [se])).rows[0].n;
    await rpc(U.coach, 'play_challenge', { p_student: se, p_color: 'w', p_base: 0, p_inc: 0 });
    expect(await n()).toBe(1);
    await as(U.coach, 'delete from public.students where id = $1', [se]);
    expect(await n()).toBe(0);
  });
});

describe('student_games: source and engine level from the student', () => {
  it('engine games carry the level; anything else becomes «otb»', async () => {
    const G = (n) => '30000000-0000-4000-8000-' + String(n).padStart(12, '0');
    const row = (n, over) => Object.assign({ id: G(n), start_fen: START, movetext: '1. e4', result: '1-0', color: 'w', updated_at: Date.now() - 1000 }, over);
    expect(await rpc(U.c, 'push_student_games', { p_rows: JSON.stringify([
      row(1, { source: 'engine', engine_level: 3 }), row(2, { source: 'room' }), row(3, { source: 'engine', engine_level: 99 }), row(4, {})
    ]) })).toMatchObject({ saved: 4 });
    const got = (await as(U.c, 'select id, source, engine_level from public.student_games where id::text like $1 order by id', ['30000000%'])).rows;
    expect(got).toEqual([
      { id: G(1), source: 'engine', engine_level: 3 }, { id: G(2), source: 'otb', engine_level: null },
      { id: G(3), source: 'engine', engine_level: null }, { id: G(4), source: 'otb', engine_level: null }
    ]);
  });
});
