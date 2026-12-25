// @ts-check
// Coach invitations (migration 20261203000001).
//   * The administrator (the e-mail from step 1 of the SQL) sees «Профиль → Тренеры»: «Пригласить
//     тренера» makes a one-time link (7 days), the list of coaches and of invitations, «Отозвать».
//   * A new coach opens the link: <site>#coach-invite=<token>. The token is kept on this device
//     (it survives the e-mail confirmation round trip) and is spent after the coach's sign-in.
//     The token is in the hash part of the address: it is never sent to the web server.
import { errorText, COACH_PASSWORD_RULE } from '../sync/code.js';

export var INVITE_KEY = 'st.coachInvite';
var KEEP_MS = 8 * 864e5; // a little longer than the link lives on the server

/** '#coach-invite=TOKEN' -> TOKEN (or null). @param {string} hash */
export function readInviteHash(hash) {
  var m = /^#coach-invite=([A-Za-z0-9_-]{20,100})$/.exec(String(hash || ''));
  return m ? m[1] : null;
}
/** @param {string} token @param {string} base the app's address (origin + path) */
export function inviteLink(token, base) { return base + '#coach-invite=' + token; }

/**
 * The message the administrator sends to a new coach: the link and what to do with it, step by step.
 * @param {string} link @param {string} until the last day the link works, as text ('' if unknown)
 */
export function inviteMessage(link, until) {
  return 'Здравствуйте! Приглашаю вас тренером в «Шахматную тетрадь».\n\n' +
    '1. Откройте ссылку (лучше в Safari или Chrome): ' + link + '\n' +
    '2. В карточке «Я тренер» введите почту и придумайте пароль (' + COACH_PASSWORD_RULE + ') → «Зарегистрироваться».\n' +
    '3. Откройте письмо с подтверждением почты и нажмите ссылку в нём. Если письма нет — проверьте «Спам».\n' +
    '4. Вернитесь на сайт и нажмите «Войти» с той же почтой и паролем — вы станете тренером.\n' +
    '5. Дальше — подсказки «Первые шаги» в разделе «Ученики»: добавить ученика, выдать ему код, назначить набор задач.\n\n' +
    'Ссылка одноразовая' + (until ? ', действует до ' + until : '') + '. Если что-то не получилось — напишите мне.';
}

/**
 * At start-up, before the sections read the address: an invitation link is remembered and the address
 * becomes «Профиль». Returns true if there was one.
 * @param {{location: Location, history: History, localStorage: Storage}} w
 */
export function captureInvite(w) {
  var t = readInviteHash(w.location.hash);
  if (!t) return false;
  try { w.localStorage.setItem(INVITE_KEY, JSON.stringify({ t: t, at: Date.now() })); } catch (e) { /* storage blocked: the link works only in this tab */ }
  try { w.history.replaceState(null, '', w.location.pathname + w.location.search + '#/profile'); } catch (e) { w.location.hash = '#/profile'; }
  return true;
}
/** The remembered token (or null). */
export function pendingInvite() {
  try {
    var o = JSON.parse(localStorage.getItem(INVITE_KEY) || 'null');
    if (o && typeof o.t === 'string' && readInviteHash('#coach-invite=' + o.t) && Date.now() - Number(o.at) < KEEP_MS) return o.t;
  } catch (e) { /* bad record */ }
  return null;
}
export function clearInvite() { try { localStorage.removeItem(INVITE_KEY); } catch (e) { /* storage blocked */ } }

function dateText(ms) { return ms ? new Date(ms).toLocaleDateString('ru-RU', { day: 'numeric', month: 'long' }) : ''; }

/** One invitation in the administrator's list. @param {any} i @param {(s: string) => string} esc */
export function inviteRowHTML(i, esc) {
  var st = i.status === 'used' ? 'Использовано' + (i.used_by ? ': ' + esc(i.used_by) : '') + (i.used_email ? ' (' + esc(i.used_email) + ')' : '') + (i.used_ms ? ', ' + dateText(i.used_ms) : '')
    : i.status === 'revoked' ? 'Отозвано'
      : i.status === 'expired' ? 'Истекло ' + dateText(i.expires_ms)
        : 'Ждёт, действует до ' + dateText(i.expires_ms);
  return '<li class="ci-row ci-' + esc(i.status) + '" data-inv="' + esc(i.id) + '"><span><b>' + (i.note ? esc(i.note) : 'Без подписи') + '</b>' +
    '<span class="hint-note">Создано ' + dateText(i.created_ms) + ' · ' + st + '</span></span>' +
    (i.status === 'open' ? '<button class="btn" data-revoke="' + esc(i.id) + '">Отозвать</button>' : '') + '</li>';
}

