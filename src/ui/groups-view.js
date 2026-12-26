// @ts-check
// «Ученики» with groups (the coach chose «every group has its own page», 23.12): HTML only, the
// addresses and clicks are in ui/account.js, the dialogs in ui/groups.js.
//   #/students          the cards of the groups (without groups: the list of all students)
//   #/students/all      all students
//   #/students/g-<id>   a group's page;  #/students/solo  «Индивидуально»
//   #/students/<id>     a student's card, as before
// «Индивидуально» is not a group in the cloud: it is every student who is in no group.
import { esc } from './util.js';
import { countLabel } from './plural.js';
import { pct } from '../coach/stats.js';
import { tile, progressBar } from './coach-view.js';
import { groupsOn, sortedGroups, memberIds, groupsOfStudent } from './groups.js';
/** @typedef {import('./groups.js').Data} Data */

export var ALL = 'all', SOLO = 'solo', SOLO_NAME = 'Индивидуально';

/** @param {Data} data */
export function hasGroups(data) { return groupsOn(data) && (data.groups || []).length > 0; }

/** The students of a page: 'g-<id>' or 'solo'; null: no such page (deleted, or nobody studies alone). @param {Data} data @param {string} page */
export function pageStudents(data, page) {
  if (!hasGroups(data)) return null;
  if (page === SOLO) {
    var ids = (data.students || []).map(function (s) { return s.id; }).filter(function (id) { return !groupsOfStudent(data, id).length; });
    return ids.length ? ids : null;
  }
  var g = pageGroup(data, page);
  return g ? memberIds(data, g.id) : null;
}
/** @param {Data} data @param {string} page */
export function pageGroup(data, page) { return (data.groups || []).filter(function (g) { return 'g-' + g.id === page; })[0] || null; }

/** «Начинающие, Клуб» or «индивидуально» (a line in «Все ученики»). @param {Data} data @param {string} studentId */
export function studentTag(data, studentId) {
  return groupsOfStudent(data, studentId).map(function (g) { return g.name; }).join(', ') || 'индивидуально';
}

/** @param {number} n @param {string} current 'all' | '' */
export function switchHTML(n, current) {
  /** @param {string} id @param {string} text */
  function link(id, text) { return '<a class="btn' + (current === id ? ' on' : '') + '" href="#/students' + (id ? '/' + id : '') + '"' + (current === id ? ' aria-current="true"' : '') + '>' + text + '</a>'; }
  return '<nav class="gr-switch" aria-label="Как показать учеников">' + link('', 'Группы') + link(ALL, 'Все ученики · ' + n) + '</nav>';
}

/**
 * The cards of the groups, «Индивидуально» last, and «+ Создать группу».
 * @param {Data} data @param {{students: any[]}} st @param {{on: string | null, offline: boolean, noAttempts: boolean}} opts on: the page shown beside
 */
export function groupCardsHTML(data, st, opts) {
  /** @param {string} page @param {string} name */
  function card(page, name) {
    var ids = pageStudents(data, page);
    if (!ids) return '';
    var list = st.students.filter(function (s) { return /** @type {string[]} */ (ids).indexOf(s.id) >= 0; });
    var active = list.filter(function (s) { return s.week.attempts > 0; }).length;
    var on = opts.on === page;
    return '<a class="gr-card' + (on ? ' on' : '') + (page === SOLO ? ' solo' : '') + '" href="#/students/' + encodeURIComponent(page) + '" data-page="' + esc(page) + '"' + (on ? ' aria-current="true"' : '') + '>' +
      '<b class="gr-card-t">' + esc(name) + '</b><span class="hint-note">' +
      (list.length ? countLabel(list.length, 'ученик', 'ученика', 'учеников') + (opts.noAttempts ? '' : ' · за неделю занимались ' + active) : 'пока никого') + '</span>' +
      (list.length ? '<span class="gr-avas" aria-hidden="true">' + list.slice(0, 6).map(function (s) {
        return '<span class="gr-ava">' + esc((Array.from(String(s.nick || '?').trim())[0] || '?').toUpperCase()) + '</span>';
      }).join('') + (list.length > 6 ? '<span class="gr-ava more">+' + (list.length - 6) + '</span>' : '') + '</span>' : '') + '</a>';
  }
  return '<div class="gr-cards">' + sortedGroups(data).map(function (g) { return card('g-' + g.id, g.name); }).join('') + card(SOLO, SOLO_NAME) + '</div>' +
    '<button type="button" class="btn add-dashed" id="gr-new"' + (opts.offline ? ' disabled' : '') + '>+ Создать группу</button>';
}

