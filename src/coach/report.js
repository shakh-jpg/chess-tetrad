// @ts-check
// Weekly report for parents: plain text the coach copies or shares himself.
// No bot, no parents' contacts stored anywhere: the coach decides where to send it.
import { countLabel } from '../ui/plural.js';
import { fmtSeconds, pct } from './stats.js';

var MONTHS = ['января', 'февраля', 'марта', 'апреля', 'мая', 'июня', 'июля', 'августа', 'сентября', 'октября', 'ноября', 'декабря'];

/** "16–22 ноября 2026" / "28 ноября – 4 декабря 2026" for the 7 days ending on `now`. */
export function weekLabel(now) {
  var end = new Date(now), start = new Date(now);
  start.setDate(start.getDate() - 6);
  var y = end.getFullYear();
  if (start.getMonth() === end.getMonth()) return start.getDate() + '–' + end.getDate() + ' ' + MONTHS[end.getMonth()] + ' ' + y;
  return start.getDate() + ' ' + MONTHS[start.getMonth()] + (start.getFullYear() !== y ? ' ' + start.getFullYear() : '') + ' – ' + end.getDate() + ' ' + MONTHS[end.getMonth()] + ' ' + y;
}

var zadach = function (n) { return countLabel(n, 'задача', 'задачи', 'задач'); };

/**
 * @param {any} s  studentStats() of one student
 * @param {{now?: number, comment?: string, coachName?: string, noAttempts?: boolean}} [opts]
 * @returns {string}
 */
export function parentReport(s, opts) {
  opts = opts || {};
  var now = opts.now || Date.now();
  var L = [];
  L.push('Шахматы: отчёт за неделю — ' + s.nick);
  L.push(weekLabel(now));
  L.push('');
  var w = s.week;
  if (opts.noAttempts) {
    L.push('Решено задач из наборов тренера: ' + s.solved + ' из ' + s.total + '.');
  } else if (!w.attempts) {
    L.push('На этой неделе занятий с задачами не было.');
  } else {
    L.push('Дней с занятиями: ' + w.activeDays + ' из 7. Попыток: ' + w.attempts + '.');
    L.push('Решено ' + zadach(w.solved) + (w.clean ? ', из них сразу, без ошибок и подсказок, — ' + w.clean : '') + '.');
    if (w.mistakes || w.fails) L.push('Неверных ходов: ' + w.mistakes + (w.fails ? '. Не решено с первого раза до конца: ' + w.fails : '') + '.');
    if (s.avgSeconds) L.push('Среднее время на решённую задачу: ' + fmtSeconds(s.avgSeconds) + '.');
  }

  var good = [];
  if (!opts.noAttempts && w.clean) good.push(zadach(w.clean) + ' решено сразу, без ошибок.');
  s.sets.forEach(function (r) {
    if (r.total && r.solved === r.total) good.push('Набор «' + r.title + '» решён полностью (' + r.total + ').');
    else if (r.total && pct(r.solved, r.total) >= 50) good.push('Набор «' + r.title + '»: решено ' + r.solved + ' из ' + r.total + '.');
  });
  if (!opts.noAttempts && w.activeDays >= 4) good.push('Регулярные занятия: ' + w.activeDays + ' дней из 7.');
  if (good.length) { L.push(''); L.push('Успехи:'); good.slice(0, 4).forEach(function (x) { L.push('• ' + x); }); }

  var work = [];
  if (s.due) work.push('Повторить ' + zadach(s.due) + ' (срок подошёл или не решены).');
  (s.hardItems || []).slice(0, 2).forEach(function (h) { work.push('Больше всего ошибок: ' + h.title + (h.set ? ' (набор «' + h.set + '»)' : '') + '.'); });
  var open = s.sets.filter(function (r) { return r.untouched > 0; });
  if (open.length) work.push('Ещё не начаты: ' + zadach(open.reduce(function (n, r) { return n + r.untouched; }, 0)) + ' в ' + (open.length === 1 ? 'наборе «' + open[0].title + '»' : countLabel(open.length, 'наборе', 'наборах', 'наборах')) + '.');
  if (!opts.noAttempts && w.attempts && w.activeDays < 3) work.push('Заниматься понемногу, но чаще: лучше 10–15 минут каждый день.');
  if (work.length) { L.push(''); L.push('Над чем работать:'); work.slice(0, 4).forEach(function (x) { L.push('• ' + x); }); }

  var c = String(opts.comment || '').trim();
  if (c) { L.push(''); L.push('Комментарий тренера:'); L.push(c); }
  L.push('');
  L.push('— ' + (opts.coachName ? 'Тренер ' + opts.coachName : 'Тренер') + ', «Шахматная тетрадь»');
  return L.join('\n');
}

/** Links for sharing a text when the Web Share API is not available. */
export function shareLinks(text, appUrl) {
  var t = encodeURIComponent(text);
  return {
    telegram: 'https://t.me/share/url?url=' + encodeURIComponent(appUrl || '') + '&text=' + t,
    whatsapp: 'https://wa.me/?text=' + t
  };
}
