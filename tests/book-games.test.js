// One annotated game shown in several diagrams of a book: the reachability check (scan/same-game.js),
// the grouping on the review screen (scan/games.js), the 'game' item with key positions
// (scan/to-items.js), and what other parts of the app do with it (backup, PGN, sets).
import { describe, it, expect } from 'vitest';
import { reachable, parseFen, pawnShift } from '../src/scan/same-game.js';
import {
  scanGroups, groupOf, previousOf, mergeGroup, splitGroup, splitAt, joinPrevious, changedDiagrams,
  pagesLabel, numbersLabel, chainable
} from '../src/scan/games.js';
import { scanUpdate, mergeScanItems, gameItemFrom, scanItemsFrom } from '../src/scan/to-items.js';
import { keyCount, keySource, storeKeyText, keyPage, itemPages, keyBarHTML, keyLabel, clampKey } from '../src/ui/key-positions.js';
import { sanitizeItem, pgnsOf } from '../src/ui/backup.js';
import { setFromBook, expandKeys } from '../src/sync/model.js';
import { pagesByFile } from '../src/pdf-import/page-images.js';

// Ruy Lopez: after 3...a6, after 8...O-O, after 10.d4 Bd7 (the same game)
const RUY_A = 'r1bqkbnr/1ppp1ppp/p1n5/1B2p3/4P3/5N2/PPPP1PPP/RNBQK2R w KQkq - 0 4';
const RUY_B = 'r1bq1rk1/2p1bppp/p1np1n2/1p2p3/4P3/1BP2N2/PP1P1PPP/RNBQR1K1 w - - 0 9';
const RUY_C = 'r2q1rk1/2pbbppp/p1np1n2/1p2p3/3PP3/1BP2N1P/PP3PP1/RNBQR1K1 w - - 0 11';
// the next game of the book starts with the same opening (Ruy Lopez after 3.Bb5)
const RUY_NEXT = 'r1bqkbnr/pppp1ppp/2n5/1B2p3/4P3/5N2/PPPP1PPP/RNBQK2R b KQkq - 3 3';
// a back-rank puzzle (a task «?» of the book)
const TASK = '6k1/5ppp/8/8/8/8/5PPP/3R2K1 w - - 0 1';

