// Internal audit 2026-11-26 (A10, storage: a waiting save brought a deleted book back): this test failed before the fix.
import { describe, it, expect } from 'vitest';
import { IDBFactory } from 'fake-indexeddb';
import { createStore } from '../src/storage/store.js';

describe('storage: a deleted book does not come back', () => {
  it('a save that was still waiting (350 ms) is dropped when the book is deleted', async () => {
    const s = createStore({ indexedDB: new IDBFactory(), storage: null, dbName: 'audit-del' });
    await s.open();
    await s.put({ id: 'b1', name: 'Книга', items: [] });
    s.save({ id: 'b1', name: 'Книга', items: [{ id: 'i1' }] }); // e.g. a comment typed just before
    await s.del('b1');
    await new Promise((r) => setTimeout(r, 500));
    expect((await s.all()).map((b) => b.id)).toEqual([]);
  });
});
