// «Консультационная игра» (migration 20270102000001) on PGlite with all earlier migrations: who reads and
// moves what, the trial boards are secret, the division at 5 minutes, the student without a pair.
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import fs from 'node:fs';
import { createPlayDb } from '../../e2e/play-db.js';

const uid = (n) => '00000000-0000-4000-8000-0000000000' + n;
const coach = { sub: uid('e1'), email: 'coach@example.com' }, coach2 = { sub: uid('e2'), email: 'coach2@example.com' };
const st = {}, sid = {};
let P;
const rpc = (u, fn, a) => P.rpc(u, fn, a);
const mv = (u, game, ply, uci) => rpc(u, 'play_move', { p_game: game, p_ply: ply, p_uci: uci, p_san: 'x', p_fen: 'x', p_end: null });
const teams = (w, b, o) => ({ p_title: 'Среда', p_base: 1800, p_white: w.map((k) => sid[k]), p_black: b.map((k) => sid[k]), p_white_cap: sid[w[0]], p_black_cap: sid[b[0]], p_solo_mode: null, p_solo_level: null, ...o });
const start = async (w, b, o) => { const r = await rpc(coach, 'consult_start', teams(w, b, o)); expect(r).toMatchObject({ ok: true }); return r; };
const split = (u, r) => rpc(u, 'consult_split', { p_consult: r.id });
const get = (u, r) => rpc(u, 'consult_get', { p_consult: r.id });

beforeAll(async () => {
  P = await createPlayDb();
  await P.db.exec(fs.readFileSync(new URL('../../supabase/migrations/20270102000001_consult.sql', import.meta.url), 'utf8')); // again: idempotent
  await P.addCoach(coach, 'Тренер'); await P.addCoach(coach2, 'Другой');
  let i = 51;
  for (const k of ['a', 'b', 'c', 'd', 'e', 'f', 'g', 'h', 'z']) { st[k] = { sub: uid(i++), is_anonymous: true }; sid[k] = await P.addStudent(k === 'z' ? coach2 : coach, st[k], 'Ник-' + k); }
}, 60000);
afterAll(() => P.close());

describe('start', () => {
  it('checks the coach, the teams, the captains, the time, the student without a pair', async () => {
    const bad = async (u, a) => (await rpc(u, 'consult_start', a)).error;
    expect(await bad(st.a, teams(['a', 'b'], ['c', 'd']))).toBe('not_a_coach');
    expect(await bad(coach, teams(['a', 'b'], ['c', 'z']))).toBe('not_found');
    expect(await bad(coach, teams(['a', 'b'], ['c', 'a']))).toBe('twice');
    expect(await bad(coach, teams(['a', 'b', 'e'], ['c']))).toBe('bad_teams');
    expect(await bad(coach, teams(['a'], ['c']))).toBe('bad_teams');
    expect(await bad(coach, teams(['a', 'b'], ['c', 'd'], { p_white: ['x', 'y'] }))).toBe('bad_teams');
    expect(await bad(coach, teams(['a', 'b'], ['c', 'd'], { p_white: null }))).toBe('bad_teams');
    expect(await bad(coach, teams(['a', 'b'], ['c', 'd'], { p_white_cap: sid.c }))).toBe('bad_captain');
    expect(await bad(coach, teams(['a', 'b'], ['c', 'd'], { p_black_cap: null }))).toBe('bad_captain');
    expect(await bad(coach, teams(['a', 'b'], ['c', 'd'], { p_base: 300 }))).toBe('bad_time');
    expect(await bad(coach, teams(['a', 'b'], ['c']))).toBe('bad_solo');
    expect(await bad(coach, teams(['a', 'b'], ['c'], { p_solo_mode: 'engine', p_solo_level: 9 }))).toBe('bad_solo');
    await expect(rpc(null, 'my_consults', {})).rejects.toThrow(/permission denied/);
    for (const t of ['play_consults', 'play_consult_members']) await expect(P.as(coach, 'select * from public.' + t)).rejects.toThrow(/permission denied/);
    expect((await P.sql('select count(*)::int as n from public.play_consults')).rows[0].n).toBe(0);
  });
});