describe('same game: can B follow A?', () => {
  it('reads FEN placement', () => {
    const p = parseFen(RUY_A);
    expect(p.cells.b5).toBe('wB');
    expect(p.cells.a6).toBe('bP');
    expect(p.side).toBe('w');
    expect(p.castling).toBe('KQkq');
    expect(parseFen('8/8/8 w - -')).toBeNull();
    expect(parseFen('9/8/8/8/8/8/8/8 w - -')).toBeNull();
  });
  it('later positions of one game are reachable, earlier ones are not', () => {
    expect(reachable(RUY_A, RUY_B)).toEqual({ ok: true, why: '' });
    expect(reachable(RUY_B, RUY_C).ok).toBe(true);
    expect(reachable(RUY_A, RUY_C).ok).toBe(true);
    expect(reachable(RUY_B, RUY_A).ok).toBe(false); // castled king goes back, pawns go back
    expect(reachable(RUY_C, RUY_B)).toEqual({ ok: false, why: 'pawns' });
  });
  it('two different games with the same opening: the new game has pawns back home', () => {
    expect(reachable(RUY_C, RUY_NEXT)).toEqual({ ok: false, why: 'pawns' });
    // and an endgame followed by the next game's opening: material grows
    expect(reachable('8/5pk1/6p1/8/8/6P1/5PK1/8 w - - 0 40', RUY_NEXT).ok).toBe(false);
  });
  it('limitation: a different game whose pieces only moved forward looks reachable (the coach splits it)', () => {
    // 1.e4 e5 2.Nf3 Nc6 3.Bb5 then (another game) 1.e4 e5 2.Nf3 Nc6 3.Bc4 Bc5: pieces may wander
    expect(reachable(RUY_NEXT, 'r1bqk1nr/pppp1ppp/2n5/2b1p3/2B1P3/5N2/PPPP1PPP/RNBQK2R w KQkq - 4 4').ok).toBe(true);
  });
  it('identical placement is not a new position (side to move does not matter)', () => {
    expect(reachable(RUY_A, RUY_A).why).toBe('same');
    expect(reachable(RUY_A, RUY_A.replace(' w ', ' b ')).why).toBe('same');
  });
  it('promotion: a new queen needs a pawn that is gone', () => {
    expect(reachable('8/P7/8/8/8/8/k7/4K3 w - - 0 1', 'Q7/8/8/8/8/8/k7/4K3 b - - 0 1').ok).toBe(true);
    expect(reachable('8/P7/8/8/8/8/k7/4K3 w - - 0 1', 'Q7/P7/8/8/8/8/k7/4K3 b - - 0 1')).toEqual({ ok: false, why: 'pieces' });
    // a second queen with no pawn missing
    expect(reachable('3qk3/8/8/8/8/8/8/3QK3 w - - 0 1', '3qk3/8/8/8/8/8/Q7/3QK3 w - - 0 1').why).toBe('pieces');
    // black promotes too (pawn gone downward)
    expect(reachable('4k3/8/8/8/8/8/p7/4K3 b - - 0 1', '4k3/8/8/8/8/8/8/n3K3 w - - 0 1').ok).toBe(true);
  });
  it('bishops keep their square colour (a dark-squared bishop cannot appear from nowhere)', () => {
    // white bishop on f1 (light) -> a bishop on c1 (dark) without a promotion
    expect(reachable('4k3/8/8/8/8/8/8/4KB2 w - - 0 1', '4k3/8/8/8/8/8/8/2B1K3 w - - 0 1').why).toBe('pieces');
    expect(reachable('4k3/8/8/8/8/8/8/4KB2 w - - 0 1', '4k3/8/8/8/8/8/1B6/4K3 w - - 0 1').why).toBe('pieces'); // b2 is dark too
    expect(reachable('4k3/8/8/8/8/8/8/4KB2 w - - 0 1', '4k3/8/8/8/8/8/4B3/4K3 w - - 0 1').ok).toBe(true); // e2 is light
  });
  it('captures change pawn files: one file per captured unit and per rank', () => {
    const a = '4k3/8/8/3n4/4P3/8/8/4K3 w - - 0 1';
    expect(reachable(a, '4k3/8/8/3P4/8/8/8/4K3 b - - 0 1').ok).toBe(true); // exd5, the knight gone
    expect(reachable(a, '4k3/8/8/3P4/8/8/n7/4K3 b - - 0 1')).toEqual({ ok: false, why: 'pawns' }); // no capture
    // two files need two captures: only one black unit is gone
    expect(reachable('4k3/8/8/3n4/2b1P3/8/8/4K3 w - - 0 1', '4k3/8/2P5/8/2b5/8/8/4K3 b - - 0 1').why).toBe('pawns');
    // with two captures it is possible: exd5, dxc6
    expect(reachable('4k3/8/2b5/3n4/4P3/8/8/4K3 w - - 0 1', '4k3/8/2P5/8/8/8/8/4K3 b - - 0 1').ok).toBe(true);
    // a pawn cannot move sideways further than it advanced
    expect(pawnShift([[4, 4]], [[2, 5]], 'w')).toBe(Infinity);
    expect(pawnShift([[4, 4]], [[3, 5]], 'w')).toBe(1);
  });
  it('pawns go only forward (white up, black down)', () => {
    expect(reachable('4k3/8/8/3p4/8/8/8/4K3 b - - 0 1', '4k3/8/3p4/8/8/8/8/4K3 w - - 0 1').why).toBe('pawns');
    expect(reachable('4k3/8/3p4/8/8/8/8/4K3 b - - 0 1', '4k3/8/8/3p4/8/8/8/4K3 w - - 0 1').ok).toBe(true);
    expect(reachable('4k3/8/8/8/3P4/8/8/4K3 w - - 0 1', '4k3/8/8/8/8/3P4/8/4K3 w - - 0 1').why).toBe('pawns');
  });
  it('a castling right the FEN dropped does not come back; guessed rights (scans) never break a game', () => {
    const lostK = 'r3k2r/p7/8/8/8/8/8/R3K2R w Qkq - 0 1';
    expect(reachable(lostK, 'r3k2r/8/p7/8/8/8/8/R3K2R w KQkq - 0 1').why).toBe('castling');
    expect(reachable(lostK, 'r3k2r/8/p7/8/8/8/8/R3K2R w Qkq - 0 1').ok).toBe(true);
    // the king walked away and came back: rights guessed from the placement of both diagrams
    expect(reachable('r3k2r/p7/8/8/8/8/4K3/R6R w kq - 0 1', 'r3k2r/8/p7/8/8/8/8/R3K2R w KQkq - 0 1').ok).toBe(true);
  });
  it('broken input', () => {
    expect(reachable('nonsense', RUY_A).why).toBe('invalid');
    expect(reachable('8/8/8/8/8/8/8/8 w - - 0 1', RUY_A).why).toBe('invalid'); // no kings
  });
});