/**
 * One student's summary line for a set in «Задания» of a group.
 * Uses the precomputed numbers from coach/stats.js; zero counters are omitted.
 * @param {{solved: number, clean: number, failed: number, untouched: number, total: number}} row
 */
export function groupSetRowText(row) {
  if (row.total > 0 && row.untouched === row.total) return 'не начинал';
  var parts = ['решено ' + row.solved + ' из ' + row.total];
  var withMistakes = Math.max(0, row.solved - row.clean);
  if (row.clean) parts.push('сразу ' + row.clean);
  if (withMistakes) parts.push('с ошибками ' + withMistakes);
  if (row.failed) parts.push('не решено ' + row.failed);
  return parts.join(' · ');
}

/**
 * «Задания» of a group: the sets of its present students, the newest first; a press opens the students.
 * @param {Data & {sets?: any[]}} data @param {{students: any[]}} st coachStats of the students of the group only
 * @param {{offline?: boolean}} [opts]
 */
export function groupSetsHTML(data, st, opts) {
  var n = st.students.length, off = opts && opts.offline ? ' disabled' : '';
  var html = groupSets(data, st).map(function (set) {
    return '<details class="gp-set" data-set="' + esc(set.id) + '"><summary><span class="gp-set-head"><span class="gp-set-t">' + esc(set.title) + '</span>' +
      '<button type="button" class="icon-btn gp-set-ren" data-renset="' + esc(set.id) + '" title="Переименовать набор" aria-label="Переименовать набор «' + esc(set.title) + '»"' + off + '>✎</button></span>' +
      '<span class="hint-note">у ' + set.rows.length + ' из ' + n + ' · решено ' + set.solved + ' из ' + set.total + '</span>' + progressBar(set.solved, set.failed, set.total) + '</summary>' +
      '<ul class="gp-set-who">' + st.students.map(function (s) {
        var r = set.rows.filter(function (/** @type {any} */ x) { return x.student === s.id; })[0];
        return '<li><span class="gp-set-n">' + esc(s.nick) + '</span>' + (r
          ? '<span class="hint-note gp-set-stat">' + esc(groupSetRowText(r.row)) + '</span>' + progressBar(r.row.solved, r.row.failed, r.row.total)
          : '<span class="hint-note">не назначен</span>') + '</li>';
      }).join('') + '</ul></details>';
  }).join('');
  return (html || '<p class="empty-note">Этой группе ещё ничего не назначено.</p>') +
    '<p class="hint-note">Новый участник получит только те наборы, которые вы назначите после его добавления.</p>';
}
/** @param {{sets?: any[]}} data @param {{students: any[]}} st @returns {any[]} */
export function groupSets(data, st) {
  return (data.sets || []).map(function (set) {
    var out = { id: set.id, title: set.title, at: Date.parse(set.created_at) || 0, solved: 0, clean: 0, failed: 0, untouched: 0, total: 0, rows: /** @type {any[]} */ ([]) };
    st.students.forEach(function (s) {
      var row = s.sets.filter(function (/** @type {any} */ x) { return x.id === set.id; })[0];
      if (!row) return;
      out.rows.push({ student: s.id, row: row });
      out.solved += row.solved; out.clean += row.clean; out.failed += row.failed; out.untouched += row.untouched; out.total += row.total;
    });
    return out;
  }).filter(function (s) { return s.rows.length > 0; }).sort(function (a, b) { return b.at - a.at; });
}

/**
 * A group's page: the numbers, the tabs «Ученики | Задания | Лидеры» and .gp-body under them.
 * «Индивидуально» has no tabs and nothing for everybody at once: its students study apart.
 * @param {string} page @param {string} name @param {{students: number, activeWeek: number, due: number, solved: number, total: number}} g
 * @param {string} rowsHTML the students @param {{offline: boolean, noAttempts: boolean, tab?: string, sets?: number, setsHTML?: string, leadersHTML?: string}} opts tab: 'sets' | 'leaders' | ''; leadersHTML: undefined before the SQL
 */
