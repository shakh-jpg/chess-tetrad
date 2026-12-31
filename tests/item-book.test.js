import { describe, it, expect } from 'vitest';
import { itemBook } from '../src/ui/item-book.js';

const A = { id: 'a', items: [{ id: 'a1' }] }, B = { id: 'b', items: [{ id: 'b1' }] };

describe('itemBook: the book of the record on the board', () => {
  it('is the record\'s own book, whichever is chosen in the list', () => {
    expect(itemBook({ book: A, books: [A, B], item: A.items[0] })).toBe(A);
    expect(itemBook({ book: B, books: [A, B], item: A.items[0] })).toBe(A);
  });
  it('is found by id when a set came again from the cloud with new objects', () => {
    expect(itemBook({ book: B, books: [A, B], item: { id: 'a1' } })).toBe(A);
  });
  it('is the chosen book when nothing is open or the record is in no book', () => {
    expect(itemBook({ book: B, books: [A, B], item: null })).toBe(B);
    expect(itemBook({ book: B, books: [A, B], item: { id: 'live' } })).toBe(B);
    expect(itemBook({ book: null, books: [], item: { id: 'live' } })).toBe(null);
  });
});
