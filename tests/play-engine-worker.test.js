// Internal audit 2026-11-26 (A1, «Играть»: one Stockfish worker per game was never ended): this test failed before the fix.
import { describe, it, expect } from 'vitest';
import { createEngineGame } from '../src/play/engine-game.js';

describe('«Играть» against the engine: the engine worker', () => {
  it('a game that is closed (new game, leaving the screen) ends its engine worker', () => {
    const calls = [];
    const bot = { move: () => new Promise(() => {}), stop: () => calls.push('stop'), terminate: () => calls.push('terminate') };
    const gm = createEngineGame({ bot, color: 'w' });
    gm.start();
    gm.stop();
    // before the fix only stop() was called: every new game left one more Stockfish worker running
    expect(calls).toContain('terminate');
  });
});