/**
 * One coach in the administrator's list. «Удалить» for every other coach (needs user_id from
 * migration 20261204000001; before it there is no button). @param {any} c @param {(s: string) => string} esc
 */
export function coachRowHTML(c, esc) {
  var del = !c.me && c.user_id ? '<button class="btn danger" data-del-coach="' + esc(c.user_id) + '">Удалить</button>' : '';
  var n = typeof c.students === 'number' ? ' · учеников: ' + c.students : '';
  return '<li class="ci-row" data-coach="' + esc(c.user_id || '') + '"><span><b>' + esc(c.name || 'Тренер') + (c.me ? ' (вы)' : '') + '</b><span class="hint-note">' +
    esc(c.email || '') + (c.since_ms ? ' · с ' + dateText(c.since_ms) : '') + n + '</span></span>' + del + '</li>';
}
/** The confirmation before deleting a coach (plain text for confirm()). @param {any} c */
export function deleteCoachQuestion(c) {
  return 'Удалить тренера ' + (c.name || 'Тренер') + (c.email ? ' (' + c.email + ')' : '') + '? Удалятся его ученики (' + (Number(c.students) || 0) +
    '), наборы, темы, уроки и партии. Почта освободится — по ней можно зарегистрироваться заново. Отменить нельзя.';
}
var DELETE_ERRORS = {
  no_delete: 'Удаление тренеров в облаке ещё не включено: выполните новый SQL (файл SQL_для_вставки_2026-12-04_delete_coach.sql) и попробуйте снова.',
  self: 'Себя удалить нельзя.',
  admin: 'Администратора удалить нельзя.',
  not_found: 'Тренер не найден — возможно, он уже удалён. Список обновлён.',
  not_admin: 'Удалять тренеров может только администратор.',
  delete_failed: 'Облако не дало удалить тренера, ничего не изменилось. Сообщите разработчику код ошибки.'
};
/** @param {any} r an answer of admin_delete_coach */
export function deleteCoachError(r) {
  var code = (r && r.error) || 'delete_failed';
  return (DELETE_ERRORS[code] || errorText(code)) + (code === 'delete_failed' && r && r.code ? ' (' + r.code + ')' : '');
}

/**
 * «Профиль → Тренеры» (administrator only).
 * @param {{api: any, openModal: Function, toast: Function, esc: (s: string) => string, base: string}} ctx
 */
