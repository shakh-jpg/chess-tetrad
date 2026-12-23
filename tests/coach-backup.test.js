// «Скачать копию облака» / «Открыть копию облака» (stage 6).
import { describe, it, expect } from 'vitest';
import { makeCloudBackup, parseCloudBackup, backupToData, backupSetsToBooks, CLOUD_BACKUP_FORMAT } from '../src/coach/backup.js';
import { coachStats } from '../src/coach/stats.js';
import { createApi } from '../src/sync/api.js';

const FEN = '6k1/5ppp/8/8/8/8/5PPP/3R2K1 w - - 0 1';
const raw = () => ({
  coach: { display_name: 'Тренер', user_id: 'COACH-UID' },
  students: [
    { id: 's1', nick: 'Арман', created_at: '2026-11-01T10:00:00Z', bound_at: '2026-11-02T10:00:00Z', last_seen_at: '2026-11-20T10:00:00Z', has_password: true, consent_at: '2026-11-01T10:00:00Z',
      user_id: 'DEVICE-UID', password_hash: '$2a$10$secret', code: 'ABCD-EFGH-JKMN', login: 'arman2014' }
  ],
  sets: [{ id: 'A', title: 'Мат в 1', source: 'Книга', created_at: '2026-11-01T10:00:00Z', allow_solution: false, coach_id: 'COACH-UID' }],
  items: [
    { id: 'i2', set_id: 'A', position: 1, kind: 'puzzle', title: 'З2', start_fen: FEN, movetext: '1. Rd8#' },
    { id: 'i1', set_id: 'A', position: 0, kind: 'puzzle', title: 'З1', start_fen: FEN, movetext: '1. Rd8#' },
    { id: 'bad', set_id: 'A', position: 2, kind: 'puzzle', title: 'Плохая', start_fen: 'nonsense', movetext: '' }
  ],
  assignments: [{ set_id: 'A', student_id: 's1', assigned_at: '2026-11-02T10:00:00Z' }],
  progress: [{ student_id: 's1', item_id: 'i1', n: 2, ok: 2, clean: 1, fail: 0, box: 1, last_at: '2026-11-20T10:00:00Z', due_at: '2026-11-21T10:00:00Z', res: 'clean' }],
  attempts: [{ id: 'x1', student_id: 's1', item_id: 'i1', result: 'clean', mistakes: 0, hints: 0, seconds: 20, at: '2026-11-20T10:00:00Z' }],
  lessons: []
});

