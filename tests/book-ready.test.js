// The book is ready by itself after a scan (28.12): the games go in with no click, what the coach did
// and the progress on the separate records stay, a new scan or reading makes no doubles.
// Made-up games and names only.
import { describe, it, expect, vi } from 'vitest';
import { createReading } from '../src/ui/scan-review.js';
import { updateScanBook, sameGame, forgetGame, recallGame, puzzleIdOf, isScanGame, spotOf } from '../src/scan/to-items.js';
import { scanGroups, splitGroup, settleMerged, acceptGroup, mergeGroup } from '../src/scan/games.js';
import { headerMark } from '../src/scan/page-text.js';
import { opensAtStart } from '../src/ui/key-positions.js';
import { itemsHTML } from '../src/ui/library.js';
import { resolveLink, assignBook } from '../src/topics/model.js';
import { setFromBook, mergeRemoteSet } from '../src/sync/model.js';
import { findScanBook } from '../src/books/book-name.js';
import { Core } from '../src/core/index.js';
import { lineSource, lineOf, keyNode } from '../src/ui/key-positions.js';
import { Chess } from '../src/core/chess.js';

vi.setConfig({ testTimeout: 60000 }); // whole games are read; the full run is several times slower than this file alone

const SANS = ['e4', 'e5', 'Nf3', 'Nc6', 'Bb5', 'a6', 'Ba4', 'Nf6', 'O-O', 'Be7', 'Re1', 'b5', 'Bb3', 'd6', 'c3', 'O-O'];
const fenAt = (n) => { const c = new Chess(); SANS.slice(0, n).forEach((m) => c.move(m)); return c.fen(); };
const diag = (page, index, fen, extra) => Object.assign({ id: page + ':' + index, page, index, fen, side: fen.split(' ')[1], sideKnown: true, valid: true, status: 'new' }, extra);
// the same game longer: its moves break off after move 10, the last diagram stands at move 15
const MORE = SANS.concat(['h3', 'Na5', 'Bc2', 'c5', 'd4', 'Qc7', 'Nbd2', 'cxd4', 'cxd4', 'Nc6', 'Nb3', 'a5', 'Be3', 'a4']);
const LATE = (() => { const c = new Chess(); MORE.forEach((m) => { if (!c.move(m)) throw new Error(m); }); return c.fen(); })();
const longBreak = (head) => [head + ' 1. e4 e5 2. Nf3 Nc6 ⓓ0 3. Bb5 a6', '4. Ba4 Nf6 ⓓ0 5. O-O Be7 6. Re1 b5 7. Bb3 d6 8. c3 O-O 9. h3 Na5 10. Bc2 c5 %%% %%% %%% %%% %%% ⓓ1 16. Nbd2 Bd7 1-0'];
const lateDiagrams = () => [diag(0, 0, fenAt(4)), diag(1, 0, fenAt(8)), diag(1, 1, LATE)];
const HEAD = headerMark({ White: 'Ivan Sokol', Black: 'Pyotr Gorn' });
const TEXTS = [HEAD + ' 1. e4 e5 2. Nf3 Nc6 ⓓ0 3. Bb5 a6', '4. Ba4 Nf6 ⓓ0 5. O-O Be7 6. Re1 b5 7. Bb3 d6 ⓓ1 8. c3 O-O 9. h3 Na5 10. Bc2 c5 1-0'];
const LOOSE = 'ⓜ № 2. 1. d4 d5 2. c4 e6 3. Nc3 Nf6 4. Bg5 Be7 5. e3 O-O 6. Nf3 Nbd7 7. Rc1 c6 8. Bd3 h6 ⓡ';
const diagrams = (extra) => [diag(0, 0, fenAt(4), extra), diag(1, 0, fenAt(8), extra), diag(1, 1, fenAt(14), extra)];

