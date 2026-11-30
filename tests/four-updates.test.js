// Premove, takeback request, task preview, book page: pure parts.
import { describe, it, expect } from 'vitest';
import { premoveTargets, resolvePremove, premoveUci } from '../src/board/premove.js';
import { fenToMap } from '../src/board/position.js';
import { createEngineGame } from '../src/play/engine-game.js';
import { scriptedBot } from '../src/play/bot.js';
import { previewInfo } from '../src/ui/preview.js';
import { parseStudentMsg, parseCoachMsg } from '../src/live/protocol.js';
import { scanItemsFrom } from '../src/scan/to-items.js';
import { hasBookPage } from '../src/ui/book-page.js';
import { pagesByFile } from '../src/pdf-import/page-images.js';
import { parseBook } from '../src/pgn/parse.js';
import { sanitizeBook } from '../src/ui/backup.js';

const START = 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1';
const flush = () => new Promise((r) => setTimeout(r, 0));

describe('premove', () => {
  it('targets are geometric: a pawn, a knight, a slider through pieces', () => {
    const m = fenToMap(START);
    expect(premoveTargets(m, 'e2').sort()).toEqual(['d3', 'e3', 'e4', 'f3']);
    expect(premoveTargets(m, 'g1').sort()).toEqual(['f3', 'h3']);
    expect(premoveTargets(m, 'a1')).not.toContain('a2'); // an own piece occupies the square itself
    expect(premoveTargets(m, 'a1')).toContain('a4'); // the pawn may be gone by the time of the move: blockers are ignored
    expect(premoveTargets(fenToMap('4k3/8/8/8/8/8/8/R3K2R w KQ - 0 1'), 'e1')).toEqual(expect.arrayContaining(['g1', 'c1', 'd1', 'f2']));
    expect(premoveTargets(fenToMap('4k3/8/8/8/8/8/8/R3K2R w KQ - 0 1'), 'a1')).toContain('a8'); // sliders ignore blockers
  });
  it('resolves to a legal move now, or drops (null)', () => {
    // after 1.e4 e5 the premove Nf3 is legal; after 1.e4 e5 the premove Qh5 is blocked by... g4? (still legal path f3-g4-h5 is empty)
    const fen = 'rnbqkbnr/pppp1ppp/8/4p3/4P3/8/PPPP1PPP/RNBQKBNR w KQkq e6 0 2';
    expect(resolvePremove(fen, { from: 'g1', to: 'f3' })).toEqual({ from: 'g1', to: 'f3' });
    expect(resolvePremove(fen, { from: 'a1', to: 'a4' })).toBeNull(); // blocked by the pawn
    expect(resolvePremove(fen, { from: 'e4', to: 'e5' })).toBeNull();
    expect(resolvePremove(fen, null)).toBeNull();
  });
  it('a pawn reaching the last rank promotes to a queen', () => {
    const mv = resolvePremove('4k3/P7/8/8/8/8/8/4K3 w - - 0 1', { from: 'a7', to: 'a8' });
    expect(mv).toEqual({ from: 'a7', to: 'a8', promotion: 'q' });
    expect(premoveUci(mv)).toBe('a7a8q');
  });
  it('a premove that leaves the king in check is dropped', () => {
    expect(resolvePremove('4k3/8/8/8/8/8/4r3/4K2R w - - 0 1', { from: 'h1', to: 'h2' })).toBeNull();
  });
});

