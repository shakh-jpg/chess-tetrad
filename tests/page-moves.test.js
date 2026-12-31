// The moves after the diagrams of a page, read apart from the page's picture (scan/page-moves.js), and a
// diagram read with the wrong side to move, whose king can be taken: a whole page was lost for it.
// Made-up positions and words only.
import { describe, it, expect } from 'vitest';
import { movesOfPage } from '../src/scan/page-moves.js';
import { Chess } from '../src/core/chess.js';

// the bishop on b5 gives check, yet White is said to move; both castling rights are still there
const WRONG = 'rnbqk2r/ppp2ppp/3p4/1B6/8/8/PPP2PPP/RNBQK2R w KQkq - 0 1';

describe('a king that can be taken', () => {
  it('does not break the board: castling needs the king at home', () => {
    const c = new Chess(WRONG);
    expect(c.move('Bxe8')).toBeTruthy();
    const after = c.fen();
    expect(() => c.moves()).not.toThrow();
    expect(c.fen()).toBe(after);
    expect(c.moves().some((m) => /^O-O/.test(m))).toBe(false);
    const d = new Chess(WRONG); d.load_raw(after);
    expect(() => d.moves_raw()).not.toThrow();
  });
  it('castling itself is as before', () => {
    expect(new Chess('r3k2r/8/8/8/8/8/8/R3K2R w KQkq - 0 1').moves().filter((m) => /^O-O/.test(m))).toEqual(['O-O', 'O-O-O']);
    expect(new Chess('r3k2r/8/8/8/8/8/8/R3K2R b KQkq - 0 1').moves().filter((m) => /^O-O/.test(m))).toEqual(['O-O', 'O-O-O']);
  });
  it('the page is read to its end', () => {
    const text = '11. Bxe5 ... Rh7 12. Nc3 11. Bb5+ c6 12. Ba4 d5';
    expect(() => movesOfPage([{ fen: WRONG, valid: true, sideKnown: false, keep: false }], text)).not.toThrow();
  });
});

describe('the moves of a page', () => {
  const A = 'r1bqkbnr/1ppp1ppp/p1n5/1B2p3/4P3/5N2/PPPP1PPP/RNBQK2R w KQkq - 0 4', T = '4. Ba4 Nf6 5. O-O Be7 6. Re1 b5 7. Bb3 d6';
  const one = (o) => Object.assign({ fen: A, valid: true, sideKnown: true, keep: false }, o);
  it('belong to a diagram, whose side to move they tell', () => {
    const [m] = movesOfPage([one({ fen: A.replace(' w ', ' b '), sideKnown: false })], T);
    expect(m.side).toBe('w');
    expect(m.fen).toBe(A);
    expect(m.movesList.map((x) => x.san).slice(0, 4)).toEqual(['Ba4', 'Nf6', 'O-O', 'Be7']);
  });
  it('are not given to a diagram that keeps its own or is no position', () => {
    expect(movesOfPage([one({ keep: true })], T)).toEqual([null]);
    expect(movesOfPage([one({ valid: false })], T)).toEqual([null]);
    expect(movesOfPage([], T)).toEqual([]);
  });
});