describe('the common game', () => {
  let r;
  beforeAll(async () => { r = await start(['a', 'b'], ['c', 'd']); });
  it('the whole team reads it, only the captain moves; strangers see nothing', async () => {
    expect(await rpc(st.b, 'play_get', { p_game: r.game_id })).toMatchObject({ my_side: null, white_name: 'Ник-a и команда', tb_ok: false, live: true });
    expect((await rpc(st.a, 'play_get', { p_game: r.game_id })).my_side).toBe('w');
    for (const u of [st.e, st.z, coach2]) { expect(await rpc(u, 'play_get', { p_game: r.game_id })).toBe(null); expect(await get(u, r)).toBe(null); }
    expect(await mv(st.b, r.game_id, 0, 'e2e4')).toMatchObject({ ok: false, error: 'not_found' });
    expect(await rpc(st.b, 'play_resign', { p_game: r.game_id })).toMatchObject({ ok: false });
    expect(await mv(st.a, r.game_id, 0, 'e2e4')).toMatchObject({ ok: true });
    expect((await rpc(st.d, 'my_consults', {})).map((x) => x.id)).toEqual([r.id]);
    expect(await rpc(st.e, 'my_consults', {})).toEqual([]);
  });
  it('the trial board: any member writes it, the other team cannot read it, the coach reads both', async () => {
    const t = (u, ply, line) => rpc(u, 'consult_trial', { p_consult: r.id, p_ply: ply, p_line: line });
    expect(await t(st.b, 1, ['e7e5', 'g1f3'])).toMatchObject({ ok: true, rev: 1 });
    expect(await t(st.d, 1, ['c7c5'])).toMatchObject({ ok: true, rev: 1 });
    expect(await t(st.b, 0, ['e2e4'])).toMatchObject({ error: 'bad_ply', ply: 1 });
    expect(await t(st.b, 1, ['<b>'])).toMatchObject({ error: 'bad_line' });
    expect(await t(st.b, 1, '{}')).toMatchObject({ error: 'bad_line' });
    expect(await t(st.e, 1, [])).toMatchObject({ error: 'not_found' });
    expect(await t(coach, 1, [])).toMatchObject({ error: 'not_found' });
    const A = await get(st.a, r), D = await get(st.d, r), C = await get(coach, r);
    expect(A.w_trial).toEqual({ ply: 1, line: ['e7e5', 'g1f3'], rev: 1 }); expect(A.b_trial).toBe(null);
    expect(D.b_trial.line).toEqual(['c7c5']); expect(D.w_trial).toBe(null);
    expect([C.w_trial.line.length, C.b_trial.line.length]).toEqual([2, 1]);
    expect(A.members.every((m) => m.id === null)).toBe(true); // students get nicks, not ids
    expect(JSON.stringify(A)).not.toContain('c7c5');
  });
  it('Realtime: the team of the topic only; the coach listens', async () => {
    const g = 'play:' + r.game_id;
    expect([await P.canRead(st.b, g), await P.canWrite(st.b, g), await P.canWrite(st.a, g), await P.canRead(st.e, g)]).toEqual([true, false, true, false]);
    expect([await P.canRead(st.b, g + ':w'), await P.canWrite(st.b, g + ':w'), await P.canRead(st.b, g + ':b'), await P.canWrite(st.b, g + ':b')]).toEqual([true, true, false, false]);
    expect([await P.canRead(coach, g + ':b'), await P.canWrite(coach, g + ':b'), await P.canRead(coach2, g + ':b'), await P.canRead(st.e, g + ':w')]).toEqual([true, false, false, false]);
    expect(await P.canRead(st.a, g + ':x')).toBe(false);
  });
  it('another captain: only the coach, only from the same team', async () => {
    const cap = (u, s) => rpc(u, 'consult_captain', { p_consult: r.id, p_student: s });
    expect(await cap(st.b, sid.b)).toMatchObject({ ok: false });
    expect(await cap(coach2, sid.d)).toMatchObject({ ok: false });
    expect(await cap(coach, sid.e)).toMatchObject({ ok: false });
    expect(await cap(coach, sid.d)).toMatchObject({ ok: true });
    expect(await mv(st.c, r.game_id, 1, 'e7e5')).toMatchObject({ ok: false });
    expect(await mv(st.d, r.game_id, 1, 'e7e5')).toMatchObject({ ok: true });
  });
  it('a mate before the division: every member gets the game once', async () => {
    const m = await start(['a', 'b'], ['c', 'd'], { p_title: '' });
    for (const [i, x] of ['f2f3', 'e7e5', 'g2g4', 'd8h4'].entries()) expect(await mv(i % 2 ? st.c : st.a, m.game_id, i, x)).toMatchObject({ ok: true });
    expect(await get(st.b, m)).toMatchObject({ phase: 'over', result: '0-1' });
    const rows = (await P.sql("select student_id, event, result, color, opponent from public.student_games where event = 'Консультационная игра'")).rows;
    expect(rows.length).toBe(4);
    expect(rows.find((x) => x.student_id === sid.b)).toMatchObject({ color: 'w', result: '0-1', opponent: 'Ник-c и команда' });
    expect(await split(st.a, m)).toMatchObject({ ok: false, error: 'over' });
  });
  it('the coach stops a game: no result, nothing stored', async () => {
    const m = await start(['a', 'b'], ['c', 'd']);
    expect(await rpc(st.a, 'consult_close', { p_consult: m.id })).toEqual({ ok: false });
    expect(await rpc(coach2, 'consult_close', { p_consult: m.id })).toEqual({ ok: false });
    expect(await rpc(coach, 'consult_close', { p_consult: m.id })).toEqual({ ok: true });
    expect(await get(st.a, m)).toMatchObject({ phase: 'over', result: '*' });
  });
});

