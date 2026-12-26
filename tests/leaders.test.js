// «Лидеры группы»: what the screens say (the numbers and the rights are in tests/sql/leaders.test.js)
import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import { studentLeadersHTML, groupLeadersHTML, mineText } from '../src/ui/leaders.js';
import { groupPageHTML } from '../src/ui/groups-view.js';

const part = (o) => Object.assign({ top: [{ nick: 'Алия', me: false }, { nick: 'Тимур <b>', me: true }], mine: 12, before: 5 }, o);
const G = { students: 5, activeWeek: 1, due: 0, solved: 1, total: 2 };

describe('the student', () => {
  it('nothing while no group has the table', () => { for (const x of [[], null, undefined, [{}]]) expect(studentLeadersHTML(x, 'week')).toBe(''); });
  it('three nicks, the own points, no text of others as HTML', () => {
    const h = studentLeadersHTML([{ week: part(), month: part({ mine: 90 }) }], 'week');
    expect(h).toContain('Алия'); expect(h).toContain('Тимур &lt;b&gt;'); expect(h).toContain('это вы');
    expect(h).toContain('Ваши очки: <b>12</b>'); expect(h).toContain('На 7 больше, чем на прошлой неделе!');
    expect(studentLeadersHTML([{ week: part(), month: part({ mine: 90 }) }], 'month')).toContain('<b>90</b>');
  });
  it('a small group: only the own points; two groups: two lists, the points once', () => {
    const h = studentLeadersHTML([{ week: part({ top: null }) }], 'week');
    expect(h).not.toContain('<ol'); expect(h).toContain('Ваши очки');
    const two = studentLeadersHTML([{ week: part() }, { week: part({ top: [] }) }], 'week');
    expect(two.match(/Ваши очки/g)).toHaveLength(1); expect(two).toContain('Пока никто не набрал очков');
  });
  it('fewer points than before is said without a reproach', () => {
    expect(mineText(part({ mine: 3, before: 40 }), 'week')).toBe('На прошлой неделе было 40.');
    expect(mineText(part({ mine: 0, before: 0 }), 'month')).toContain('первые очки');
  });
});

describe('the coach', () => {
  const o = { on: false, unit: 'week', offline: false, students: [{ id: 'a', nick: 'Алия' }], rows: { week: [{ student_id: 'a', points: 22, fresh: 8, again: 1, days: 1 }], month: [] } };
  it('points of everybody, a warning about a small group', () => {
    const h = groupLeadersHTML(o);
    expect(h).toContain('22 очка'); expect(h).toContain('новых задач 8 · повторов 1'); expect(h).toContain('меньше 4 учеников');
    expect(groupLeadersHTML(Object.assign({}, o, { rows: null }))).toContain('Считаю очки');
  });
  it('no tab before the SQL', () => {
    expect(groupPageHTML('g-1', 'Клуб', G, '', { offline: false, noAttempts: false, tab: 'leaders' })).not.toContain('Лидеры');
    expect(groupPageHTML('g-1', 'Клуб', G, '', { offline: false, noAttempts: false, tab: 'leaders', leadersHTML: 'LIST' })).toContain('LIST');
    expect(groupPageHTML('solo', 'Индивидуально', G, '', { offline: false, noAttempts: false, tab: 'leaders', leadersHTML: 'LIST' })).not.toContain('LIST');
  });
});

it('the file for the SQL Editor is the migration (reports/ is outside the repository: checked when it is there)', () => {
  const f = new URL('../../reports/SQL_для_вставки_2026-12-26_leaders.sql', import.meta.url), lf = (s) => s.replace(/\r\n/g, '\n');
  if (fs.existsSync(f)) expect(lf(fs.readFileSync(f, 'utf8'))).toBe(lf(fs.readFileSync(new URL('../supabase/migrations/20261226000001_leaders.sql', import.meta.url), 'utf8')));
});
