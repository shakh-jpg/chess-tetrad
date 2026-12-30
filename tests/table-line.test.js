// The table of moves in full notation (scan/table-line.js): rows the OCR lost are put back from the
// rows after them, always with «?». Invented games only.
import { describe, it, expect } from 'vitest';
import { Chess } from '../src/core/chess.js';
import { readBookGames, P } from '../src/scan/book-text.js';
import { movey } from '../src/scan/moves.js';
import { needsOf, misfit, wayTo } from '../src/scan/table-line.js';

P.msPerGame = 60000; // the readings here are not cut short by a slow machine

const LET = { k: 'Кр', q: 'Ф', r: 'Л', b: 'С', n: 'К', p: '' };
const long = (m) => /^O/.test(m.san) ? m.san.replace(/O/g, '0') : LET[m.piece] + m.from + (m.captured ? ':' : '—') + m.to;
const LINE = 'e3 e5 b3 d5 Bb2 Bd6 Nf3 Qe7 c4 c6 Nc3 Nf6 cxd5 cxd5 Be2 O-O O-O Nc6 Nb5 Bb8 Rc1 a6 Nc3 Rd8 d4 e4 Nd2 h5 a3 Bg4 Re1 Qc7 g3 Qd7 b4 Bxe2 Qxe2 Qh3 Na4 Ng4 Nf1 Ba7 Nc5 Bxc5'.split(' ');
/** The moves of the invented game, each with the position after it. */
function played() { const c = new Chess(), out = []; LINE.forEach((san) => { const m = c.move(san); if (!m) throw new Error('illegal ' + san); out.push(Object.assign({}, m, { fen: c.fen() })); }); return out; }
const G = played();
/** The table with some half-moves left out (`lost`: their places), and a comment in short notation after move 6. */
function table(lost = []) {
  let s = '№ 7. Начало ⓥ ';
  G.forEach((m, i) => {
    if (lost.includes(i)) return;
    s += (i % 2 === 0 ? i / 2 + 1 + '. ' : lost.includes(i - 1) ? (i - 1) / 2 + 1 + '... ' : '') + long(m) + ' ';
    if (i === 11) s += 'Слабее 6... d4 7. ed ed 8. Кe4 Сc7 9. Сa3 Фd8 и у белых лучше. ';
  });
  return s;
}
const read = (text, diagrams = []) => readBookGames([{ page: 0, text }], diagrams);
/** The main line of a reading, without check signs. @returns {string[]} */
const sans = (g) => g.lines[0].text.replace(/\([^()]*(\([^()]*\)[^()]*)*\)/g, ' ').split(/\s+/).filter((x) => /^(O-O|[KQRBN]?[a-h]?[1-8]?x?[a-h][1-8])/.test(x)).map((x) => x.replace(/[+#?!]/g, ''));

describe('castling printed with a long dash', () => {
  it('looks like a part of a move record with every dash', () => {
    ['0-0', '0—0', '0–0', 'О−О', '0—0—0'].forEach((t) => expect(movey(t), t).toBe(true));
    expect(movey('0—2')).toBe(false);
  });
});

describe('a table in full notation', () => {
  it('reads whole when nothing is lost', () => {
    const g = read(table());
    expect(g.length).toBe(1);
    expect(sans(g[0])).toEqual(LINE);
  }, 60000);
  it('a lost row in the middle does not break the game: both its moves come back', () => {
    const lost = [32, 33], g = read(table(lost));
    expect(g.length).toBe(1);
    expect(g[0].lines.length).toBe(1);
    const got = sans(g[0]);
    expect(got.length).toBe(LINE.length);
    LINE.forEach((san, i) => { if (!lost.includes(i)) expect(got[i], 'half-move ' + i).toBe(san); });
  }, 60000);
  it.each([[[32, 33]], [[22, 23]], [[34, 35]]])('moves put back (half-moves %j) are «?», never taken for read ones', (lost) => {
    const g = read(table(lost))[0], got = sans(g);
    expect(got.length).toBe(LINE.length);
    lost.forEach((i) => {
      expect(g.lines[0].ti[i]).toBe(-1);
      expect(g.doubt.some((d) => d.line === 0 && d.path.join(' ') === got.slice(0, i + 1).join(' ')), 'half-move ' + i).toBe(true);
    });
  }, 60000);
});

describe('rows lost before a diagram', () => {
  /** @param {number} i the diagram after half-move i @param {number} id */
  const diagram = (i, id) => ({ id: 'd' + id, page: 0, index: id, fen: G[i].fen, side: G[i].fen.split(' ')[1], sideKnown: true, valid: true });
  // the table with a diagram after half-move `at`, the rows of `lost` left out
  const withDiagram = (lost, at) => {
    const parts = table(lost).split(' '), row = Math.floor(at / 2) + 2 + '.', k = parts.indexOf(row, parts.indexOf('лучше.'));
    return parts.slice(0, k).concat(['ⓓ0'], parts.slice(k)).join(' ');
  };
  it.each([[[24, 25], 27], [[36, 37], 39]])('are put back so that the game comes to the diagram (half-moves %j, a diagram after %i), it stays whole', (lost, at) => {
    const g = read(withDiagram(lost, at), [diagram(at, 0)]);
    expect(g.length).toBe(1);
    expect(g[0].lines.length).toBe(1);
    expect(sans(g[0])).toEqual(LINE);
    expect(g[0].found).toBe(1);
    lost.forEach((i) => expect(g[0].doubt.some((d) => d.path.length === i + 1), 'half-move ' + i).toBe(true));
  }, 60000);
});

describe('where the doubt after a lost move ends', () => {
  /** The half-moves (from 0) with «?». @param {any} g */
  const doubts = (g) => g.doubt.filter((d) => d.line === 0).map((d) => d.path.length - 1).sort((a, b) => a - b);
  it('the words after it are legal after no other move there: only the move put back is «?»', () => {
    const g = read(table([38]))[0]; // 20.Na4: the knight takes part in the moves after it
    expect(sans(g)).toEqual(LINE);
    expect(doubts(g)).toEqual([38]);
  }, 60000);
  it('a word that may be a look-alike one («c» read as «e») is not sure after a lost move', () => {
    // an invented game: 9...Rc6 is printed, the word reads «a6—e6», which is legal too and goes on for a while
    const c = new Chess(), rows = [];
    'e4 a5 Qg4 h6 Bc4 h5 Be6 f6 Qxg7 c5 Qxf8 Kxf8 Bxd7 Ra6 Bxc8 Qd4 Na3 Rc6 Bxb7 Na6 Ke2 f5 Bxc6 Qxf2 Kd1 fxe4'.split(' ').forEach((san, i) => {
      const m = c.move(san); if (!m) throw new Error('illegal ' + san);
      rows.push((i % 2 ? '' : i / 2 + 1 + '. ') + (i === 10 ? '' : san === 'Rc6' ? 'Лa6—e6' : long(m)));
    });
    const g = read('ⓥ ' + rows.join(' '))[0], got = sans(g), at = got.indexOf('Re6');
    expect(at).toBe(17);
    expect(doubts(g)).toContain(at);
  }, 60000);
  it('another move would do as well: every move after it stays «?»', () => {
    const g = read(table([28]))[0]; // 15.a3: White has other quiet moves
    expect(doubts(g)).toEqual(LINE.map((_, i) => i).slice(28));
  }, 60000);
  it('the printed numbers run ahead of the moves read: a row is missing without a sign of it, the moves are «?»', () => {
    const g = read(table([36, 37]))[0]; // row 19 lost: the rows after it can be played without it
    expect(sans(g).length).toBeGreaterThan(38);
    sans(g).forEach((_, i) => { if (i >= 36) expect(doubts(g), 'half-move ' + i).toContain(i); });
  }, 60000);
});

describe('the first row lost, the second one legal as a first move', () => {
  it('no move of the game is taken for a sure one before the numbers are in step', () => {
    // 1.Nf3 Nf6 lost, «2. g3 d5» can be played from the start
    const c = new Chess(), rows = [], line = 'Nf3 Nf6 g3 d5 Bg2 c6 d3 Bf5 O-O e6 Nbd2 Be7 b3 O-O Bb2 a5 a3 h6 e4 dxe4 dxe4 Bh7 Qe2 Na6 e5 Nd5 Ne4 Qc7 c4 Nb6 Rfd1 Rfd8 Nd6 Nc5 Nd4 Bxd6 exd6 Rxd6'.split(' ');
    line.forEach((san, i) => { const m = c.move(san); if (!m) throw new Error('illegal ' + san); rows.push((i % 2 ? '' : i / 2 + 1 + '. ') + long(m) + (i === 11 ? ' Слабее 6... d4 7. ed ed 8. Кe4 Сc7 9. Сa3 Фd8 и у белых лучше.' : '')); });
    const g = read('ⓗ{White=' + encodeURIComponent('Аистов') + '&Black=' + encodeURIComponent('Бобров') + '&No=8} ⓥ ' + rows.slice(2).join(' '))[0];
    expect(g.lines[0].fen).toBe(new Chess().fen());
    expect(g.doubt.some((d) => d.path.length === 1)).toBe(true);
  }, 60000);
});

describe('the first rows lost', () => {
  it('the game after a header still starts from move 1, the lost moves are «?»', () => {
    const lost = [0, 1], head = 'ⓗ{White=' + encodeURIComponent('Аистов') + '&Black=' + encodeURIComponent('Бобров') + '&No=7} ', g = read(head + table(lost));
    expect(g.length).toBe(1);
    expect(g[0].lines[0].fen).toBe(new Chess().fen());
    const got = sans(g[0]);
    expect(got.slice(2)).toEqual(LINE.slice(2));
    [1, 2].forEach((n) => expect(g[0].doubt.some((d) => d.path.length === n)).toBe(true));
  }, 60000);
});

describe('the parts of it', () => {
  const start = new Chess().fen();
  /** @param {string} from @param {string} to @param {number} ply */
  const word = (piece, from, to, ply) => ({ ti: 0, c: { t: from + '—' + to, vars: [] }, ply, diag: null, hint: false, piece, from, to, takes: false, castle: '' });
  it('a position goes badly with a word whose piece is not on its square', () => {
    expect(misfit(start, needsOf([word('N', 'g1', 'f3', 0)], 0))).toBe(0);
    expect(misfit(start, needsOf([word('N', 'f3', 'd4', 0)], 0))).toBeGreaterThan(0);
  });
  it('a square an earlier word changed says nothing any more', () => {
    expect(misfit(start, needsOf([word('N', 'g1', 'f3', 0), word('', 'e7', 'e5', 1), word('N', 'f3', 'd4', 2)], 0))).toBe(0);
  });
  it('a diagram on the way says what stands on the squares no word before it changed', () => {
    const d = { diag: { fen: G[1].fen }, ply: -1 };
    expect(misfit(G[1].fen, needsOf([d], 2))).toBe(0);
    expect(misfit(start, needsOf([d], 0))).toBeGreaterThan(0);
    // 1.e3 e5 are words before it: their squares are not asked about
    expect(misfit(start, needsOf([word('', 'e2', 'e3', 0), word('', 'e7', 'e5', 1), d], 0))).toBe(0);
  });
  it('the shortest way to a diagram, or none', () => {
    const want = G[3].fen.split(' ')[0];
    expect(wayTo(G[1].fen, want, 2, ['w'])).toEqual(['b3', 'd5']);
    expect(wayTo(G[1].fen, want, 1, ['w', 'b'])).toBe(null);
  });
});