// what ui/app.js gives the reading, over a book in memory
function scan(book, results, texts) {
  const state = { fingerprint: 'fp', results, done: texts.map((_, i) => i) };
  const inBook = (id) => book.items.some((x) => spotOf(x) === id);
  const o = { state, texts, save() {}, inBook, savedAlone: (r) => inBook(puzzleIdOf(r)), pageText: async (p) => o.texts[p] ?? null, pageLayer: async () => false,
    addToBook: (list, opts) => Object.assign(updateScanBook(book, Object.assign({ touched: list, all: results, source: 'Книга', fp: 'fp' }, opts)), { name: 'Книга' }) };
  return { o, R: results, open: () => createReading(o), async read() { const rd = createReading(o); await rd.read(); expect(rd.V.end.error).toBe(''); return rd; } };
}
const games = (b) => b.items.filter(isScanGame), alone = (b) => b.items.filter((x) => x.type === 'puzzle');

describe('after a scan', () => {
  it('the games are in the book with no click, also one without a diagram, marked as put together by the app', async () => {
    const book = { items: [] }, s = scan(book, diagrams(), [...TEXTS, LOOSE]), rd = await s.read();
    expect(games(book).map((x) => x.id)).toEqual(['scan-game-0-0', 'scan-text-2-1']);
    expect(alone(book)).toEqual([]);
    expect(rd.V.end.games).toBe(2);
    const g = games(book)[0];
    expect(g).toMatchObject({ title: 'Sokol-Gorn', byApp: true, unchecked: true, plies: 20 });
    expect(g.note).toContain('Собрана сама, не проверена');
    expect(itemsHTML([g], null, '', {})).toContain('собрана сама, не проверена');
    // opened again: the same book
    const was = JSON.stringify(book.items);
    await s.read();
    expect(JSON.stringify(book.items)).toBe(was);
  });
  it('a game confirmed by the coach looks different', async () => {
    const book = { items: [] }, s = scan(book, diagrams(), TEXTS), rd = await s.read();
    s.R[1].status = 'confirmed'; settleMerged(s.R, [s.R[1]]); rd.sync([s.R[1]]);
    expect(games(book)[0].byApp).toBeUndefined();
    expect(games(book)[0].unchecked).toBe(true); // two of its diagrams are not
    acceptGroup(scanGroups(s.R)[0]); rd.sync(s.R);
    expect(games(book)[0].unchecked).toBe(false);
    expect(itemsHTML(games(book), null, '', {})).not.toMatch(/не проверен|собрана сама/);
    expect(alone(book)).toEqual([]);
  });
  it('doubtful moves keep their «?»', async () => {
    const book = { items: [] };
    await scan(book, diagrams(), [TEXTS[0], TEXTS[1].replace('Re1 b5', 'Re1 b%')]).read();
    expect(games(book)[0].doubt.length).toBeGreaterThan(0);
  });
  it('a scrap without a diagram, or one on the page of a diagram passed over, is not added by itself', async () => {
    const book = { items: [] };
    await scan(book, [], ['ⓜ № 3. 1. e4 ⓡ']).read();
    expect(book.items).toEqual([]);
    const s = scan(book, [diag(0, 0, fenAt(4), { status: 'skipped' })], [LOOSE]), rd = await s.read();
    expect(book.items).toEqual([]);
    rd.sync([]); // the coach's button «Добавить в книгу»
    s.o.addToBook([], { loose: rd.V.loose, addLoose: true });
    expect(games(book)).toHaveLength(1);
  });
});

