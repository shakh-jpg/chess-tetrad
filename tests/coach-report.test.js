// Weekly report for parents (stage 6): text only, shared by the coach himself.
import { describe, it, expect } from 'vitest';
import { parentReport, weekLabel, shareLinks } from '../src/coach/report.js';
import { studentStats } from '../src/coach/stats.js';

const DAY = 864e5;
const NOW = new Date(2026, 10, 22, 12, 0, 0).getTime();
const iso = (t) => new Date(t).toISOString();

function data(attempts) {
  return {
    students: [{ id: 's1', nick: 'Арман', bound_at: iso(NOW - 30 * DAY) }],
    sets: [{ id: 'A', title: 'Мат в 1' }, { id: 'B', title: 'Вилки' }],
    assignments: [{ set_id: 'A', student_id: 's1' }, { set_id: 'B', student_id: 's1' }],
    items: [{ id: 'a1', set_id: 'A', position: 0, title: 'З1' }, { id: 'a2', set_id: 'A', position: 1, title: 'З2' },
      { id: 'b1', set_id: 'B', position: 0, title: 'В1' }, { id: 'b2', set_id: 'B', position: 1, title: 'В2' }],
    progress: [
      { student_id: 's1', item_id: 'a1', n: 1, res: 'clean', due_at: iso(NOW + 5 * DAY) },
      { student_id: 's1', item_id: 'a2', n: 1, res: 'help', due_at: iso(NOW + 5 * DAY) },
      { student_id: 's1', item_id: 'b1', n: 2, res: 'fail', due_at: iso(NOW) }
    ],
    attempts: attempts
  };
}
const WEEK = [
  { student_id: 's1', item_id: 'a1', result: 'clean', mistakes: 0, seconds: 40, at: iso(NOW - DAY) },
  { student_id: 's1', item_id: 'a2', result: 'help', mistakes: 2, seconds: 80, at: iso(NOW - 2 * DAY) },
  { student_id: 's1', item_id: 'b1', result: 'fail', mistakes: 3, seconds: 100, at: iso(NOW - 2 * DAY) },
  { student_id: 's1', item_id: 'b1', result: 'fail', mistakes: 1, at: iso(NOW - 12 * DAY) } // not this week
];

describe('parent report', () => {
  it('week label', () => {
    expect(weekLabel(NOW)).toBe('16–22 ноября 2026');
    expect(weekLabel(new Date(2026, 11, 3, 12).getTime())).toBe('27 ноября – 3 декабря 2026');
    expect(weekLabel(new Date(2027, 0, 2, 12).getTime())).toBe('27 декабря 2026 – 2 января 2027');
  });
  it('a week with work: numbers, successes, what to work on, comment, signature', () => {
    const s = studentStats(data(WEEK), 's1', NOW);
    const t = parentReport(s, { now: NOW, comment: '  Молодец, считает варианты.  ', coachName: 'Шахмардан' });
    expect(t).toContain('отчёт за неделю — Арман');
    expect(t).toContain('16–22 ноября 2026');
    expect(t).toContain('Дней с занятиями: 2 из 7. Попыток: 3.');
    expect(t).toContain('Решено 2 задачи, из них сразу, без ошибок и подсказок, — 1.');
    expect(t).toContain('Неверных ходов: 5. Не решено с первого раза до конца: 1.');
    expect(t).toContain('Набор «Мат в 1» решён полностью (2).');
    expect(t).toContain('Повторить 1 задача');
    expect(t).toContain('Больше всего ошибок: В1 (№1) (набор «Вилки»).');
    expect(t).toContain('Ещё не начаты: 1 задача в наборе «Вилки».');
    expect(t).toContain('Комментарий тренера:\nМолодец, считает варианты.');
    expect(t.trim().endsWith('— Тренер Шахмардан, «Шахматная тетрадь»')).toBe(true);
  });
  it('a week without work says so plainly; no empty comment block', () => {
    const s = studentStats(data([]), 's1', NOW);
    const t = parentReport(s, { now: NOW });
    expect(t).toContain('На этой неделе занятий с задачами не было.');
    expect(t).not.toContain('Комментарий тренера');
    expect(t).not.toContain('undefined');
    expect(t).not.toContain('NaN');
  });
  it('a cloud without the attempts table: only the totals', () => {
    const s = studentStats(data([]), 's1', NOW);
    const t = parentReport(s, { now: NOW, noAttempts: true });
    expect(t).toContain('Решено задач из наборов тренера: 2 из 4.');
    expect(t).not.toContain('занятий с задачами не было');
  });
  it('share links carry the text (encoded) and no other data', () => {
    const l = shareLinks('Отчёт & итог\nстрока', 'https://example.org/app/');
    expect(l.telegram).toBe('https://t.me/share/url?url=https%3A%2F%2Fexample.org%2Fapp%2F&text=' + encodeURIComponent('Отчёт & итог\nстрока'));
    expect(l.whatsapp).toBe('https://wa.me/?text=' + encodeURIComponent('Отчёт & итог\nстрока'));
  });
});
