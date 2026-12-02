// «Темы» between the coach's devices (topics/sync.js + topics/cloud.js) against an in-memory server
// that does what push_topics does (keep a row only if it is newer), plus sets.topic and the invitation link.
import { describe, it, expect } from 'vitest';
import * as M from '../src/topics/model.js';
import { rowsToPush, ackPushed, mergeRows, pendingCount, recordToRows } from '../src/topics/sync.js';
import { createTopicsCloud } from '../src/topics/cloud.js';
import { templateTopics } from '../src/topics/template.js';
import { setFromBook, mergeRemoteSet } from '../src/sync/model.js';
import { sanitizeBook, makeBackup, parseBackup } from '../src/ui/backup.js';
import { makeCloudBackup, parseCloudBackup } from '../src/coach/backup.js';
import { createApi } from '../src/sync/api.js';
import { readInviteHash, inviteLink, captureInvite, INVITE_KEY } from '../src/ui/coach-invites.js';

const T = 1764700000000;
const TPL = templateTopics();
const first = TPL[0].id; // tpl-novice-tactics-1

// the server: (id) -> row, like coach_topics of one coach
function server() {
  const rows = new Map();
  let pushes = 0;
  return {
    rows,
    get pushes() { return pushes; },
    fetchTopics: async () => [...rows.values()].map((r) => JSON.parse(JSON.stringify(r))),
    pushTopics: async (list) => {
      pushes++;
      let saved = 0;
      for (const r of JSON.parse(JSON.stringify(list))) {
        const old = rows.get(r.id);
        if (old && old.changed_at >= r.changed_at) continue;
        rows.set(r.id, r.deleted ? { id: r.id, level: r.level, section: r.section, position: 0, title: '', note: '', links: [], deleted: true, changed_at: r.changed_at }
          : { position: 0, note: '', tpl: null, ...r, deleted: false });
        saved++;
      }
      return { ok: true, saved, skipped: list.length - saved, limit: false };
    }
  };
}
// one device of the coach: its record and the sync driver
function device(api, rec) {
  const st = { data: rec || M.fromTemplate(T), line: '', saved: 0, redraws: 0 };
  st.cloud = createTopicsCloud({
    topics: { data: async () => st.data, persist: () => { st.saved++; }, redraw: () => { st.redraws++; }, setCloud: (t) => { st.line = t; } },
    api: () => api, online: () => true, delay: 0
  });
  return st;
}
const titles = (d) => d.topics.map((t) => t.title);

describe('rows to send', () => {
  it('the untouched template sends nothing; a change sends one row with ids and titles only', () => {
    const d = M.fromTemplate(T);
    expect(rowsToPush(d)).toEqual([]);
    M.editTopic(d, first, { title: 'Связка и вилка' }, T + 5);
    M.addLinks(d, first, [{ k: 'item', b: 'b1', i: 'i1', t: 'Вилка 1', fen: 'x', text: 'секрет' }, { k: 'book', b: 'b1', t: 'Учебник', pages: [1] }], T + 6);
    const rows = rowsToPush(d);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ id: first, title: 'Связка и вилка', changed_at: T + 6, deleted: false, tpl: first });
    expect(rows[0].links).toEqual([{ k: 'item', b: 'b1', i: 'i1', t: 'Вилка 1' }, { k: 'book', b: 'b1', t: 'Учебник' }]);
  });
  it('a deletion is a tombstone; a change during the upload stays to be sent', () => {
    const d = M.fromTemplate(T);
    M.removeTopic(d, first, T + 1);
    M.editTopic(d, TPL[1].id, { note: 'новая' }, T + 2);
    const rows = rowsToPush(d);
    expect(rows.find((r) => r.id === first)).toMatchObject({ deleted: true, changed_at: T + 1 });
    M.editTopic(d, TPL[1].id, { note: 'ещё новее' }, T + 3); // while the rows were on the way
    ackPushed(d, rows);
    expect(Object.keys(d.dirty)).toEqual([TPL[1].id]);
  });
  it('a record of the prototype (no times): only real changes are sent once', () => {
    const proto = { id: '__topics', v: 1, updated: T, topics: TPL.map((t) => ({ ...t, links: [] })) };
    proto.topics[0].title = 'Переименовал';
    proto.topics[1].links = [{ k: 'book', b: 'b1' }];
    proto.topics.push({ id: 'tpown', level: 'cms', section: 'calc', title: 'Своя', note: '', links: [] });
    const d = M.load(proto, T + 100);
    expect(Object.keys(d.dirty).sort()).toEqual([TPL[0].id, TPL[1].id, 'tpown'].sort());
    expect(d.topics.find((t) => t.id === TPL[2].id).upd).toBe(0);
    // saved and loaded again: the same (no new «changes» on every start)
    const again = M.load(JSON.parse(JSON.stringify(d)), T + 200);
    expect(again.dirty).toEqual(d.dirty);
    expect(again.topics.map((t) => [t.id, t.upd, t.pos])).toEqual(d.topics.map((t) => [t.id, t.upd, t.pos]));
  });
});