describe('other kinds of books', () => {
  const T1 = '6k1/5ppp/8/8/8/8/5PPP/3R2K1 w - - 0 1', T2 = '7k/6pp/8/8/8/8/6PP/4R1K1 w - - 0 1', T3 = '5k2/8/5K2/8/8/8/8/3R4 w - - 0 1';
  it('a collection of problems: numbered positions with their solutions do not become games', async () => {
    const book = { items: [] }, s = scan(book, [diag(0, 0, T1), diag(0, 1, T2), diag(1, 0, T3)],
      ['ⓜ № 1. ⓓ0 1. Rd8# ⓜ № 2. ⓓ1 1. Re8# ⓡ', 'ⓜ № 3. ⓓ0 1. Ra1 Kg8 2. Ra8+ Kh7 3. Kf7 Kh6 ⓡ']), rd = await s.read();
    expect(games(book)).toEqual([]);
    expect(rd.asks()).toBe(0);
    s.R.forEach((r) => { r.status = 'confirmed'; }); rd.sync(s.R);
    expect(alone(book)).toHaveLength(3);
    expect(itemsHTML(book.items, null, '', { groups: false })).not.toContain('lib-part');
  });
  it('an endgame book: a study with two positions is a fragment, its own diagram is on the board', async () => {
    const c = new Chess(T3); ['Rd2', 'Ke8', 'Rd1', 'Kf8'].forEach((m) => c.move(m));
    const book = { items: [] }, s = scan(book, [diag(0, 0, T3), diag(0, 1, c.fen())], ['ⓓ0 ⓜ 1. Rd2 Ke8 2. Rd1 Kf8 ⓓ1 3. Ra1 Kg8 4. Ra8+ Kh7 ⓡ']); await s.read();
    const g = games(book); expect(g).toHaveLength(1);
    expect(g[0]).toMatchObject({ byApp: true, startFen: expect.stringContaining(T3.split(' ')[0]) });
    expect(opensAtStart(g[0])).toBe(false);
  });
});

describe('records of diagrams confirmed one by one before', () => {
  async function early() {
    const book = { items: [] }, s = scan(book, diagrams({ status: 'confirmed' }), []);
    s.open().sync(s.R);
    expect(alone(book)).toHaveLength(3);
    book.items[1].stat = { n: 4, ok: 3 }; book.items[1].solved = true;
    s.o.texts = TEXTS; s.o.state.done = [0, 1];
    return { book, s };
  }
  it('stay with their progress next to the game, which is asked about no more', async () => {
    const { book, s } = await early(), rd = await s.read();
    expect(rd.asks()).toBe(0);
    expect(games(book)).toHaveLength(1);
    expect(games(book)[0]).toMatchObject({ byApp: true, unchecked: true }); // the coach has not seen the game
    expect(alone(book).map((x) => x.id)).toEqual(['scan-0-0', 'scan-1-0', 'scan-1-1']);
    expect(alone(book)[1]).toMatchObject({ stat: { n: 4, ok: 3 }, solved: true });
    // also when the coach confirms the game later, and when he takes it apart
    const next = await s.read();
    acceptGroup(scanGroups(s.R)[0]); next.sync(s.R);
    expect(alone(book)).toHaveLength(3);
    const g = scanGroups(s.R)[0]; splitGroup(g); next.sync(g.members, false, g.members);
    expect(games(book)).toEqual([]);
    expect(alone(book)[1]).toMatchObject({ stat: { n: 4, ok: 3 }, solved: true });
  });
  it('a record with progress is not removed even if it was made during this visit', async () => {
    const book = { items: [] }, s = scan(book, diagrams(), TEXTS), rd = s.open();
    s.R[0].status = s.R[1].status = 'confirmed'; rd.sync([s.R[0], s.R[1]]);
    book.items[0].stat = { n: 1 };
    await rd.read();
    expect(alone(book).map((x) => x.id)).toEqual(['scan-0-0']);
    expect(games(book)).toHaveLength(1);
  });
});

