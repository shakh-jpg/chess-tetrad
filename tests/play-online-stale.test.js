// Internal audit 2026-11-26 (A3, online game: a late answer of the server took the move back): this test failed before the fix.
import { describe, it, expect } from 'vitest';
import { createOnlineGame } from '../src/play/online-game.js';

const flush = () => new Promise((r) => setTimeout(r, 0));

describe('online game: a late answer of the server', () => {
  const ID = '11111111-2222-4333-8444-555555555555';
  function row(moves, sans) {
    return { id: ID, kind: 'coach', status: 'live', live: true, result: '*', base_s: 0, inc_s: 0, moves, sans,
      white_ms: null, black_ms: null, last_move_ms: null, my_side: 'w', white_name: 'Я', black_name: 'Тренер', now_ms: 0 };
  }
  it('a read of the game that started before my move was accepted does not take the move back', async () => {
    let server = row([], []);
    const gets = [];
    const backend = {
      rpc: (fn) => {
        if (fn === 'play_get') { const snap = JSON.parse(JSON.stringify(server)); return new Promise((res) => gets.push(() => res(snap))); }
        if (fn === 'play_move') { server = row(['e2e4'], ['e4']); return Promise.resolve({ ok: true, at_ms: 1 }); }
        return Promise.resolve({ ok: true });
      },
      channel: () => ({ open: async () => {}, send: () => {}, close: () => {} })
    };
    const g = createOnlineGame({ backend, id: ID, deviceNow: () => 0 });
    const started = g.start();
    gets.shift()(); await started;
    expect(g.view().sans).toEqual([]);
    // a 'sync' from the opponent: the app reads the game; the answer is slow
    g.refresh();
    // meanwhile the player moves and the server accepts the move
    expect(await g.move('e2e4')).toBe(true);
    expect(g.view().sans).toEqual(['e4']);
    // the old answer (without the move) arrives now
    gets.shift()(); await flush(); await flush();
    expect(g.view().sans).toEqual(['e4']);
    // the next read sees the move as well
    if (gets.length) { gets.shift()(); await flush(); await flush(); }
    expect(g.view().sans).toEqual(['e4']);
  });
});
