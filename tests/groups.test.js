// @vitest-environment happy-dom
// Groups of students in the app: the model, the cloud calls and the dialogs (the database rules are in
// tests/sql/groups.test.js). The API here is a fake one that keeps the rows like the cloud does.
import { describe, it, expect, beforeEach } from 'vitest';
import { createGroupsUI, cleanGroupName, diffIds, groupsOn, groupsOfStudent, memberIds, sortedGroups, groupsEmptyHTML } from '../src/ui/groups.js';
import { openModal } from '../src/ui/dialogs.js';
import { createApi } from '../src/sync/api.js';
import { makeCloudBackup, parseCloudBackup } from '../src/coach/backup.js';

const EVIL = '<img src=x onerror=1>"\'';
let data, calls, fail, toasts, changed, ui;
const $ = (s) => { const m = [...document.querySelectorAll('.modal')].pop(); return m && m.querySelector(s); };
const tick = (id) => { const c = $(`[data-id="${id}"]`); c.checked = !c.checked; c.dispatchEvent(new Event('change', { bubbles: true })); };
const save = async () => { $('.gr-save').click(); await new Promise((r) => setTimeout(r)); };
const modals = () => document.querySelectorAll('.modal').length;

beforeEach(() => {
  document.body.innerHTML = '<div id="modal-root"></div>';
  data = { students: [{ id: 's1', nick: 'Тимур' }, { id: 's2', nick: EVIL }, { id: 's3', nick: 'Ерлан' }],
    groups: [{ id: 'g10', name: 'Группа 10' }, { id: 'g2', name: 'Группа 2' }], members: [{ group_id: 'g2', student_id: 's1' }, { group_id: 'g2', student_id: 'gone' }] };
  calls = []; toasts = []; changed = []; fail = {};
  const call = (name, value) => async (...a) => { calls.push([name, ...a]); if (fail[name]) throw fail[name]; return typeof value === 'function' ? value(...a) : value; };
  const api = { createGroup: call('create', (name) => ({ id: 'new', name })), renameGroup: call('rename', true), deleteGroup: call('delete', null),
    addGroupMembers: call('add', null), removeGroupMembers: call('remove', null) };
  ui = createGroupsUI({ api: () => api, data: () => data, openModal, toast: (t) => toasts.push(t), errMsg: () => 'Нет связи с облаком. Проверьте интернет.', changed: (id) => changed.push(id) });
});

describe('model', () => {
  it('off without the migration; order, members and groups of a student', () => {
    expect(groupsOn({ groups: null })).toBe(false);
    expect(groupsOn({})).toBe(false); // a copy of the data saved by an earlier version
    expect(groupsOn({ groups: [] })).toBe(true);
    expect(sortedGroups(data).map((g) => g.id)).toEqual(['g2', 'g10']);
    expect(memberIds(data, 'g2')).toEqual(['s1']); // a student who is not in the list is not counted
    expect(groupsOfStudent(data, 's1').map((g) => g.id)).toEqual(['g2']);
    expect(diffIds(['a', 'b'], ['b', 'c'])).toEqual({ add: ['c'], remove: ['a'] });
  });
  it('a name is one clean line of at most 40 characters', () => {
    expect(cleanGroupName('  Суббота\n\t 10:00 ')).toBe('Суббота 10:00');
    expect(cleanGroupName('\u202eabc\u200b')).toBe('abc');
    expect(cleanGroupName('\u00a0 ')).toBe('');
    expect(cleanGroupName('я'.repeat(60))).toHaveLength(40);
  });
});