describe('the coach is stronger', () => {
  it('«Не объединять» stays after the pages are read again, the game does not come back', async () => {
    const book = { items: [] }, s = scan(book, diagrams(), TEXTS), rd = await s.read();
    const g = scanGroups(s.R)[0]; splitGroup(g); rd.sync(g.members, false, g.members);
    expect(book.items).toEqual([]);
    delete s.o.state.tcache; await s.read();
    expect(book.items).toEqual([]);
  });
  it('one game by its printed header is not asked about where the moves broke off: they carry «?»', async () => {
    const book = { items: [] }, s = scan(book, lateDiagrams(), longBreak(HEAD)), rd = await s.read();
    expect(rd.asks()).toBe(0);
    expect(games(book)[0]).toMatchObject({ title: 'Sokol-Gorn', byApp: true, unchecked: true });
    expect(games(book)[0].note).toMatch(/2 из 3|1 из 2/);
    // without the header the coach is asked, and what the book has stays there till he answers
    const t = scan(book, lateDiagrams(), longBreak('ⓗ')), again = await t.read();
    expect(scanGroups(t.R).some((g) => !g.merged)).toBe(true);
    expect(again.asks()).toBeGreaterThan(0);
    expect(games(book)).toHaveLength(1);
  });
  it('a refusal removes the game an earlier scan left', async () => {
    const book = { items: [] }; await scan(book, diagrams(), TEXTS).read();
    // the new scan does not reach the last diagram: asked
    const s = scan(book, diagrams(), ['ⓗ' + TEXTS[0].slice(HEAD.length), '4. Ba4 Nf6 ⓓ0 %%% %%% %%% %%% %%% %%% ⓓ1 8. c3 O-O ⓡ']), rd = await s.read();
    expect(games(book)).toHaveLength(1);
    const g = scanGroups(s.R).find((x) => x.members.length === 3); expect(g.merged).toBe(false);
    splitGroup(g); rd.sync(g.members, false, g.members);
    expect(games(book)).toEqual([]);
  });
  it('a deleted game does not come back, also after a new scan; «Вернуть» and «Добавить» bring it back', async () => {
    const book = { items: [] }; await scan(book, diagrams(), [...TEXTS, LOOSE]).read();
    const [a, b] = games(book);
    book.items = []; forgetGame(book, a); forgetGame(book, b);
    const s = scan(book, diagrams(), [...TEXTS, LOOSE]), rd = await s.read();
    expect(book.items).toEqual([]);
    recallGame(book, a); expect(book.gone).toHaveLength(1);
    s.o.addToBook([], { loose: rd.V.loose, addLoose: true });
    expect(games(book).map((x) => x.id)).toEqual(['scan-text-2-1']);
    expect(book.gone).toBeUndefined();
  });
  it('his name, moves and comments stay after the pages are read again and after a new scan', async () => {
    const book = { items: [] }, s = scan(book, diagrams(), [...TEXTS, LOOSE]); await s.read();
    const [a, b] = games(book);
    a.title = 'Моя партия'; a.text = a.text.replace('8. c3', '8. c3 {моё}'); b.title = 'Вторая';
    s.o.texts = [TEXTS[0].replace('Sokol', 'Lunev'), TEXTS[1].replace('c5 1-0', 'c5 11. d4 Qc7 1-0'), LOOSE]; await s.read();
    expect(games(book).map((x) => x.title)).toEqual(['Моя партия', 'Вторая']);
    expect(games(book)[0].text).toContain('{моё}');
    await scan(book, diagrams(), s.o.texts).read();
    expect(games(book).map((x) => x.title)).toEqual(['Моя партия', 'Вторая']);
    expect(games(book)[0].text).toContain('{моё}');
  });
  it('a game he changed is not taken away by a reading alone', async () => {
    const book = { items: [] }, s = scan(book, diagrams(), TEXTS); await s.read();
    games(book)[0].title = 'Моя партия';
    s.R[0].valid = false; const rd = await s.read(); // a diagram broken for a while
    expect(games(book).some((x) => x.title === 'Моя партия')).toBe(true);
    s.R[0].valid = true; await rd.read();
    expect(games(book).map((x) => x.title)).toEqual(['Моя партия']);
  });
});

describe('a confirmed diagram whose moves are not the printed ones', () => {
  it('is not changed behind the coach\'s back at the end of a scan, only when the review is open', async () => {
    const FEN = '8/5pk1/6p1/3r4/8/1P6/P4PK1/3R4 w - - 0 1', list = [{ san: 'Rxd5', sure: true }];
    const book = { items: [] }, s = scan(book, [diag(0, 0, FEN, { status: 'confirmed', sideKnown: false, moves: '1. Rxd5', movesList: list })], ['ⓓ0 ⓜ 1...♖c5 2.♖d7 ♖c2 3.a4 ♖a2 4.♔g3']);
    s.open().sync(s.R);
    const was = JSON.stringify(book.items), rd = await s.read();
    expect(s.R[0]).toMatchObject({ fen: FEN, moves: '1. Rxd5', movesList: list });
    expect(JSON.stringify(book.items)).toBe(was);
    rd.V.screen = true; await rd.read();
    expect(rd.V.end.mended).toBe(1);
    expect(s.R[0].moves).toContain('Rc5');
  });
});