// results of a scan: page (0-based), index on the page
const d = (id, page, index, fen, extra) => ({ id, page, index, fen, side: fen.split(' ')[1], task: false, valid: true, ...extra });
function bookScan() {
  return [
    d('0:0', 44, 0, RUY_A),
    d('1:0', 45, 0, RUY_B),
    d('1:1', 45, 1, TASK, { task: true }), // a puzzle «?» between the game's diagrams
    d('2:0', 46, 0, '8/8/8/8/8/8/8/8 w - - 0 1', { valid: false }), // unreadable board
    d('3:0', 47, 0, RUY_C),
    d('4:0', 48, 0, RUY_NEXT) // the next game
  ];
}

describe('grouping diagrams into games', () => {
  it('consecutive reachable diagrams form a suggested game; tasks and bad boards stay apart and do not break it', () => {
    const R = bookScan(), gs = scanGroups(R);
    expect(gs).toHaveLength(1);
    expect(gs[0].members.map((r) => r.id)).toEqual(['0:0', '1:0', '3:0']);
    expect(gs[0].merged).toBe(false);
    expect(gs[0].auto).toBe(true);
    expect(gs[0].id).toBe('0:0');
    expect(groupOf(gs, '1:1')).toBeNull();
    expect(groupOf(gs, '4:0')).toBeNull();
    expect(chainable(R[2])).toBe(false);
    expect(pagesLabel(gs[0].members)).toBe('стр. 45–48');
    expect(numbersLabel(R, gs[0].members)).toBe('1, 2, 5');
    expect(numbersLabel(R, R.slice(0, 3))).toBe('1–3');
  });
  it('order is by page and diagram, not by the order found', () => {
    const R = bookScan().reverse();
    expect(scanGroups(R)[0].members.map((r) => r.id)).toEqual(['0:0', '1:0', '3:0']);
  });
  it('a chain breaks where the next diagram is not reachable, and a new chain can start there', () => {
    const R = [d('a', 1, 0, RUY_A), d('b', 2, 0, RUY_C), d('c', 3, 0, RUY_NEXT), d('e', 4, 0, 'r1bqkb1r/pppp1ppp/2n2n2/1B2p3/4P3/5N2/PPPP1PPP/RNBQ1RK1 b kq - 5 4')];
    const gs = scanGroups(R);
    expect(gs.map((g) => g.members.map((r) => r.id))).toEqual([['a', 'b'], ['c', 'e']]);
  });
  it('skipped diagrams are not part of a game', () => {
    const R = bookScan(); R[1].status = 'skipped';
    expect(scanGroups(R)[0].members.map((r) => r.id)).toEqual(['0:0', '3:0']);
  });
  it('«Объединить», «Не объединять», «Отделить отсюда», «Присоединить к предыдущей»', () => {
    const R = bookScan();
    let g = scanGroups(R)[0];
    mergeGroup(g);
    g = scanGroups(R)[0];
    expect(g.merged).toBe(true);
    expect(g.auto).toBe(false);

    splitAt(R[4]); // the third position starts its own record
    let gs = scanGroups(R);
    expect(gs).toHaveLength(1);
    expect(gs[0].members.map((r) => r.id)).toEqual(['0:0', '1:0']);
    expect(gs[0].merged).toBe(true);

    expect(previousOf(R, R[4]).id).toBe('1:0');
    expect(joinPrevious(R[4])).toBe(true);
    expect(scanGroups(R)[0].members).toHaveLength(3);
    // the coach may join even what the check finds impossible (the next game here)
    expect(joinPrevious(R[5])).toBe(true);
    expect(scanGroups(R)[0].members.map((r) => r.id)).toEqual(['0:0', '1:0', '3:0', '4:0']);
    // a task cannot be joined
    expect(joinPrevious(R[2])).toBe(false);

    splitGroup(scanGroups(R)[0]);
    gs = scanGroups(R);
    expect(gs).toHaveLength(0);
  });
  it('changedDiagrams: which diagrams need their book record rebuilt', () => {
    const R = bookScan();
    const before = scanGroups(R);
    expect(changedDiagrams(before, scanGroups(R))).toEqual([]);
    mergeGroup(scanGroups(R)[0]);
    const merged = scanGroups(R);
    expect(changedDiagrams(before, merged).sort()).toEqual(['0:0', '1:0', '3:0']); // suggestion -> game
    splitAt(R[4]);
    expect(changedDiagrams(merged, scanGroups(R)).sort()).toEqual(['0:0', '1:0', '3:0']);
  });
});