describe('dialogs', () => {
  it('a new group: several students at once, the button counts them', async () => {
    ui.edit(null);
    expect($('.gr-save').textContent).toBe('Создать группу');
    tick('s1');
    expect($('.gr-save').textContent).toBe('Создать группу · 1 ученик');
    tick('s3');
    expect($('.gr-save').textContent).toBe('Создать группу · 2 ученика');
    $('.gr-title').value = ' Начинающие ';
    await save();
    expect(calls).toEqual([['create', 'Начинающие'], ['add', [{ group_id: 'new', student_id: 's1' }, { group_id: 'new', student_id: 's3' }]]]);
    expect(memberIds(data, 'new')).toEqual(['s1', 's3']);
    expect(modals()).toBe(0);
    expect(changed).toEqual(['new']);
    expect(toasts).toEqual(['Группа «Начинающие» создана.']);
  });
  it('no name or a name in use: said in the dialog, nothing is sent', async () => {
    ui.edit(null);
    await save();
    expect($('.gr-st').textContent).toBe('Введите название группы.');
    $('.gr-title').value = 'группа 2';
    await save();
    expect($('.gr-st').textContent).toMatch(/уже есть/);
    expect(calls).toEqual([]);
    $('[data-close]').click();
    expect(modals()).toBe(0);
    expect(changed).toEqual([]);
  });
  it('the connection is lost half-way: the second press does not create a twin', async () => {
    fail.add = new Error('Failed to fetch');
    ui.edit(null);
    $('.gr-title').value = 'Новая'; tick('s1');
    await save();
    expect($('.gr-st').textContent).toBe('Нет связи с облаком. Проверьте интернет.');
    expect(memberIds(data, 'new')).toEqual([]); // the screen shows what is saved
    delete fail.add;
    await save();
    expect(calls.map((c) => c[0])).toEqual(['create', 'add', 'add']);
    expect(memberIds(data, 'new')).toEqual(['s1']);
    expect(modals()).toBe(0);
  });
  it('two fast presses send once', async () => {
    ui.edit(null);
    $('.gr-title').value = 'Новая';
    $('.gr-save').click();
    await save();
    expect(calls.map((c) => c[0])).toEqual(['create']);
  });
  it('an existing group: only the differences are sent', async () => {
    ui.edit('g2');
    expect($('.gr-title').value).toBe('Группа 2');
    $('.gr-title').value = 'Средняя'; tick('s1'); tick('s2');
    await save();
    expect(calls).toEqual([['rename', 'g2', 'Средняя'], ['add', [{ group_id: 'g2', student_id: 's2' }]], ['remove', ['g2'], ['s1']]]);
    expect(memberIds(data, 'g2')).toEqual(['s2']);
  });
  it('a group deleted on another device is explained', async () => {
    fail.add = Object.assign(new Error('new row violates row-level security policy for table "group_members"'), { code: '42501' });
    ui.edit('g2'); tick('s3');
    await save();
    expect($('.gr-st').textContent).toMatch(/уже удалили на другом устройстве/);
  });
  it('a student\'s groups; a group created from there is ticked and the other ticks stay', async () => {
    ui.editStudent('s1', 'Тимур');
    expect($('h3').textContent).toBe('Группы: Тимур');
    expect($('.gr-save').textContent).toBe('Готово');
    expect($('[data-id="g2"]').checked).toBe(true);
    tick('g2'); tick('g10');
    $('.gr-more').click();
    expect($('[data-id="s1"]').checked).toBe(true);
    $('.gr-title').value = 'Клуб';
    await save();
    expect(modals()).toBe(1);
    expect(['g2', 'g10', 'new'].map((id) => $(`[data-id="${id}"]`).checked)).toEqual([false, true, true]);
    await save();
    expect(groupsOfStudent(data, 's1').map((g) => g.id).sort()).toEqual(['g10', 'new']);
    expect(changed).toEqual(['new', null]);
  });
  it('deleting asks first and says that the students stay', async () => {
    ui.remove('g2');
    expect($('p').textContent).toBe('Удалится только сама группа. Ученики и их прогресс останутся, уже назначенные наборы не отзываются.');
    $('.modal-act [data-close]').click();
    expect(calls).toEqual([]);
    ui.remove('g2');
    await save();
    expect(calls).toEqual([['delete', 'g2']]);
    expect(data.groups.map((g) => g.id)).toEqual(['g10']);
    expect(data.members).toEqual([]);
    expect(data.students).toHaveLength(3);
  });
  it('names and nicks are text, never markup', () => {
    data.groups.push({ id: EVIL, name: EVIL });
    ui.edit(EVIL); ui.editStudent('s2', EVIL); ui.remove(EVIL);
    expect(document.querySelectorAll('img')).toHaveLength(0);
    expect(document.querySelectorAll('.gr-title')[0].value).toBe(EVIL);
    expect(document.body.textContent).toContain(EVIL);
  });
  it('the empty state has one button; offline it is off', () => {
    expect(groupsEmptyHTML(false)).toContain('Соберите первую группу');
    expect(groupsEmptyHTML(false)).not.toContain('disabled');
    expect(groupsEmptyHTML(true)).toContain('disabled');
  });
});