describe('two devices of one coach through the cloud', () => {
  it('first upload: no duplicates; the other device gets every change', async () => {
    const api = server();
    const A = device(api), B = device(api);
    M.editTopic(A.data, first, { title: 'A: связка' }, T + 10);
    M.addTopic(A.data, { level: 'cms', section: 'calc', title: 'Своя тема A' }, 'tpA1', T + 11);
    await A.cloud.sync();
    expect([...api.rows.keys()].sort()).toEqual([first, 'tpA1'].sort()); // the untouched template is not uploaded
    await A.cloud.sync(); // again: nothing new
    expect(api.rows.size).toBe(2);
    await B.cloud.sync();
    expect(B.data.topics.find((t) => t.id === first).title).toBe('A: связка');
    expect(B.data.topics.filter((t) => t.title === 'Своя тема A')).toHaveLength(1);
    expect(B.redraws).toBe(1);
    expect(titles(B.data)).toEqual(titles(A.data));
    expect(A.line).toMatch(/сохранены/);
  });
  it('the same topic changed on both: the later change wins on both devices', async () => {
    const api = server();
    const A = device(api), B = device(api);
    M.editTopic(A.data, first, { title: 'Раньше' }, T + 100);
    M.editTopic(B.data, first, { title: 'Позже' }, T + 200);
    await B.cloud.sync(); await A.cloud.sync(); await B.cloud.sync();
    expect(A.data.topics.find((t) => t.id === first).title).toBe('Позже');
    expect(B.data.topics.find((t) => t.id === first).title).toBe('Позже');
    // the other order of uploads gives the same
    const api2 = server(), C = device(api2), D = device(api2);
    M.editTopic(C.data, first, { title: 'Раньше' }, T + 100);
    M.editTopic(D.data, first, { title: 'Позже' }, T + 200);
    await C.cloud.sync(); await D.cloud.sync(); await C.cloud.sync();
    expect(C.data.topics.find((t) => t.id === first).title).toBe('Позже');
    expect(pendingCount(C.data) + pendingCount(D.data)).toBe(0);
  });
  it('a deletion reaches the other device; an older edit does not bring it back; a newer one does', async () => {
    const api = server();
    const A = device(api), B = device(api);
    M.editTopic(B.data, first, { title: 'Старая правка' }, T + 50);
    M.removeTopic(A.data, first, T + 60);
    await A.cloud.sync(); await B.cloud.sync(); await A.cloud.sync();
    expect(B.data.topics.find((t) => t.id === first)).toBeUndefined();
    expect(A.data.topics.find((t) => t.id === first)).toBeUndefined();
    // a fresh device with the template: the deleted template topic goes there too
    const C = device(api); await C.cloud.sync();
    expect(C.data.topics.find((t) => t.id === first)).toBeUndefined();
    // «Вернуть шаблон» later on B: the topic is back everywhere, custom topics go
    M.addTopic(A.data, { level: 'novice', section: 'tactics', title: 'Своя' }, 'tpOwn', T + 70);
    await A.cloud.sync(); await B.cloud.sync();
    M.resetTemplate(B.data, T + 80);
    await B.cloud.sync(); await A.cloud.sync(); await C.cloud.sync();
    for (const d of [A, B, C]) {
      expect(d.data.topics.find((t) => t.id === first).title).toBe(TPL[0].title);
      expect(d.data.topics.find((t) => t.id === 'tpOwn')).toBeUndefined();
      expect(d.data.topics).toHaveLength(TPL.length);
    }
  });
  it('the order of topics in a section is the same on both devices', async () => {
    const api = server();
    const A = device(api), B = device(api);
    M.moveTopic(A.data, TPL[0].id, 1, T + 10); // first two swapped
    M.addTopic(B.data, { level: 'novice', section: 'tactics', title: 'Новая B' }, 'tpB', T + 20);
    await A.cloud.sync(); await B.cloud.sync(); await A.cloud.sync();
    const ids = (d) => M.topicsOf(d.data, 'novice', 'tactics').map((t) => t.id);
    expect(ids(A)).toEqual(ids(B));
    expect(ids(A).slice(0, 2)).toEqual([TPL[1].id, TPL[0].id]);
    expect(ids(A).at(-1)).toBe('tpB');
  });
  it('links from another device keep their titles; the book itself is not there', async () => {
    const api = server();
    const A = device(api), B = device(api);
    M.addLinks(A.data, first, [{ k: 'sec', b: 'bookA', s: 'Глава 3', t: 'Учебник' }], T + 5);
    await A.cloud.sync(); await B.cloud.sync();
    const t = B.data.topics.find((x) => x.id === first);
    expect(t.links).toEqual([{ k: 'sec', b: 'bookA', s: 'Глава 3', t: 'Учебник' }]);
    expect(M.resolveLink(t.links[0], []).missing).toBe(true);
  });
  it('a cloud row that is broken is ignored', () => {
    const d = M.fromTemplate(T);
    const n = mergeRows(d, [{ id: 'bad id', level: 'novice', section: 'tactics', title: 'x', changed_at: T }, { id: 'x', level: 'gm', section: 'tactics', title: 'x', changed_at: T }, { id: 'y', level: 'novice', section: 'tactics', title: '', changed_at: T }, null], M.cleanLinks);
    expect(n).toBe(0);
    expect(d.topics).toHaveLength(TPL.length);
  });
});

