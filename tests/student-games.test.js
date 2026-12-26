// A student's recorded games go to the coach (table student_games): mapping, queue, sync, backup,
// the coach's card; plus «Задания» (due queue, sets) and the library labels. Names are invented.
import { describe, it, expect } from 'vitest';
import { gameToRow, gameDeleteRow, gameRowToItem, gameSource, GAME_LIMITS } from '../src/sync/model.js';
import { studentHeaders, newGameItem } from '../src/ui/record.js';
import { createQueue } from '../src/sync/queue.js';
import { createSync } from '../src/sync/sync.js';
import { createApi } from '../src/sync/api.js';
import { makeCloudBackup, parseCloudBackup } from '../src/coach/backup.js';
import { studentLinkHTML } from '../src/ui/coach-view.js';
import { gamesHTML, attentionHTML, studentHTML, firstVisitHTML, tabsHTML } from '../src/ui/students-pages.js';
import { dueQueue, setSummary, setNote, tasksHTML, dueStripHTML, puzzleStatus } from '../src/ui/tasks.js';
import { itemsHTML, booksHTML } from '../src/ui/library.js';

const ID = '3f2a1b4c-5d6e-4f70-8a9b-0c1d2e3f4a5b';
const NOW = new Date(2026, 10, 23, 18, 0).getTime();
const FEN = '6k1/5ppp/8/8/8/8/5PPP/3R2K1 w - - 0 1';

function sharedGame(over) {
  const it = newGameItem({ id: 'i1', now: NOW, headers: studentHeaders({ me: 'Тимур', opponent: 'Айдана', event: 'Первенство клуба, 3 тур', color: 'b', date: '2026.11.23' }) });
  return Object.assign(it, { shared: true, color: 'b', cloudId: ID, text: '1. e4 e5 2. Nf3' }, over || {});
}

describe('a student records a game', () => {
  it('headers from «Соперник / Турнир / Я играл чёрными»; the own name is the nick', () => {
    expect(studentHeaders({ me: 'Тимур', opponent: 'Айдана', event: 'Клуб', color: 'b', date: '2026.11.23' }))
      .toEqual({ White: 'Айдана', Black: 'Тимур', Event: 'Клуб', Date: '2026.11.23', Result: '*' });
    expect(studentHeaders({ color: 'w' })).toMatchObject({ White: 'Я', Black: '?' });
  });
  it('the row for the cloud has only what the coach needs (no names of the student)', () => {
    const row = gameToRow(sharedGame(), NOW);
    expect(row).toEqual({ id: ID, start_fen: 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1', movetext: '1. e4 e5 2. Nf3',
      opponent: 'Айдана', event: 'Первенство клуба, 3 тур', result: '*', color: 'b', played_on: '2026-11-23', updated_at: NOW, source: 'otb', engine_level: null });
    expect(JSON.stringify(row)).not.toContain('Тимур');
  });
  it('not shared, without a cloud id or too long: nothing is sent (moves are never cut silently)', () => {
    expect(gameToRow(sharedGame({ shared: false }))).toBe(null);
    expect(gameToRow(sharedGame({ cloudId: 'i1' }))).toBe(null);
    expect(gameToRow(sharedGame({ text: 'x'.repeat(GAME_LIMITS.movetext + 1) }))).toBe(null);
    expect(gameDeleteRow(sharedGame())).toMatchObject({ id: ID, deleted: true });
    // the opponent follows «Заголовки» (the student may correct the name later)
    const fixed = sharedGame(); fixed.headers.White = 'Айдана Б.';
    expect(gameToRow(fixed).opponent).toBe('Айдана Б.');
    expect(gameToRow(sharedGame({ color: 'w', headers: { White: 'Тимур', Black: '?', Event: '', Date: '????.??.??', Result: '1-0' } }))).toMatchObject({ opponent: '', result: '1-0', played_on: null, color: 'w' });
    expect(gameDeleteRow({ cloudId: 'nope' })).toBe(null);
  });
  it('a game against the engine carries its level («Играть»); a bad level is dropped', () => {
    expect(gameToRow(sharedGame({ source: 'engine', engineLevel: 3 }), NOW)).toMatchObject({ source: 'engine', engine_level: 3 });
    expect(gameToRow(sharedGame({ source: 'engine', engineLevel: 42 }), NOW)).toMatchObject({ source: 'engine', engine_level: null });
    expect(gameToRow(sharedGame({ source: 'live', engineLevel: 3 }), NOW)).toMatchObject({ source: 'otb', engine_level: null });
  });
});

