// Coach's statistics screen: HTML strings with small SVG / CSS charts (no chart library).
// Data comes from coach/stats.js; every value from the cloud is escaped.
import { esc } from './util.js';
import { countLabel } from './plural.js';
import { pct, fmtSeconds } from '../coach/stats.js';

var MONTHS = ['янв', 'фев', 'мар', 'апр', 'мая', 'июн', 'июл', 'авг', 'сен', 'окт', 'ноя', 'дек'];
function dayLabel(key) { var p = key.split('-'); return (+p[2]) + ' ' + MONTHS[+p[1] - 1]; }
export function fmtDate(t) { return t ? new Date(t).toLocaleDateString('ru-RU', { day: 'numeric', month: 'short' }) : '—'; }

// Bars for the last 4 weeks: one bar per day, height = attempts, darker part = mistakes share.
export function activityChart(days, label) {
  var W = 280, H = 58, top = 4, base = 57, n = days.length || 1, bw = W / n;
  var max = Math.max(1, ...days.map(function (d) { return d.n; }));
  var total = days.reduce(function (a, d) { return a + d.n; }, 0);
  var bars = days.map(function (d, i) {
    var h = d.n ? Math.max(2, Math.round((base - top) * d.n / max)) : 0;
    var x = (i * bw + 1).toFixed(1), w = Math.max(1, bw - 2).toFixed(1);
    var tip = '<title>' + esc(dayLabel(d.day)) + ': ' + countLabel(d.n, 'попытка', 'попытки', 'попыток') + (d.mistakes ? ', ошибок ' + d.mistakes : '') + '</title>';
    var empty = '<rect class="cv-day0" x="' + x + '" y="' + (base - 1) + '" width="' + w + '" height="1"></rect>';
    return '<g>' + tip + (h ? '<rect class="cv-bar" x="' + x + '" y="' + (base - h) + '" width="' + w + '" height="' + h + '" rx="1"></rect>' : empty) + '</g>';
  }).join('');
  // week separators inside the SVG; the date labels are HTML below it (the SVG is stretched to the
  // width, text inside it would be stretched too)
  var marks = '', labels = [];
  for (var i = 0; i < n; i += 7) {
    var x = (i * bw).toFixed(1);
    if (i) marks += '<line class="cv-sep" x1="' + x + '" y1="' + top + '" x2="' + x + '" y2="' + base + '"></line>';
    labels.push('<span>' + esc(dayLabel(days[i].day)) + '</span>');
  }
  var weeks = labels.length || 1;
  labels[labels.length - 1] = '<span class="cv-axis-last">' + (labels[labels.length - 1] || '') + '<span>сегодня</span></span>';
  return '<figure class="cv-chart"><svg viewBox="0 0 ' + W + ' ' + H + '" role="img" aria-label="' + esc((label || 'Активность') + ' за 4 недели: ' + countLabel(total, 'попытка', 'попытки', 'попыток')) + '" preserveAspectRatio="none">' +
    bars + marks + '</svg><div class="cv-axis" style="grid-template-columns:repeat(' + weeks + ',1fr)">' + labels.join('') + '</div><figcaption class="hint-note">' + esc(label || 'Попытки по дням') + ' · 4 недели · всего ' + total + ' · максимум за день ' + (total ? max : 0) + '</figcaption></figure>';
}

// Progress bar: solved (green) + not solved (red) of total.
export function progressBar(solved, failed, total) {
  var s = pct(solved, total), f = Math.min(100 - s, pct(failed, total));
  return '<span class="cv-pbar" role="img" aria-label="решено ' + s + '%"><span class="cv-pb-ok" style="width:' + s + '%"></span><span class="cv-pb-bad" style="width:' + f + '%"></span></span>';
}

export function tile(value, label, cls) { return '<div class="cv-tile' + (cls ? ' ' + cls : '') + '"><b>' + esc(value) + '</b><span>' + esc(label) + '</span></div>'; }