describe('the game record in the book', () => {
  function confirmedScan() {
    const R = bookScan();
    R.forEach((r) => { if (r.valid) r.status = 'confirmed'; });
    R[1].moves = '9. d4'; // moves read from the page text after the diagram
    return R;
  }
  it('one game item with the key positions in order and their pages; the separate puzzles go', () => {
    const R = confirmedScan();
    mergeGroup(scanGroups(R)[0]);
    const book = { items: [] };
    // before merging, the diagrams were added as puzzles
    mergeScanItems(book, scanItemsFrom(R, 'Книга'));
    expect(book.items.map((i) => i.id)).toEqual(['scan-44-0', 'scan-45-0', 'scan-45-1', 'scan-47-0', 'scan-48-0']);

    const up = scanUpdate(R.filter((r) => ['0:0', '1:0', '3:0'].includes(r.id)), R, 'Книга', 'fp1');
    expect(up.items).toHaveLength(1);
    const g = up.items[0];
    expect(g).toMatchObject({ id: 'scan-game-44-0', type: 'game', startFen: RUY_A, srcPage: 45, num: 1, fp: 'fp1', text: '', source: 'Книга, стр. 45–48' });
    expect(g.title).toBe('Партия, стр. 45–48 (позиций: 3)');
    expect(g.keys.map((k) => [k.page, k.num, k.fen])).toEqual([[45, 1, RUY_A], [46, 1, RUY_B], [48, 1, RUY_C]]);
    expect(g.keys[1].text).toBe('9. d4');
    expect(g.keys[0].text).toBeUndefined(); // key 0 = the item's own text
    // the puzzles of the diagrams and any older game record that started at a later diagram
    expect(up.remove.sort()).toEqual(['scan-44-0', 'scan-45-0', 'scan-47-0', 'scan-game-45-0', 'scan-game-47-0']);

    const res = mergeScanItems(book, up.items, up.remove);
    expect(res).toEqual({ added: 1, updated: 0, removed: 3 });
    expect(book.items.map((i) => i.id)).toEqual(['scan-game-44-0', 'scan-45-1', 'scan-48-0']);
    // the task between the diagrams stays a puzzle
    expect(book.items[1].type).toBe('puzzle');
  });
  it('saving twice updates the same record; the coach keeps the moves, comments and the title', () => {
    const R = confirmedScan();
    mergeGroup(scanGroups(R)[0]);
    const book = { items: [] };
    const touched = R.filter((r) => ['0:0', '1:0', '3:0'].includes(r.id));
    mergeScanItems(book, ...Object.values(scanUpdate(touched, R, 'Книга')));
    const g = book.items[0];
    g.title = 'Карпов — Каспаров';
    g.text = '4. Ba4 {мой комментарий}';
    g.keys[2].text = '11... Re8';
    g.stat = { n: 2 };
    const again = scanUpdate(touched, R, 'Книга');
    expect(mergeScanItems(book, again.items, again.remove)).toEqual({ added: 0, updated: 1, removed: 0 });
    expect(book.items).toHaveLength(1);
    expect(book.items[0]).toMatchObject({ title: 'Карпов — Каспаров', text: '4. Ba4 {мой комментарий}', stat: { n: 2 } });
    expect(book.items[0].keys[2].text).toBe('11... Re8');
    // a key position the coach corrected on the review screen gets the new position (its old moves do not fit)
    R[4].fen = RUY_C.replace('2pbbppp', '2p1bppp').replace('r2q1rk1', 'r1bq1rk1');
    const third = scanUpdate(touched, R, 'Книга');
    mergeScanItems(book, third.items, third.remove);
    expect(book.items[0].keys[2].text).toBe('');
  });
  it('a record the coach marked edited is neither replaced nor removed', () => {
    const R = confirmedScan();
    const book = { items: [] };
    mergeScanItems(book, scanItemsFrom(R, 'Книга'));
    book.items[0].edited = true;
    mergeGroup(scanGroups(R)[0]);
    const up = scanUpdate(R.filter((r) => r.status === 'confirmed'), R, 'Книга');
    mergeScanItems(book, up.items, up.remove);
    expect(book.items.map((i) => i.id)).toEqual(['scan-44-0', 'scan-game-44-0', 'scan-45-1', 'scan-48-0']);
  });
  it('splitting a merged game brings the separate puzzles back and removes the game', () => {
    const R = confirmedScan();
    mergeGroup(scanGroups(R)[0]);
    const book = { items: [] };
    const touched = R.filter((r) => r.status === 'confirmed');
    mergeScanItems(book, ...Object.values(scanUpdate(touched, R, 'Книга')));
    splitGroup(scanGroups(R)[0]);
    const up = scanUpdate(R.filter((r) => ['0:0', '1:0', '3:0'].includes(r.id)), R, 'Книга');
    mergeScanItems(book, up.items, up.remove);
    expect(book.items.map((i) => i.id)).toEqual(['scan-44-0', 'scan-45-0', 'scan-45-1', 'scan-47-0', 'scan-48-0']);
  });
  it('a merged game is written once one of its positions is confirmed; unconfirmed keys are marked', () => {
    const R = bookScan();
    mergeGroup(scanGroups(R)[0]);
    const touched = R.filter((r) => ['0:0', '1:0', '3:0'].includes(r.id));
    expect(scanUpdate(touched, R, 'К').items).toEqual([]);
    R[1].status = 'confirmed';
    const g = scanUpdate([R[1]], R, 'К').items[0];
    expect(g.id).toBe('scan-game-44-0');
    expect(g.unchecked).toBe(true);
    expect(g.title).toContain('не проверено');
    expect(g.keys.map((k) => !!k.unchecked)).toEqual([true, false, true]);
  });
  it('the game moves its first diagram: the old game record is removed', () => {
    const R = confirmedScan();
    mergeGroup(scanGroups(R)[0]);
    const book = { items: [] };
    mergeScanItems(book, ...Object.values(scanUpdate(R.filter((r) => r.status === 'confirmed'), R, 'К')));
    splitAt(R[1]); // now the game is 1:0 -> 3:0 (already 'yes'), the first diagram alone
    R[1].join = 'no'; R[4].join = 'yes';
    const up = scanUpdate(R.filter((r) => ['0:0', '1:0', '3:0'].includes(r.id)), R, 'К');
    mergeScanItems(book, up.items, up.remove);
    expect(book.items.map((i) => i.id)).toEqual(['scan-44-0', 'scan-game-45-0', 'scan-45-1', 'scan-48-0']);
  });
});

