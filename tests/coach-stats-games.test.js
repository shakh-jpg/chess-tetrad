// Internal audit 2026-11-26 (A4, coach statistics: games in a set were counted as unsolved puzzles): this test failed before the fix.
import { describe, it, expect } from 'vitest';
import { studentStats, coachStats } from '../src/coach/stats.js';
import { summarize } from '../src/sync/model.js';

describe('coach statistics: games in a set are not puzzles', () => {
  const now = Date.UTC(2026, 10, 26, 12);
  const data = {
    students: [{ id: 's1', nick: 'Тимур', bound_at: '2026-11-01T00:00:00Z' }],
    sets: [{ id: 'A', title: 'Набор' }],
    assignments: [{ set_id: 'A', student_id: 's1' }],
    items: [{ id: 'p1', set_id: 'A', position: 0, kind: 'puzzle' }, { id: 'g1', set_id: 'A', position: 1, kind: 'game' }],
    progress: [{ student_id: 's1', item_id: 'p1', n: 1, res: 'clean', due_at: '2026-12-01T00:00:00Z' }],
    attempts: []
  };
  it('the student card counts the puzzle only (the student sees «Всё решено» too)', () => {
    const s = studentStats(data, 's1', now);
    expect(s.total).toBe(1);
    expect(s.untouched).toBe(0);
    expect(s.sets[0]).toMatchObject({ total: 1, solved: 1 });
    expect(coachStats(data, now).group.total).toBe(1);
  });
  it('the cloud summary agrees', () => {
    expect(summarize(data, now)[0]).toMatchObject({ total: 1, solved: 1, untouched: 0 });
  });
});
