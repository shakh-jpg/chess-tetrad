// Coach's statistics screen: HTML strings with small SVG / CSS charts (no chart library).
// Data comes from coach/stats.js; every value from the cloud is escaped.
import { esc } from './util.js';
import { countLabel } from './plural.js';
import { pct } from '../coach/stats.js';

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

// The summary of all students. opts.page: «Общая статистика», where the page has the title itself.
export function groupHTML(st, opts) {
  opts = opts || {};
  var g = st.group;
  if (!g.students) return '';
  return '<section class="cv-group' + (opts.page ? ' flat' : '') + '">' + (opts.page ? '' : '<h4>Группа</h4>') + '<div class="cv-tiles">' +
    tile(g.students, countLabel(g.students, 'ученик', 'ученика', 'учеников').replace(/^\d+ /, '') + ' (вошли ' + g.joined + ')') +
    tile(pct(g.solved, g.total) + '%', 'решено (' + g.solved + ' из ' + g.total + ')') +
    tile(g.due, 'пора повторить', g.due ? 'due' : '') +
    tile(g.activeWeek + ' из ' + g.students, 'занимались за 7 дней') +
    '</div>' + (opts.noAttempts ? '<p class="hint-note">Активность по дням появится после обновления облака (этап 6, см. инструкцию).</p>' : activityChart(g.days, opts.page ? 'Попытки всех учеников' : 'Попытки всей группы')) +
    (g.sets.length ? (opts.page ? '<h3 class="page-sub">По наборам</h3>' : '') + '<div class="cv-sets">' + g.sets.map(function (s) {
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

// One line of the students list in «Ученики»: the whole line opens the student's page. What needs the
// coach is above the list; here one short line. opts: { newGames: games not reviewed yet }
export function studentLinkHTML(s, opts) {
  opts = opts || {};
  var parts = [s.total ? 'решено ' + s.solved + ' из ' + s.total : 'заданий нет', s.joined ? 'был ' + fmtDate(s.lastSeen) : 'ещё не ввёл код'];
  var initial = esc((Array.from(String(s.nick || '?').trim())[0] || '?').toUpperCase());
  return '<a class="acc-row st-row" href="#/students/' + encodeURIComponent(String(s.id)) + '" data-sid="' + esc(s.id) + '">' +
    '<span class="st-ava" aria-hidden="true">' + initial + '</span>' +
    '<span class="st-who"><b>' + esc(s.nick) + '</b><span class="hint-note">' + esc(parts.join(' · ')) + '</span></span>' +
    (opts.newGames ? '<span class="sp-badge">' + esc(countLabel(opts.newGames, 'партия', 'партии', 'партий')) + '</span>' : '') +
    '<svg class="st-chev" width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><path d="M9 6l6 6-6 6"/></svg></a>';
}

function dayWord(t, now) {
  if (!t) return '';
  var d = new Date(t), n = new Date(now || Date.now());
  var a = Date.UTC(d.getFullYear(), d.getMonth(), d.getDate()), b = Date.UTC(n.getFullYear(), n.getMonth(), n.getDate());
  var days = Math.round((b - a) / 864e5);
  return days === 0 ? 'сегодня' : days === 1 ? 'вчера' : fmtDate(t);
}
function resultText(r) { return r === '1/2-1/2' ? '½-½' : r === '1-0' || r === '0-1' ? r : 'без результата'; }

// Where the game was played («Играть» adds 'engine', 'coach', 'room'; recorded games are 'otb').
export function sourceLabel(g) {
  var s = g && g.source;
  if (s === 'engine') return 'с движком' + (g.engine_level >= 1 && g.engine_level <= 8 ? ', уровень ' + Math.round(g.engine_level) : '');
  if (s === 'coach') return 'с тренером';
  if (s === 'room') return 'игровой зал';
  return '';
}

// «Тимур — Айдана, 0-1»; nick: the student
export function gameTitle(g, nick) {
  var me = String(nick || 'Ученик'), opp = String(g.opponent || '?');
  return (g.color === 'b' ? opp : me) + ' — ' + (g.color === 'b' ? me : opp) + ', ' + resultText(g.result);
}
export function gameWhen(g, now) { return dayWord(g.played_on ? Date.parse(g.played_on + 'T12:00:00') : Date.parse(g.created_at || ''), now); }
