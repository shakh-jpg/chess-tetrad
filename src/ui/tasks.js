// @ts-check
// «Задания» (the student's main section) and the «Пора повторить» strip: what is due today and
// the coach's sets with their progress. Pure functions: data in, numbers / HTML out (escaped).
import { esc } from './util.js';
import { countLabel } from './plural.js';
import { isRemoteBook } from '../sync/model.js';

/**
 * Puzzles to repeat now, oldest first: not solved (solution shown / skipped) and solved ones whose
 * review date has come. The same rule as the «Прогресс» dialog.
 * @param {any[]} books @param {number} now
 * @returns {Array<{b: string, i: string, d: number}>}
 */
export function dueQueue(books, now) {
  var due = [];
  (books || []).forEach(function (b) {
    (b.items || []).forEach(function (it) {
      if (!it || it.type !== 'puzzle' || !it.stat) return;
      var st = it.stat;
      if (st.res === 'fail' || (st.n > 0 && st.due <= now)) due.push({ b: b.id, i: it.id, d: st.due || 0 });
    });
  });
  return due.sort(function (a, b) { return a.d - b.d; });
}

/**
 * Progress of one book (a coach's set): puzzles only.
 * @param {any} book @param {number} now
 */
export function setSummary(book, now) {
  var r = { total: 0, solved: 0, failed: 0, due: 0, untouched: 0 };
  ((book && book.items) || []).forEach(function (it) {
    if (!it || it.type !== 'puzzle') return;
    r.total++;
    var st = it.stat;
    if (!st || !st.n) { if (it.solved) r.solved++; else r.untouched++; return; }
    if (st.res === 'fail') { r.failed++; r.due++; return; }
    r.solved++;
    if (st.due <= now) r.due++;
  });
  return r;
}

/** @param {ReturnType<typeof setSummary>} s */
export function setNote(s) {
  if (!s.total) return 'В наборе нет задач, только партии';
  if (s.untouched === s.total) return 'Ещё не начат';
  if (s.solved === s.total && !s.due) return 'Всё решено';
  var left = s.total - s.solved;
  return (s.due ? 'Пора повторить: ' + s.due : '') + (s.due && left ? ' · ' : '') + (left ? 'Осталось ' + countLabel(left, 'задача', 'задачи', 'задач') : '');
}

/**
 * The «Задания» section.
 * @param {{books: any[], now: number, streak: number, leadersHTML?: string}} o
 */
export function tasksHTML(o) {
  var due = dueQueue(o.books, o.now).length;
  var sets = (o.books || []).filter(isRemoteBook);
  var streak = o.streak > 0 ? 'Серия: ' + countLabel(o.streak, 'день', 'дня', 'дней') + ' подряд' : 'Решите задачу сегодня, чтобы начать серию';
  var hero = due
    ? '<button class="task-hero" id="tk-repeat"><span class="th-k">Сегодня</span><span class="th-n">Повторить ' + countLabel(due, 'задачу', 'задачи', 'задач') + '</span><span class="th-s">' + esc(streak) + '</span></button>'
    : '<div class="task-hero calm" id="tk-repeat-none"><span class="th-k">Сегодня</span><span class="th-n">Повторять нечего</span><span class="th-s">' + esc(streak) + '. Новые задачи — в наборах ниже.</span></div>';
  var list = sets.length ? sets.map(function (b) {
    var s = setSummary(b, o.now), pc = s.total ? Math.round(s.solved / s.total * 100) : 0;
    return '<button class="task-set" data-set="' + esc(b.id) + '"><span class="ts-top"><b>' + esc(b.name) + '</b><span class="ts-n">' + s.solved + ' / ' + s.total + '</span></span>' +
      (b.remote.topic ? '<span class="ts-topic">Тема: ' + esc(b.remote.topic) + '</span>' : '') +
      '<span class="pg-bar" role="img" aria-label="решено ' + pc + '%"><i style="width:' + pc + '%"></i></span><span class="ts-note">' + esc(setNote(s)) + '</span></button>';
  }).join('') : '<p class="empty-note task-empty">Тренер ещё не дал задания. Они появятся здесь сами, когда будет интернет.</p>';
  return hero + '<h2 class="page-sub">Наборы от тренера</h2><div class="task-sets">' + list + '</div>' + (o.leadersHTML || '');
}

/**
 * «Пора повторить: N · Начать» above the library (all roles). Empty when nothing is due.
 * @param {number} n
 */
export function dueStripHTML(n) {
  if (!n) return '';
  return '<div class="due-strip"><span>Пора повторить: <b>' + n + '</b></span><button class="btn primary" data-act="repeat">Начать</button></div>';
}

/**
 * Status of a puzzle in the library instead of «1 п/х» (children do not read half-moves).
 * @param {any} it @param {number} now
 */
export function puzzleStatus(it, now) {
  var st = it && it.stat;
  if (!st || !st.n) return it && it.solved ? '<b class="ok">решена</b>' : 'новая';
  if (st.res === 'fail') return '<b class="warn">не решена · повторить</b>';
  var base = st.res === 'clean' ? 'решено сразу' : 'решено с ошибками или подсказкой';
  return '<b class="ok">' + base + '</b>' + (st.due <= now ? ' · <b class="due">повторить сегодня</b>' : '');
}