export function openCoachesDialog(ctx) {
  var esc = ctx.esc;
  var m = ctx.openModal('<h3>Тренеры</h3>' +
    '<p class="hint-note">Пригласите тренера одноразовой ссылкой: он откроет её, зарегистрируется по почте и после подтверждения почты станет тренером. Ссылка действует 7 дней. Своих учеников каждый тренер видит сам; вы их не видите.</p>' +
    '<div class="ci-new"><label class="fld">Для кого (необязательно, видите только вы)<input id="ci-note" type="text" maxlength="60" placeholder="например: Айгерим, шахматный клуб"></label>' +
    '<button class="btn primary" id="ci-make">Пригласить тренера</button></div><div id="ci-link"></div>' +
    '<div id="ci-lists"><p class="hint-note">Загружаю…</p></div><p id="ci-st" class="status"></p>' +
    '<div class="modal-act"><button class="btn" data-close>Закрыть</button></div>', 'wide');
  var lists = m.el.querySelector('#ci-lists'), st = m.el.querySelector('#ci-st');
  /** @type {any[]} */
  var coaches = [];
  function bad(e) { st.className = 'status bad'; st.textContent = typeof e === 'string' ? errorText(e) : 'Нет связи с облаком: ' + ((e && e.message) || e); }
  async function load() {
    try {
      var r = await ctx.api.adminCoaches();
      if (!r || !r.ok) { lists.innerHTML = ''; bad((r && r.error) || 'not_admin'); return; }
      coaches = r.coaches;
      lists.innerHTML = '<h4>Тренеры (' + r.coaches.length + ')</h4><ul class="ci-list" id="ci-coaches">' + r.coaches.map(function (c) { return coachRowHTML(c, esc); }).join('') + '</ul>' +
        '<h4>Приглашения</h4>' + (r.invites.length ? '<ul class="ci-list" id="ci-invites">' + r.invites.map(function (i) { return inviteRowHTML(i, esc); }).join('') + '</ul>' : '<p class="hint-note">Пока нет.</p>');
    } catch (e) { bad(e); }
  }
  m.el.querySelector('#ci-make').addEventListener('click', async function () {
    var b = this; b.disabled = true; st.textContent = '';
    try {
      var r = await ctx.api.adminCreateInvite(m.el.querySelector('#ci-note').value);
      if (!r || !r.ok) { bad((r && r.error) || 'not_admin'); return; }
      var link = inviteLink(r.token, ctx.base), box = m.el.querySelector('#ci-link');
      box.innerHTML = '<div class="acc-card ci-made"><p class="status good">Ссылка готова. Она показывается один раз: скопируйте или отправьте её сейчас.</p>' +
        '<input id="ci-url" type="text" readonly class="mono" value="' + esc(link) + '">' +
        '<div class="seg wrap"><button class="btn primary" id="ci-copy-msg">Скопировать с инструкцией</button><button class="btn" id="ci-copy">Только ссылку</button>' + (navigator.share ? '<button class="btn" id="ci-share">Поделиться</button>' : '') + '</div>' +
        '<p class="hint-note">Одноразовая, действует до ' + dateText(r.expires_ms) + '. «Скопировать с инструкцией» — ссылка и пошаговая инструкция для тренера, её можно сразу отправить в мессенджер.</p>' +
        '<details class="ci-msg"><summary>Что получит тренер</summary><pre id="ci-msg-text"></pre></details></div>';
      var inp = box.querySelector('#ci-url'), msg = inviteMessage(link, dateText(r.expires_ms));
      box.querySelector('#ci-msg-text').textContent = msg;
      function copy(text, done) {
        (navigator.clipboard ? navigator.clipboard.writeText(text) : Promise.reject(new Error('no clipboard')))
          .then(function () { ctx.toast(done); }, function () { inp.select(); try { document.execCommand('copy'); ctx.toast('Ссылка скопирована.'); } catch (e) { ctx.toast('Выделите ссылку и скопируйте её.'); } });
      }
      box.querySelector('#ci-copy-msg').addEventListener('click', function () { copy(msg, 'Приглашение с инструкцией скопировано — отправьте его тренеру.'); });
      box.querySelector('#ci-copy').addEventListener('click', function () { inp.select(); copy(link, 'Ссылка скопирована.'); });
      var sh = box.querySelector('#ci-share');
      if (sh) sh.addEventListener('click', function () { navigator.share({ title: 'Шахматная тетрадь', text: msg }).catch(function () {}); });
      m.el.querySelector('#ci-note').value = '';
      load();
    } catch (e) { bad(e); } finally { b.disabled = false; }
  });
  lists.addEventListener('click', async function (e) {
    var d = e.target && /** @type {HTMLElement} */ (e.target).closest('[data-del-coach]');
    if (d) { deleteCoach(/** @type {HTMLButtonElement} */ (d)); return; }
    var b = e.target && /** @type {HTMLElement} */ (e.target).closest('[data-revoke]');
    if (!b) return;
    if (!confirm('Отозвать приглашение? Ссылка перестанет работать.')) return;
    try {
      var r = await ctx.api.adminRevokeInvite(b.getAttribute('data-revoke'));
      if (!r || !r.ok) { bad((r && r.error) || 'not_found'); return; }
      ctx.toast('Приглашение отозвано.');
      load();
    } catch (err) { bad(err); }
  });
  async function deleteCoach(btn) {
    var id = btn.getAttribute('data-del-coach');
    var c = coaches.find(function (x) { return x.user_id === id; });
    if (!c || !confirm(deleteCoachQuestion(c))) return;
    btn.disabled = true; st.textContent = '';
    try {
      var r = await ctx.api.adminDeleteCoach(id);
      if (!r || !r.ok) {
        st.className = 'status bad'; st.textContent = deleteCoachError(r);
        if (r && r.error === 'not_found') load();
        return;
      }
      ctx.toast('Тренер ' + (c.name || '') + ' удалён. Почта ' + (c.email || '') + ' свободна.');
      load();
    } catch (err) { bad(err); } finally { btn.disabled = false; }
  }
  load();
  return m;
}