describe('the coach opens a student game', () => {
  it('becomes a library item with headers from the nick and the row; bad input is cleaned', () => {
    const it = gameRowToItem({ id: ID, start_fen: 'junk', movetext: '1. e4 e5 2. Qh5 Nc6 3. Bc4 Nf6 4. Qxf7#', opponent: '<b>Айдана</b>', event: 'Клуб', result: '1-0', color: 'w', played_on: '2026-11-23' }, 'Тимур');
    expect(it).toMatchObject({ id: 'sg-' + ID, type: 'game', plies: 7, result: '1-0', headers: { White: 'Тимур', Black: '<b>Айдана</b>', Event: 'Клуб', Date: '2026.11.23', Result: '1-0' } });
    expect(it.startFen).toMatch(/^rnbqkbnr/); // an invalid start position falls back to the initial one
    expect(it.fromStudent).toEqual({ gameId: ID, cloudText: it.text, source: 'otb' });
    expect(gameRowToItem({ id: ID, source: 'room' }, 'x').fromStudent.source).toBe('room');
    expect(gameSource({ source: 'evil' })).toBe('otb');
    expect(gameSource({ source: 'engine' })).toBe('engine');
    expect(gameRowToItem({ id: 'not-a-uuid' }, 'x')).toBe(null);
    expect(gameRowToItem({ id: ID, result: 'evil', color: 'b' }, '').headers).toMatchObject({ White: '?', Black: 'Ученик', Result: '*', Date: '????.??.??' });
  });
  it('the card: new games are marked, the text is escaped, a missing table is explained', () => {
    const games = [
      { id: ID, opponent: '<img src=x onerror=alert(1)>', event: 'Клуб', result: '0-1', color: 'b', played_on: '2026-11-23', reviewed_at: null },
      { id: 'g2', opponent: 'Ерлан', event: '', result: '1/2-1/2', color: 'w', created_at: '2026-11-22T10:00:00Z', reviewed_at: '2026-11-23T10:00:00Z' }
    ];
    const h = gamesHTML(games.map((g) => Object.assign({ nick: 'Тимур' }, g)), { now: NOW, offline: false, missing: false });
    expect(h.match(/Разобрать на доске/g)).toHaveLength(1);
    expect(h).toContain('Разобрана ✓');
    expect(h).toContain('сегодня');
    expect(h).toContain('вчера');
    expect(h).toContain('½-½');
    expect(h).not.toContain('<img');
    expect(h).toContain('data-game="' + ID + '"');
    expect(gamesHTML([], { missing: true })).toContain('после обновления облака');
    expect(gamesHTML([], {})).toContain('Партий пока нет');
    expect(gamesHTML([], { all: true })).toContain('Новых партий нет');
  });
  it('the students list: the whole line opens the student, new games are a badge', () => {
    const h = studentLinkHTML({ id: 's 1', nick: '<Тимур>', total: 16, solved: 9, failed: 1, due: 6, joined: true, lastSeen: NOW, consentAt: 0 }, { newGames: 2 });
    expect(h).toContain('href="#/students/s%201"');
    expect(h).toContain('решено 9 из 16 · был ');
    expect(h).toContain('2 партии');
    expect(h).not.toContain('<Тимур>');
    expect(studentLinkHTML({ id: 'x', nick: 'А', total: 0 })).toContain('заданий нет · ещё не ввёл код');
  });
  it('«Требует внимания»: only when something does; one student without a consent opens at once, several — the list', () => {
    expect(attentionHTML({ games: [], consent: [] })).toBe('');
    const one = attentionHTML({ games: [{ nick: '<b>А' }, { nick: '<b>А' }], consent: [{ id: 's1', nick: 'Б' }] });
    expect(one).toContain('2 новые партии');
    expect(one).toContain('&lt;b&gt;А · ещё не разобраны');
    expect(one).toContain('#/students/s1/access');
    const many = attentionHTML({ games: [], consent: ['А', 'Б', 'В', 'Г', 'Д'].map((n) => ({ id: n, nick: n })) });
    expect(many).toContain('#/students/consent');
    expect(many).toContain('А, Б, В и ещё 2');
  });
  it('a student without sets, the first visit and the tabs', () => {
    const h = studentHTML({ id: 's', nick: 'А', total: 0, sets: [], activeDays: 0, joined: false }, { offline: true, groups: '', games: 0, fresh: 0, noGames: false, noAttempts: false, consentMissing: true });
    expect(h).toContain('Заданий пока нет');
    expect(h).toContain('нет согласия');
    expect(h.match(/ disabled/g)).toHaveLength(2);
    expect(firstVisitHTML(true)).toContain('disabled');
    expect(tabsHTML(3, 'groups')).toContain('Ученики · 3');
  });
});