describe('before the SQL / without a network', () => {
  it('the cloud has no table yet: topics stay local, no error, the line says so', async () => {
    const api = { fetchTopics: async () => null, pushTopics: async () => null };
    const A = device(api);
    M.editTopic(A.data, first, { title: 'x' }, T + 1);
    expect(await A.cloud.sync()).toBe('nosql');
    expect(A.line).toMatch(/только на этом устройстве/);
    expect(pendingCount(A.data)).toBe(1); // sent later, when the SQL is applied
  });
  it('a network error: the changes wait; no coach signed in: no line at all', async () => {
    const A = device({ fetchTopics: async () => { throw new Error('Failed to fetch'); }, pushTopics: async () => ({ ok: true }) });
    M.editTopic(A.data, first, { title: 'x' }, T + 1);
    expect(await A.cloud.sync()).toBe('error');
    expect(A.line).toMatch(/ждут отправки — 1/);
    const B = device(null);
    expect(await B.cloud.sync()).toBe('off');
    expect(B.line).toBe('');
  });
});

describe('the topic of an assigned set (sets.topic)', () => {
  it('goes with the set, comes to the student\'s book, survives the backup', () => {
    const book = { id: 'topic-x', name: 'Учебник', items: [{ id: 'i1', type: 'puzzle', title: 'З1', startFen: '6k1/5ppp/8/8/8/8/5PPP/3R2K1 w - - 0 1', text: '1. Rd8#' }] };
    expect(setFromBook(book, book.items, { title: 'Связка', topic: 'Связка и вилка' }).topic).toBe('Связка и вилка');
    expect(setFromBook(book, book.items, {}).topic).toBe('');
    const set = { id: 's1', title: 'Связка', source: 'Учебник', topic: 'Связка и вилка', created_at: '2026-12-03T00:00:00Z', set_items: [{ id: 'r1', position: 0, kind: 'puzzle', title: 'З1', start_fen: '6k1/5ppp/8/8/8/8/5PPP/3R2K1 w - - 0 1', movetext: '1. Rd8#' }] };
    const b = mergeRemoteSet(null, set, [], T).book;
    expect(b.remote.topic).toBe('Связка и вилка');
    expect(mergeRemoteSet(null, { ...set, topic: null }, [], T).book.remote.topic).toBeUndefined();
    expect(sanitizeBook(JSON.parse(JSON.stringify(b))).book.remote.topic).toBe('Связка и вилка');
  });
});