describe('no doubles', () => {
  it('a new scan with one diagram more on the page: the game and the positions keep one record each', async () => {
    const book = { items: [] }, first = scan(book, [diag(0, 0, fenAt(4)), diag(1, 0, fenAt(14))], [TEXTS[0], TEXTS[1].replace('ⓓ0 ', '').replace('ⓓ1', 'ⓓ0')]);
    first.R[1].status = 'confirmed'; first.open().sync([first.R[1]]);
    book.items[0].stat = { n: 2 };
    await first.read();
    games(book)[0].title = 'Моя партия';
    const s = scan(book, diagrams(), TEXTS), rd = await s.read();
    expect(games(book).map((x) => [x.id, x.title, x.keys.length])).toEqual([['scan-game-0-0', 'Моя партия', 3]]);
    // the last diagram has another number now: confirmed, it is the same record
    splitGroup(scanGroups(s.R)[0]); s.R[2].status = 'confirmed'; rd.sync([s.R[2]], false, s.R);
    expect(alone(book)).toHaveLength(1);
    expect(alone(book)[0].stat).toEqual({ n: 2 });
  });
  it('a game that begins a diagram earlier, or had no diagram before, replaces its old record', async () => {
    const book = { items: [] };
    await scan(book, diagrams().slice(1), [HEAD + ' 1. e4 e5 2. Nf3 Nc6 3. Bb5 a6', TEXTS[1]]).read();
    expect(games(book).map((x) => x.id)).toEqual(['scan-game-1-0']);
    games(book)[0].title = 'Моя партия';
    await scan(book, diagrams(), TEXTS).read();
    expect(games(book).map((x) => [x.id, spotOf(x), x.title])).toEqual([['scan-game-1-0', 'scan-game-0-0', 'Моя партия']]); // the id stays
    const other = { items: [] };
    await scan(other, [], [LOOSE]).read();
    const c = new Chess(); ['d4', 'd5', 'c4', 'e6'].forEach((m) => c.move(m));
    await scan(other, [diag(0, 0, c.fen())], [LOOSE.replace('3. Nc3', 'ⓓ0 3. Nc3')]).read();
    expect(games(other).map((x) => [x.id, spotOf(x)])).toEqual([['scan-text-0-1', 'scan-game-0-0']]);
  });
  it('another game found above on the page does not take the name of the game below', async () => {
    const book = { items: [] }; await scan(book, [], [LOOSE]).read();
    games(book)[0].title = 'Моя партия';
    await scan(book, [], ['ⓜ № 1. 1. e4 c5 2. Nf3 d6 3. d4 cxd4 4. Nxd4 Nf6 5. Nc3 a6 6. Be2 e5 7. Nb3 Be7 8. O-O O-O ⓡ ' + LOOSE]).read();
    const byMoves = (m) => games(book).filter((x) => x.text.includes(m));
    expect(games(book)).toHaveLength(2);
    expect(byMoves('d4 d5')[0].title).toBe('Моя партия');
    expect(byMoves('e4 c5')[0].title).not.toBe('Моя партия');
    expect(new Set(book.items.map((x) => x.id)).size).toBe(2);
  });
  it('sameGame: one misread move is the same game, another opening or a far page is not', () => {
    const it0 = { srcPage: 5, startFen: fenAt(0), autoText: SANS.join(' ') }, w = (o) => Object.assign({}, it0, o);
    expect(sameGame(it0, w({ autoText: SANS.join(' ').replace('Re1', 'd3') }))).toBe(true);
    expect(sameGame(it0, w({ autoText: 'd4 d5 c4 e6' }))).toBe(false);
    expect(sameGame(it0, w({ srcPage: 40 }))).toBe(false);
    expect(sameGame(w({ fp: 'a' }), w({ fp: 'b' }))).toBe(false);
  });
});

