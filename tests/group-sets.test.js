// «Назначить набор» for a group: api.assignSet over a small in-memory cloud (unique keys as in the
// database), and the model of the tab «Задания».
import { describe, it, expect } from 'vitest';
import { createApi } from '../src/sync/api.js';
import { coachStats } from '../src/coach/stats.js';
import { groupSets, groupSetsHTML, groupSetRowText, groupPageHTML, SOLO } from '../src/ui/groups-view.js';

const FEN = '6k1/5ppp/8/8/8/8/5PPP/3R2K1 w - - 0 1';
const SET = (o) => Object.assign({ title: 'Вилки', source: 'Книга', allowSolution: false, topic: '', rows: [0, 1].map((i) => ({ position: i, kind: 'puzzle', title: 'З' + i, start_fen: FEN, movetext: '1. Rd8#' })) }, o);
const KEYS = { sets: (r) => r.id, set_items: (r) => r.id, assignments: (r) => r.set_id + r.student_id };

// fail(table, op) -> 'before' (nothing arrives) | 'after' (saved, the answer is lost) | undefined
function cloud() {
  const db = { sets: [], set_items: [], assignments: [] };
  const c = { db, fail: () => undefined, noTopic: false };
  const lost = { data: null, error: { message: 'TypeError: Failed to fetch' } };
  c.client = {
    from(t) {
      let rows = null, filters = [], range = null;
      const run = () => {
        const f = c.fail(t, rows ? 'write' : 'read');
        if (f === 'before') return lost;
        if (rows) {
          if (c.noTopic && rows.some((r) => 'topic' in r)) return { data: null, error: { message: "Could not find the 'topic' column" } };
          rows.forEach((r) => { if (!db[t].some((x) => KEYS[t](x) === KEYS[t](r))) db[t].push(r); });
          return f === 'after' ? lost : { data: null, error: null };
        }
        const out = db[t].filter((r) => filters.every(([k, v]) => r[k] === v));
        return { data: range ? out.slice(range[0], range[1] + 1) : out, error: null };
      };
      const q = {
        upsert(r, o) { expect(o.ignoreDuplicates).toBe(true); rows = [].concat(r); return q; },
        select: () => q, order: () => q, eq(k, v) { filters.push([k, v]); return q; }, range(a, b) { range = [a, b]; return q; },
        then: (ok, bad) => Promise.resolve().then(run).then(ok, bad)
      };
      return q;
    },
    rpc: async () => ({ data: null, error: null }), auth: {}
  };
  c.api = createApi(c.client);
  return c;
}
const who = (c) => c.db.assignments.map((a) => a.student_id).sort();

describe('assignSet: one set for a group', () => {
  it('one set in the cloud for everybody', async () => {
    const c = cloud();
    expect((await c.api.assignSet('c1', SET(), ['s1', 's2', 's3'], {})).already).toEqual([]);
    expect([c.db.sets.length, c.db.set_items.length]).toEqual([1, 2]);
    expect(who(c)).toEqual(['s1', 's2', 's3']);
  });
  it('again: the same set, only the new students', async () => {
    const c = cloud();
    const a = await c.api.assignSet('c1', SET(), ['s1'], {});
    const b = await c.api.assignSet('c1', SET(), ['s1', 's2'], {});
    expect(b).toEqual({ setId: a.setId, already: ['s1'] });
    expect([c.db.sets.length, who(c)]).toEqual([1, ['s1', 's2']]);
  });
  it('other records, moves, name or «Разрешить показ решения»: another set', async () => {
    const c = cloud();
    await c.api.assignSet('c1', SET(), ['s1'], {});
    const moves = SET(); moves.rows[1].movetext = '1. Rd1';
    for (const s of [SET({ rows: SET().rows.slice(0, 1) }), moves, SET({ title: 'Б' }), SET({ allowSolution: true })]) await c.api.assignSet('c1', s, ['s1'], {});
    expect(c.db.sets.length).toBe(5);
  });
  for (const table of ['sets', 'set_items', 'assignments']) for (const when of ['before', 'after']) {
    it(`connection lost at ${table} (${when} saving): the retry makes no second set and leaves nobody out`, async () => {
      const c = cloud(), plan = {};
      c.fail = (t, op) => (t === table && op === 'write' ? when : undefined);
      await expect(c.api.assignSet('c1', SET(), ['s1', 's2'], plan)).rejects.toThrow(/Failed to fetch/);
      c.fail = () => undefined;
      expect(await c.api.setStudents(plan.setId)).toEqual(table === 'assignments' && when === 'after' ? ['s1', 's2'] : []);
      await c.api.assignSet('c1', SET(), ['s1', 's2'], plan);
      expect([c.db.sets.length, c.db.set_items.length, who(c)]).toEqual([1, 2, ['s1', 's2']]);
    });
  }
  it('a cloud without the column of the topic', async () => {
    const c = cloud(); c.noTopic = true;
    await c.api.assignSet('c1', SET({ topic: 'Вилка' }), ['s1'], {});
    expect(c.db.sets[0].topic).toBeUndefined();
    expect(who(c)).toEqual(['s1']);
  });
});

