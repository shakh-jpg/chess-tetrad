// @ts-check
// «Ученики», one thing per page (the mockup the coach approved on 26.12): HTML only. Data, addresses and
// clicks are in ui/account.js.
//   #/students               who needs attention, all students
//   #/students/groups        the groups (ui/groups-view.js); g-<id>, solo: one group
//   #/students/games         new games of all students;  consent: students without the parent's consent
//   #/students/stats         the statistics of all students
//   #/students/<id>          a student: two actions and five parts: <id>/sets, games, stats, report, access
import { esc } from './util.js';
import { countLabel } from './plural.js';
import { fmtSeconds } from '../coach/stats.js';
import { activityChart, fmtDate, progressBar, sourceLabel, tile, gameTitle, gameWhen } from './coach-view.js';

/** The parts of a student's card: the last part of the address and its title. @type {Record<string, string>} */
export var PARTS = { sets: 'Задания', games: 'Партии', stats: 'Статистика', report: 'Отчёт для родителей', access: 'Данные и вход' };
/** Pages about all students. @type {Record<string, string>} */
export var COMMON = { games: 'Новые партии', consent: 'Согласие родителей', stats: 'Общая статистика' };
var SHOWN = 4; // «Пора повторить»: the rest is under «Показать все»

/** @type {Record<string, string>} */
var ICONS = {
  sets: '<path d="M9 11l3 3 8-8"/><path d="M20 12v7a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h9"/>',
  games: '<path d="M9 4.5a3 3 0 0 1 6 0c0 1.2-.6 2-1.4 2.6L15 13H9l1.4-5.9C9.6 6.5 9 5.7 9 4.5z"/><path d="M8 13h8l1 4H7z"/><path d="M5 21h14v-2.5a1.5 1.5 0 0 0-1.5-1.5h-11A1.5 1.5 0 0 0 5 18.5z"/>',
  stats: '<path d="M5 20v-7M12 20V4M19 20v-11"/>',
  report: '<path d="M6 3h9l4 4v14H6z"/><path d="M9 12h7M9 16h7"/>',
  access: '<circle cx="12" cy="8" r="4"/><path d="M4 21c1-4 4.2-6 8-6s7 2 8 6"/>'
};
/** @param {string} body @param {string} cls @param {number} size */
function svg(body, cls, size) {
  return '<svg class="' + cls + '" width="' + size + '" height="' + size + '" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' + body + '</svg>';
}

/** A row that opens a page. @param {{to: string, icon: string, title: string, sub: string, badge?: string}} o to: after #/students/ */
export function navRow(o) {
  return '<a class="sp-row" href="#/students/' + o.to.split('/').map(encodeURIComponent).join('/') + '" data-to="' + esc(o.to) + '">' + svg(ICONS[o.icon], 'sp-ico', 24) +
    '<span class="sp-row-t"><b>' + esc(o.title) + '</b><span class="hint-note">' + esc(o.sub) + '</span></span>' +
    (o.badge ? '<span class="sp-badge">' + esc(o.badge) + '</span>' : '') + svg('<path d="M9 6l6 6-6 6"/>', 'st-chev', 20) + '</a>';
}

/** Path and title of a page; on a phone the app's header shows them. @param {string} up @param {string} title @param {string} [who] the student */
export function pageHead(up, title, who) {
  return '<button type="button" class="sp-path" data-up>' + svg('<path d="M15 18l-6-6 6-6"/>', '', 18) + esc(up) + '</button>' + (title ? '<h2 class="sp-title sp-page-t">' + esc(title) + '</h2>' : '') +
    (who ? '<p class="sp-who hint-note">' + esc(who) + '</p>' : '');
}

/** The two tabs; '' before the groups' SQL. @param {number} n @param {'' | 'groups'} on */
export function tabsHTML(n, on) {
  /** @param {string} id @param {string} text */
  function link(id, text) { return '<a class="btn' + (on === id ? ' on' : '') + '" href="#/students' + (id ? '/' + id : '') + '"' + (on === id ? ' aria-current="true"' : '') + '>' + text + '</a>'; }
  return '<nav class="gr-switch sp-tabs" aria-label="Как показать учеников">' + link('', 'Ученики · ' + n) + link('groups', 'Группы') + '</nav>';
}