describe('coach invitation link', () => {
  it('only #coach-invite=<token> is read; the address becomes «Профиль»; the token is kept', () => {
    const tok = 'AbCdEfGhIjKlMnOpQrStUvWxYz012345';
    expect(readInviteHash('#coach-invite=' + tok)).toBe(tok);
    expect(readInviteHash('#coach-invite=short')).toBe(null);
    expect(readInviteHash('#/profile')).toBe(null);
    expect(readInviteHash('#coach-invite=' + tok + '&x=<script>')).toBe(null);
    expect(inviteLink(tok, 'https://site/app/')).toBe('https://site/app/#coach-invite=' + tok);
    const store = new Map();
    const w = {
      location: { hash: '#coach-invite=' + tok, pathname: '/app/', search: '' },
      history: { replaceState: (_, __, url) => { w.location.hash = url.slice(url.indexOf('#')); } },
      localStorage: { setItem: (k, v) => store.set(k, v), getItem: (k) => store.get(k) }
    };
    expect(captureInvite(w)).toBe(true);
    expect(w.location.hash).toBe('#/profile');
    expect(JSON.parse(store.get(INVITE_KEY)).t).toBe(tok);
    expect(captureInvite(w)).toBe(false);
  });
});

describe('topics in the backups', () => {
  it('«Данные» (library copy): the record goes into the file and is merged back on another device', () => {
    const A = M.fromTemplate(T);
    M.editTopic(A, first, { title: 'Из копии' }, T + 10);
    M.removeTopic(A, TPL[1].id, T + 11);
    M.addTopic(A, { level: 'r12', section: 'opening', title: 'Своя' }, 'tpX', T + 12);
    const file = JSON.stringify(makeBackup([], {}, T, A));
    const r = parseBackup(file);
    expect(r.topics.topics).toHaveLength(A.topics.length);
    const B = M.fromTemplate(T + 1000); // a fresh device
    const n = mergeRows(B, recordToRows(M.load(r.topics, T + 2000)), M.cleanLinks);
    expect(n).toBe(3);
    expect(B.topics.find((t) => t.id === first).title).toBe('Из копии');
    expect(B.topics.find((t) => t.id === TPL[1].id)).toBeUndefined();
    expect(B.topics.find((t) => t.id === 'tpX').title).toBe('Своя');
    mergeRows(B, [], M.cleanLinks); // the next cloud round: the restored topics are not in the cloud -> sent
    expect(Object.keys(B.dirty).sort()).toEqual([first, TPL[1].id, 'tpX'].sort());
    // no topics on the device: the file has no «topics»; a forged one is ignored
    expect(makeBackup([], {}, T, null).topics).toBeUndefined();
    expect(parseBackup(JSON.stringify({ ...makeBackup([], {}, T, null), topics: { id: 'x', topics: 'no' } })).topics).toBe(null);
  });
  it('«Скачать копию облака»: topics rows and the topic of a set are in the file; junk is dropped on opening', () => {
    const raw = { coach: { display_name: 'Т' }, sets: [{ id: 's1', title: 'Набор', source: 'К', topic: 'Связка', created_at: '2026-12-03T00:00:00Z' }], items: [],
      topics: [{ id: 't1', level: 'novice', section: 'tactics', position: 2, title: 'Связка', note: '', tpl: null, links: [{ k: 'book', b: 'b1', t: 'Книга', pdf: 'x' }], deleted: false, changed_at: T, coach_id: 'secret' },
        { id: 't2', level: 'novice', section: 'tactics', title: '', deleted: true, changed_at: T, links: [] }] };
    const file = makeCloudBackup(raw, T);
    expect(file.topics[0].coach_id).toBeUndefined();
    expect(file.sets[0].topic).toBe('Связка');
    const text = JSON.stringify(file).replace('"changed_at":' + T + '}', '"changed_at":' + T + '},{"id":"bad id","level":"novice","section":"tactics"}');
    const r = parseCloudBackup(text);
    expect(r.ok).toBe(true);
    expect(r.summary.topics).toBe(1);
    expect(r.backup.topics).toHaveLength(2);
    expect(r.backup.topics[0].links).toEqual([{ k: 'book', b: 'b1', t: 'Книга' }]);
    expect(r.backup.sets[0].topic).toBe('Связка');
  });
});

