// The games of a scan read in workers (scan/games-run.js): the same games as on this thread, in the
// same order, whatever worker is ready first; a broken worker loses nothing; a reading that was
// stopped goes on from what was saved. Made-up games and names only.
import { describe, it, expect, vi } from 'vitest';
import { readTextGames, localReader } from '../src/scan/text-games.js';
import { workerReader, BROKEN } from '../src/scan/games-run.js';
import { createReading, readingProgress } from '../src/ui/scan-review.js';
import { headerMark } from '../src/scan/page-text.js';
import { Chess } from '../src/core/chess.js';

vi.setConfig({ testTimeout: 60000 });

const LINES = [
  ['e4', 'e5', 'Nf3', 'Nc6', 'Bb5', 'a6', 'Ba4', 'Nf6', 'O-O', 'Be7', 'Re1', 'b5', 'Bb3', 'd6', 'c3', 'O-O', 'h3', 'Na5', 'Bc2', 'c5', 'd4', 'Qc7'],
  ['d4', 'd5', 'c4', 'e6', 'Nc3', 'Nf6', 'Bg5', 'Be7', 'e3', 'O-O', 'Nf3', 'Nbd7', 'Rc1', 'c6', 'Bd3', 'h6', 'Bh4', 'dxc4', 'Bxc4', 'b5', 'Bd3', 'a6'],
  ['e4', 'c5', 'Nf3', 'd6', 'd4', 'cxd4', 'Nxd4', 'Nf6', 'Nc3', 'a6', 'Be2', 'e5', 'Nb3', 'Be7', 'O-O', 'O-O', 'Be3', 'Be6', 'f3', 'Nbd7', 'Qd2', 'b5']
];
const NAMES = [['Sokol', 'Gorn'], ['Vetrov', 'Lipa'], ['Ozer', 'Kamen'], ['Belov', 'Rys'], ['Yasen', 'Klen'], ['Voron', 'Filin']];
// a book of six games, one page each, a diagram after move 4
function book() {
  const pages = [], R = [];
  NAMES.forEach((w, page) => {
    const sans = LINES[page % 3], c = new Chess(); let text = headerMark({ White: 'A. ' + w[0], Black: 'B. ' + w[1] });
    sans.forEach((m, i) => { text += (i % 2 ? ' ' : ' ' + (i / 2 + 1) + '. ') + m; c.move(m); if (i === 7) { text += ' ⓓ0'; R.push({ id: page + ':0', page, index: 0, fen: c.fen(), side: 'w', sideKnown: true, valid: true, status: 'new' }); } });
    pages.push({ page, text: text + ' 1-0' });
  });
  return { pages, R };
}
const bare = (games) => games.map((g) => Object.assign({}, g, { ms: 0 }));
// a worker without a thread: what goes in and out is copied, as postMessage does
function fakeLane(log, breakAt = () => false) {
  const rd = localReader(); let gone = false;
  return { close() { gone = true; log.push('close'); }, async ask(msg) {
    const m = structuredClone(msg); log.push(m.job + (m.i ?? ''));
    if (gone || breakAt(m)) throw new Error(BROKEN);
    if (m.job === 'plan') return structuredClone(await rd.plan(m.pages, m.results, m.fixes));
    await new Promise((ok) => setTimeout(ok, m.i % 2 ? 1 : 30)); // the later ones are ready first
    return structuredClone(await rd.read(m.i));
  } };
}