describe('the division', () => {
  it('not early; at 5 minutes: the same position, side to move, history and clocks on every board; once', async () => {
    const r = await start(['a', 'b', 'e', 'g'], ['c', 'd', 'f', 'h']);
    await mv(st.a, r.game_id, 0, 'e2e4');
    await P.age(r.game_id, 17 * 60000 + 500); // black thought for 17 minutes: 13 left
    await mv(st.c, r.game_id, 1, 'e7e5');
    expect(await split(st.h, r)).toMatchObject({ ok: false, error: 'early' });
    expect(await split(st.z, r)).toMatchObject({ ok: false, error: 'not_found' });
    await P.age(r.game_id, 26 * 60000); // white: less than 5 minutes; the request is late
    expect(await rpc(st.b, 'play_flag', { p_game: r.game_id })).not.toMatchObject({ ended: true });
    expect((await Promise.all([split(st.h, r), split(st.a, r), split(coach, r)])).every((x) => x.ok)).toBe(true);
    const g = (await P.sql('select * from public.play_games where hall_id is not null order by board')).rows;
    expect(g.map((x) => [x.white_sid, x.black_sid])).toEqual([['a', 'c'], ['b', 'd'], ['e', 'f'], ['g', 'h']].map((p) => p.map((k) => sid[k])));
    for (const x of g) {
      expect(x).toMatchObject({ moves: ['e2e4', 'e7e5'], status: 'live', start_fen: 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1' });
      expect(Number(x.white_ms)).toBe(300000);
      expect(Math.abs(Number(x.black_ms) - 779500)).toBeLessThan(3000);
    }
    const v = await get(st.g, r);
    expect(v).toMatchObject({ phase: 'boards', hall_id: null });
    expect(v.boards.filter((x) => x.me).map((x) => x.id)).toEqual([g[3].id]);
    expect(JSON.stringify(v.boards)).not.toContain('fen');
    expect(await mv(st.a, r.game_id, 2, 'g1f3')).toMatchObject({ ok: false, error: 'over' });
    expect(await mv(st.g, g[3].id, 2, 'g1f3')).toMatchObject({ ok: true });
    await P.age(g[0].id, 301000); // now the time ends the game
    expect(await rpc(st.a, 'play_flag', { p_game: g[0].id })).toMatchObject({ ended: true });
    expect((await get(st.b, r)).boards[0].result).toBe('0-1');
    expect((await rpc(coach, 'my_play', {})).halls[0]).toMatchObject({ title: 'Среда · консультационная' });
  });
  it('the game cannot be lost on time before the division even when everybody was away', async () => {
    const r = await start(['a', 'b'], ['c', 'd']);
    await P.age(r.game_id, 40 * 60000);
    expect(await mv(st.a, r.game_id, 0, 'e2e4')).toMatchObject({ ok: false });
    await rpc(st.a, 'play_flag', { p_game: r.game_id });
    expect(await get(st.a, r)).toMatchObject({ phase: 'team' });
    expect(await split(st.a, r)).toMatchObject({ ok: true });
  });
  it('an odd student: a board against the coach', async () => {
    const r = await start(['a', 'b'], ['c'], { p_solo_mode: 'coach' });
    await P.age(r.game_id, 26 * 60000); await split(st.a, r);
    const v = await get(st.b, r);
    expect(v.boards).toHaveLength(2);
    expect(v.boards[1]).toMatchObject({ white_name: 'Ник-b', black_name: 'Тренер', me: true });
    expect((await get(coach, r)).boards.map((x) => x.me)).toEqual([false, true]); // the coach's own board
    expect(await mv(st.b, v.boards[1].id, 0, 'e2e4')).toMatchObject({ ok: true });
    expect(await mv(coach, v.boards[1].id, 1, 'e7e5')).toMatchObject({ ok: true });
  });
  it('an odd student: a board against the engine; moves are checked, mate is decided by the server', async () => {
    const r = await start(['a'], ['c', 'd'], { p_solo_mode: 'engine', p_solo_level: 3 });
    await mv(st.a, r.game_id, 0, 'f2f3');
    await P.age(r.game_id, 26 * 60000); await split(st.a, r);
    const e = (u, moves, res, why) => rpc(u, 'consult_engine', { p_consult: r.id, p_moves: moves, p_white_ms: 1e9, p_black_ms: 200000, p_result: res || '*', p_reason: why || null });
    expect((await get(st.d, r)).engine).toMatchObject({ me: true, level: 3, side: 'b', moves: ['f2f3'], live: true });
    expect((await get(st.a, r)).engine.moves).toBe(undefined);
    expect(await e(st.c, ['f2f3', 'e7e5'])).toMatchObject({ error: 'not_found' });
    expect(await e(st.d, ['e2e4', 'e7e5'])).toMatchObject({ error: 'bad_line' });
    expect(await e(st.d, ['f2f3', 'e7e4'])).toMatchObject({ error: 'bad_move' });
    expect(await e(st.d, ['f2f3', 'e7e5'], '0-1', 'mate')).toMatchObject({ ok: true, result: '*' }); // no mate on the board
    expect(await e(st.d, ['f2f3'])).toMatchObject({ ok: true }); // a late message
    expect(await e(st.d, ['f2f3', 'e7e5', 'g2g4', 'd8h4'])).toMatchObject({ ok: true, result: '0-1' });
    expect(await e(st.d, ['f2f3', 'e7e5', 'g2g4', 'd8h4'], '1-0', 'resign')).toMatchObject({ ok: true, result: '0-1' });
    const v = (await get(coach, r)).engine;
    expect(v).toMatchObject({ result: '0-1', reason: 'mate', live: false }); expect(v.moves).toHaveLength(4); expect(v.black_ms).toBe(200000); expect(v.white_ms).toBeLessThanOrEqual(1800000);
  });
});