describe('sync of the student games', () => {
  function setup(api) {
    const store = {};
    const games = createQueue({ keyOf: (r) => r.id, batchSize: 50, load: () => store.q || {}, save: (v) => { store.q = v; } });
    const sync = createSync({ api, queue: createQueue({}), games, getBooks: () => [], putBook: () => {}, now: () => NOW });
    sync.state.role = 'student';
    return { sync, games, store };
  }
  it('every change keeps one pending row per game (the latest); a deletion replaces it', async () => {
    const sent = [];
    const { sync, games } = setup({ pushGames: async (rows) => { sent.push(rows); return { ok: true, saved: rows.length }; } });
    sync.onGame(sharedGame({ text: '1. e4' }));
    sync.onGame(sharedGame({ text: '1. e4 e5' }));
    expect(games.size()).toBe(1);
    expect(games.rows()[0].movetext).toBe('1. e4 e5');
    sync.onGame(sharedGame(), true);
    expect(games.rows()[0]).toMatchObject({ id: ID, deleted: true });
    const r = await sync.flush();
    expect(r.games).toBe(1);
    expect(sent).toEqual([[expect.objectContaining({ id: ID, deleted: true })]]);
    expect(games.size()).toBe(0);
  });
  it('a cloud without the migration: the games stay queued on the device', async () => {
    const { sync, games } = setup({ pushGames: async () => { const e = new Error('Could not find the function public.push_student_games'); e.code = 'PGRST202'; throw e; } });
    sync.onGame(sharedGame());
    const r = await sync.flush();
    expect(r.gamesError).toBeTruthy();
    expect(games.size()).toBe(1);
  });
  it('the cloud limit is remembered for the account screen', async () => {
    const { sync } = setup({ pushGames: async () => ({ ok: true, saved: 0, skipped: 1, limit: true }) });
    sync.onGame(sharedGame());
    await sync.flush();
    expect(sync.state.gamesLimit).toBe(true);
  });
  it('not a student (signed out, coach): nothing is sent', async () => {
    let called = 0;
    const { sync, games } = setup({ pushGames: async () => { called++; return { ok: true }; } });
    sync.state.role = 'coach';
    sync.onGame(sharedGame());
    await sync.flush();
    expect(called).toBe(0);
    expect(games.size()).toBe(1);
  });
});

