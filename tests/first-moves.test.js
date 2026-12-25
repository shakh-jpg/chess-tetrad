// The OCR takes «e» for «c» in the first moves of a game (1. e4 e5 -> 1. c4 c5). Invented games only.
import { describe, it, expect } from 'vitest';
import { readTextGames } from '../src/scan/text-games.js';

const GAME = '1. e4 e5 2. Nf3 Nc6 3. Bb5 a6 4. Ba4 Nf6 5. d3 d6 6. c3 Be7 7. Nbd2 b5 8. Bc2 Bg4 9. h3 Bh5 10. g4 Bg6 11. Nf1';
const read = async (text, o) => (await readTextGames([Object.assign({ page: 0, text }, o)], [], {})).games;
const doubts = (g) => g.doubt.map((d) => d.path.length);

describe('«e» read as «c» in the first moves', () => {
  for (const [name, wrong] of [['both', '1. c4 c5'], ['the white one', '1. c4 e5'], ['the black one', '1. e4 c5']]) {
    it(name + ': the game is read, the changed moves are «?»', async () => {
      const g = await read(GAME.replace('1. e4 e5', wrong));
      expect(g.length).toBe(1);
      expect(g[0].lines[0].text).toContain(GAME);
      const [w, b] = wrong.split(' ').slice(1);
      expect(doubts(g[0]).includes(1)).toBe(w !== 'e4');
      expect(doubts(g[0]).includes(2)).toBe(b !== 'e5');
    });
  }
  it('a clean game is not touched', async () => {
    const g = await read(GAME);
    expect(g[0].lines[0].text).toContain(GAME);
    expect(doubts(g[0])).not.toContain(1);
    expect(doubts(g[0])).not.toContain(2);
  });
  it('a real 1. c4 c5 stays', async () => {
    const t = '1. c4 c5 2. Nf3 Nc6 3. Nc3 Nf6 4. g3 g6 5. Bg2 Bg7 6. d3 d6 7. a3 a6 8. Rb1 Rb8';
    const g = await read(t);
    expect(g[0].lines[0].text).toContain(t);
    expect(doubts(g[0])).not.toContain(1);
  });
  it('«c» read as «e» on move 2 is put right too', async () => {
    const t = '1. d4 Nf6 2. c4 e6 3. Nc3 Bb4 4. Qc2 O-O 5. a3 Bxc3+ 6. Qxc3 b6 7. Bg5 Bb7 8. f3 h6 9. Bh4';
    const g = await read(t.replace('2. c4', '2. e4'));
    expect(g[0].lines[0].text).toContain(t);
    expect(doubts(g[0])).toContain(3);
  });
  it('a short example of an opening is still no game; a text layer is not second-guessed', async () => {
    expect(await read('1. c4 c5 2. Nf3 Nc6 3. Bb5 a6')).toEqual([]);
    expect(await read(GAME.replace('1. e4 e5', '1. c4 c5'), { layer: true })).toEqual([]);
  });
});
