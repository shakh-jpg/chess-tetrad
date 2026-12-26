// Clean book names from filenames, legacy scan book lookup, library rename button visibility,
// api.renameSet, and student sync updating the set title.
import { describe, it, expect } from 'vitest';
import { niceBookName, cleanTitle, legacyScanBookName, findScanBook, isAppBookName, BOOK_NAME_MAX } from '../src/books/book-name.js';
import { scanBookName } from '../src/scan/to-items.js';
import { booksHTML } from '../src/ui/library.js';
import { RECORD_BOOK, LESSONS_BOOK } from '../src/ui/record.js';
import { PLAY_BOOK } from '../src/play/save.js';
import { STUDENT_GAMES_BOOK } from '../src/coach/local-data.js';
import { createApi } from '../src/sync/api.js';
import { createSync } from '../src/sync/sync.js';

describe('niceBookName', () => {
  it('1. Latin with underscores', () => {
    expect(niceBookName('praktikum_po_shakhmatnoy_taktike.pdf')).toBe('Praktikum po shakhmatnoy taktike');
  });

  it('2. Latin with hyphens', () => {
    expect(niceBookName('chess-tactics-for-beginners.pgn')).toBe('Chess tactics for beginners');
  });

  it('3. Leading year moves to the end in parentheses', () => {
    expect(niceBookName('2015-praktikum_po_shakhmatnoy_taktike.pdf')).toBe('Praktikum po shakhmatnoy taktike (2015)');
    expect(niceBookName('1984_endgame_studies.djvu')).toBe('Endgame studies (1984)');
    expect(niceBookName('(2020) tactical-drills.pdf')).toBe('Tactical-drills (2020)');
  });

  it('4. Duplicate-copy tails like « (1)» are stripped', () => {
    expect(niceBookName('tactics_book (1).pdf')).toBe('Tactics book');
    expect(niceBookName('Сборник задач (2).pdf')).toBe('Сборник задач');
    expect(niceBookName('2015-praktikum_po_taktike (1) (2).pdf')).toBe('Praktikum po taktike (2015)');
  });

  it('5. Cyrillic with spaces is preserved without spoiling meaningful hyphens', () => {
    expect(niceBookName('Сборник задач по тактике — 2 часть.pdf')).toBe('Сборник задач по тактике — 2 часть');
    expect(niceBookName('Мат в 1-2 хода.pgn')).toBe('Мат в 1-2 хода');
    expect(niceBookName('задачи для начинающих.txt')).toBe('Задачи для начинающих');
  });

  it('6. Empty or extension-only names return empty string', () => {
    expect(niceBookName('')).toBe('');
    expect(niceBookName('   ')).toBe('');
    expect(niceBookName('.pdf')).toBe('');
    expect(niceBookName(' (1).pdf')).toBe('');
    expect(niceBookName(null)).toBe('');
  });

  it('7. Very long names are capped at BOOK_NAME_MAX while keeping leading year suffix', () => {
    const plain = niceBookName('a'.repeat(180) + '.pdf');
    expect(plain.length).toBeLessThanOrEqual(BOOK_NAME_MAX);
    expect(plain.startsWith('A')).toBe(true);

    const withYear = niceBookName('2015-' + 'taktika_'.repeat(30) + '.pdf');
    expect(withYear.length).toBeLessThanOrEqual(BOOK_NAME_MAX);
    expect(withYear.endsWith('(2015)')).toBe(true);
    expect(withYear.startsWith('Taktika')).toBe(true);
  });

  it('8. Dots inside the filename are preserved', () => {
    expect(niceBookName('Ch.1.Tactics_v1.2.pdf')).toBe('Ch.1.Tactics v1.2');
    expect(niceBookName('1.e4_e5.pgn')).toBe('1.e4 e5');
    expect(niceBookName('А. Алехин. Избранные партии.pdf')).toBe('А. Алехин. Избранные партии');
  });

  it('scanBookName cleans the name and keeps « (скан)»', () => {
    expect(scanBookName('2015-praktikum_po_shakhmatnoy_taktike.pdf')).toBe('Praktikum po shakhmatnoy taktike (2015) (скан)');
    expect(scanBookName('')).toBe('Скан (скан)');
  });

  it('cleanTitle strips control/bidi chars, collapses spaces, caps at 120', () => {
    expect(cleanTitle('  Вилки\n\t и связки ')).toBe('Вилки и связки');
    expect(cleanTitle('\u202eabc\u200b')).toBe('abc');
    expect(cleanTitle('   ')).toBe('');
    expect(cleanTitle('я'.repeat(150))).toHaveLength(BOOK_NAME_MAX);
  });
});

describe('findScanBook (backward compatibility)', () => {
  it('finds old scanned book by legacy raw name, by scanFp after rename, or by item fp', () => {
    const file = '2015-praktikum_po_taktike.pdf';
    const clean = scanBookName(file);
    const legacy = legacyScanBookName(file);
    const oldBook = { id: 'b1', name: legacy, items: [] };
    expect(findScanBook([oldBook], 'fp1', clean, legacy)).toBe(oldBook);

    const renamedBook = { id: 'b2', name: 'Мой практикум', scanFp: 'fp2', items: [] };
    expect(findScanBook([renamedBook], 'fp2', clean, legacy)).toBe(renamedBook);

    const byItemBook = { id: 'b3', name: 'Старое имя', items: [{ id: 'scan-0-0', fp: 'fp3' }] };
    expect(findScanBook([byItemBook], 'fp3', clean, legacy)).toBe(byItemBook);

    const remoteBook = { id: 'set-1', name: clean, remote: { setId: '1' }, items: [] };
    expect(findScanBook([remoteBook], 'fp4', clean, legacy)).toBeNull();
  });
});

