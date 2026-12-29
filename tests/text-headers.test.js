// Headers with no dash: the game's number, and the two names under it, each over its column of moves.
// Invented names only.
import { describe, it, expect } from 'vitest';
import { structureMarks, headerTags } from '../src/scan/page-text.js';

/** Words of lines: [y, [text, x], …], a letter 14 px wide and 30 px high. @param {any[]} lines */
const words = (lines) => lines.flatMap(([y, ...ws]) => ws.map(([text, x]) => ({ text, conf: 90, x0: x, x1: x + text.length * 14, y0: y, y1: y + 30 })));
const prose = (y) => [y, ['Белые', 60], ['спокойно', 160], ['усилили', 300], ['давление', 420], ['на', 550], ['королевском', 600]];
const heads = (ws, cols) => structureMarks(ws, { cols }).filter((m) => m.text[0] === 'ⓗ');
const tags = (m) => Object.fromEntries(m.text.slice(2, -1).split('&').map((p) => { const [k, v] = p.split('='); return [k, decodeURIComponent(v)]; }));

describe('two names over the columns of moves, no dash', () => {
  const moves = (y) => [y, ['1.', 60], ['d2—d4', 100], ['d7—d5', 500]];
  it('under «№ 7. …», with a place and a year', () => {
    const h = heads(words([prose(100), prose(143), [220, ['№', 200], ['7.', 240], ['Венская', 280], ['партия', 400]], [263, ['Аистов', 60], ['Бобров', 640]], [306, ['Нижнеозёрск,', 240], ['1926', 430]], moves(370), prose(413), prose(456)]));
    expect(h.length).toBe(1);
    expect(tags(h[0])).toMatchObject({ No: '7', White: 'Аистов', Black: 'Бобров', Site: 'Нижнеозёрск', Date: '1926.??.??' });
  });
  it('under a bare number, the sign «№» misread', () => {
    const h = heads(words([prose(100), prose(143), [220, ['Ne', 330], ['12', 370]], [263, ['Аистов', 60], ['Бобров', 640]], moves(330), prose(373)]));
    expect(tags(h[0])).toMatchObject({ No: '12', White: 'Аистов', Black: 'Бобров' });
  });
  it('under a German title over the whole page: the mark stands at the names', () => {
    const cols = [{ x0: 0, x1: 1500, y0: 0, y1: 250 }, { x0: 0, x1: 750, y0: 250, y1: 2000 }, { x0: 750, x1: 1500, y0: 250, y1: 2000 }];
    const h = heads(words([[200, ['Partie', 500], ['177.', 610], ['Wiener', 690], ['Partie.', 800]], [270, ['Storch.', 90], ['Biber.', 480]], [330, ['1.', 60], ['e2—e4', 100], ['e7—e5', 480]]]), cols);
    expect(tags(h[0])).toMatchObject({ No: '177', White: 'Storch', Black: 'Biber' });
    expect(h[0].x1).toBeLessThan(750);
  });
  it('not: words side by side, one name, a number over prose, headings', () => {
    const none = (line) => expect(heads(words([prose(100), prose(143), [220, ['№', 330], ['12', 370]], line, prose(330)])).length, JSON.stringify(line)).toBe(0);
    none([263, ['Аистов', 60], ['Бобров', 160]]);
    none([263, ['Аистов', 60]]);
    none([263, ['Аистов', 60], ['играет', 640]]);
    none([263, ['БЕЛЫЕ', 60], ['ЧЕРНЫЕ', 640]]);
  });
  it('a country written by its first letters stays in capitals', () => {
    expect(headerTags(['Аистов — Бобров', 'Матч США — СССР, 1945'])).toMatchObject({ Site: 'Матч США — СССР' });
    expect(headerTags(['АИСТОВ — БОБРОВ', 'НИЖНЕОЗЁРСК, 1945'])).toMatchObject({ White: 'Аистов', Site: 'Нижнеозёрск' });
  });
  it('the tags of the lines as before', () => {
    expect(headerTags(['№ 5. Дебют', 'АИСТОВ — БОБРОВ'])).toMatchObject({ No: '5', White: 'Аистов', Black: 'Бобров' });
  });
});