// The summary of all students. opts.title: «Все ученики» once the cloud has groups (ui/groups.js).
export function groupHTML(st, opts) {
  opts = opts || {};
  var g = st.group;
  if (!g.students) return '';
  return '<section class="cv-group"><h4>' + esc(opts.title || 'Группа') + '</h4><div class="cv-tiles">' +
    tile(g.students, countLabel(g.students, 'ученик', 'ученика', 'учеников').replace(/^\d+ /, '') + ' (вошли ' + g.joined + ')') +
    tile(pct(g.solved, g.total) + '%', 'решено (' + g.solved + ' из ' + g.total + ')') +
    tile(g.due, 'пора повторить', g.due ? 'due' : '') +
    tile(g.activeWeek + ' из ' + g.students, 'занимались за 7 дней') +
    '</div>' + (opts.noAttempts ? '<p class="hint-note">Активность по дням появится после обновления облака (этап 6, см. инструкцию).</p>' : activityChart(g.days, opts.title ? 'Попытки всех учеников' : 'Попытки всей группы')) +
    (g.sets.length ? '<div class="cv-sets">' + g.sets.map(function (s) {
      return '<div class="cv-set"><span class="cv-set-t">' + esc(s.title) + ' <span class="hint-note">· ' + countLabel(s.students, 'ученик', 'ученика', 'учеников') + '</span></span>' + progressBar(s.solved, 0, s.total) + '<span class="cv-set-n">' + pct(s.solved, s.total) + '%</span></div>';
    }).join('') + '</div>' : '') + '</section>';
}

// One line in the list of students.
export function studentRowHTML(s, opts) {
  opts = opts || {};
  var who = (s.joined ? 'вошёл · был ' + fmtDate(s.lastSeen) : 'ещё не ввёл код') + (s.hasPassword ? ' · есть пароль' : '') +
    (opts.consent ? (s.consentAt ? '' : ' · <b class="warn">согласие не отмечено</b>') : '');
  var stats = s.total
    ? progressBar(s.solved, s.failed, s.total) + '<span>решено ' + s.solved + ' из ' + s.total + (s.failed ? ' · не решено ' + s.failed : '') + (s.due ? ' · <b class="due">пора повторить ' + s.due + '</b>' : '') +
      (s.week && s.week.attempts ? ' · за неделю ' + countLabel(s.week.attempts, 'попытка', 'попытки', 'попыток') : '') + '</span>'
    : '<span>наборов нет</span>';
  return '<div class="acc-row" data-sid="' + esc(s.id) + '"><div class="acc-who"><b>' + esc(s.nick) + '</b><span class="hint-note">' + who + '</span></div>' +
    '<div class="acc-stats cv-rowstats">' + stats + '</div>' +
    '<div class="acc-act"><button class="btn" data-stat="' + esc(s.id) + '">Статистика</button>' + (opts.actions || '') + '</div></div>';
}

// One line of the students list in «Ученики»: the whole line opens the student's card.
// opts: { consent: show a missing consent, on: the selected one, tag: the student's groups (text), newGames: games not reviewed yet }
export function studentLinkHTML(s, opts) {
  opts = opts || {};
  var parts = [];
  parts.push(s.total ? 'решено ' + s.solved + ' из ' + s.total : 'наборов нет');
  if (s.due) parts.push('пора повторить ' + s.due);
  if (opts.newGames) parts.push(countLabel(opts.newGames, 'новая партия', 'новые партии', 'новых партий'));
  parts.push(s.joined ? 'был ' + fmtDate(s.lastSeen) : 'ещё не ввёл код');
  var initial = esc(String(s.nick || '?').trim().charAt(0).toUpperCase() || '?');
  return '<a class="acc-row st-row' + (opts.on ? ' on' : '') + '" href="#/students/' + encodeURIComponent(String(s.id)) + '" data-sid="' + esc(s.id) + '" data-stat="' + esc(s.id) + '"' + (opts.on ? ' aria-current="true"' : '') + '>' +
    '<span class="st-ava" aria-hidden="true">' + initial + '</span>' +
    '<span class="st-who"><b>' + esc(s.nick) + '</b><span class="hint-note">' + esc(parts.join(' · ')) +
    (opts.consent && !s.consentAt ? ' · <b class="warn">согласие не отмечено</b>' : '') + '</span>' +
    (opts.tag ? '<span class="st-tag">' + esc(opts.tag) + '</span>' : '') +
    (s.total ? progressBar(s.solved, s.failed, s.total) : '') + '</span>' +
    '<svg class="st-chev" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><path d="M9 6l6 6-6 6"/></svg></a>';
}