describe('cloud', () => {
  // every query is logged; tables: name -> answer
  function client(whoami, tables) {
    const log = [];
    return { log, rpc: async (fn) => ({ data: fn === 'whoami' ? whoami : null, error: null }),
      from: (name) => { const q = [name]; log.push(q);
        const chain = new Proxy({}, { get(_, op) {
          if (op === 'then') return (ok, bad) => Promise.resolve((tables || {})[name] || { data: [], error: null }).then(ok, bad);
          return (...args) => { q.push([op, ...args]); return chain; };
        } });
        return chain; } };
  }
  const asked = (c) => c.log.map((q) => q[0]).filter((t) => /^group/.test(t));
  it('before the SQL the tables are not asked for at all (no 404 in the console)', async () => {
    const c = client({ role: 'coach', display_name: 'Т' });
    const d = await createApi(c).coachOverview();
    expect(d.groups).toBe(null);
    expect((await createApi(c).coachBackup()).groups).toEqual([]);
    expect(asked(c)).toEqual([]);
  });
  it('after it groups come with the overview; an API that does not know the tables yet is «off», not an error', async () => {
    const G = [{ id: 'g', name: 'А' }], M = [{ group_id: 'g', student_id: 's' }];
    const c = client({ role: 'coach', groups: true }, { groups: { data: G, error: null }, group_members: { data: M, error: null } });
    expect(await createApi(c).coachOverview()).toMatchObject({ groups: G, members: M });
    const stale = { data: null, error: { code: 'PGRST205', message: "Could not find the table 'public.groups' in the schema cache" } };
    expect((await createApi(client({ role: 'coach', groups: true }, { groups: stale })).coachOverview()).groups).toBe(null);
  });
  it('writes: the owner is never sent; members already there are skipped; a lost group is seen on rename', async () => {
    const c = client(null, { groups: { data: [], error: null } });
    const api = createApi(c);
    await api.createGroup('А');
    expect(await api.renameGroup('g', 'Б')).toBe(false);
    await api.addGroupMembers([{ group_id: 'g', student_id: 's' }]);
    await api.removeGroupMembers(['g'], ['s']);
    expect(c.log[0][1]).toEqual(['insert', { name: 'А' }]);
    expect(c.log[2][1]).toEqual(['upsert', [{ group_id: 'g', student_id: 's' }], { onConflict: 'group_id,student_id', ignoreDuplicates: true }]);
    expect(c.log[3].slice(1)).toEqual([['delete'], ['in', 'group_id', ['g']], ['in', 'student_id', ['s']]]);
  });
  it('the cloud copy keeps groups with their students; a bad file is cleaned', () => {
    const file = makeCloudBackup({ groups: [{ id: 'g', name: 'А', coach_id: 'X' }], members: [{ group_id: 'g', student_id: 's' }] }, 1);
    expect(file.groups).toEqual([{ id: 'g', name: 'А', students: ['s'] }]);
    const r = parseCloudBackup(JSON.stringify(file));
    expect(r.summary.groups).toBe(1);
    expect(r.backup.groups[0].students).toEqual(['s']);
    file.groups = [{ id: 5, name: 'x' }, { id: 'h', name: 'Б', students: ['a', 7] }, null];
    expect(parseCloudBackup(JSON.stringify(file)).backup.groups).toEqual([{ id: 'h', name: 'Б', created_at: null, students: ['a'] }]);
  });
});
