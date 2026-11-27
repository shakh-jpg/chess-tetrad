// Internal audit A7: the books with the students' games that a coach is asked about on sign-out.
import { describe, it, expect } from 'vitest';
import { studentDataBooks } from '../src/coach/local-data.js';
import { hallBookName } from '../src/play/save.js';

describe('students\' data on the coach\'s device', () => {
  it('«Партии учеников» and the hall books, not the coach\'s own books or a student\'s set', () => {
    const books = [
      { id: 'a', name: 'Партии учеников' }, { id: 'b', name: hallBookName(Date.UTC(2026, 10, 26, 12)) },
      { id: 'c', name: 'Сыгранные партии' }, { id: 'd', name: 'Мои партии' }, { id: 'e', name: 'Учебник' },
      { id: 'f', name: 'Партии учеников', remote: { setId: 'x' } }, { id: 'g', name: 'Партии зала (мои заметки)' }
    ];
    expect(studentDataBooks(books).map((b) => b.id)).toEqual(['a', 'b']);
  });
});
