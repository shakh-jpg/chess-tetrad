// @ts-check
// First steps for a new coach: add a student → give the code → assign a set → start a lesson.
// Shown in «Ученики» until hidden; «Показать подсказки снова» brings it back.
// The ticks come from the coach's own data (and a flag the lesson sets when it starts).
import { esc } from './util.js';

export var TIPS_KEY = 'st.coachTips';      // { hidden: true } after «Скрыть подсказки»
export var LESSON_FLAG = 'st.tips.lesson'; // set by live/live.js when the coach starts a lesson

/**
 * @param {{students?: any[], assignments?: any[]}} data
 * @param {{lessonStarted?: boolean, groups?: boolean}} [flags] groups: the students are behind the switch «Все ученики»
 * @returns {Array<{key: string, title: string, text: string, done: boolean}>}
 */
export function tipsSteps(data, flags) {
  data = data || {}; flags = flags || {};
  var students = data.students || [];
  return [
    { key: 'add', title: 'Добавить ученика', done: students.length > 0,
      text: (flags.groups ? '«Все ученики» → «+ Добавить ученика»' : 'Кнопка «+ Добавить ученика» ниже') + ' → ник без фамилии → отметьте «Согласие родителя получено».' },
    { key: 'code', title: 'Выдать код', done: students.some(function (s) { return !!s.bound_at; }),
      text: 'Передайте ученику код из 12 знаков. Он открывает приложение: «Профиль → Аккаунт → Я ученик» и вводит код. Код действует 7 дней.' },
    { key: 'assign', title: 'Назначить набор', done: (data.assignments || []).length > 0,
      text: 'Откройте в «Тетради» свою книгу с задачами → здесь, в карточке ученика, «Назначить набор» → отметьте задачи.' },
    { key: 'lesson', title: 'Начать урок', done: !!flags.lessonStarted,
      text: 'Кнопка «Начать онлайн-урок» вверху → отметьте учеников. Они увидят «Присоединиться», а вы ведёте доску.' }
  ];
}

/** @param {ReturnType<typeof tipsSteps>} steps */
export function tipsHTML(steps) {
  var left = steps.filter(function (s) { return !s.done; }).length;
  return '<section class="acc-card cv-tips" id="cv-tips" aria-label="Первые шаги"><div class="cv-tips-head"><h4>Первые шаги' + (left ? '' : ': всё готово') + '</h4>' +
    '<button class="btn" id="cv-tips-close">Скрыть подсказки</button></div>' +
    '<ol class="cv-steps">' + steps.map(function (s, i) {
      return '<li class="' + (s.done ? 'done' : '') + '"><span class="cv-step-n" aria-hidden="true">' + (s.done ? '✓' : String(i + 1)) + '</span>' +
        '<div><b>' + esc(s.title) + '</b>' + (s.done ? ' <span class="hint-note">— сделано</span>' : '') + '<br><span class="hint-note">' + esc(s.text) + '</span></div></li>';
    }).join('') + '</ol>' +
    '<p class="hint-note">После «Скрыть подсказки» они не появятся. Вернуть: кнопка «Показать подсказки снова» внизу.</p></section>';
}
