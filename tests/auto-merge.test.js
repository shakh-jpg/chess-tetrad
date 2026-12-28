// Games merged without the question (scan/games.js autoMerge, 23.12): only when every diagram met
// the moves; the coach's answers win. Made-up games only.
import { describe, it, expect } from 'vitest';
import { scanGroups, autoMerge, settleMerged, carryMerged, keptGames, allMet, mergeGroup, splitGroup, splitAt, joinPrevious, unrefuse } from '../src/scan/games.js';
import { readTextGames, applyTextGames } from '../src/scan/text-games.js';
import { readGameMoves } from '../src/scan/game-moves.js';
import { scanUpdate, mergeScanItems, gameItemFrom } from '../src/scan/to-items.js';
import { Chess } from '../src/core/chess.js';

const SANS = ['e4', 'e5', 'Nf3', 'Nc6', 'Bb5', 'a6', 'Ba4', 'Nf6', 'O-O', 'Be7', 'Re1', 'b5', 'Bb3', 'd6'];
// a game with diagrams after plies 4, 8 and 14 on two pages
function book(extra) {
  const c = new Chess(), fens = [];
  SANS.forEach((m, i) => { c.move(m); if (i === 3 || i === 7 || i === 13) fens.push(c.fen()); });
  const R = fens.map((f, i) => Object.assign({ id: (i ? 1 : 0) + ':' + (i ? i - 1 : 0), page: i ? 1 : 0, index: i ? i - 1 : 0, fen: f, side: f.split(' ')[1], sideKnown: true, valid: true, status: 'new' }, extra));
  const pages = [
    { page: 0, text: 'ⓗ 1. e4 e5 2. Nf3 Nc6 ⓓ0 3. Bb5 a6' },
    { page: 1, text: '4. Ba4 Nf6 ⓓ0 5. O-O Be7 6. Re1 b5 7. Bb3 d6 ⓓ1 ⓡ' }
  ];
  return { R, pages, state: {} };
}
async function read(b) { applyTextGames(b.R, (await readTextGames(b.pages, b.R, b.state)).games, [0, 1]); }
const saved = (b) => { const bk = { items: [] }; return { bk, sync(list) { const u = scanUpdate(list || b.R, b.R, 'Книга'); return mergeScanItems(bk, u.items, u.remove); } }; };