describe('takeback is a request', () => {
  it('the player cannot take back by himself: ask, wait, the coach accepts', async () => {
    const gm = createEngineGame({ bot: scriptedBot(['e7e5', 'b8c6']), color: 'w', level: 1, takebacks: 3 });
    gm.start();
    expect(gm.takebackInfo().can).toBe(false); // nothing to take back yet
    expect(gm.move('e2e4')).toBe(true); await flush();
    expect(gm.view().sans).toEqual(['e4', 'e5']);
    expect(gm.takebackAsk('r1')).toBe(true);
    expect(gm.view().takeback.pending).toBe(true);
    expect(gm.takebackInfo().can).toBe(false); // the button is off while the request waits
    expect(gm.move('g1f3')).toBe(false); // own moves wait for the answer
    expect(gm.takebackAnswer('other', true)).toBe(false); // a stale / foreign answer is ignored
    expect(gm.view().sans).toEqual(['e4', 'e5']);
    expect(gm.takebackAnswer('r1', true)).toBe(true);
    expect(gm.view().sans).toEqual([]); // the move and the engine's answer are gone
    expect(gm.view().fen).toBe(START);
    expect(gm.state.takebacks).toBe(1);
    expect(gm.takebackInfo().left).toBe(2);
    expect(gm.move('d2d4')).toBe(true);
  });
  it('declined: nothing changes, the answer is shown, the count is not used; a later answer is ignored', async () => {
    const gm = createEngineGame({ bot: scriptedBot(['e7e5']), color: 'w', takebacks: 1 });
    gm.start(); gm.move('e2e4'); await flush();
    gm.takebackAsk('a');
    expect(gm.takebackAnswer('a', false)).toBe(true);
    expect(gm.view().sans).toEqual(['e4', 'e5']);
    expect(gm.view().takeback.note).toMatch(/отклонил/);
    expect(gm.state.takebacks).toBe(0);
    expect(gm.takebackAnswer('a', true)).toBe(false);
    expect(gm.move('g1f3')).toBe(true); // moves again, the note goes away
    expect(gm.view().takeback.note).toBe('');
  });
  it('no answer: expires and unlocks; the limit stops further requests', async () => {
    const gm = createEngineGame({ bot: scriptedBot(['e7e5', 'b8c6']), color: 'w', takebacks: 1 });
    gm.start(); gm.move('e2e4'); await flush();
    gm.takebackAsk('x');
    expect(gm.takebackExpire('x')).toBe(true);
    expect(gm.view().takeback.pending).toBe(false);
    expect(gm.takeback()).toBe(true); // nobody to ask: allowed once
    expect(gm.move('d2d4')).toBe(true); await flush();
    expect(gm.takebackInfo()).toMatchObject({ left: 0, can: false });
    expect(gm.takeback()).toBe(false);
  });
  it('black: takes back the player\'s move and the engine plays its first move again', async () => {
    const gm = createEngineGame({ bot: scriptedBot(['e2e4', 'g1f3', 'b1c3']), color: 'b', takebacks: null });
    gm.start(); await flush();
    expect(gm.view().sans).toEqual(['e4']);
    expect(gm.move('e7e5')).toBe(true); await flush();
    expect(gm.view().sans).toEqual(['e4', 'e5', 'Nf3']);
    expect(gm.takeback()).toBe(true); await flush();
    // the player's e5 and the engine's Nf3 are gone; the engine is to move... no: it is the player's turn after e4
    expect(gm.view().sans).toEqual(['e4']);
    expect(gm.view().turn).toBe('b');
  });
  it('the time already spent is not given back', async () => {
    let t = 0;
    const gm = createEngineGame({ bot: scriptedBot(['e7e5']), color: 'w', base: 60, inc: 0, now: () => t });
    gm.start(); t = 10000; gm.move('e2e4'); await flush();
    t = 25000;
    expect(gm.takeback()).toBe(true);
    expect(gm.state.white_ms).toBe(35000); // 10 s for the move, 15 s of thinking after the engine's answer
    expect(gm.state.black_ms).toBeLessThanOrEqual(60000);
    expect(gm.state.last_move_ms).toBe(25000);
  });
});

describe('takeback: pause after «no»', () => {
  it('cannot ask again for 10 s after a refusal, then can', async () => {
    let t = 0;
    const gm = createEngineGame({ bot: scriptedBot(['e7e5']), color: 'w', takebacks: null, now: () => t });
    gm.start(); gm.move('e2e4'); await flush();
    gm.takebackAsk('a'); t = 1000;
    gm.takebackAnswer('a', false);
    expect(gm.takebackInfo()).toMatchObject({ can: false, wait: 10 });
    expect(gm.takebackAsk('b')).toBe(false);
    t = 6000; expect(gm.takebackInfo()).toMatchObject({ can: false, wait: 5 });
    t = 11000; expect(gm.takebackInfo()).toMatchObject({ can: true, wait: 0 });
    expect(gm.takebackAsk('b')).toBe(true);
  });
});

