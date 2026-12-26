// Coach's statistics (stage 6): numbers per student and for the group, attempts upload.
import { describe, it, expect } from 'vitest';
import { activityDays, studentStats, coachStats, pct, fmtSeconds } from '../src/coach/stats.js';
import { attemptToRow } from '../src/sync/model.js';
import { createQueue } from '../src/sync/queue.js';
import { createSync } from '../src/sync/sync.js';
import { createApi, fetchAll, isMissing } from '../src/sync/api.js';
import { activityChart, groupHTML, studentRowHTML } from '../src/ui/coach-view.js';
import { studentHTML, setsHTML, statsHTML } from '../src/ui/students-pages.js';

const DAY = 864e5;
// local noon, so day boundaries do not depend on the time zone of the test machine
const NOW = new Date(2026, 10, 22, 12, 0, 0).getTime();
const iso = (t) => new Date(t).toISOString();

function sample() {
  return {
    students: [
      { id: 's1', nick: 'Арман', bound_at: iso(NOW - 20 * DAY), last_seen_at: iso(NOW - DAY), has_password: true },
      { id: 's2', nick: 'Дана', bound_at: null, last_seen_at: null }
    ],
    sets: [{ id: 'A', title: 'Мат в 1', source: 'Книга' }, { id: 'B', title: 'Вилки', source: 'Книга' }],
    assignments: [{ set_id: 'A', student_id: 's1' }, { set_id: 'B', student_id: 's1' }, { set_id: 'A', student_id: 's2' }],
    items: [
      { id: 'a1', set_id: 'A', position: 0, title: 'З1' }, { id: 'a2', set_id: 'A', position: 1, title: 'З2' },
      { id: 'a3', set_id: 'A', position: 2, title: 'З3' }, { id: 'b1', set_id: 'B', position: 0, title: 'В1' }
    ],
    progress: [
      { student_id: 's1', item_id: 'a1', n: 2, res: 'clean', due_at: iso(NOW - DAY), last_at: iso(NOW - 2 * DAY) }, // due
      { student_id: 's1', item_id: 'a2', n: 1, res: 'help', due_at: iso(NOW + 3 * DAY), last_at: iso(NOW - DAY) },
      { student_id: 's1', item_id: 'b1', n: 1, res: 'fail', due_at: iso(NOW), last_at: iso(NOW - 3 * DAY) } // failed => due
    ],
    attempts: [
      { student_id: 's1', item_id: 'a1', result: 'clean', mistakes: 0, hints: 0, seconds: 30, at: iso(NOW - 2 * DAY) },
      { student_id: 's1', item_id: 'a1', result: 'help', mistakes: 2, hints: 1, seconds: 90, at: iso(NOW - 10 * DAY) },
      { student_id: 's1', item_id: 'a2', result: 'help', mistakes: 1, hints: 0, seconds: 60, at: iso(NOW - DAY) },
      { student_id: 's1', item_id: 'b1', result: 'fail', mistakes: 3, hints: 2, seconds: 200, at: iso(NOW - 3 * DAY) },
      { student_id: 's1', item_id: 'b1', result: 'fail', mistakes: 1, hints: 0, seconds: 20, at: iso(NOW - 40 * DAY) }, // too old
      { student_id: 's2', item_id: 'a1', result: 'clean', mistakes: 0, hints: 0, seconds: 10, at: iso(NOW) }
    ]
  };
}

describe('activity by day', () => {
  it('gives 28 calendar days, oldest first, ending today', () => {
    const d = activityDays([{ at: iso(NOW), mistakes: 2 }, { at: iso(NOW - 27 * DAY) }, { at: iso(NOW - 28 * DAY) }], NOW);
    expect(d.length).toBe(28);
    expect(d[27]).toMatchObject({ n: 1, mistakes: 2 });
    expect(d[0].n).toBe(1);
    expect(d.reduce((a, x) => a + x.n, 0)).toBe(2); // 28 days ago is outside
  });
});

