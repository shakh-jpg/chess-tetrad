// The stretches for the second OCR pass (wideSpans) and their type (letterStroke, boldSpans).
// Everything here is made up: no text or picture of a real book.
import { describe, it, expect } from 'vitest';
import { moveSpans, wideSpans, misreadMove, garbled, letterStroke, strokeWidth, boldSpans, tidyFigurines } from '../src/scan/moves.js';

/** Words of lines: ['1.e4', ['Ehel', 44]] -> boxes, 100 px apart, a line every 50 px. */
function page(lines) {
  const out = [];
  lines.forEach((l, y) => l.forEach((w, x) => { const [text, conf] = Array.isArray(w) ? w : [w, 95]; out.push({ text, conf, x0: x * 100, x1: x * 100 + 80, y0: y * 50, y1: y * 50 + 30 }); }));
  return out;
}
const RU = [['белые', 'стоят', 'лучше,', 'потому'], ['слон', 'сильнее', 'коня', 'здесь'], ['пешка', 'идёт', 'вперёд', 'быстро']];
const box = (s) => [s.x0, s.x1, s.y0, s.y1];

describe('wideSpans', () => {
  it('takes in garbled moves at both edges of a line', () => {
    const ws = page([...RU, [['Ehel', 44], ['bs', 54], '16.c7', 'd7', ['616', 0]]]);
    expect(moveSpans(ws).map(box)).toEqual([[200, 380, 150, 180]]);
    expect(wideSpans(ws).map(box)).toEqual([[0, 480, 150, 180]]);
  });
  it('takes a confident short Latin word on a Russian page («Was» for a queen move)', () => {
    expect(wideSpans(page([...RU, ['8.e4', 'd5', ['Was', 90]]])).map(box)).toEqual([[0, 280, 150, 180]]);
  });
  it('stops at prose, short words included', () => {
    const ws = page([...RU, ['сильнее', '13.d5', 'd6', 'и', 'белые'], ['у', '12.c4', 'НО', 'не']]);
    expect(wideSpans(ws).map(box)).toEqual(moveSpans(ws).map(box));
  });
  it('makes a stretch of a line with one garbled move, not of a page number or a result', () => {
    expect(wideSpans(page([...RU, [['2d7', 26]]])).map(box)).toEqual([[0, 80, 150, 180]]);
    expect(wideSpans(page([...RU, ['fxed']])).length).toBe(1);
    expect(wideSpans(page([...RU, ['17'], ['2009'], ['1-0'], ['—']]))).toEqual([]);
  });
  it('keeps the reading order', () => {
    const s = wideSpans(page([[['2d7', 26]], ...RU, ['1.e4', 'e5']]));
    expect(s.map((x) => x.y0)).toEqual([0, 200]);
  });
  it('an English page: short words are prose there', () => {
    const ws = page([['White', 'stands', 'better', 'after'], ['because', 'bishop', 'covers', 'square'], ['8.e4', 'd5', 'was', 'good']]);
    expect(wideSpans(ws).map(box)).toEqual(moveSpans(ws).map(box));
  });
  it('makes a stretch of a full move both squares of which are misread («12—14» for f2—f4)', () => {
    expect(wideSpans(page([...RU, ['5.', '12—14']])).map(box)).toEqual([[0, 180, 150, 180]]);
    ['Jlel—gl', 'Kgl—i3', 'i2—i4', '62—53', '8—0'].forEach((t) => expect(misreadMove(t), t).toBe(true));
    ['слон', 'из-за', '1953—1954', '3—4', '9:1', 'Ла—б', 'well-known'].forEach((t) => expect(misreadMove(t), t).toBe(false));
  });
  it('garbled: long words and dashes never', () => {
    expect(garbled({ text: 'борьбе', conf: 20 }, true)).toBe(false);
    expect(garbled({ text: '—', conf: 20 }, true)).toBe(false);
    expect(garbled({ text: '$16', conf: 20 }, true)).toBe(true);
  });
});

describe('tidyFigurines', () => {
  it('drops figurines before a figurine and before a move number', () => {
    expect(tidyFigurines('♘♘♗xd2 ♘14.a3 ♖d8')).toBe('♗xd2 14.a3 ♖d8');
    expect(tidyFigurines('♘1f3 ♖1e2')).toBe('♘1f3 ♖1e2');
  });
});

/** A page of drawn «letters»: two stems and a bar (stroke px wide); fig: a thin many-stroke sign. */
function draw(rows) {
  const width = 900, height = rows.length * 60 + 20, gray = new Uint8ClampedArray(width * height).fill(255), words = [];
  const bar = (x, y, w, h) => { for (let j = y; j < y + h; j++) for (let i = x; i < x + w; i++) gray[j * width + i] = 0; };
  rows.forEach((row, r) => row.forEach((w, k) => {
    const x0 = 20 + k * 200, y0 = 20 + r * 60; let x = x0;
    for (const ch of w.shape) {
      if (ch === 'F') { for (let i = 0; i < 6; i++) bar(x + i * 6, y0, 2, 32); bar(x, y0, 32, 2); bar(x, y0 + 30, 32, 2); x += 40; }
      else { bar(x, y0, w.stroke, 32); bar(x + 22 - w.stroke, y0, w.stroke, 32); bar(x, y0 + 14, 22, 3); x += 28; }
    }
    words.push({ text: w.text, x0, y0, x1: x, y1: y0 + 32 });
  }));
  return { g: { width, height, gray }, words };
}
const prose = (n) => Array.from({ length: n }, () => ['слово', 'другое', 'третье'].map((text) => ({ text, shape: 'nnnn', stroke: 5 })));

describe('type of a stretch', () => {
  it('letterStroke does not see figurines', () => {
    const { g, words } = draw([[{ text: 'x', shape: 'nn', stroke: 8 }, { text: 'y', shape: 'FnnFF', stroke: 8 }]]);
    expect(letterStroke(g, words[1])).toBeCloseTo(letterStroke(g, words[0]), 5);
    expect(strokeWidth(g, words[1])).toBeLessThan(strokeWidth(g, words[0]) * 0.8);
  });
  it('a bold stretch full of figurines is bold, a regular one is not', () => {
    const { g, words } = draw([...prose(4), [{ text: '1.♗b5', shape: 'FnFn', stroke: 7 }], [{ text: '1.♗b5', shape: 'FnFn', stroke: 5 }]]);
    const spans = words.slice(-2);
    expect(boldSpans(g, words, spans, true)).toEqual([true, false]);
  });
  it('a stretch far from any prose is measured against the prose of the page', () => {
    const { g, words } = draw([...prose(4), ...Array.from({ length: 6 }, () => []), [{ text: '6.♘b3', shape: 'Fnn', stroke: 5 }], [{ text: '6.♘c2', shape: 'Fnn', stroke: 8 }]]);
    expect(boldSpans(g, words, words.slice(-2), true)).toEqual([false, true]);
  });
});

describe('a figurine before a Russian piece letter', () => {
  it('is dropped: the printed letter is the piece', () => {
    expect(tidyFigurines('16. ♘Сg5 ♘Крe7 ♗Л:d1')).toBe('16. Сg5 Крe7 Л:d1');
    expect(tidyFigurines('♘f3 ♗xd4 ♘h4')).toBe('♘f3 ♗xd4 ♘h4');
  });
});