function dayWord(t, now) {
  if (!t) return '';
  var d = new Date(t), n = new Date(now || Date.now());
  var a = Date.UTC(d.getFullYear(), d.getMonth(), d.getDate()), b = Date.UTC(n.getFullYear(), n.getMonth(), n.getDate());
  var days = Math.round((b - a) / 864e5);
  return days === 0 ? 'сегодня' : days === 1 ? 'вчера' : fmtDate(t);
}
function resultText(r) { return r === '1/2-1/2' ? '½-½' : r === '1-0' || r === '0-1' ? r : 'без результата'; }

// «Партии ученика» in the student's card. games: rows of student_games (newest first, no moves).
// opts: { missing: the cloud has no table yet, nick, now, offline }
// Where the game was played («Играть» adds 'engine', 'coach', 'room'; recorded games are 'otb').
export function sourceLabel(g) {
  var s = g && g.source;
  if (s === 'engine') return 'с движком' + (g.engine_level >= 1 && g.engine_level <= 8 ? ', уровень ' + Math.round(g.engine_level) : '');
  if (s === 'coach') return 'с тренером';
  if (s === 'room') return 'игровой зал';
  return '';
}

export function studentGamesHTML(games, opts) {
  opts = opts || {};
  var fresh = (games || []).filter(function (g) { return !g.reviewed_at; }).length;
  var html = '<section class="cv-games" id="cv-games"><div class="cv-games-head"><h4>Партии ученика</h4>' +
    (fresh ? '<span class="badge">' + esc(countLabel(fresh, 'новая', 'новые', 'новых')) + '</span>' : '') + '</div>';
  if (opts.missing) return html + '<p class="hint-note">Партии учеников появятся после обновления облака (инструкция: «Обновление: партии учеников»).</p></section>';
  if (!games || !games.length) return html + '<p class="empty-note">Партий пока нет. Сюда приходят партии, которые ученик записал сам («Тетрадь → + Новая партия»), и сыгранные в «Играть»: с движком, с вами и в игровом зале.</p></section>';
  var me = String(opts.nick || 'Ученик');
  return html + '<div class="sg-list">' + games.map(function (g) {
    var opp = String(g.opponent || '?'), white = g.color === 'b' ? opp : me, black = g.color === 'b' ? me : opp;
    var when = dayWord(g.played_on ? Date.parse(g.played_on + 'T12:00:00') : Date.parse(g.created_at || ''), opts.now);
    var sub = [sourceLabel(g), g.event || '', when, g.reviewed_at ? 'разобрана' : 'не разобрана'].filter(Boolean).join(' · ');
    var id = esc(g.id);
    return '<div class="sg-row' + (g.reviewed_at ? '' : ' new') + '"><button class="sg-open" data-game="' + id + '"><b>' + esc(white + ' — ' + black + ', ' + resultText(g.result)) + '</b><span>' + esc(sub) + '</span></button>' +
      '<button class="btn sg-rev" data-review="' + id + '" aria-pressed="' + (g.reviewed_at ? 'true' : 'false') + '"' + (opts.offline ? ' disabled' : '') + '>' + (g.reviewed_at ? 'Разобрана ✓' : 'Отметить: разобрана') + '</button></div>';
  }).join('') + '</div><p class="hint-note">Партия откроется на доске в книге «Партии учеников»: там можно добавить варианты и комментарии.</p></section>';
}