export function groupPageHTML(page, name, g, rowsHTML, opts) {
  var off = opts.offline ? ' disabled' : '', solo = page === SOLO, open = solo ? '' : opts.tab === 'sets' || (opts.tab === 'leaders' && opts.leadersHTML !== undefined) ? opts.tab : '';
  var all = opts.offline || !g.students ? ' disabled' : ''; // what is done for everybody
  /** @param {string} id @param {string} text */
  function tab(id, text) { var on = open === id; return '<button type="button" class="btn' + (on ? ' on' : '') + '" data-tab="' + id + '" aria-pressed="' + on + '">' + text + '</button>'; }
  return '<div class="cv-head gp-head"><h4>' + esc(name) + '</h4>' + (solo ? '' :
    '<div class="seg wrap cv-acts"><button type="button" class="btn primary" id="gp-assign"' + all + '>Назначить набор</button><button type="button" class="btn" id="gp-lesson"' + all + '>Начать урок</button><button type="button" class="btn" id="gp-rename"' + off + '>Переименовать</button></div>') + '</div>' +
    (!solo && !g.students ? '<p class="hint-note gp-why">В группе пока никого нет. Добавьте учеников, и можно будет назначить набор и начать урок.</p>' : '') +
    '<div class="cv-tiles gp-tiles">' + tile(g.students, countLabel(g.students, 'ученик', 'ученика', 'учеников').replace(/^\d+ /, '')) +
    tile(opts.noAttempts ? '—' : g.activeWeek, 'занимались за неделю') + tile(g.due, 'пора повторить', g.due ? 'due' : '') +
    tile(pct(g.solved, g.total) + '%', 'решено (' + g.solved + ' из ' + g.total + ')', 'gp-wide') + '</div>' +
    (solo ? '' : '<div class="gr-switch gp-tabs' + (opts.leadersHTML === undefined ? '' : ' three') + '" role="group" aria-label="Что показать">' + tab('', 'Ученики') + tab('sets', 'Задания' + (opts.sets ? ' · ' + opts.sets : '')) + (opts.leadersHTML === undefined ? '' : tab('leaders', 'Лидеры')) + '</div>') +
    '<div class="gp-body">' + (open === 'leaders' ? opts.leadersHTML : open === 'sets' ? opts.setsHTML || '' : (solo ? '<p class="hint-note">Ученики, которые не входят ни в одну группу. Добавить в группу можно в карточке ученика.</p>' : '') +
    (rowsHTML ? '<div class="acc-list">' + rowsHTML + '</div>' : '<p class="empty-note">В группе пока никого нет.</p>') +
    (solo ? '' : '<button type="button" class="btn add-dashed" id="gp-add"' + off + '>+ Добавить учеников</button>' +
      (rowsHTML ? '<p class="hint-note">Убрать ученика из группы можно там же: снимите галочку. Уже назначенные наборы у него останутся.</p>' : ''))) + '</div>' +
    (solo ? '' : '<div class="cv-foot"><button type="button" class="btn danger" id="gp-del"' + off + '>Удалить группу</button></div>');
}

/** The groups of a student in the card. @param {Data} data @param {string} studentId @param {boolean} offline */
export function studentGroupsHTML(data, studentId, offline) {
  if (!groupsOn(data)) return '';
  var mine = groupsOfStudent(data, studentId);
  return '<span class="gr-line-t">' + (mine.length ? '<span class="hint-note">Группы:</span> <b>' + esc(studentTag(data, studentId)) + '</b>' : '<span class="hint-note">Занимается индивидуально.</span>') + '</span>' +
    '<button type="button" class="btn" id="cv-gr"' + (offline ? ' disabled' : '') + '>' + (mine.length ? 'Изменить группы' : 'Добавить в группу') + '</button>';
}

/** «Как занимается» in the new student's form ('' while there are no groups). @param {Data} data */
export function studyModeHTML(data) {
  if (!hasGroups(data)) return '';
  return '<fieldset class="gr-mode" id="acc-mode"><legend>Как занимается</legend>' +
    '<label class="chk gr-row"><input type="checkbox" data-solo checked> <span>' + SOLO_NAME + '</span></label>' +
    sortedGroups(data).map(function (g) { return '<label class="chk gr-row"><input type="checkbox" data-id="' + esc(g.id) + '"> <span>' + esc(g.name) + '</span></label>'; }).join('') + '</fieldset>';
}
/** A group switches «Индивидуально» off and the other way round. @param {HTMLElement | null} box @returns {() => string[]} the chosen group ids */
export function bindStudyMode(box) {
  if (!box) return function () { return []; };
  var solo = /** @type {HTMLInputElement} */ (box.querySelector('[data-solo]'));
  var groups = /** @type {HTMLInputElement[]} */ (Array.prototype.slice.call(box.querySelectorAll('[data-id]')));
  box.addEventListener('change', function (e) {
    if (e.target === solo) groups.forEach(function (c) { c.checked = false; });
    solo.checked = !groups.some(function (c) { return c.checked; });
  });
  return function () { return groups.filter(function (c) { return c.checked; }).map(function (c) { return String(c.getAttribute('data-id')); }); };
}