describe('«Задания» of a group', () => {
  const data = {
    students: [{ id: 's1', nick: 'А' }, { id: 's2', nick: 'Б' }],
    sets: [{ id: 'old', title: 'Старый', created_at: '2026-12-01' }, { id: 'new', title: '<b>Новый</b>', created_at: '2026-12-20' }, { id: 'x', title: 'Чужой', created_at: '2026-12-21' }],
    items: [{ id: 'o1', set_id: 'old' }, { id: 'n1', set_id: 'new' }, { id: 'n2', set_id: 'new' }],
    assignments: [{ set_id: 'old', student_id: 's1' }, { set_id: 'new', student_id: 's1' }, { set_id: 'new', student_id: 's2' }, { set_id: 'x', student_id: 'other' }],
    progress: [{ student_id: 's1', item_id: 'n1', n: 1, res: 'clean' }], attempts: []
  };
  const st = coachStats(data, Date.parse('2026-12-23'));
  it('only the sets of the present students, the newest first', () => {
    expect(groupSets(data, st).map((s) => [s.id, s.rows.length, s.solved, s.total])).toEqual([['new', 2, 1, 4], ['old', 1, 0, 1]]);
  });
  it('names are escaped; no sets: said', () => {
    expect(groupSetsHTML(data, st)).toContain('&lt;b&gt;Новый');
    expect(groupSetsHTML(data, st)).not.toContain('<b>Новый');
    expect(groupSetsHTML({ sets: [] }, st)).toContain('ещё ничего не назначено');
  });
  it('«Индивидуально»: nothing for everybody at once', () => {
    expect(groupPageHTML(SOLO, 'Индивидуально', st.group, 'x', { offline: false, noAttempts: false, tab: 'sets' })).not.toMatch(/gp-assign|gp-lesson|data-tab/);
  });
  it('student breakdown matches coachStats: clean, with mistakes, failed, untouched, games-only', () => {
    const d = {
      students: [{ id: 's1', nick: 'Микс' }, { id: 's2', nick: 'Чисто' }, { id: 's3', nick: 'Новый' }],
      sets: [
        { id: 'p', title: 'Задачи', created_at: '2026-12-20' },
        { id: 'g', title: 'Только партии', created_at: '2026-12-19' }
      ],
      items: [
        { id: 'p1', set_id: 'p', kind: 'puzzle' },
        { id: 'p2', set_id: 'p', kind: 'puzzle' },
        { id: 'p3', set_id: 'p', kind: 'puzzle' },
        { id: 'p4', set_id: 'p', kind: 'puzzle' },
        { id: 'g1', set_id: 'g', kind: 'game' }
      ],
      assignments: [
        { set_id: 'p', student_id: 's1' }, { set_id: 'p', student_id: 's2' }, { set_id: 'p', student_id: 's3' },
        { set_id: 'g', student_id: 's3' }
      ],
      progress: [
        { student_id: 's1', item_id: 'p1', n: 1, res: 'clean' },
        { student_id: 's1', item_id: 'p2', n: 2, res: 'help' },
        { student_id: 's1', item_id: 'p3', n: 1, res: 'fail' },
        { student_id: 's2', item_id: 'p1', n: 1, res: 'clean' }
      ],
      attempts: []
    };
    const stats = coachStats(d, Date.parse('2026-12-24'));
    const sets = groupSets(d, stats);
    const pSet = sets.find((x) => x.id === 'p');
    const gSet = sets.find((x) => x.id === 'g');
    // numbers in groupSets match studentStats in coachStats
    for (const s of stats.students) {
      for (const sr of s.sets) {
        const gr = sets.find((x) => x.id === sr.id).rows.find((r) => r.student === s.id).row;
        expect(gr).toEqual(sr);
      }
    }
    expect(groupSetRowText(pSet.rows.find((r) => r.student === 's1').row)).toBe('решено 2 из 4 · сразу 1 · с ошибками 1 · не решено 1');
    // zero counters omitted
    expect(groupSetRowText(pSet.rows.find((r) => r.student === 's2').row)).toBe('решено 1 из 4 · сразу 1');
    // untouched puzzle set -> «не начинал»
    expect(groupSetRowText(pSet.rows.find((r) => r.student === 's3').row)).toBe('не начинал');
    // game-only set (total === 0) -> never «не начинал»
    const gText = groupSetRowText(gSet.rows.find((r) => r.student === 's3').row);
    expect(gText).toBe('решено 0 из 0');
    expect(gText).not.toContain('не начинал');
    const html = groupSetsHTML(d, stats);
    expect(html).toContain('решено 2 из 4 · сразу 1 · с ошибками 1 · не решено 1');
    expect(html).toContain('решено 1 из 4 · сразу 1');
    expect(html).toContain('не начинал');
  });
});
