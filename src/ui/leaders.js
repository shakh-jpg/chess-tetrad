// @ts-check
// Leaderboard of a group (E12-3, migration 20261226000001_leaders.sql): HTML only. A child sees the
// nicks of the first three and the own points; the cloud sends nothing more (the user's decision,
// 26.12). The coach sees everybody and decides whether the children see the table.
import { esc } from './util.js';
import { plural } from './plural.js';

/** @typedef {'week' | 'month'} Unit */
/** @typedef {{top: Array<{nick: string, me: boolean}> | null, mine: number, before: number}} MyPart */
/** @typedef {{student_id: string, points: number, fresh: number, again: number, days: number}} Row */

export var LEAST = 4; // students in a group, for the children to see the three (as in the SQL)
var RULES = '2 очка за новую решённую задачу, 1 за повтор в другой день, ещё 5 за день, когда решено хотя бы 3 задачи. За задачи не больше 60 очков в день.';

/** @param {number} n */
export function pointsLabel(n) { return n + ' ' + plural(n, 'очко', 'очка', 'очков'); }

/** @param {Unit} unit */
function unitsHTML(unit) {
  /** @param {Unit} id @param {string} text */
  function b(id, text) { return '<button type="button" class="btn' + (id === unit ? ' on' : '') + '" data-lead="' + id + '" aria-pressed="' + (id === unit) + '">' + text + '</button>'; }
  return '<div class="gr-switch" role="group" aria-label="За какое время">' + b('week', 'Неделя') + b('month', 'Месяц') + '</div>';
}

/** The own points against the last period: never «worse than». @param {MyPart} p @param {Unit} unit */
export function mineText(p, unit) {
  var week = unit === 'week', more = p.mine - p.before;
  if (!p.before) return p.mine ? 'Так держать!' : 'Решите задачу, и появятся первые очки.';
  if (more > 0) return 'На ' + more + ' больше, чем ' + (week ? 'на прошлой неделе' : 'в прошлом месяце') + '!';
  return (week ? 'На прошлой неделе было ' : 'В прошлом месяце было ') + p.before + '.';
}

/**
 * «Задания» of a student ('' while no group has the table). Several groups: one block for each.
 * @param {Array<Record<Unit, MyPart>>} list my_leaders() @param {Unit} unit
 */
export function studentLeadersHTML(list, unit) {
  if (!Array.isArray(list) || !list.length || !list[0][unit]) return '';
  var mine = list[0][unit]; // the own points are the same in every group
  return '<section class="ld-card" aria-labelledby="ld-t"><h2 class="page-sub" id="ld-t">Лидеры группы</h2>' + unitsHTML(unit) +
    list.map(function (g) {
      var top = g[unit].top;
      if (!top) return ''; // a small group
      return top.length ? '<ol class="ld-top">' + top.map(function (r, i) {
        return '<li' + (r.me ? ' class="me"' : '') + '><span class="ld-n">' + (i + 1) + '</span><b>' + esc(r.nick) + '</b>' + (r.me ? ' <span class="hint-note">это вы</span>' : '') + '</li>';
      }).join('') + '</ol>' : '<p class="empty-note">Пока никто не набрал очков. Можно стать первым!</p>';
    }).join('') +
    '<p class="ld-mine">Ваши очки: <b>' + mine.mine + '</b>. ' + mineText(mine, unit) + '</p>' +
    '<details class="ld-rules"><summary>За что дают очки</summary><p class="hint-note">' + RULES + '</p></details></section>';
}

/**
 * The tab «Лидеры» of a group's page.
 * @param {{on: boolean, unit: Unit, offline: boolean, rows: Record<Unit, Row[]> | null, error?: string, students: Array<{id: string, nick: string}>}} o rows: null while loading
 */
export function groupLeadersHTML(o) {
  /** @param {string} id */
  function nick(id) { return (o.students.filter(function (s) { return s.id === id; })[0] || { nick: '—' }).nick; }
  var few = o.students.length < LEAST;
  return '<label class="chk ld-on"><input type="checkbox" id="ld-on"' + (o.on ? ' checked' : '') + (o.offline ? ' disabled' : '') + '> <span>Показывать таблицу детям</span></label>' +
    '<p class="hint-note">Дети видят только ники первых трёх, без очков, и свои собственные очки. Весь список видите только вы. Проверьте, что в никах нет фамилий.</p>' +
    (few ? '<p class="status warn">В группе меньше ' + LEAST + ' учеников. Тройку дети не увидят, только свои очки: иначе понятно, кто последний.</p>' : '') +
    unitsHTML(o.unit) +
    (o.error ? '<p class="status bad">' + esc(o.error) + '</p>' : !o.rows ? '<p class="hint-note">' + (o.offline ? 'Нет связи с облаком. Таблица появится, когда будет интернет.' : 'Считаю очки…') + '</p>' :
      o.rows[o.unit].length ? '<ol class="ld-all">' + o.rows[o.unit].map(function (r, i) {
        return '<li><span class="ld-n">' + (i + 1) + '</span><b>' + esc(nick(r.student_id)) + '</b><span class="ld-p">' + pointsLabel(r.points) + '</span>' +
          '<span class="hint-note">' + (r.points ? 'новых задач ' + r.fresh + ' · повторов ' + r.again + ' · дней с занятиями ' + r.days : 'пока без очков') + '</span></li>';
      }).join('') + '</ol>' : '<p class="empty-note">В группе пока никого нет.</p>') +
    '<p class="hint-note">' + RULES + ' Считаются задачи из назначенных вами наборов. Если набор удалить, его очки пропадут.</p>';
}