/** Nobody yet: three steps and one button. @param {boolean} offline */
export function firstVisitHTML(offline) {
  return '<section class="sp-card sp-first"><h2 class="page-sub">Начните с первого ученика</h2><p class="hint-note">Дальше три шага. Группы, статистика и партии появятся, когда будут ученики.</p><ol class="cv-steps">' +
    [['Добавьте ученика', 'Достаточно ника, без фамилии.'], ['Передайте ему код', 'С кодом ученик входит в приложение на своём телефоне.'], ['Назначьте набор задач', 'Из вашей книги в «Тетради».']].map(function (s, i) {
      return '<li><span class="cv-step-n" aria-hidden="true">' + (i + 1) + '</span><div><b>' + s[0] + '</b><br><span class="hint-note">' + s[1] + '</span></div></li>';
    }).join('') + '</ol><button type="button" class="btn primary" id="acc-add"' + (offline ? ' disabled' : '') + '>+ Добавить ученика</button></section>';
}

/** @param {string[]} nicks */
function names(nicks) { return nicks.slice(0, 3).join(', ') + (nicks.length > 3 ? ' и ещё ' + (nicks.length - 3) : ''); }

/**
 * «Требует внимания» ('' when nothing does).
 * @param {{games: Array<{nick: string}>, consent: Array<{id: string, nick: string}>}} o new games (with the student's nick), students without the consent
 */
export function attentionHTML(o) {
  var rows = '';
  if (o.games.length) rows += navRow({ to: 'games', icon: 'games', title: countLabel(o.games.length, 'новая партия', 'новые партии', 'новых партий'),
    sub: names(o.games.map(function (g) { return g.nick; }).filter(function (n, i, a) { return a.indexOf(n) === i; })) + ' · ещё не разобраны' });
  if (o.consent.length) rows += navRow({ to: o.consent.length === 1 ? o.consent[0].id + '/access' : 'consent', icon: 'access', title: 'Нет согласия родителя',
    sub: names(o.consent.map(function (s) { return s.nick; })) + ' · отметьте, когда получите' });
  return rows ? '<section class="sp-sec" id="sp-attention"><h2 class="page-sub">Требует внимания</h2><div class="sp-grid">' + rows + '</div></section>' : '';
}

/**
 * A student's own page, without the groups' line (drawn apart: it changes on the spot).
 * @param {any} s studentStats() @param {{offline: boolean, groups: string, games: number, fresh: number, noGames: boolean, noAttempts: boolean, consentMissing: boolean}} o
 */
export function studentHTML(s, o) {
  var off = o.offline ? ' disabled' : '', id = String(s.id);
  return '<div class="sp-top"><div><h2 class="sp-title sp-page-t">' + esc(s.nick) + '</h2><p class="hint-note">' + (s.joined ? 'Был ' + fmtDate(s.lastSeen) : 'Ещё не ввёл код') + (o.groups ? ' · ' + esc(o.groups) : '') + '</p></div>' +
    '<div class="sp-acts"><button class="btn primary" id="cv-assign"' + off + '>Назначить набор</button><button class="btn" id="cv-play"' + off + '>Вызвать на партию</button></div></div>' +
    '<div id="cv-panel"></div>' +
    '<div class="sp-card" id="sp-sum">' + (s.total ? '<b>Решено ' + s.solved + ' из ' + countLabel(s.total, 'задачи', 'задач', 'задач') + '</b>' + progressBar(s.solved, s.failed, s.total) +
      '<p class="hint-note">' + ((s.failed ? 'Не решено ' + s.failed + ' · ' : '') + (s.due ? 'пора повторить ' + s.due : 'повторять пока нечего')).replace(/^./, function (c) { return c.toUpperCase(); }) + '</p>'
      : '<b>Заданий пока нет</b><p class="hint-note">Назначьте первый набор, и здесь появится, сколько решено.</p>') + '</div>' +
    '<div class="sp-grid">' +
    navRow({ to: id + '/sets', icon: 'sets', title: PARTS.sets, sub: s.sets.length ? countLabel(s.sets.length, 'набор', 'набора', 'наборов') + (s.due ? ' · пора повторить ' + s.due : '') : 'Наборов нет' }) +
    navRow({ to: id + '/games', icon: 'games', title: PARTS.games, sub: o.noGames ? 'Появятся после обновления облака' : o.games ? countLabel(o.games, 'партия', 'партии', 'партий') : 'Партий пока нет', badge: o.fresh ? countLabel(o.fresh, 'новая', 'новые', 'новых') : '' }) +
    navRow({ to: id + '/stats', icon: 'stats', title: PARTS.stats, sub: o.noAttempts ? 'Появится после обновления облака' : s.activeDays ? 'Занятия: ' + countLabel(s.activeDays, 'день', 'дня', 'дней') + ' за 4 недели' : 'За 4 недели занятий не было' }) +
    navRow({ to: id + '/report', icon: 'report', title: PARTS.report, sub: 'Готовый текст, отправляете вы сами' }) +
    navRow({ to: id + '/access', icon: 'access', title: PARTS.access, sub: 'Группа, код для входа, согласие', badge: o.consentMissing ? 'нет согласия' : '' }) + '</div>';
}

