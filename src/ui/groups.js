// @ts-check
// Groups of students (migration 20261223000001): the model and the dialogs. Before the migration
// data.groups is null and nothing of this is shown (groupsOn).
//   * «Новая группа»: name and students in one dialog; «Переименовать»; «Кто в группе»;
//   * «Группы: <ник>»: the groups of one student (from the card), with «+ Новая группа»;
//   * «Удалить группу?»; the empty state «Соберите первую группу».
// How the groups look in the section «Ученики» itself is in ui/groups-view.js.
// Groups are only the coach's: students do not see them. A name comes from the cloud: it is escaped.
import { esc } from './util.js';
import { countLabel } from './plural.js';

export var NAME_MAX = 40, GROUPS_MAX = 50; // the same limits are in the migration

/** @typedef {{id: string, name: string, created_at?: string}} Group */
/** @typedef {{leaders?: boolean, groups?: Group[] | null, members?: Array<{group_id: string, student_id: string}>, students?: any[]}} Data */

/** One line of plain text: no control / invisible direction characters, single spaces. @param {any} s */
export function cleanGroupName(s) {
  var t = String(s == null ? '' : s).replace(/[\u200b-\u200f\u202a-\u202e\u2060-\u2069\ufeff]/g, '').replace(/[\s\p{Cc}]+/gu, ' ').trim();
  return Array.from(t).slice(0, NAME_MAX).join('').trim();
}

/** Has the cloud groups at all? @param {Data} data */
export function groupsOn(data) { return !!data && Array.isArray(data.groups); }

/** By name («Группа 2» before «Группа 10»). @param {Data} data @returns {Group[]} */
export function sortedGroups(data) {
  return (data.groups || []).slice().sort(function (a, b) { return String(a.name).localeCompare(String(b.name), 'ru', { numeric: true }); });
}

/** The students of a group, in the order of the list of students. @param {Data} data @param {string} groupId @returns {string[]} */
export function memberIds(data, groupId) {
  var ids = (data.members || []).filter(function (m) { return m.group_id === groupId; }).map(function (m) { return m.student_id; });
  return (data.students || []).map(function (s) { return s.id; }).filter(function (id) { return ids.indexOf(id) >= 0; });
}

/** @param {Data} data @param {string} studentId @returns {Group[]} */
export function groupsOfStudent(data, studentId) {
  return sortedGroups(data).filter(function (g) { return (data.members || []).some(function (m) { return m.group_id === g.id && m.student_id === studentId; }); });
}

/** What to add and what to remove. @param {string[]} before @param {string[]} after */
export function diffIds(before, after) {
  return { add: after.filter(function (x) { return before.indexOf(x) < 0; }), remove: before.filter(function (x) { return after.indexOf(x) < 0; }) };
}

/** An error of the cloud in plain words. @param {any} e @param {(e: any) => string} fallback */
export function groupError(e, fallback) {
  var t = String((e && e.message) || e || '') + ' ' + String((e && e.code) || '');
  if (/groups_coach_name_idx|23505|name_taken/.test(t)) return 'Группа с таким названием уже есть. Придумайте другое.';
  if (/too_many_groups/.test(t)) return 'Групп может быть не больше ' + GROUPS_MAX + '. Удалите ненужную.';
  if (/too_many_members/.test(t)) return 'В группе может быть не больше 100 учеников.';
  if (/group_gone|row-level security|42501|23503/.test(t)) return 'Группу или ученика уже удалили на другом устройстве. Закройте окно и нажмите «Обновить».';
  return fallback(e);
}

/** @param {number} n */
function studentsLabel(n) { return countLabel(n, 'ученик', 'ученика', 'учеников'); }

/** Shown while the coach has no groups. @param {boolean} offline */
export function groupsEmptyHTML(offline) {
  return '<div class="gr-empty"><b>Соберите первую группу</b><p class="hint-note">Набор и урок можно будет дать сразу всем, а результаты увидеть в одной таблице. Например, «Начинающие» или «Суббота, 10:00». Группы видите только вы.</p>' +
    '<button type="button" class="btn primary" id="gr-new"' + (offline ? ' disabled' : '') + '>Создать группу</button></div>';
}

/** @param {Array<{id: string, label: string}>} rows @param {string[]} checked */
function checksHTML(rows, checked) {
  return '<div class="gr-pick">' + rows.map(function (r) {
    return '<label class="chk gr-row"><input type="checkbox" data-id="' + esc(r.id) + '"' + (checked.indexOf(r.id) >= 0 ? ' checked' : '') + '> <span>' + esc(r.label) + '</span></label>';
  }).join('') + '</div>';
}
/** @param {string} label @param {string} [cls] */
function actHTML(label, cls) {
  return '<p class="status gr-st" role="status"></p><div class="modal-act"><button type="button" class="btn" data-close>Отмена</button><button type="button" class="btn ' + (cls || 'primary') + ' gr-save">' + label + '</button></div>';
}