// Detailed screen of one student.
// opts: { noAttempts, headActions (HTML), beforeTiles (HTML), afterTiles (HTML), noBack: no «← Все ученики» (the header has «Назад») }
export function studentDetailHTML(s, opts) {
  opts = opts || {};
  var w = s.week;
  var html = '<div class="cv-head">' + (opts.noBack ? '' : '<button class="btn" id="cv-back">← Все ученики</button>') + '<h4>' + esc(s.nick) + '</h4>' +
    '<span class="hint-note">' + (s.joined ? 'был ' + fmtDate(s.lastSeen) : 'ещё не ввёл код') + '</span>' + (opts.headActions || '') + '</div>' +
    '<div id="cv-panel"></div>' + (opts.beforeTiles || '') +
    '<div class="cv-tiles">' +
    tile(s.solved + ' из ' + s.total, 'решено' + (s.clean ? ', сразу ' + s.clean : '')) +
    tile(s.due, 'пора повторить', s.due ? 'due' : '') +
    tile(opts.noAttempts ? '—' : s.mistakes28, 'ошибок за 4 недели') +
    tile(opts.noAttempts ? '—' : s.activeDays, 'дней с занятиями из 28') +
    '</div>' + (opts.afterTiles || '');
  if (opts.noAttempts) html += '<p class="hint-note">Активность по дням, ошибки и время появятся после обновления облака (этап 6, см. инструкцию). Сейчас видно только итоговое состояние задач.</p>';
  else {
    html += activityChart(s.days, 'Попытки по дням');
    html += '<p class="hint-note">За 7 дней: попыток ' + w.attempts + ', решено задач ' + w.solved + (w.clean ? ' (сразу — ' + w.clean + ')' : '') + ', ошибок ' + w.mistakes + ', не решено ' + w.fails +
      (s.avgSeconds ? '. Среднее время на решённую задачу: ' + fmtSeconds(s.avgSeconds) : '') + '.</p>';
  }
  html += '<h4>По наборам</h4>' + (s.sets.length ? '<div class="cv-sets">' + s.sets.map(function (r) {
    return '<div class="cv-set" data-set="' + esc(r.id) + '"><span class="cv-set-t">' + esc(r.title) + (r.source && r.source !== r.title ? ' <span class="hint-note">· ' + esc(r.source) + '</span>' : '') + '</span>' +
      progressBar(r.solved, r.failed, r.total) + '<span class="cv-set-r"><span class="cv-set-n">' + r.solved + '/' + r.total + (r.due ? ' · <b class="due">' + r.due + '</b>' : '') + '</span>' +
      '<button type="button" class="icon-btn" data-renset="' + esc(r.id) + '" title="Переименовать набор" aria-label="Переименовать набор «' + esc(r.title) + '»"' + (opts.offline ? ' disabled' : '') + '>✎</button></span></div>';
  }).join('') + '</div><p class="hint-note">Зелёное — решено, красное — не решено, синее число — пора повторить.</p>' : '<p class="empty-note">Наборов нет.</p>');
  if (s.dueItems.length) {
    html += '<h4>Пора повторить</h4><ul class="cv-list">' + s.dueItems.slice(0, 12).map(function (d) {
      return '<li>' + esc(d.title) + ' <span class="hint-note">· ' + esc(d.set) + (d.failed ? ' · не решено' : '') + '</span></li>';
    }).join('') + (s.dueItems.length > 12 ? '<li class="hint-note">и ещё ' + (s.dueItems.length - 12) + '</li>' : '') + '</ul>';
  }
  if (s.hardItems.length) {
    html += '<h4>Где больше всего ошибок (4 недели)</h4><ul class="cv-list">' + s.hardItems.map(function (d) {
      return '<li>' + esc(d.title) + ' <span class="hint-note">· ' + esc(d.set) + ' · ошибок ' + d.mistakes + (d.fails ? ', не решено ' + d.fails + ' раз' : '') + '</span></li>';
    }).join('') + '</ul>';
  }
  return html;
}
