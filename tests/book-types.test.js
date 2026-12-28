// Books of every type (scan/book-type.js), on invented games: the text of the pages says how the
// book prints its main line, and the reading follows it. No text of real books here.
import { describe, it, expect } from 'vitest';
import { Chess } from '../src/core/chess.js';
import { readBookGames, splitBook, P } from '../src/scan/book-text.js';
import { bookType, tidyText, longForm, pawnFiles } from '../src/scan/book-type.js';
import { markedPage } from '../src/scan/page-text.js';
import { makeTypeBook, scoreType } from './synth-book.js';

P.msPerGame = 60000; // the readings here are not cut short by a slow machine

/** Reads `n` invented books of a type from seed `from` and adds up the scores. */
function run(type, from, n, opts) {
  const sum = {};
  for (let i = from; i < from + n; i++) { const b = makeTypeBook(i, type, Object.assign({ noise: 1 }, opts)), s = scoreType(b, readBookGames(b.pages, b.diagrams)); for (const k in s) if (typeof s[k] === 'number') sum[k] = (sum[k] || 0) + s[k]; }
  return sum;
}
/** The main line of a reading, as SAN without check signs. */
function main(g) { return g.lines[0].text.replace(/\{[^}]*\}|\([^()]*\)/g, ' ').replace(/\d+\.+/g, ' ').split(/\s+/).filter((x) => x && !/^[$*]/.test(x)).map((x) => x.replace(/[+#]/g, '')); }
/** A line of play from random legal moves; the same for the same seed. */
function game(seed, n, start) {
  const c = new Chess(start || undefined), out = []; let s = seed;
  for (let i = 0; i < n; i++) { const ms = c.moves({ verbose: true }); if (!ms.length) break; s = (s * 48271 + 11) % 2147483647; const m = ms[s % ms.length]; c.move(m.san); out.push(Object.assign({}, m, { fen: c.fen() })); }
  return out;
}
const LET = { k: 'Кр', q: 'Ф', r: 'Л', b: 'С', n: 'К', p: '' };
const long = (m) => /^O/.test(m.san) ? m.san.replace(/O/g, '0').replace(/[+#]/g, '') : LET[m.piece] + m.from + (m.captured ? ':' : '—') + m.to + (m.promotion ? LET[m.promotion] : '');
const short = (m) => /^O/.test(m.san) ? m.san.replace(/O/g, '0').replace(/[+#]/g, '') : LET[m.piece] + (m.captured ? (m.piece === 'p' ? m.from[0] : '') + ':' : '') + m.to;
const numbered = (ms, f, from = 0) => ms.map((m, i) => ((i + from) % 2 ? '' : (i + from) / 2 + 1 + '. ') + f(m)).join(' ');
const sans = (ms) => ms.map((m) => m.san.replace(/[+#]/g, ''));

describe('books of every type', () => {
  // [type, main-line share at least, variations share at least]
  [['soviet', 0.7, 0.7], ['mini', 0.6, 0.6], ['plain', 0.5, 0.5], ['columns', 0.7, 0.7], ['endings', 0.75, 0.7]].forEach(([type, m, v]) => {
    it(type + ': most of the main line and of the variations, hardly a wrong move without «?»', () => {
      const s = run(type, 31, 2);
      expect(s.mainOk / s.main).toBeGreaterThan(m);
      expect(s.varOk / s.vars).toBeGreaterThan(v);
      expect(s.wrongSure).toBeLessThanOrEqual(0.02 * s.main);
      expect(s.games).toBeGreaterThanOrEqual(0.8 * s.truthGames);
    }, 120000);
  });
  it('a short word of a comment taken for a lost move stays «?», also when a diagram is met later', () => {
    expect(run('soviet', 901, 1).wrongName).toBe(0);
  }, 60000);
  it('pages without games make hardly any', () => {
    expect(run('theory', 31, 6).games).toBeLessThanOrEqual(3);
  });
});

describe('the type of a book from its text', () => {
  const g = game(5, 40), h = game(9, 40);
  it('bold: the bold move numbers go on; a few words read as bold by mistake are no bold type', () => {
    expect(bookType('ⓜ ' + numbered(g, short)).bold).toBe(true);
    expect(bookType('ⓥ ' + numbered(g, short)).bold).toBe(false);
    expect(bookType('ⓥ ' + numbered(g.slice(0, 20), short) + ' ⓜ 9. e4 ⓥ d5 ⓜ 3. d4 ⓥ c5 ⓜ 14. e4 ⓥ d5 ⓜ 5. e4 ⓥ d5 ⓜ 30. e4 ⓥ d5 ⓜ 21. e4').bold).toBe(false);
  });
  it('full notation, and the comments told from it by the short one', () => {
    expect(bookType('ⓥ ' + numbered(g, long))).toMatchObject({ long: true, contrast: false, letters: true });
    expect(bookType('ⓥ ' + numbered(g, long) + ' ⓥ сильнее ' + numbered(h.slice(0, 8), short))).toMatchObject({ long: true, contrast: true });
    expect(bookType('ⓥ ' + numbered(g, short)).long).toBe(false);
  });
  it('a full move broken over a line, with a wrong sign or a stray figurine, is one word again', () => {
    const t = { bold: false, long: true, contrast: true, letters: true };
    expect(tidyText('ⓥ 5. Кg1— ⓥ f3 d7 ± d5 ♘ e2—e4', t).replace(/\s+/g, ' ')).toContain('Кg1-f3 d7:d5 e2-e4');
    expect(tidyText('6. 0 —0 Сf8—e7', t)).toContain('0-0 ');
    expect(tidyText('Кd4 :.f5 g6:. f5', t).replace(/\s+/g, ' ')).toBe('Кd4:f5 g6:f5'); // a speck after the sign of a capture
    expect(tidyText('N 25. 1. e2—e4', t)).toMatch(/№\s+1\. e2/);
    // two moves, a check between them
    expect(tidyText('Лe1—e8+ g7—g6', t)).toMatch(/e8\+? +g7/);
    // two moves printed without a space; the number of a game with its «1.» lost
    expect(tidyText('Лe1:e8+Крf8:e8', t)).toContain('e8+ Крf8');
    expect(tidyText('№ ⓥ d2—d4', t)).toContain('1. d2');
  });
  it('a full move is compared by its two squares; «cd» is a capture by the files', () => {
    expect(longForm('b7—b8Ф', ['b7-b8Q'])).toEqual(['@b7b8Q']);
    expect(longForm('Кg1—f3', ['Ng1-f3'])).toEqual(['N@g1f3']);
    expect(pawnFiles('cd')).toBe('cd');
    expect(pawnFiles('e:d+')).toBe('ed');
    expect(pawnFiles('ah')).toBe('');
  });
});

describe('what the types need, one by one', () => {
  it('a game without diagrams, numbered «№ 7», main line in full notation, a comment that starts with the same number', () => {
    const g = game(21, 24), alt = game(77, 5);
    const text = 'ⓥ № 7. ' + numbered(g.slice(0, 3), long) + ' ⓥ лучше ' + numbered(alt, short) + ' ⓥ 2... ' + long(g[3]) + ' ' + numbered(g.slice(4), long, 4) + ' № 8. ' + numbered(game(33, 24), long);
    const gs = readBookGames([{ page: 0, text }], []);
    expect(gs.length).toBe(2);
    expect(main(gs[0])).toEqual(sans(g));
  });
  it('two endings, each from its own diagram with the numbers from 1', () => {
    const A = '8/8/4k3/8/4P3/4K3/8/6R1 w - - 0 1', B = '8/5k2/8/3b4/8/2N5/4K3/8 w - - 0 1';
    const a = game(4, 8, A), b = game(6, 8, B), d = (index, fen) => ({ id: '0:' + index, page: 0, index, fen, side: 'w', sideKnown: true, valid: true, status: 'new', task: false });
    const gs = readBookGames([{ page: 0, text: 'ⓓ0 ⓜ ' + numbered(a, short) + ' ⓓ1 ⓜ ' + numbered(b, short) }], [d(0, A), d(1, B)]);
    expect(gs.map(main)).toEqual([sans(a), sans(b)]);
    expect(gs.map((x) => x.members)).toEqual([['0:0'], ['0:1']]);
  });
  it('an exercise with its solution from «1.» is read as an ending of its own', () => {
    const A = '8/8/4k3/8/4P3/4K3/8/6R1 w - - 0 1', a = game(4, 8, A);
    const gs = readBookGames([{ page: 0, text: 'ⓓ0 ⓜ ' + numbered(a, short) }], [{ id: '0:0', page: 0, index: 0, fen: A, side: 'w', sideKnown: true, valid: true, status: 'new', task: true }]);
    expect(gs.map(main)).toEqual([sans(a)]);
  });
  it('a few first moves in a text are an example of an opening, not a game', () => {
    const g = game(5, 6), text = 'ⓥ Начнём так: ' + numbered(g, short) + ' и так далее. ⓓ0 ⓥ Подумайте сами, что будет потом.';
    const d = { id: '0:0', page: 0, index: 0, fen: '8/5k2/8/3b4/8/2N5/4K3/8 w - - 0 1', side: 'w', sideKnown: true, valid: true, status: 'new', task: false };
    expect(readBookGames([{ page: 0, text }], [d])).toHaveLength(0);
  });
  it('a game from move 1 printed after an ending is a game of its own', () => {
    const fen = '8/5k2/8/3p4/3P4/8/1R3K2/8 w - - 0 1', e = game(3, 8, fen), g = game(21, 24);
    const d = { page: 0, index: 0, fen, side: 'w', sideKnown: true, valid: true, low: [], alts: {} };
    const r = readBookGames([{ page: 0, text: 'ⓓ0 ⓜ ' + numbered(e, short) + ' ⓥ и белые выигрывают. ⓜ ' + numbered(g, short) }], [d]);
    expect(r.map((x) => x.start)).toEqual(['diagram', 'start']);
    expect(main(r[1])).toEqual(sans(g));
  });
  it('without bold type a lost «)» does not turn the rest of the game into the variation', () => {
    const g = game(12, 40), alt = game(12, 6).slice(0, 6), c = new Chess(alt[5].fen), more = c.moves({ verbose: true })[0]; c.move(more.san);
    const d = [{ id: '0:0', page: 0, index: 0, fen: g[29].fen, side: 'w', sideKnown: true, valid: true, status: 'new', task: false }];
    const other = new Chess(g[5].fen).moves({ verbose: true }).find((m) => m.san !== g[6].san);
    const text = 'ⓥ ' + numbered(g.slice(0, 7), short) + ' ( 4. ' + short(other) + ' ⓥ 3... лучше 4... ' + short(g[7]) + ' ' + numbered(g.slice(8, 30), short, 8) + ' ⓓ0 ' + numbered(g.slice(30), short, 30);
    const gs = readBookGames([{ page: 0, text }], d);
    expect(main(gs[0])).toEqual(sans(g));
  });
  it('an unreadable move that the next diagram gives away is put in with «?», the game stays one line', () => {
    const g = game(11, 20), text = (t) => 'ⓜ ' + numbered(g.slice(0, 11), short) + ' ' + t + ' ' + numbered(g.slice(12, 13), short, 12) + ' ⓓ0 ⓜ ' + numbered(g.slice(13), short, 13).replace(/^/, '7... ');
    const d = { id: '0:0', page: 0, index: 0, fen: g[12].fen, side: 'b', sideKnown: true, valid: true, status: 'new', task: false };
    const r = readBookGames([{ page: 0, text: text('С%7') }], [d]);
    expect(r).toHaveLength(1);
    expect(r[0].lines).toHaveLength(1);
    expect(main(r[0])).toEqual(sans(g));
    expect(r[0].doubt.map((x) => x.path.length)).toContain(12);
  });
  it('a move after a lost one («7... 8. X») never stands without «?»', () => {
    const g = game(12, 30), d = [{ id: '0:0', page: 0, index: 0, fen: g[29].fen, side: 'w', sideKnown: true, valid: true, status: 'new', task: false }];
    const v = new Chess(g[13].fen).moves({ verbose: true }).filter((m) => m.san !== g[14].san)[0];
    const text = 'ⓜ ' + numbered(g.slice(0, 14), short) + ' ⓥ 7... 8. ' + short(v) + ' ⓜ ' + numbered(g.slice(14), short, 14) + ' ⓓ0';
    const x = readBookGames([{ page: 0, text }], d)[0];
    expect(main(x)).toEqual(sans(g));
    x.lines.forEach(() => { const vs = x.vars; if (vs) expect(x.doubt.length).toBeGreaterThan(0); });
  });
  it('a variation in regular type without brackets goes on with its own numbers, the main line stays', () => {
    // «… 7. X Y ⓥ 7... Z 8. … … 9. …»: 8. could follow Y or Z; the words stand after Z
    [3, 11, 21].forEach((seed) => {
      const g = game(seed, 14), c = new Chess(g[12].fen), alts = c.moves({ verbose: true }).filter((m) => m.san !== g[13].san);
      const v = alts.map((m) => { const x = new Chess(g[12].fen); x.move(m.san); return [Object.assign({}, m, { fen: x.fen() })].concat(game(seed + 1, 9, x.fen())); })
        // (the variation's words are legal after the main line's move too)
        .find((line) => { const x = new Chess(g[13].fen); return line.length === 10 && line.slice(1).every((m) => x.move(m.san)); });
      if (!v) return;
      const text = 'ⓜ ' + numbered(g, short) + ' ⓥ 7... ' + short(v[0]) + ' ' + numbered(v.slice(1), short, 14);
      const r = readBookGames([{ page: 0, text }], []);
      expect(r).toHaveLength(1);
      expect(main(r[0])).toEqual(sans(g));
      expect(r[0].vars).toBe(v.length);
    });
  });
  it('a game number without its «№» is told by the numbers after it; with its «1.» lost too', () => {
    const f = { bold: false, long: true, contrast: true, letters: true };
    ['41. 1. c2—c4 c7—c5 2. b2—b3', '♔ 41. (1. c2—c4 c7—c5 2. b2—b3', '41. Иванов − ⓥ 1. c2—c4 c7—c5 2. b2—b3', '41. ⓥ c2—c4 c7—c5 2. b2—b3'].forEach((t) => expect(tidyText(t, f).replace(/[ⓥ♔−(]|Иванов/g, ' ').replace(/\s+/g, ' ').trim()).toBe('№ 1. c2-c4 c7-c5 2. b2-b3'));
    // a figurine read as a digit, a variation inside brackets, the numbers of one game going on
    ['31. 1.a4 Кg4 32. b3', '(1... g5 2. a4 a5 3. e3 d6) 2. f3 g6', '21. e4 Кf6 22. e3 d6', '2. d4 d5 3. e4 e5 2. c4'].forEach((t) => expect(tidyText(t, f)).not.toContain('№'));
    const a = game(21, 24), b = game(33, 24), c = game(8, 24);
    const gs = readBookGames([{ page: 0, text: 'ⓥ № 7. ' + numbered(a, long) + ' ⓥ 8. ' + numbered(b, long) + ' ⓥ 9. ' + numbered(c, long).replace('1. ', '') }], []);
    expect(gs.map(main)).toEqual([sans(a), sans(b)].concat(/^[КKN]?[a-h][12]/.test(long(c[0])) ? [sans(c)] : []));
  });
  it('two squares beside a full move are one capture that lost its sign; a check with its answer is not', () => {
    const f = { bold: false, long: true, contrast: true, letters: true };
    expect(tidyText('6. a2—a3 Сb5 e2 7. Фd1:e2', f)).toBe('6. a2-a3 Сb5:e2 7. Фd1:e2');
    expect(tidyText('19. Фh2 c7+ Лc8:c7', f)).toBe('19. Фh2:c7+ Лc8:c7');
    expect(tidyText('7. Кc2:b4 ⓥ a5 b4 8. Сg2—f3', f)).toContain('a5:b4');
    // no piece goes so; no full move beside it; one move less than the numbers say
    expect(tidyText('6. a2—a3 Сb5 b2 7. Фd1:e2', f)).toContain('Сb5 b2');
    expect(tidyText('6. Кf3 e5 7. d4', f)).toBe('6. Кf3 e5 7. d4');
    expect(tidyText('5. Фa4+ b5 6. Ф:b5', f)).toBe('5. Фa4+ b5 6. Ф:b5');
  });
  it('a king move glued to the move before it is a word of its own', () => {
    expect(splitBook('7. Ф:b5+Крc6:c7')).toEqual(['7.', 'Ф:b5+', 'Крc6:c7']);
  });
  it('a diagram with one piece misread does not break the game: moves put in on the way stay', () => {
    const g = game(12, 30), at = 17, p = g[at].fen.split(' '), i = p[0].search(/[nbrq]/), wrong = p[0].slice(0, i) + (p[0][i] === 'q' ? 'r' : 'q') + p[0].slice(i + 1);
    const d = { id: '0:0', page: 0, index: 0, fen: [wrong].concat(p.slice(1)).join(' '), side: p[1], sideKnown: false, valid: true, status: 'new', task: false };
    // the move before the last one before the diagram is lost
    const text = 'ⓜ ' + numbered(g.slice(0, at - 1), short) + ' ' + ((at + 1) / 2) + '. ' + short(g[at - 1]).replace(/.*/, '') + ' ⓓ0 ⓜ ' + ((at + 1) / 2) + '... ' + short(g[at]) + ' ' + numbered(g.slice(at + 1), short, at + 1);
    const r = readBookGames([{ page: 0, text }], [d]);
    expect(r).toHaveLength(1);
    expect(r[0].lines).toHaveLength(1);
    expect(r[0].found).toBe(0); // the coach is asked about it
    expect(main(r[0]).slice(at)).toEqual(sans(g).slice(at));
  });
  it('a better text model («clean» letters, lost signs) reads at least as well', () => {
    [['soviet', 0.75, 0.7], ['mini', 0.75, 0.7], ['modern', 0.6, 0.6]].forEach(([type, m, v]) => {
      const s = run(type, 31, 2, { reader: 'clean' });
      expect(s.mainOk / s.main).toBeGreaterThan(m);
      expect(s.varOk / s.vars).toBeGreaterThan(v);
      expect(s.wrongName).toBeLessThanOrEqual(1);
    });
  }, 60000);
  it('a game that misses its diagram is read once more by the type marks alone', () => {
    // many lines in the wrong type: the guess what is a variation without brackets fails here
    const b = makeTypeBook(2023, 'modern', { noise: 1, games: 1, flip: 0.3, reader: 'clean' }), gs = readBookGames(b.pages, b.diagrams);
    expect(gs.some((g) => Object.values(g.keys).some((x) => x.path.length))).toBe(true);
  });
  it('readings that all fail on one word go on without it', () => {
    const b = makeTypeBook(2040, 'modern', { noise: 1, games: 1, flip: 0.3, reader: 'clean' });
    expect(readBookGames(b.pages, b.diagrams).length).toBeGreaterThan(0);
  });
  it('stretches printed on one line keep their order though their boxes differ in height', () => {
    const spans = [{ x0: 10, y0: 100, x1: 80, y1: 130 }, { x0: 100, y0: 96, x1: 180, y1: 126 }, { x0: 10, y0: 150, x1: 80, y1: 176 }];
    expect(markedPage(['a', 'b', 'c'], spans, [], [], [{ x0: 0, x1: 200, y0: 0, y1: 300 }])).toBe('a b c');
  });
});