describe('lesson messages for the takeback request', () => {
  it('a request from a student is checked', () => {
    expect(parseStudentMsg('tbq', { k: 's1abc', g: 'e1234', ply: 4, n: 'Аян' })).toEqual({ t: 'tbq', k: 's1abc', g: 'e1234', ply: 4, n: 'Аян' });
    expect(parseStudentMsg('tbq', { k: '', g: 'x', ply: 1 })).toBeNull();
    expect(parseStudentMsg('tbq', { k: 'a', g: 'x', ply: -3 })).toBeNull();
    expect(parseStudentMsg('tbq', { k: 'a', g: 'x', ply: 'many' })).toBeNull();
  });
  it('the answer of the coach is checked', () => {
    expect(parseCoachMsg('tba', { k: 's1abc', g: 'e1', ok: true })).toEqual({ t: 'tba', k: 's1abc', g: 'e1', ok: true });
    expect(parseCoachMsg('tba', { k: 's1abc', g: 'e1', ok: 'yes' })).toBeNull();
    expect(parseCoachMsg('tba', { g: 'e1', ok: true })).toBeNull();
  });
});

describe('preview of a task position', () => {
  it('who moves and the orientation', () => {
    expect(previewInfo({ startFen: START })).toMatchObject({ turn: 'w', flipped: false, label: 'Ходят белые' });
    expect(previewInfo({ startFen: '4k3/8/8/8/8/8/4P3/4K3 b - - 0 1' })).toMatchObject({ turn: 'b', flipped: true, label: 'Ходят чёрные' });
  });
  it('a broken position gives nothing (no crash)', () => {
    expect(previewInfo({})).toBeNull();
    expect(previewInfo({ startFen: 'garbage' })).toBeNull();
    expect(previewInfo(null)).toBeNull();
  });
});

describe('book page', () => {
  it('scan items remember the page and the book file', () => {
    const r = { id: '4:0', page: 4, index: 0, fen: START, side: 'w', task: true, valid: true, status: 'confirmed' };
    const [it] = scanItemsFrom([r], 'Книга (скан)', 'Книга.pdf|123');
    expect(it).toMatchObject({ srcPage: 5, fp: 'Книга.pdf|123' });
    expect(scanItemsFrom([r], 'Книга (скан)')[0].fp).toBeUndefined();
  });
  it('the panel is for own books with a page only', () => {
    expect(hasBookPage({ id: 'b' }, { id: 'i', srcPage: 7 })).toBe(true);
    expect(hasBookPage({ id: 'b', remote: { setId: 's' } }, { id: 'i', srcPage: 7 })).toBe(false); // a coach's set
    expect(hasBookPage({ id: 'b' }, { id: 'i' })).toBe(false);
    expect(hasBookPage(null, { srcPage: 3 })).toBe(false);
  });
  it('pages to render are grouped by book file, once each', () => {
    expect(pagesByFile([{ fp: 'a', srcPage: 3 }, { fp: 'a', srcPage: 3 }, { fp: 'a', srcPage: 1 }, { fp: 'b', srcPage: 9 }, { srcPage: 4 }, { fp: 'a' }]))
      .toEqual({ a: [3, 1], b: [9] });
  });
  it('parseBook reports where each game starts (to find its page)', () => {
    const pos = [];
    const items = parseBook('Intro text.\n\n1. e4 e5 2. Nf3 Nc6 3. Bb5 a6 *\n\nMore.\n\n1. d4 d5 2. c4 e6 3. Nc3 Nf6 *', { posOut: pos });
    expect(items).toHaveLength(2);
    expect(pos).toHaveLength(2);
    expect(pos[0]).toBeLessThan(pos[1]);
  });
  it('a backup keeps the page and the file key of an item', () => {
    const { book: b } = sanitizeBook({ id: 'b1', name: 'K', created: 1, items: [{ id: 'i1', type: 'puzzle', title: 't', startFen: START, text: '', plies: 0, srcPage: 12, fp: 'f.pdf|9' }] });
    expect(b.items[0]).toMatchObject({ srcPage: 12, fp: 'f.pdf|9' });
  });
});