/** «Задания» of a student. @param {any} s @param {{offline: boolean}} o */
export function setsHTML(s, o) {
  var off = o.offline ? ' disabled' : '';
  /** @param {any} d */
  function li(d) { return '<li>' + esc(d.title) + ' <span class="hint-note">· ' + esc(d.set) + (d.failed ? ' · не решено' : '') + '</span></li>'; }
  return '<div class="sp-top"><h3 class="page-sub">Наборы</h3><div class="sp-acts"><button class="btn primary" id="cv-assign"' + off + '>Назначить набор</button></div></div><div id="cv-panel"></div>' +
    (s.sets.length ? '<div class="sp-list">' + s.sets.map(function (/** @type {any} */ r) {
      var note = r.untouched === r.total ? 'Ещё не начат' : [r.failed ? 'не решено ' + r.failed : '', r.due ? 'пора повторить ' + r.due : ''].filter(Boolean).join(' · ') || 'повторять пока нечего';
      return '<div class="sp-card sp-set" data-set="' + esc(r.id) + '"><div class="sp-line"><b class="cv-set-t">' + esc(r.title) + (r.source && r.source !== r.title ? ' <span class="hint-note">· ' + esc(r.source) + '</span>' : '') + '</b><b class="cv-set-n">' + r.solved + ' из ' + r.total + '</b></div>' +
        progressBar(r.solved, r.failed, r.total) + '<div class="sp-line"><span class="hint-note">' + note.charAt(0).toUpperCase() + note.slice(1) + '</span>' +
        '<button type="button" class="sp-link" data-renset="' + esc(r.id) + '" aria-label="Переименовать набор «' + esc(r.title) + '»"' + off + '>Переименовать</button></div></div>';
    }).join('') + '</div>' : '<p class="empty-note">Наборов нет.</p>') +
    (s.dueItems.length ? '<section class="sp-card" id="sp-due"><h3>Пора повторить · ' + s.dueItems.length + '</h3><ul class="sp-ul">' + s.dueItems.slice(0, SHOWN).map(li).join('') + '</ul>' +
      (s.dueItems.length > SHOWN ? '<details><summary class="sp-link">Показать все ' + s.dueItems.length + '</summary><ul class="sp-ul">' + s.dueItems.slice(SHOWN).map(li).join('') + '</ul></details>' : '') + '</section>' : '');
}

/**
 * Games: of one student, or the new ones of everybody. Each has its student's nick.
 * @param {any[]} games @param {{missing: boolean, now: number, offline: boolean, all?: boolean}} o
 */