describe('cloud copy', () => {
  it('contains the coach data but no passwords, hashes, codes, logins or device ids', () => {
    const b = makeCloudBackup(raw(), Date.UTC(2026, 10, 22));
    const text = JSON.stringify(b);
    expect(b.app).toBe(CLOUD_BACKUP_FORMAT);
    expect(b.students[0]).toEqual({ id: 's1', nick: 'Арман', created_at: '2026-11-01T10:00:00Z', bound_at: '2026-11-02T10:00:00Z', last_seen_at: '2026-11-20T10:00:00Z', has_password: true, consent_at: '2026-11-01T10:00:00Z' });
    for (const secret of ['DEVICE-UID', 'COACH-UID', 'secret', 'ABCD-EFGH', 'arman2014', 'password_hash', 'user_id']) expect(text).not.toContain(secret);
    expect(b.sets[0].items.map((i) => i.id)).toEqual(['i1', 'i2', 'bad']); // by position, inside the set
    expect(b.progress.length).toBe(1);
    expect(b.attempts.length).toBe(1);
  });

  it('round trip: download → open gives the same statistics', () => {
    const r = parseCloudBackup(JSON.stringify(makeCloudBackup(raw(), Date.UTC(2026, 10, 22))));
    expect(r.ok).toBe(true);
    expect(r.summary).toEqual({ students: 1, sets: 1, items: 3, assignments: 1, progress: 1, attempts: 1, games: 0, topics: 0, groups: 0 });
    const st = coachStats(backupToData(r.backup), Date.UTC(2026, 10, 22, 12));
    expect(st.students[0]).toMatchObject({ nick: 'Арман', total: 3, solved: 1, due: 1, hasPassword: true });
  });

  it('a tampered file: unknown fields are dropped, values are clipped, bad rows skipped', () => {
    const b = makeCloudBackup(raw(), 1);
    b.students[0].password_hash = 'x'; b.students[0].nick = 'А'.repeat(500);
    b.students.push({ nick: 'без id' });
    b.progress.push({ student_id: 's1', item_id: 'i2', n: -5, box: 99, res: 'evil' });
    b.attempts.push({ id: 'x2', student_id: 's1', item_id: 'i1', result: 'drop table', at: '2026-11-20T10:00:00Z' });
    const r = parseCloudBackup(JSON.stringify(b));
    expect(r.ok).toBe(true);
    expect(JSON.stringify(r.backup)).not.toContain('password_hash');
    expect(r.backup.students.length).toBe(1);
    expect(r.backup.students[0].nick.length).toBe(40);
    expect(r.backup.progress[1]).toMatchObject({ n: 0, box: 5, res: '' });
    expect(r.backup.attempts.length).toBe(1);
  });

  it('rejects files that are not a cloud copy', () => {
    expect(parseCloudBackup('not json')).toMatchObject({ ok: false });
    expect(parseCloudBackup(JSON.stringify({ app: 'shakhmatnaya-tetrad', books: [] })).error).toMatch(/Данные/);
    expect(parseCloudBackup(JSON.stringify({ app: CLOUD_BACKUP_FORMAT, version: 99 })).error).toMatch(/новее|более новой/);
  });

  it('sets become the coach’s own local books (not linked to the cloud); invalid positions skipped', () => {
    const r = parseCloudBackup(JSON.stringify(makeCloudBackup(raw(), 1)));
    const books = backupSetsToBooks(r.backup, 1000);
    expect(books.length).toBe(1);
    expect(books[0]).toMatchObject({ id: 'cloud-copy-A', name: 'Мат в 1 (из копии облака)', created: 1000 });
    expect(books[0].remote).toBeUndefined();
    expect(books[0].items.map((i) => i.title)).toEqual(['З1', 'З2']);
  });

  it('API: coachBackup reads only whitelisted columns and works without later migrations', async () => {
    const selects = {};
    const tables = {
      coaches: { data: [{ display_name: 'Тренер' }], error: null },
      students: (q) => /consent_at/.test(q.ops.find((o) => o[0] === 'select')[1]) ? { data: null, error: { message: 'column students.consent_at does not exist' } } : { data: [{ id: 's1', nick: 'А' }], error: null },
      attempts: { data: null, error: { message: "Could not find the table 'public.attempts' in the schema cache", code: 'PGRST205' } },
      lessons: { data: null, error: { message: "Could not find the table 'public.lessons' in the schema cache", code: 'PGRST205' } }
    };
    const client = {
      rpc: async () => ({ data: { role: 'coach' }, error: null }),
      from: (name) => {
        const q = { ops: [] };
        const chain = new Proxy({}, { get(_, op) {
          if (op === 'then') { const res = tables[name] || { data: [], error: null }; return (ok, bad) => Promise.resolve(typeof res === 'function' ? res(q) : res).then(ok, bad); }
          return (...args) => { q.ops.push([op, ...args]); if (op === 'select') (selects[name] = selects[name] || []).push(args[0]); return chain; };
        } });
        return chain;
      }
    };
    const d = await createApi(client).coachBackup();
    expect(d.coach).toEqual({ display_name: 'Тренер' });
    expect(d.students).toEqual([{ id: 's1', nick: 'А' }]);
    expect(d.attempts).toEqual([]);
    expect(d.lessons).toEqual([]);
    const all = Object.values(selects).flat().join(' ');
    expect(all).not.toMatch(/user_id|hash|code|login/);
  });
});