describe('key positions on the board', () => {
  const R = bookScan().map((r) => ({ ...r, status: 'confirmed' }));
  const game = gameItemFrom({ id: '0:0', members: [R[0], R[1], R[4]] }, 'Книга', 'fp');
  it('key 0 is the item itself, later keys have their own moves', () => {
    expect(keyCount(game)).toBe(3);
    expect(keyCount({ startFen: RUY_A })).toBe(0);
    expect(keySource(game, 0)).toEqual({ fen: RUY_A, text: '' });
    expect(keySource(game, 2).fen).toBe(RUY_C);
    expect(clampKey(game, 9)).toBe(2);
    expect(clampKey(game, -1)).toBe(0);
    const g = JSON.parse(JSON.stringify(game));
    storeKeyText(g, 1, '9. d4', 1); storeKeyText(g, 0, '4. Ba4', 1);
    expect(g.keys[1].text).toBe('9. d4');
    expect(g.text).toBe('4. Ba4');
    expect(g.plies).toBe(1);
  });
  it('the book page follows the key position', () => {
    expect(keyPage(game, 0)).toEqual({ page: 45, num: 1 });
    expect(keyPage(game, 2)).toEqual({ page: 48, num: 1 });
    expect(keyPage({ srcPage: 7, num: 2 }, 0)).toEqual({ page: 7, num: 2 });
    expect(itemPages(game)).toEqual([45, 46, 48]);
    expect(pagesByFile([game])).toEqual({ fp: [45, 46, 48] });
    expect(keyLabel(game, 1)).toBe('Позиция 2 из 3 · стр. 46');
  });
  it('the bar: one button per position, the current one pressed, arrows at the ends disabled', () => {
    const html = keyBarHTML(game, 0);
    expect((html.match(/class="btn kb-k/g) || []).length).toBe(3);
    expect(html).toContain('aria-pressed="true"');
    expect(html).toMatch(/data-key="-1" aria-label="Предыдущая позиция" disabled/);
    expect(keyBarHTML({ startFen: RUY_A }, 0)).toBe('');
    expect(keyBarHTML(game, 1, true)).toMatch(/kb-k on" data-key="1" aria-pressed="true" disabled/);
  });
});

describe('a game of book diagrams elsewhere in the app', () => {
  const R = bookScan().map((r) => ({ ...r, status: 'confirmed' }));
  R[1].moves = '9. d4';
  const game = gameItemFrom({ id: '0:0', members: [R[0], R[1], R[4]] }, 'Книга', 'fp');
  it('backup keeps the key positions and drops broken ones', () => {
    const c = sanitizeItem(JSON.parse(JSON.stringify(game)));
    expect(c.keys).toHaveLength(3);
    expect(c.keys[1]).toMatchObject({ fen: RUY_B, page: 46, num: 1, text: '9. d4' });
    const bad = JSON.parse(JSON.stringify(game));
    bad.keys[1].fen = 'nonsense'; bad.keys[2] = 5;
    expect(sanitizeItem(bad).keys).toBeUndefined(); // one valid key is not a game of keys
    bad.keys[2] = game.keys[2];
    expect(sanitizeItem(bad).keys.map((k) => k.page)).toEqual([45, 48]);
  });
  it('PGN export: one game per line (unread links: one per key position, its own FEN)', () => {
    const pgn = pgnsOf(game);
    expect(pgn.match(/\[Event /g)).toHaveLength(3);
    expect(pgn).toContain('позиция 2 из 3, стр. 46');
    expect(pgn).toContain('[FEN "' + RUY_B + '"]');
    expect(pgn).toContain('9. d4');
  });
  it('a set gets one game row per key position (no pages, no notes); puzzles stay as they are', () => {
    const pz = { type: 'puzzle', title: 'Задача', startFen: TASK, text: '' };
    expect(expandKeys([pz, game])).toHaveLength(4);
    const set = setFromBook({ name: 'Книга' }, [game, pz], {});
    expect(set.rows.map((r) => r.kind)).toEqual(['game', 'game', 'game', 'puzzle']);
    expect(set.rows.map((r) => r.position)).toEqual([0, 1, 2, 3]);
    expect(set.rows[1]).toMatchObject({ start_fen: RUY_B, movetext: '9. d4' });
    expect(set.rows[2].title).toContain('позиция 3 из 3');
    expect(set.source).toBe('Книга');
  });
});