export function gamesHTML(games, o) {
  if (o.missing) return '<div id="cv-games"><p class="hint-note">Партии учеников появятся после обновления облака (инструкция: «Обновление: партии учеников»).</p></div>';
  if (!games.length) return '<div id="cv-games"><p class="empty-note">' + (o.all ? 'Новых партий нет, все разобраны.' : 'Партий пока нет. Сюда приходят партии, которые ученик записал сам («Тетрадь → + Новая партия»), и сыгранные в «Играть»: с движком, с вами и в игровом зале.') + '</p></div>';
  return '<div id="cv-games"><div class="sp-list">' + games.map(function (g) {
    var id = esc(g.id), done = !!g.reviewed_at;
    var sub = [sourceLabel(g), g.event || '', gameWhen(g, o.now)].filter(Boolean).join(' · ');
    return '<div class="sp-card sp-game' + (done ? '' : ' new') + '"><div class="sp-row-t"><b>' + esc(gameTitle(g, g.nick)) + '</b><span class="hint-note">' + esc(sub) + '</span></div>' +
      '<div class="sp-acts"><button class="btn' + (done ? '' : ' primary') + '" data-game="' + id + '">' + (done ? 'Открыть' : 'Разобрать на доске') + '</button>' +
      '<button class="btn sg-rev" data-review="' + id + '" aria-pressed="' + done + '"' + (o.offline ? ' disabled' : '') + '>' + (done ? 'Разобрана ✓' : 'Уже разобрана') + '</button></div></div>';
  }).join('') + '</div><p class="hint-note">Партия откроется на доске в книге «Партии учеников»: там можно добавить варианты и комментарии.</p></div>';
}

/** «Статистика» of a student. @param {any} s @param {{noAttempts: boolean}} o */
export function statsHTML(s, o) {
  var w = s.week;
  if (o.noAttempts) return '<div class="cv-tiles">' + tile(s.solved + ' из ' + s.total, 'решено') + tile(s.due, 'пора повторить', s.due ? 'due' : '') + '</div>' +
    '<p class="hint-note">Активность по дням, ошибки и время появятся после обновления облака (этап 6, см. инструкцию). Сейчас видно только итоговое состояние задач.</p>';
  return '<div class="cv-tiles">' + tile(s.solved + ' из ' + s.total, 'решено' + (s.clean ? ', сразу ' + s.clean : '')) + tile(s.mistakes28, 'ошибок за 4 недели') +
    tile(s.activeDays + ' из 28', 'дней с занятиями') + tile(s.avgSeconds ? fmtSeconds(s.avgSeconds) : '—', 'в среднем на задачу') + '</div>' +
    '<section class="sp-card">' + activityChart(s.days, 'Попытки по дням') +
    '<p class="hint-note">За 7 дней: попыток ' + w.attempts + ', решено задач ' + w.solved + (w.clean ? ' (сразу ' + w.clean + ')' : '') + ', ошибок ' + w.mistakes + ', не решено ' + w.fails + '.</p></section>' +
    (s.hardItems.length ? '<section class="sp-card"><h3>Где больше всего ошибок</h3><ul class="sp-ul">' + s.hardItems.map(function (/** @type {any} */ d) {
      return '<li>' + esc(d.title) + ' <span class="hint-note">· ' + esc(d.set) + ' · ошибок ' + d.mistakes + (d.fails ? ', не решено ' + d.fails + ' раз' : '') + '</span></li>';
    }).join('') + '</ul></section>' : '');
}

/**
 * «Данные и вход»: what is needed rarely.
 * @param {any} s @param {{offline: boolean, groups: boolean, noConsent: boolean, consentAt: string | null, hasPassword: boolean}} o noConsent: the cloud keeps no consent yet
 */
export function accessHTML(s, o) {
  var off = o.offline ? ' disabled' : '';
  /** @param {string} title @param {string} sub @param {string} btn */
  function row(title, sub, btn) { return '<div class="sp-card sp-opt"><div class="sp-row-t"><b>' + title + '</b><span class="hint-note">' + sub + '</span></div>' + btn + '</div>'; }
  return '<div class="sp-list">' + (o.groups ? '<div class="sp-card sp-opt" id="cv-groups" data-card="' + esc(s.id) + '"></div>' : '') +
    row('Вход', o.hasPassword ? 'Входит со своим логином и паролем. Забыл пароль или сменил телефон: выдайте новый код.' : 'Логина и пароля пока нет. Сменил телефон или ещё не входил: выдайте новый код.', '<button class="btn" id="cv-code"' + off + '>Выдать новый код</button>') +
    '<div id="cv-panel"></div>' +
    (o.noConsent ? '' : row('Согласие родителя', o.consentAt ? 'Отмечено ' + esc(fmtDate(Date.parse(o.consentAt))) : 'Ещё не отмечено', o.consentAt ? '' : '<button class="btn" id="cv-consent"' + off + '>Отметить</button>')) + '</div>' +
    row('Удалить ученика', 'Прогресс и партии удалятся навсегда', '<button class="btn danger" id="cv-del"' + off + '>Удалить</button>');
}