describe('what refers to a record keeps it: the id of a record never changes', () => {
  // the book as an old scan left it, then used by the coach; then a new scan where every place moved:
  // one diagram more on each page, the game begins a diagram earlier, one more game above the other
  const ABOVE = 'ⓜ № 1. 1. e4 c5 2. Nf3 d6 3. d4 cxd4 4. Nxd4 Nf6 5. Nc3 a6 6. Be2 e5 7. Nb3 Be7 8. O-O O-O ⓡ ';
  async function used() {
    const book = { id: 'b1', name: 'Книга', scanFp: 'fp', items: [] };
    const s = scan(book, [diag(1, 0, fenAt(8)), diag(1, 1, fenAt(14))], [HEAD + ' 1. e4 e5 2. Nf3 Nc6 3. Bb5 a6', TEXTS[1], LOOSE]);
    s.R[1].status = 'confirmed'; s.open().sync([s.R[1]]); // a position of its own
    await s.read();
    book.items.forEach((x, i) => { x.stat = { n: i + 2, ok: i + 1 }; x.solved = true; });
    return book;
  }
  const again = (book) => scan(book, [diag(0, 0, fenAt(4)), diag(1, 0, fenAt(6)), diag(1, 1, fenAt(8)), diag(1, 2, fenAt(14))],
    [TEXTS[0], '3... a6 ⓓ0 4. Ba4 Nf6 ⓓ1 5. O-O Be7 6. Re1 b5 7. Bb3 d6 ⓓ2 8. c3 O-O 9. h3 Na5 1-0', ABOVE + LOOSE]).read();

  it('progress, solved marks and the links of «Темы» stay after a new scan with other places', async () => {
    const book = await used(), was = book.items.map((x) => [x.id, x.stat, x.solved, x.type]);
    expect(was).toHaveLength(3);
    const topic = { id: 't1', links: book.items.map((x) => ({ k: 'item', b: 'b1', i: x.id })) };
    const moves = topic.links.map((l) => sansFrom(resolveLink(l, [book]).item));
    await again(book); await again(book);
    was.forEach(([id, stat, solved, type]) => expect(book.items.find((x) => x.id === id)).toMatchObject({ stat, solved, type }));
    expect(new Set(book.items.map((x) => x.id)).size).toBe(book.items.length);
    expect(book.items).toHaveLength(4); // only the new game above came
    // every link leads to the same game or position as before
    topic.links.forEach((l, i) => { const r = resolveLink(l, [book]); expect(r.missing).toBe(false); expect(sansFrom(r.item).slice(0, 8)).toEqual(moves[i].slice(0, 8)); });
    expect(assignBook(topic, [book]).items).toHaveLength(3);
  });
  it('a set assigned before is a copy with ids of its own: the student keeps it and its progress', async () => {
    const book = await used(), set = setFromBook(book, book.items, {});
    const rows = set.rows.map((r, i) => Object.assign({ id: 'cloud-' + i }, r)), text = JSON.stringify(rows);
    expect(text).not.toMatch(/scan-(game|text)-|scan-\d/); // nothing in the cloud refers to a record of the book
    const got = { id: 's1', title: 'Книга', set_items: rows }, prog = [{ item_id: 'cloud-0', n: 3, ok: 2, box: 2, last_at: '2026-12-01T00:00:00Z' }];
    const student = mergeRemoteSet(null, got, prog, 1).book, stat = student.items[0].stat;
    await again(book);
    expect(JSON.stringify(rows)).toBe(text);
    const next = mergeRemoteSet(student, got, prog, 2).book;
    expect(next.items.map((x) => x.id)).toEqual(student.items.map((x) => x.id));
    expect(next.items[0].stat).toEqual(stat);
    // a scan never writes into the copy of a set, also with the same name
    expect(findScanBook([Object.assign({}, next, { name: 'Книга' })], 'fp', 'Книга', 'Книга')).toBeFalsy();
  });
  function sansFrom(x) { return Core.mainLine(Core.parseMovetext(x.startFen, x.text || '').root).map((n) => n.san); }
});