describe('student statistics', () => {
  it('counts solved / failed / due by sets, same rules as the cloud summary', () => {
    const s = studentStats(sample(), 's1', NOW);
    expect(s).toMatchObject({ nick: 'Арман', joined: true, hasPassword: true, total: 4, solved: 2, clean: 1, failed: 1, due: 2, untouched: 1 });
    expect(s.sets.map((r) => [r.title, r.solved, r.total, r.due])).toEqual([['Мат в 1', 2, 3, 1], ['Вилки', 0, 1, 1]]);
    expect(s.dueItems.map((d) => d.title)).toEqual(['З1 (№1)', 'В1 (№1)']);
    expect(s.dueItems[1]).toMatchObject({ failed: true, set: 'Вилки' });
  });
  it('mistakes, active days, time and the last week come from the attempts of the last 4 weeks', () => {
    const s = studentStats(sample(), 's1', NOW);
    expect(s.attempts28).toBe(4);
    expect(s.mistakes28).toBe(6);
    expect(s.fails28).toBe(1);
    expect(s.activeDays).toBe(4);
    expect(s.avgSeconds).toBe(60); // (30 + 90 + 60) / 3, failed attempts are not timed
    expect(s.week).toMatchObject({ attempts: 3, solved: 2, clean: 1, mistakes: 4, fails: 1, activeDays: 3 });
    expect(s.hardItems[0]).toMatchObject({ id: 'b1', mistakes: 3, fails: 1 });
  });
  it('a student without sets and attempts has zeros, not errors', () => {
    const s = studentStats({ students: [{ id: 'x', nick: 'Новый' }] }, 'x', NOW);
    expect(s).toMatchObject({ total: 0, solved: 0, due: 0, attempts28: 0, activeDays: 0, avgSeconds: 0 });
    expect(s.days.length).toBe(28);
  });
});

describe('group statistics', () => {
  it('sums students, days and sets', () => {
    const st = coachStats(sample(), NOW);
    expect(st.students.map((s) => s.nick)).toEqual(['Арман', 'Дана']);
    expect(st.group).toMatchObject({ students: 2, joined: 1, total: 7, solved: 2, due: 2, activeWeek: 2 });
    expect(st.group.days[27].n).toBe(1); // Дана today
    expect(st.group.days.reduce((a, d) => a + d.n, 0)).toBe(5);
    const a = st.group.sets.find((x) => x.id === 'A');
    expect(a).toMatchObject({ students: 2, total: 6, solved: 2 });
  });
  it('helpers', () => {
    expect(pct(1, 3)).toBe(33);
    expect(pct(1, 0)).toBe(0);
    expect(fmtSeconds(45)).toBe('45\u00a0с');
    expect(fmtSeconds(125)).toBe('2\u00a0мин\u00a005\u00a0с');
    expect(fmtSeconds(120)).toBe('2\u00a0мин');
  });
});

describe('statistics screen (HTML)', () => {
  it('draws a 28-bar SVG chart and escapes names from the cloud', () => {
    const data = sample();
    data.students[0].nick = '<img src=x onerror=alert(1)>';
    data.sets[0].title = '<b>x</b>';
    const st = coachStats(data, NOW);
    const svg = activityChart(st.students[0].days);
    expect((svg.match(/<g>/g) || []).length).toBe(28);
    const html = studentHTML(st.students[0], {}) + setsHTML(st.students[0], {}) + statsHTML(st.students[0], {}) + groupHTML(st) + studentRowHTML(st.students[0]);
    expect(html).not.toContain('<img');
    expect(html).not.toContain('<b>x</b>');
    expect(html).toContain('&lt;img');
  });
  it('without the attempts table it says so instead of showing zeros', () => {
    const st = coachStats(sample(), NOW);
    expect(statsHTML(st.students[0], { noAttempts: true })).toContain('после обновления облака');
    expect(groupHTML(st, { noAttempts: true })).not.toContain('<svg');
  });
});

