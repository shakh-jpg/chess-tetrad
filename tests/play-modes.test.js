// How the pieces are shown in «Играть» (one colour, blind): pure helpers and the engine game.
import { describe, it, expect } from 'vitest';
import { cleanMode, shownPieces, modeHint, lastMoveText } from '../src/play/modes.js';
import { createEngineGame } from '../src/play/engine-game.js';
import { cleanGame } from '../src/play/protocol.js';
import { scriptedBot } from '../src/play/bot.js';

describe('play modes', () => {
  it('only known modes; everything else is an ordinary game', () => {
    expect(['white', 'black', 'blind', 'normal', 'x', null, undefined, 1].map(cleanMode)).toEqual(['white', 'black', 'blind', 'normal', 'normal', 'normal', 'normal', 'normal']);
  });
  it('one colour keeps the kind of every piece; blind shows nothing; the real position is not changed', () => {
    const real = { e1: 'wK', e8: 'bK', a7: 'bP' };
    expect(shownPieces(real, 'white')).toEqual({ e1: 'wK', e8: 'wK', a7: 'wP' });
    expect(shownPieces(real, 'black')).toEqual({ e1: 'bK', e8: 'bK', a7: 'bP' });
    expect(shownPieces(real, 'blind')).toEqual({});
    expect(shownPieces(real, 'normal')).toBe(real);
    expect(real).toEqual({ e1: 'wK', e8: 'bK', a7: 'bP' });
  });
  it('the last move with its number', () => {
    expect(lastMoveText([])).toBe('');
    expect(lastMoveText(['e4'])).toBe('1. e4');
    expect(lastMoveText(['e4', 'e5'])).toBe('1… e5');
    expect(lastMoveText(['e4', 'e5', 'Nf3'])).toBe('2. Nf3');
    expect(modeHint('normal')).toBe('');
  });
  it('a game against the engine keeps its mode when it is stored and continued; old stored games are ordinary', () => {
    const g = createEngineGame({ bot: scriptedBot([]), mode: 'blind' });
    const copy = JSON.parse(JSON.stringify(g.state));
    expect(createEngineGame({ bot: scriptedBot([]), state: copy }).view().mode).toBe('blind');
    delete copy.mode;
    expect(createEngineGame({ bot: scriptedBot([]), state: copy }).view().mode).toBe('normal');
  });
  it('a game from the cloud: the mode is checked; before the update of the cloud there is none', () => {
    const row = { id: '11111111-2222-4333-8444-555555555555', kind: 'room', status: 'live', live: true, moves: [], sans: [] };
    expect(cleanGame(row).mode).toBe('normal');
    expect(cleanGame({ ...row, mode: 'black' }).mode).toBe('black');
    expect(cleanGame({ ...row, mode: '<b>' }).mode).toBe('normal');
  });
});