describe('API and the cloud copy', () => {
  function fakeClient(tables, calls) {
    return {
      rpc: async (fn, args) => { calls.push([fn, args]); return { data: { ok: true, reviewed_at: '2026-11-23T10:00:00Z' }, error: null }; },
      from: (name) => {
        const q = { ops: [] };
        const chain = new Proxy({}, { get(_, op) {
          if (op === 'then') { const res = tables[name] || { data: [], error: null }; return (ok, bad) => Promise.resolve(typeof res === 'function' ? res(q) : res).then(ok, bad); }
          return (...args) => { q.ops.push([op, ...args]); return chain; };
        } });
        return chain;
      }
    };
  }
  it('coachOverview reads the games without moves; an old cloud gives missing: games', async () => {
    const seen = [];
    const api = createApi(fakeClient({ student_games: (q) => { seen.push(q.ops.find((o) => o[0] === 'select')[1]); return { data: [{ id: ID, student_id: 's1' }], error: null }; } }, []));
    const d = await api.coachOverview();
    expect(d.games).toEqual([{ id: ID, student_id: 's1' }]);
    expect(seen[0]).not.toContain('movetext');
    expect(seen[0]).toContain('source, engine_level');
    // a cloud before the «Играть» migration: no source column -> read without it
    const noSrc = [];
    const mid = createApi(fakeClient({ student_games: (q) => {
      const cols = q.ops.find((o) => o[0] === 'select')[1]; noSrc.push(cols);
      return /source/.test(cols) ? { data: null, error: { message: 'column student_games.source does not exist', code: '42703' } } : { data: [{ id: ID, student_id: 's1' }], error: null };
    } }, []));
    const m = await mid.coachOverview();
    expect(m.games).toEqual([{ id: ID, student_id: 's1' }]);
    expect(m.missing).toContain('play');
    const old = createApi(fakeClient({ student_games: { data: null, error: { message: "Could not find the table 'public.student_games' in the schema cache", code: 'PGRST205' } } }, []));
    const o = await old.coachOverview();
    expect(o.missing).toContain('games');
    expect(o.games).toEqual([]);
  });
  it('pushGames and markGameReviewed call the SQL functions', async () => {
    const calls = [];
    const api = createApi(fakeClient({}, calls));
    await api.pushGames([{ id: ID }]);
    await api.markGameReviewed(ID, false);
    expect(calls).toEqual([['push_student_games', { p_rows: [{ id: ID }] }], ['mark_game_reviewed', { p_id: ID, p_reviewed: false }]]);
  });
  it('the cloud copy keeps the games; a tampered file is cleaned', () => {
    const raw = { coach: {}, students: [{ id: 's1', nick: 'Т' }], sets: [], items: [], assignments: [], progress: [], attempts: [], lessons: [],
      games: [{ id: ID, student_id: 's1', start_fen: FEN, movetext: '1. Rd8#', opponent: 'А', event: 'Клуб', result: '1-0', color: 'w', played_on: '2026-11-23', created_at: '2026-11-23T10:00:00Z', updated_at: '2026-11-23T10:00:00Z', reviewed_at: null, user_id: 'DEVICE' }] };
    const b = makeCloudBackup(raw, NOW);
    expect(b.games.length).toBe(1);
    expect(JSON.stringify(b)).not.toContain('DEVICE');
    b.games.push({ id: 'g3', student_id: 's1', result: 'drop', color: 'x', played_on: '23.11.2026', movetext: 'y'.repeat(30000) }, { nick: 'no id' });
    const r = parseCloudBackup(JSON.stringify(b));
    expect(r.summary.games).toBe(2);
    expect(r.backup.games[1]).toMatchObject({ result: '*', color: 'w', played_on: null });
    expect(r.backup.games[1].movetext.length).toBe(20000);
  });
});