describe('a game whose moves broke off is seen as not whole', () => {
  it('the label in the list, the diagram not reached on a line of its own, «?» on the moves nothing confirms', async () => {
    const book = { items: [] };
    await scan(book, lateDiagrams(), longBreak(HEAD)).read();
    const g = games(book)[0];
    expect(g).toMatchObject({ byApp: true, unchecked: true, broken: 1 });
    expect(itemsHTML([g], null, '', {})).toContain('не хватает ходов');
    // the last diagram is on a line of its own, not joined to the moves before it
    const k = g.keys.length - 1, src = lineSource(g, lineOf(g, k));
    expect(src.fen.split(' ')[0]).toBe(LATE.split(' ')[0]);
    expect(keyNode(Core.parseMovetext(src.fen, src.text).root, g, k).fen.split(' ')[0]).toBe(LATE.split(' ')[0]);
    expect(g.note).toContain('Не хватает ходов: до диаграмм 3 они не прочитаны');
    // moves read before the break, after the last diagram that confirms anything
    const own = g;
    const read = Core.mainLine(Core.parseMovetext(own.startFen, own.text).root).map((n) => n.san), sure = 8; // confirmed by the second diagram
    expect(read.length).toBeGreaterThan(sure);
    const marked = own.doubt.filter((d) => d.line === -1).map((d) => d.path.length);
    for (let k = sure + 1; k <= read.length; k++) expect(marked).toContain(k);
  });
  it('a stub (less than ten moves before the break) is asked about, not put into the book', async () => {
    const book = { items: [] }, s = scan(book, diagrams(), [TEXTS[0], '4. Ba4 Nf6 ⓓ0 %%% %%% %%% %%% %%% %%% ⓓ1 8. c3 O-O 9. h3 Na5 1-0']), rd = await s.read();
    expect(games(book)).toEqual([]);
    expect(rd.asks()).toBeGreaterThan(0);
  });
  it('a whole game has no such label', async () => {
    const book = { items: [] }; await scan(book, diagrams(), TEXTS).read();
    expect(games(book)[0].broken).toBeUndefined();
    expect(itemsHTML(games(book), null, '', {})).not.toContain('не хватает ходов');
  });
});

describe('the list and the board', () => {
  it('a game from its first move opens at the start position, a fragment at its diagram', async () => {
    const book = { items: [] }; await scan(book, diagrams(), TEXTS).read();
    expect(opensAtStart(games(book)[0])).toBe(true);
    const part = { items: [] }, s = scan(part, diagrams().slice(1), ['', TEXTS[1].replace('4. Ba4 Nf6 ', 'ⓜ ')]);
    const rd = await s.read(), g = scanGroups(s.R)[0]; if (!g.merged) { mergeGroup(g); rd.sync(g.members); }
    expect(games(part)[0].startFen.split(' ')[0]).toBe(fenAt(8).split(' ')[0]);
    expect(opensAtStart(games(part)[0])).toBe(false);
    expect(opensAtStart({ type: 'puzzle', startFen: fenAt(0), text: '1. e4' })).toBe(false);
  });
  it('«Партии» first, then «Позиции», in one list', () => {
    const items = [{ id: 'scan-1-0', type: 'puzzle', title: 'Диаграмма (стр. 2, диаграмма 1)', startFen: fenAt(4) }, { id: 'scan-game-4-0', type: 'game', title: 'Sokol-Gorn', plies: 16 }];
    const html = itemsHTML(items, null, '', { groups: true });
    expect(html.indexOf('Партии')).toBeLessThan(html.indexOf('Sokol-Gorn'));
    expect(html.indexOf('Sokol-Gorn')).toBeLessThan(html.indexOf('Позиции'));
    expect(html.indexOf('Позиции')).toBeLessThan(html.indexOf('Диаграмма ('));
    expect(itemsHTML(items, null, 'Sokol', { groups: true })).not.toContain('lib-part');
    expect(itemsHTML(items, null, '', {})).not.toContain('lib-part');
  });
});