describe('names that must not mix books up', () => {
  it('a book of another file with the same name is not taken', () => {
    const name = scanBookName('book.pdf');
    expect(scanBookName('book (1).pdf')).toBe(name);
    const a = { id: 'a', name, scanFp: 'fpA', items: [] }, b = { id: 'b', name, items: [{ id: 'scan-0-0', fp: 'fpB' }] };
    expect(findScanBook([a, b], 'fpC', name, name)).toBeNull();
    expect(findScanBook([a, b], 'fpB', name, name)).toBe(b);
    expect(findScanBook([a, b], 'fpA', name, name)).toBe(a);
  });
  it('the books the app finds by name have no ✎', () => {
    for (const name of [RECORD_BOOK, LESSONS_BOOK, PLAY_BOOK, STUDENT_GAMES_BOOK, 'Партии зала 05.12.2026', 'Мои позиции']) {
      expect(isAppBookName(name)).toBe(true);
      const html = booksHTML([{ id: 'x', name, items: [] }], 'x', null, {});
      expect(html).not.toContain('data-renbook');
      expect(html).toContain('data-delbook="x"');
    }
    expect(isAppBookName('Мои партии 2026')).toBe(false);
  });
});

describe('booksHTML rename button visibility', () => {
  it('shows ✎ only on own books with delete button, never on coach sets or when noDelete', () => {
    const books = [
      { id: 'own1', name: 'Своя книга', items: [] },
      { id: 'set-1', name: 'От тренера', remote: { setId: '1' }, items: [] }
    ];
    const html = booksHTML(books, 'own1', null, {});
    expect(html).toContain('data-renbook="own1"');
    expect(html).toContain('data-delbook="own1"');
    expect(html).not.toContain('data-renbook="set-1"');
    expect(html).not.toContain('data-delbook="set-1"');

    const inLesson = booksHTML(books, 'own1', null, { noDelete: true });
    expect(inLesson).not.toContain('data-renbook');
    expect(inLesson).not.toContain('data-delbook');
  });
});

describe('api.renameSet', () => {
  function fakeSetClient(initialSets) {
    const db = initialSets.map((s) => Object.assign({}, s));
    const updates = [];
    const client = {
      from(table) {
        let patch = null, filters = [];
        const q = {
          update(p) { patch = p; return q; },
          eq(k, v) { filters.push([k, v]); return q; },
          select() { return q; },
          then(ok, bad) {
            return Promise.resolve().then(() => {
              expect(table).toBe('sets');
              updates.push({ patch, filters });
              const matched = db.filter((r) => filters.every(([k, v]) => r[k] === v));
              matched.forEach((r) => Object.assign(r, patch));
              return { data: matched.map((r) => ({ id: r.id })), error: null };
            }).then(ok, bad);
          }
        };
        return q;
      },
      rpc: async () => ({ data: null, error: null }),
      auth: {}
    };
    return { db, updates, api: createApi(client) };
  }

  it('updates only sets.title and returns true when a row changed', async () => {
    const { db, updates, api } = fakeSetClient([{ id: 's1', title: 'Старое', source: 'Книга' }]);
    const ok = await api.renameSet('s1', 'Новое название');
    expect(ok).toBe(true);
    expect(db[0]).toEqual({ id: 's1', title: 'Новое название', source: 'Книга' });
    expect(updates[0].patch).toEqual({ title: 'Новое название' });
  });

  it('returns false when no matching set row exists', async () => {
    const { api } = fakeSetClient([{ id: 's1', title: 'Старое' }]);
    expect(await api.renameSet('missing', 'Новое')).toBe(false);
  });
});

describe('student sync updates renamed set title', () => {
  it('replaces local remote book name while keeping puzzle progress', async () => {
    const FEN = '6k1/5ppp/8/8/8/8/5PPP/3R2K1 w - - 0 1';
    let title = '2015-praktikum_po_taktike';
    const books = [];
    const queue = { enqueue() {}, size: () => 0, flush: async () => ({ sent: 0 }), clear() {} };
    const api = {
      session: async () => ({ user: { id: 'u1' } }),
      whoami: async () => ({ role: 'student', student_id: 'st1' }),
      fetchAssigned: async () => ({
        sets: [{
          id: 'setA', title, source: 'Книга', created_at: '2026-12-01T00:00:00Z', allow_solution: false,
          set_items: [{ id: 'it1', position: 0, kind: 'puzzle', title: 'Задача 1', start_fen: FEN, movetext: '1. Rd8#' }]
        }],
        progress: []
      }),
      pushProgress: async () => 0
    };
    const sync = createSync({
      api, queue,
      getBooks: () => books,
      putBook: (b) => {
        const i = books.findIndex((x) => x.id === b.id);
        if (i >= 0) books[i] = b; else books.push(b);
      }
    });

    await sync.pull();
    expect(books[0].name).toBe('2015-praktikum_po_taktike');
    books[0].items[0].stat = { n: 1, ok: 1, clean: 1, fail: 0, box: 1, last: 1000, due: 2000, res: 'clean' };

    title = 'Практикум по тактике (2015)';
    await sync.pull();
    expect(books).toHaveLength(1);
    expect(books[0].name).toBe('Практикум по тактике (2015)');
    expect(books[0].items[0].stat.ok).toBe(1);
  });
});