/**
 * A new group (null): name and students. An existing one: only: 'name' («Переименовать») or 'students'.
 * @param {Data} data @param {Group | null} group @param {string[]} checked @param {'name' | 'students'} [only]
 */
export function groupDialogHTML(data, group, checked, only) {
  var students = data.students || [];
  return '<h3>' + (!group ? 'Новая группа' : only === 'name' ? 'Переименовать группу' : 'Кто в группе «' + esc(group.name) + '»') + '</h3>' +
    (only === 'students' ? '' : '<label class="fld">Название<input class="gr-title" type="text" maxlength="' + NAME_MAX + '" autocomplete="off" placeholder="Например: Начинающие" value="' + esc(group ? group.name : '') + '"></label>') +
    (only === 'name' ? '' : (students.length
      ? (group ? '' : '<b>Кто в группе</b>') + checksHTML(students.map(function (s) { return { id: s.id, label: s.nick }; }), checked)
      : '<p class="hint-note">Учеников пока нет. Группу можно создать сейчас, а учеников добавить потом.</p>') +
    '<p class="hint-note">Один ученик может быть в нескольких группах. Ученики групп не видят.' + (group ? ' Если убрать ученика, уже назначенные ему наборы останутся.' : '') + '</p>') + actHTML('Сохранить');
}

/** @param {Data} data @param {string} nick @param {string[]} checked group ids */
export function studentDialogHTML(data, nick, checked) {
  return '<h3>Группы: ' + esc(nick) + '</h3><div class="gr-host">' + studentChecksHTML(data, checked) + '</div>' +
    '<button type="button" class="btn gr-more">+ Новая группа</button>' + (checked.length ? '<p class="hint-note">Если убрать ученика из группы, уже назначенные ему наборы останутся.</p>' : '') + actHTML('Готово');
}
/** @param {Data} data @param {string[]} checked */
function studentChecksHTML(data, checked) {
  var list = sortedGroups(data);
  return list.length ? checksHTML(list.map(function (g) { return { id: g.id, label: g.name }; }), checked) : '<p class="hint-note">Групп пока нет. Создайте первую.</p>';
}

/** @param {Group} group */
export function deleteDialogHTML(group) {
  return '<h3>Удалить группу «' + esc(group.name) + '»?</h3><p>Удалится только сама группа. Ученики и их прогресс останутся, уже назначенные наборы не отзываются.</p>' + actHTML('Удалить группу', 'danger-fill');
}

/**
 * The dialogs and the changes. Every step the cloud accepted goes into data() at once, so after a lost
 * connection the screen shows what is really saved, and pressing the button again sends only the rest.
 * @param {{api: () => any, data: () => Data, openModal: Function, toast: Function, errMsg: (e: any) => string, changed: (groupId: string | null) => void}} ctx
 *   changed(id): data() may have changed, draw it (a dialog may still be open after an error);
 *   id: the group that was created or edited, null: a student's groups or a deleted group
 */