describe('a game read from the text', () => {
  it('is merged by itself when every diagram met the moves, and saved once', async () => {
    const b = book(); await read(b);
    expect(scanGroups(b.R)[0].merged).toBe(false);
    expect(autoMerge(b.R)).toHaveLength(1);
    const g = scanGroups(b.R)[0];
    expect([g.merged, g.byApp, g.auto]).toEqual([true, true, false]);
    expect(autoMerge(b.R)).toHaveLength(0); // nothing new
    expect(scanGroups(b.R)[0].merged).toBe(true);
    // nothing goes to the book before a position is confirmed
    const s = saved(b); s.sync(); expect(s.bk.items).toHaveLength(0);
    b.R[1].status = 'confirmed'; settleMerged(b.R); s.sync(); s.sync();
    expect(s.bk.items.map((x) => x.type)).toEqual(['game']);
    expect(scanGroups(b.R)[0].byApp).toBe(false); // as good as confirmed now
    expect(b.R.every((r) => r.game === scanGroups(b.R)[0].id)).toBe(true);
  });
  it('is asked about when a diagram was not reached (also when the reading started again there)', async () => {
    const b = book();
    b.pages[1].text = '4. Ba4 Nf6 ⓓ0 %%% %%% %%% %%% %%% %%% ⓓ1 8. c3 O-O 9. h3 ⓡ'; await read(b);
    const g = scanGroups(b.R).find((x) => x.members.length === 3);
    expect(g).toBeTruthy();
    expect(allMet(g)).toBe(false);
    expect(autoMerge(b.R)).toHaveLength(0);
    expect(scanGroups(b.R)[0].merged).toBe(false);
    // one that broke at a diagram counts it as found, but it is not met
    const t = { start: 'start', main: 8, timedOut: false, lines: [{}, { rid: 'b' }], keys: { a: { line: 0, path: ['e4'] }, b: { line: 1, path: [] } } };
    expect(allMet({ id: 'x', members: [{ id: 'a' }, { id: 'b' }], text: t })).toBe(false);
    expect(allMet({ id: 'x', members: [{ id: 'a' }], text: Object.assign({}, t, { lines: [{}] }) })).toBe(true);
    expect(allMet({ id: 'x', members: [{ id: 'a' }], text: Object.assign({}, t, { lines: [{}], timedOut: true }) })).toBe(false);
  });
  it('stays refused after the text is read again, and even when a reading finds no game there', async () => {
    const b = book(); await read(b); autoMerge(b.R);
    splitGroup(scanGroups(b.R)[0]);
    autoMerge(b.R); expect(scanGroups(b.R)).toHaveLength(0);
    b.state = {}; await read(b); autoMerge(b.R);
    expect(scanGroups(b.R)).toHaveLength(0);
    applyTextGames(b.R, [], [0, 1]); // no game this time
    expect(b.R.every((r) => r.game === 'no')).toBe(true);
    // the diagram links take over: suggested at most, never merged by themselves
    b.R.forEach((r) => { r.rd = 'links'; }); readGameMoves(b.R, b.pages);
    expect(allMet(scanGroups(b.R)[0])).toBe(true);
    expect(autoMerge(b.R)).toHaveLength(0);
    // and back; «Предложить снова» lifts the refusal
    b.R.forEach((r) => { delete r.rd; }); await read(b); autoMerge(b.R);
    expect(scanGroups(b.R)).toHaveLength(0);
    unrefuse(b.R, b.R[0]);
    expect(autoMerge(b.R)).toHaveLength(1);
  });
  it('«Отделить отсюда»: the cut stays, no game goes over it', async () => {
    const b = book(); await read(b); autoMerge(b.R);
    splitAt(b.R[1]); await read(b); autoMerge(b.R);
    scanGroups(b.R).forEach((g) => expect(g.members.slice(1).every((r) => r.join !== 'no')).toBe(true));
    expect(scanGroups(b.R).some((g) => g.members.includes(b.R[0]) && g.members.includes(b.R[1]))).toBe(false);
    // the lone first diagram may be what an old «Не объединять» left: asked
    const lone = scanGroups(b.R).find((g) => g.members[0] === b.R[0]);
    if (lone) expect(lone.merged).toBe(false);
  });
  it('diagrams confirmed one by one before do not stop it; the game is not confirmed by that', async () => {
    const b = book({ status: 'confirmed' }); await read(b);
    expect(autoMerge(b.R)).toHaveLength(1);
    settleMerged(b.R, []); // nothing confirmed with the game on the screen
    expect(scanGroups(b.R)[0]).toMatchObject({ merged: true, byApp: true });
    settleMerged(b.R, [b.R[1]]);
    expect(scanGroups(b.R)[0]).toMatchObject({ merged: true, byApp: false });
  });
  it('a scrap of less than two moves is not merged by itself', async () => {
    const c = new Chess(); c.move('e4'); c.move('e5');
    const b = { R: [{ id: '0:0', page: 0, index: 0, fen: c.fen(), side: 'w', sideKnown: true, valid: true, status: 'new' }], pages: [{ page: 0, text: 'ⓗ 1. e4 e5 ⓓ0 ⓡ' }], state: {} };
    await read(b);
    expect(autoMerge(b.R)).toHaveLength(0);
  });
  it('one confirmed before the reading ended becomes part of the game, not a second record', async () => {
    const b = book(), s = saved(b);
    b.R[0].status = 'confirmed'; s.sync([b.R[0]]);
    expect(s.bk.items.map((x) => x.type)).toEqual(['puzzle']);
    await read(b); autoMerge(b.R); settleMerged(b.R); s.sync();
    expect(s.bk.items.map((x) => x.type)).toEqual(['game']);
  });
});