describe('attempts upload', () => {
  it('attemptToRow keeps only what the statistics need and clamps values', () => {
    const r = attemptToRow('i1', { kind: 'help', wrong: 250, hints: -1, seconds: 12.7, at: 5 }, () => 'ID');
    expect(r).toEqual({ id: 'ID', item_id: 'i1', result: 'help', mistakes: 99, hints: 0, seconds: 12, at: 5 });
    expect(attemptToRow('i1', { kind: 'other' })).toBe(null);
    expect(attemptToRow('i1', { kind: 'clean', seconds: null }).id).toMatch(/^[0-9a-f-]{36}$/);
  });
  it('the attempts queue keeps every attempt (keyed by id) and drops the oldest above the limit', () => {
    const q = createQueue({ keyOf: (r) => r.id, max: 3 });
    for (let i = 1; i <= 5; i++) q.enqueue({ id: 'a' + i, item_id: 'same', n: 1, at: i });
    expect(q.rows().map((r) => r.id).sort()).toEqual(['a3', 'a4', 'a5']);
  });
  it('sync: a finished attempt in a coach set goes to the attempts queue and is pushed after progress', async () => {
    const order = [];
    const api = {
      session: async () => ({}),
      whoami: async () => ({ role: 'student' }),
      fetchAssigned: async () => ({ sets: [], progress: [] }),
      pushProgress: async (rows) => { order.push('progress:' + rows.length); },
      pushAttempts: async (rows) => { order.push('attempts:' + rows.length); }
    };
    const attempts = createQueue({ keyOf: (r) => r.id });
    const sync = createSync({ api, queue: createQueue(), attempts, getBooks: () => [], putBook: () => {}, newId: (() => { let n = 0; return () => 'id' + (++n); })() });
    await sync.refreshRole();
    const book = { id: 'set-S', remote: { setId: 'S' } };
    const item = { id: 'i1', stat: { n: 1, ok: 1, clean: 1, fail: 0, box: 1, last: 1, due: 2, res: 'clean' } };
    sync.onProgress(book, item, { kind: 'clean', wrong: 0, hints: 0, seconds: 5, at: 1 });
    sync.onProgress(book, item, { kind: 'help', wrong: 1, hints: 0, seconds: 9, at: 2 });
    expect(sync.onProgress({ id: 'own' }, item, { kind: 'clean' })).toBe(false); // own books are not sent
    expect(attempts.size()).toBe(2);
    const r = await sync.flush();
    expect(order).toEqual(['progress:1', 'attempts:2']);
    expect(r.attempts).toBe(2);
    expect(attempts.size()).toBe(0);
  });
  it('a cloud without the attempts function keeps the attempts on the device', async () => {
    const api = {
      session: async () => ({}), whoami: async () => ({ role: 'student' }),
      pushProgress: async () => 0,
      pushAttempts: async () => { throw new Error('Could not find the function public.push_attempts'); }
    };
    const attempts = createQueue({ keyOf: (r) => r.id });
    const sync = createSync({ api, queue: createQueue(), attempts, getBooks: () => [], putBook: () => {} });
    await sync.refreshRole();
    sync.onProgress({ id: 'set-S', remote: { setId: 'S' } }, { id: 'i1', stat: { n: 1, last: 1 } }, { kind: 'fail' });
    const r = await sync.flush();
    expect(r.attemptsError).toBeTruthy();
    expect(attempts.size()).toBe(1);
  });
});

describe('API: paging and older clouds', () => {
  it('fetchAll reads page after page until a short page', async () => {
    const pages = [];
    const r = await fetchAll(async (a, b) => { pages.push([a, b]); return { data: new Array(a < 2000 ? 1000 : 3).fill(0), error: null }; });
    expect(pages).toEqual([[0, 999], [1000, 1999], [2000, 2999]]);
    expect(r.data.length).toBe(2003);
  });
  it('isMissing recognizes a missing table / function', () => {
    expect(isMissing({ message: "Could not find the table 'public.attempts' in the schema cache", code: 'PGRST205' }, 'attempts')).toBe(true);
    expect(isMissing({ message: 'permission denied for table attempts', code: '42501' }, 'attempts')).toBe(false);
  });
  it('coachOverview works on a cloud without the stage-6 migration', async () => {
    const tables = {
      students: (q) => q.ops.some((o) => o[0] === 'select' && /consent_at/.test(o[1])) ? { data: null, error: { message: 'column students.consent_at does not exist' } } : { data: [{ id: 's1', nick: 'А' }], error: null },
      attempts: { data: null, error: { message: "Could not find the table 'public.attempts' in the schema cache", code: 'PGRST205' } }
    };
    const client = {
      rpc: async () => ({ data: { role: 'coach' }, error: null }),
      from: (name) => {
        const q = { ops: [] };
        const chain = new Proxy({}, { get(_, op) {
          if (op === 'then') { const res = tables[name] || { data: [], error: null }; return (ok, bad) => Promise.resolve(typeof res === 'function' ? res(q) : res).then(ok, bad); }
          return (...args) => { q.ops.push([op, ...args]); return chain; };
        } });
        return chain;
      }
    };
    const d = await createApi(client).coachOverview(NOW - 35 * DAY);
    expect(d.students).toEqual([{ id: 's1', nick: 'А' }]);
    expect(d.attempts).toEqual([]);
    expect(d.missing.sort()).toEqual(['attempts', 'consent']);
  });
});