export function createGroupsUI(ctx) {
  /** @param {Array<{group_id: string, student_id: string}>} rows */
  async function add(rows) {
    if (!rows.length) return;
    await ctx.api().addGroupMembers(rows);
    var d = ctx.data();
    d.members = (d.members || []).concat(rows);
  }
  /** @param {string[]} groupIds @param {string[]} studentIds */
  async function remove(groupIds, studentIds) {
    if (!groupIds.length || !studentIds.length) return;
    await ctx.api().removeGroupMembers(groupIds, studentIds);
    var d = ctx.data();
    d.members = (d.members || []).filter(function (m) { return groupIds.indexOf(m.group_id) < 0 || studentIds.indexOf(m.student_id) < 0; });
  }

  /**
   * The main button of a dialog: once per press, errors stay in the dialog.
   * @param {any} m @param {() => Promise<string>} run returns the text of the toast; throws a string for a hint about the form
   * @param {() => string | null} shown the id for ctx.changed
   */
  function onSave(m, run, shown) {
    var btn = m.el.querySelector('.gr-save'), st = m.el.querySelector('.gr-st');
    btn.addEventListener('click', async function () {
      if (btn.disabled) return;
      btn.disabled = true; st.className = 'status gr-st'; st.textContent = 'Сохраняю…';
      try {
        var text = await run();
        m.close();
        ctx.changed(shown());
        ctx.toast(text);
      } catch (e) {
        var hint = typeof e === 'string';
        st.className = 'status bad gr-st'; st.textContent = hint ? e : groupError(e, ctx.errMsg);
        if (!hint) ctx.changed(shown()); // a part may be saved already
      } finally { btn.disabled = false; }
    });
  }
  /** @param {any} m @returns {string[]} */
  function picked(m) {
    return Array.prototype.filter.call(m.el.querySelectorAll('.gr-pick input'), function (c) { return c.checked; }).map(function (c) { return c.getAttribute('data-id'); });
  }

  /**
   * A new group (id = null) or the name / the students of an existing one.
   * @param {string | null} id @param {{only?: 'name' | 'students', checked?: string[], done?: (id: string) => void}} [opts] checked: students ticked in a new group
   */
  function edit(id, opts) {
    var o = opts || {}, data = ctx.data();
    /** @type {Group | null} */
    var group = (data.groups || []).filter(function (g) { return g.id === id; })[0] || null;
    var fresh = !group;
    if (fresh && (data.groups || []).length >= GROUPS_MAX) { ctx.toast(groupError('too_many_groups', ctx.errMsg), 'warn'); return; }
    var m = ctx.openModal(groupDialogHTML(data, group, group ? memberIds(data, group.id) : o.checked || [], o.only), 'gr-modal');
    var name = m.el.querySelector('.gr-title'), btn = m.el.querySelector('.gr-save');
    // only when the text differs: leaving the name field is a «change» too, it comes between the press and the
    // release of the button, and Safari drops the click if the text of the button is replaced in between
    function label() {
      var n = picked(m).length, text = 'Создать группу' + (n ? ' · ' + studentsLabel(n) : '');
      if (fresh && btn.textContent !== text) btn.textContent = text;
    }
    m.el.addEventListener('change', label);
    label();
    if (name) name.addEventListener('keydown', function (/** @type {KeyboardEvent} */ e) { if (e.key === 'Enter') btn.click(); });
    if (name) name.focus();
    onSave(m, async function () {
      var title = name ? cleanGroupName(name.value) : /** @type {Group} */ (group).name;
      if (!title) { name.focus(); throw 'Введите название группы.'; }
      if ((ctx.data().groups || []).some(function (g) { return g !== group && g.name.toLowerCase() === title.toLowerCase(); })) { name.focus(); throw groupError('name_taken', ctx.errMsg); }
      if (!group) {
        group = /** @type {Group} */ (await ctx.api().createGroup(title));
        var d = ctx.data();
        d.groups = (d.groups || []).concat([group]);
      } else if (group.name !== title) {
        if (!(await ctx.api().renameGroup(group.id, title))) throw new Error('group_gone');
        group.name = title;
      }
      var g = group, ch = diffIds(memberIds(ctx.data(), g.id), o.only === 'name' ? memberIds(ctx.data(), g.id) : picked(m));
      await add(ch.add.map(function (sid) { return { group_id: g.id, student_id: sid }; }));
      await remove([g.id], ch.remove);
      if (o.done) o.done(g.id);
      return 'Группа «' + g.name + '» ' + (fresh ? 'создана.' : 'сохранена.');
    }, function () { return group && group.id; });
  }

  return {
    edit: edit,

    /** The groups of one student. @param {string} studentId @param {string} nick */
    editStudent: function (studentId, nick) {
      var mine = function () { return groupsOfStudent(ctx.data(), studentId).map(function (g) { return g.id; }); };
      var m = ctx.openModal(studentDialogHTML(ctx.data(), nick, mine()), 'gr-modal');
      m.el.querySelector('.gr-more').addEventListener('click', function () {
        // the new group appears in this list; ticks made before are kept
        edit(null, { checked: [studentId], done: function () {
          var before = picked(m), known = Array.prototype.map.call(m.el.querySelectorAll('.gr-pick input'), function (c) { return c.getAttribute('data-id'); });
          m.el.querySelector('.gr-host').innerHTML = studentChecksHTML(ctx.data(), before.concat(mine().filter(function (id) { return known.indexOf(id) < 0; })));
        } });
      });
      onSave(m, async function () {
        var ch = diffIds(mine(), picked(m));
        await add(ch.add.map(function (gid) { return { group_id: gid, student_id: studentId }; }));
        await remove(ch.remove, [studentId]);
        return 'Группы ученика «' + nick + '» сохранены.';
      }, function () { return null; });
    },

    /** Only the group goes, the students stay. @param {string} id */
    remove: function (id) {
      var group = (ctx.data().groups || []).filter(function (g) { return g.id === id; })[0];
      if (!group) return;
      var m = ctx.openModal(deleteDialogHTML(group), 'gr-modal');
      onSave(m, async function () {
        await ctx.api().deleteGroup(id);
        var d = ctx.data();
        d.groups = (d.groups || []).filter(function (g) { return g.id !== id; });
        d.members = (d.members || []).filter(function (x) { return x.group_id !== id; });
        return 'Группа «' + group.name + '» удалена. Ученики остались.';
      }, function () { return null; });
    }
  };
}