describe('a game read by the diagram links', () => {
  function links() { const b = book(); readGameMoves(b.R, b.pages); return b; }
  it('is merged by itself when every link meets its diagram', () => {
    const b = links();
    expect(autoMerge(b.R)).toHaveLength(1);
    expect(scanGroups(b.R)[0].byApp).toBe(true);
    b.R[2].status = 'confirmed'; settleMerged(b.R);
    expect(b.R.slice(1).every((r) => r.join === 'yes')).toBe(true);
  });
  it('is asked about without moves, with a link that fails, or one with made-up moves only', () => {
    const none = book();
    expect(scanGroups(none.R)).toHaveLength(1);
    expect(autoMerge(none.R)).toHaveLength(0);
    const bad = links(); bad.R[2].seg = Object.assign({}, bad.R[2].seg, { ok: false });
    expect(autoMerge(bad.R)).toHaveLength(0);
    const made = links(); made.R[1].seg.moves.forEach((m) => { m.how = 'ins'; m.sure = false; });
    expect(autoMerge(made.R)).toHaveLength(0);
    const stale = links(); stale.R[1].seg.stale = true;
    expect(autoMerge(stale.R)).toHaveLength(0);
  });
  it('a mark left from an earlier reading does not merge a changed group', () => {
    const b = links(); autoMerge(b.R);
    b.R[2].status = 'skipped';
    expect(scanGroups(b.R)[0].merged).toBe(false);
  });
  it('split, then opened again: stays split; joined by hand: merged', () => {
    const b = links(); autoMerge(b.R);
    splitGroup(scanGroups(b.R)[0]);
    const again = JSON.parse(JSON.stringify(b.R));
    expect(autoMerge(again)).toHaveLength(0);
    expect(scanGroups(again)).toHaveLength(0);
    joinPrevious(again[1], again[0]);
    expect(scanGroups(again)[0].members.map((r) => r.id)).toEqual(['0:0', '1:0']);
    expect(scanGroups(again)[0].merged).toBe(true);
  });
  it('an old scan: single text game next to an old «Не объединять» is asked about', async () => {
    const b = book(); b.R[1].join = 'no'; b.R[2].join = 'no'; // the answer as older versions stored it
    await read(b);
    expect(autoMerge(b.R)).toHaveLength(0);
  });
  it('its doubtful moves are marked in the record', () => {
    const b = links(); b.R[1].seg.moves[1].sure = false;
    const it0 = gameItemFrom({ id: 'x', members: b.R }, 'Книга');
    expect(it0.doubt).toHaveLength(1);
    expect(it0.doubt[0].line).toBe(-1);
    expect(it0.doubt[0].path).toEqual(SANS.slice(0, 6));
  });
});

describe('a game already in the book', () => {
  it('the other reading takes over: the coach\'s merge is carried, a mere automatic one is not', async () => {
    const b = book(); await read(b); mergeGroup(scanGroups(b.R)[0]);
    const before = scanGroups(b.R);
    b.R.forEach((r) => { r.rd = 'links'; });
    expect(scanGroups(b.R)[0].merged).toBe(false);
    carryMerged(before, b.R);
    expect(scanGroups(b.R)[0].merged).toBe(true);
    const a = book(); await read(a); autoMerge(a.R);
    const was = scanGroups(a.R);
    a.R.forEach((r) => { r.rd = 'links'; }); carryMerged(was, a.R);
    expect(scanGroups(a.R)[0].merged).toBe(false);
  });
  it('is kept when a reading alone took it apart, not when the coach did', async () => {
    const b = book({ status: 'confirmed' }); await read(b); mergeGroup(scanGroups(b.R)[0]);
    const before = scanGroups(b.R);
    b.R.forEach((r) => { delete r.game; });
    expect(keptGames(before, scanGroups(b.R))).toHaveLength(1);
    b.R[1].join = 'no';
    expect(keptGames(before, scanGroups(b.R))).toHaveLength(0);
    delete b.R[1].join; b.R[1].status = 'skipped';
    expect(keptGames(before, scanGroups(b.R))).toHaveLength(0);
  });
});