describe('API before and after the 20261203 migration', () => {
  function client(results, rpcResult) {
    const calls = [];
    return {
      calls,
      from: (name) => {
        const ops = [];
        const chain = new Proxy({}, {
          get(_, op) {
            if (op === 'then') { const r = results(name, ops, calls.filter((c) => c === name).length); return (ok, bad) => Promise.resolve(r).then(ok, bad); }
            return (...a) => { ops.push([op, ...a]); if (op === 'select' || op === 'insert') calls.push(name); return chain; };
          }
        });
        return chain;
      },
      rpc: async (fn, args) => rpcResult(fn, args),
      auth: { getSession: async () => ({ data: { session: null } }) }
    };
  }
  const missingFn = (fn) => ({ data: null, error: { code: 'PGRST202', message: 'Could not find the function public.' + fn + ' in the schema cache' } });
  it('a set with a topic: sent with it; an old cloud without the column gets the set without it', async () => {
    const sent = [];
    let old = false;
    const c = client((name, ops) => {
      if (name !== 'sets') return { data: null, error: null };
      const row = ops.find((o) => o[0] === 'insert')[1];
      sent.push({ ...row });
      if (old && row.topic) return { data: null, error: { code: 'PGRST204', message: "Could not find the 'topic' column of 'sets' in the schema cache" } };
      return { data: { id: 'N' }, error: null };
    }, () => ({ data: null, error: null }));
    const api = createApi(c);
    await api.createSetAndAssign('c1', { title: 'T', source: 'S', rows: [], topic: 'Связка' }, []);
    old = true;
    expect(await api.createSetAndAssign('c1', { title: 'T', source: 'S', rows: [], topic: 'Связка' }, [])).toBe('N');
    expect(sent).toEqual([{ coach_id: 'c1', title: 'T', source: 'S', topic: 'Связка' }, { coach_id: 'c1', title: 'T', source: 'S', topic: 'Связка' }, { coach_id: 'c1', title: 'T', source: 'S' }]);
    await api.createSetAndAssign('c1', { title: 'T', source: 'S', rows: [], topic: '' }, []);
    expect(sent.at(-1).topic).toBeUndefined();
  });
  it('the student reads sets with the topic; an old cloud: without it', async () => {
    const selects = [];
    const c = client((name, ops, n) => {
      if (name !== 'sets') return { data: [], error: null };
      selects.push(ops[0][1]);
      return n === 1 ? { data: null, error: { code: '42703', message: 'column sets.topic does not exist' } } : { data: [], error: null };
    }, () => ({ data: null, error: null }));
    await createApi(c).fetchAssigned();
    expect(selects[0]).toContain('topic');
    expect(selects[1]).not.toContain('topic');
    expect(selects[1]).toContain('allow_solution');
  });
  it('topics and invitations: «not there yet» is not an error', async () => {
    const c = client((name) => name === 'coach_topics' ? { data: null, error: { code: '42P01', message: 'relation "public.coach_topics" does not exist' } } : { data: [], error: null }, (fn) => missingFn(fn));
    const api = createApi(c);
    expect(await api.fetchTopics()).toBe(null);
    expect(await api.pushTopics([])).toBe(null);
    expect(await api.isAdmin()).toBe(false);
    expect(await api.acceptCoachInvite('x'.repeat(32))).toEqual({ ok: false, error: 'no_invites' });
    // other errors are real errors
    const bad = createApi(client(() => ({ data: null, error: { message: 'JWT expired' } }), () => ({ data: null, error: { message: 'JWT expired' } })));
    await expect(bad.fetchTopics()).rejects.toThrow(/JWT/);
    await expect(bad.pushTopics([])).rejects.toThrow(/JWT/);
  });
});

