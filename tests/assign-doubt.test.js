import { describe, it, expect } from 'vitest';
import { itemDoubtCount, doubtBadgeHTML, doubtSummary, doubtWarningText } from '../src/ui/assign-doubt.js';

describe('assign-doubt helpers (SCRUM-43)', () => {
  it('counts doubtful moves safely', () => {
    expect(itemDoubtCount(null)).toBe(0);
    expect(itemDoubtCount({})).toBe(0);
    expect(itemDoubtCount({ doubt: [] })).toBe(0);
    expect(itemDoubtCount({ doubt: [{ line: 0, path: ['e4'] }, { line: 0, path: ['e4', 'e5'] }] })).toBe(2);
  });

  it('renders badge with accessible Russian plurals only when count > 0', () => {
    expect(doubtBadgeHTML(0)).toBe('');
    expect(doubtBadgeHTML(1)).toContain('? 1');
    expect(doubtBadgeHTML(1)).toContain('не проверено: 1 ход');
    expect(doubtBadgeHTML(2)).toContain('не проверено: 2 хода');
    expect(doubtBadgeHTML(5)).toContain('не проверено: 5 ходов');
    expect(doubtBadgeHTML(11)).toContain('не проверено: 11 ходов');
    expect(doubtBadgeHTML(21)).toContain('не проверено: 21 ход');
  });

  it('summarizes selected items and declines Russian warning text accurately', () => {
    const items = [
      { id: 'clean' },
      { id: 'd1', doubt: [{ line: 0, path: ['Rd8#'] }] },
      { id: 'd3', doubt: [{ line: 0, path: ['e4'] }, { line: 0, path: ['e4', 'e5'] }, { line: 0, path: ['e4', 'e5', 'Qh5'] }] }
    ];
    expect(doubtSummary([items[0]])).toEqual({ records: 0, moves: 0 });
    expect(doubtSummary(items)).toEqual({ records: 2, moves: 4 });
    expect(doubtWarningText(0, 0)).toBe('');
    expect(doubtWarningText(1, 1)).toBe('В 1 выбранной записи не проверен 1 ход (помечен «?»). Ученик увидит его как верный.');
    expect(doubtWarningText(1, 3)).toBe('В 1 выбранной записи не проверено 3 хода (помечены «?»). Ученик увидит их как верные.');
    expect(doubtWarningText(2, 5)).toBe('В 2 выбранных записях не проверено 5 ходов (помечены «?»). Ученик увидит их как верные.');
    expect(doubtWarningText(11, 11)).toBe('В 11 выбранных записях не проверено 11 ходов (помечены «?»). Ученик увидит их как верные.');
    expect(doubtWarningText(21, 21)).toBe('В 21 выбранной записи не проверен 21 ход (помечен «?»). Ученик увидит его как верный.');
  });
});