describe('«Задания» and the library', () => {
  const day = 864e5;
  const set = { id: 'set-A', name: 'Мат в 1 ход', remote: { setId: 'A' }, items: [
    { id: 'a', type: 'puzzle', stat: { n: 1, ok: 1, res: 'clean', due: NOW - day } },
    { id: 'b', type: 'puzzle', stat: { n: 1, ok: 0, res: 'fail', due: NOW + day } },
    { id: 'c', type: 'puzzle', stat: { n: 1, ok: 1, res: 'help', due: NOW + 3 * day } },
    { id: 'd', type: 'puzzle' },
    { id: 'g', type: 'game' }
  ] };
  it('due: the failed and the overdue ones, oldest first', () => {
    expect(dueQueue([set], NOW).map((x) => x.i)).toEqual(['a', 'b']);
  });
  it('a set: solved / total, what is left', () => {
    const s = setSummary(set, NOW);
    expect(s).toEqual({ total: 4, solved: 2, failed: 1, due: 2, untouched: 1 });
    expect(setNote(s)).toBe('Пора повторить: 2 · Осталось 2 задачи');
    expect(setNote(setSummary({ items: [{ type: 'puzzle' }] }, NOW))).toBe('Ещё не начат');
  });
  it('the section: big «Повторить N задач», the sets; without sets — a clear empty state', () => {
    const h = tasksHTML({ books: [set], now: NOW, streak: 4 });
    expect(h).toContain('Повторить 2 задачи');
    expect(h).toContain('Серия: 4 дня подряд');
    expect(h).toContain('2 / 4');
    expect(h).toContain('data-set="set-A"');
    const e = tasksHTML({ books: [], now: NOW, streak: 0 });
    expect(e).toContain('Повторять нечего');
    expect(e).toContain('Тренер ещё не дал задания');
    expect(dueStripHTML(0)).toBe('');
    expect(dueStripHTML(3)).toContain('Пора повторить: <b>3</b>');
  });
  it('a puzzle shows its status instead of half-moves; the coach set has no «×»; «видит тренер» labels', () => {
    expect(puzzleStatus({ stat: { n: 1, res: 'clean', due: NOW - 1 } }, NOW)).toContain('повторить сегодня');
    expect(puzzleStatus({}, NOW)).toBe('новая');
    const list = [{ id: 'p', type: 'puzzle', title: 'Задача 1', plies: 1 }, { id: 'q', type: 'game', title: 'Партия', plies: 8, shared: true }];
    const h = itemsHTML(list, null, '', { now: NOW });
    expect(h).toContain('Задача · новая');
    expect(h).not.toContain('п/х');
    expect(h).toContain('4 хода');
    expect(h).toContain('видит тренер');
    expect(itemsHTML(list, null, '', { noDelete: true })).not.toContain('data-delitem');
    expect(booksHTML([{ id: 'm', name: 'Мои партии', items: [] }], null, null, { sharedName: 'Мои партии' })).toContain('видит тренер');
    expect(booksHTML([{ id: 'm', name: 'Мои партии', items: [] }], null, null)).not.toContain('видит тренер');
    // a coach's set: the student cannot delete the book either (the next sync would bring it back)
    expect(booksHTML([{ id: 'set-A', name: 'Мат', remote: { setId: 'A' }, items: [] }], null, null)).not.toContain('data-delbook');
    expect(booksHTML([{ id: 'b1', name: 'Моя книга', items: [] }], null, null)).toContain('data-delbook');
  });
  it('a student in the online lesson: no «×» at books, no ✎ or «×» at records', () => {
    const books = [{ id: 'b1', name: 'Моя книга', items: [] }, { id: 'm', name: 'Мои партии', items: [] }];
    const lesson = booksHTML(books, null, null, { sharedName: 'Мои партии', noDelete: true });
    expect(lesson).not.toContain('data-delbook');
    expect(lesson).toContain('data-book="b1"'); // the books can still be browsed
    expect(lesson).toContain('видит тренер');
    const list = [{ id: 'q', type: 'game', title: 'Партия', plies: 8 }];
    const items = itemsHTML(list, null, '', { noEdit: true, noDelete: true });
    expect(items).toContain('data-open="q"');
    expect(items).not.toContain('data-edit');
    expect(items).not.toContain('data-delitem');
  });
});