describe('links over the cloud\'s size limit', () => {
  const bigLink = (i) => ({ k: 'sec', b: 'b'.repeat(100), s: 'Раздел ' + 'ж'.repeat(280) + i, t: 'Т'.repeat(120) });
  it('a topic does not grow over the limit: the rest is not added and the topic says it is full', () => {
    const d = M.fromTemplate(T);
    const n = M.addLinks(d, first, Array.from({ length: 300 }, (_, i) => bigLink(i)), T + 1);
    const t = d.topics.find((x) => x.id === first);
    expect(n).toBeGreaterThan(50);
    expect(n).toBeLessThan(300);
    expect(M.linksBytes(t.links)).toBeLessThanOrEqual(M.LINKS_MAX_BYTES);
    expect(M.linksFull(t)).toBe(true);
    expect(M.addLinks(d, first, [bigLink(999)], T + 2)).toBe(0);
    // small links still fit into an ordinary topic
    expect(M.addLinks(d, TPL[1].id, [{ k: 'item', b: 'b1', i: 'i1', t: 'Вилка' }], T + 3)).toBe(1);
    expect(M.linksFull(d.topics.find((x) => x.id === TPL[1].id))).toBe(false);
    // from the cloud / a file: cut to the same size
    expect(M.linksBytes(M.cleanLinks(Array.from({ length: 300 }, (_, i) => bigLink(i))))).toBeLessThanOrEqual(M.LINKS_MAX_BYTES);
  });
  it('the cloud refuses one topic (too_big): the others are saved, that one waits and the coach is told', async () => {
    const api = server();
    const push = api.pushTopics;
    api.pushTopics = async (list) => {
      const r = await push(list.filter((x) => x.id !== first));
      return { ...r, skipped: r.skipped + (list.some((x) => x.id === first) ? 1 : 0), too_big: list.some((x) => x.id === first) ? [first] : [] };
    };
    const A = device(api);
    M.editTopic(A.data, first, { title: 'Огромная' }, T + 1);
    M.editTopic(A.data, TPL[1].id, { title: 'Обычная' }, T + 2);
    expect(await A.cloud.sync()).toBe('ok');
    expect(api.rows.has(TPL[1].id)).toBe(true);
    expect(Object.keys(A.data.dirty)).toEqual([first]);
    expect(A.line).toMatch(/Не помещается в облако.*«Огромная»/);
    // the coach removes links: the next round sends it, the line is calm again
    api.pushTopics = push;
    M.editTopic(A.data, first, { note: 'меньше' }, T + 3);
    await A.cloud.sync();
    expect(pendingCount(A.data)).toBe(0);
    expect(A.line).toMatch(/сохранены/);
  });
});
