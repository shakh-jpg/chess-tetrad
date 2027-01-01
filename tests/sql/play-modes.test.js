// The modes of the playing hall (migration 20270101000001) on PGlite with all earlier migrations.
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import fs from 'node:fs';
import { createPlayDb } from '../../e2e/play-db.js';

const coach = { sub: '00000000-0000-4000-8000-0000000000e1', email: 'coach@example.com' };
const coach2 = { sub: '00000000-0000-4000-8000-0000000000e2', email: 'coach2@example.com' };
const a = { sub: '00000000-0000-4000-8000-000000000051', is_anonymous: true }, b = { sub: '00000000-0000-4000-8000-000000000052', is_anonymous: true };
let P, sa, sb;
const args = (o) => ({ p_title: '', p_base: 600, p_inc: 5, p_pairs: [{ w: sa, b: sb }], p_bye: null, p_bye_mode: null, ...o });

beforeAll(async () => {
  P = await createPlayDb();
  await P.db.exec(fs.readFileSync(new URL('../../supabase/migrations/20270101000001_play_modes.sql', import.meta.url), 'utf8')); // again: idempotent
  await P.addCoach(coach, 'Тренер'); await P.addCoach(coach2, 'Другой');
  sa = await P.addStudent(coach, a, 'Тимур'); sb = await P.addStudent(coach, b, 'Аружан');
}, 60000);
afterAll(() => P.close());

describe('modes of the hall', () => {
  it('both players and the coach read the mode; the game is played as usual; the title tells the mode', async () => {
    const r = await P.rpc(coach, 'play_start_hall_mode', args({ p_title: 'Среда', p_mode: 'blind' }));
    expect(r.ok).toBe(true);
    const id = r.games[0].id;
    for (const u of [a, b, coach]) expect(await P.rpc(u, 'play_get', { p_game: id })).toMatchObject({ mode: 'blind', live: true, tb_ok: true });
    expect(await P.rpc(coach2, 'play_get', { p_game: id })).toBe(null);
    expect(await P.rpc(a, 'play_move', { p_game: id, p_ply: 0, p_uci: 'e2e4', p_san: 'e4', p_fen: 'x', p_end: null })).toMatchObject({ ok: true });
    expect(await P.rpc(a, 'play_resign', { p_game: id })).toMatchObject({ ok: true });
    const ev = await P.as(a, 'select event, movetext from public.student_games');
    expect(ev.rows).toEqual([{ event: 'Игровой зал · Среда · вслепую', movetext: expect.stringContaining('e4') }]);
  });
  it('one colour, without a title and with the longest one', async () => {
    const w = await P.rpc(coach, 'play_start_hall_mode', args({ p_mode: 'white' }));
    expect((await P.rpc(a, 'play_get', { p_game: w.games[0].id })).mode).toBe('white');
    await P.rpc(coach, 'play_start_hall_mode', args({ p_title: 'я'.repeat(80), p_mode: 'black' }));
    const titles = (await P.rpc(coach, 'my_play', {})).halls.map((h) => h.title);
    expect(titles).toEqual(expect.arrayContaining(['все белые', 'я'.repeat(66) + ' · все чёрные']));
  });
  it('the old function still starts an ordinary hall', async () => {
    const r = await P.rpc(coach, 'play_start_hall', args());
    expect((await P.rpc(a, 'play_get', { p_game: r.games[0].id })).mode).toBe('normal');
  });
  it('unknown mode, a student, another coach, a visitor: refused, no hall is made', async () => {
    const n = async () => (await P.sql('select count(*)::int as n from public.play_halls')).rows[0].n, before = await n();
    expect(await P.rpc(coach, 'play_start_hall_mode', args({ p_mode: 'x' }))).toMatchObject({ ok: false, error: 'bad_mode' });
    expect(await P.rpc(coach, 'play_start_hall_mode', args({ p_mode: null }))).toMatchObject({ ok: false, error: 'bad_mode' });
    expect(await P.rpc(a, 'play_start_hall_mode', args({ p_mode: 'blind' }))).toMatchObject({ ok: false, error: 'not_a_coach' });
    expect(await P.rpc(coach2, 'play_start_hall_mode', args({ p_mode: 'blind' }))).toMatchObject({ ok: false, error: 'not_found' });
    await expect(P.rpc(null, 'play_start_hall_mode', args({ p_mode: 'blind' }))).rejects.toThrow(/permission denied/);
    expect(await n()).toBe(before);
  });
});