describe('the games read in workers', () => {
  it('are the same and in the same order as on this thread', async () => {
    const b = book(), one = {}, many = {}, log = [];
    const a = await readTextGames(b.pages, b.R, one), c = await readTextGames(b.pages, b.R, many, { reader: workerReader({ lanes: 3, open: () => fakeLane(log) }) });
    expect(a.games.length).toBe(6);
    expect(bare(c.games)).toEqual(bare(a.games));
    expect(Object.keys(many.tcache).sort()).toEqual(Object.keys(one.tcache).sort());
    expect(log.filter((x) => x === 'plan').length).toBe(3);
    expect(log.filter((x) => x === 'close').length).toBe(3);
  });
  it('one worker makes the plan when nothing is to be read again', async () => {
    const b = book(), st = {}, log = [];
    await readTextGames(b.pages, b.R, st);
    const again = await readTextGames(b.pages, b.R, st, { reader: workerReader({ lanes: 3, open: () => fakeLane(log) }) });
    expect(again.read).toBe(0);
    expect(again.games.length).toBe(6);
    expect(log).toEqual(['plan', 'close']);
  });
  it('a worker that does not load, or breaks half way, loses nothing', async () => {
    const b = book(), want = bare((await readTextGames(b.pages, b.R, {})).games);
    for (const br of [() => true, (m) => m.job === 'read' && m.i === 2, (m) => m.job === 'read']) {
      const got = await readTextGames(b.pages, b.R, {}, { reader: workerReader({ lanes: 3, open: () => fakeLane([], br) }) });
      expect(bare(got.games)).toEqual(want);
    }
    const none = await readTextGames(b.pages, b.R, {}, { reader: workerReader({ lanes: 3, open: () => null }) });
    expect(bare(none.games)).toEqual(want);
  });
  it('an error in the reading itself is told, not hidden', async () => {
    const b = book(), lane = () => ({ close() {}, async ask(m) { if (m.job === 'plan') return ['a', 'b']; throw new Error('bad'); } });
    await expect(readTextGames(b.pages, b.R, {}, { reader: workerReader({ lanes: 2, open: lane }) })).rejects.toThrow('bad');
  });
});

describe('a reading broken off', () => {
  it('goes on from what was read, and there are no doubles', async () => {
    const b = book(), st = {}; let n = 0, saved = null;
    await expect(readTextGames(b.pages, b.R, st, { kept: () => { saved = structuredClone(st); }, pause: async () => { if (++n > 3) throw new Error('closed'); } })).rejects.toThrow('closed');
    expect(Object.keys(saved.tcache).length).toBe(3);
    const res = await readTextGames(b.pages, b.R, saved), whole = await readTextGames(b.pages, b.R, {});
    expect(res.read).toBe(whole.read - 3);
    expect(bare(res.games)).toEqual(bare(whole.games));
  });
  it('two parts with the same words keep their own games', async () => {
    const st = {}, rd = { lanes: 1, async plan() { return ['k', 'x', 'k']; }, async read(i) { return [{ id: 'g' + i, members: [], lines: [] }]; }, close() {} };
    expect((await readTextGames([], [], st, { reader: rd })).games.map((g) => g.id)).toEqual(['g0', 'g1', 'g2']);
  });
  it('stop() ends it without an error', async () => {
    const b = book(), o = { state: { results: b.R, done: b.pages.map((p) => p.page) }, save() {}, pageText: async (p) => (b.pages[p] ? b.pages[p].text : null), addToBook: () => { throw new Error('nothing may be saved'); } };
    const rd = createReading(o); rd.ui = { progress: () => rd.stop() };
    expect(await rd.read()).toBeUndefined();
    expect(rd.V.textBusy).toBe(false);
  });
});

describe('the line under a finished scan', () => {
  it('says the step, how many are ready and how long is left', () => {
    let t = 0; const say = readingProgress(() => t);
    expect(say({ textProgress: [0, 40] })).toBe('Собираю партии книги. Шаг 1 из 2: читаю партии, готово 0 из 40.');
    for (let i = 1; i <= 20; i++) { t += 9000; say({ textProgress: [i, 40] }); }
    expect(say({ textProgress: [20, 40] })).toBe('Собираю партии книги. Шаг 1 из 2: читаю партии, готово 20 из 40, осталось ≈ 3 мин.');
    expect(say({ textProgress: null, compare: [1, 9] })).toBe('Собираю партии книги. Шаг 2 из 2: сверяю партии с диаграммами, готово 1 из 9.');
    expect(say({})).toBe('Собираю партии книги…');
  });
});
