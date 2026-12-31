// Cloud account. Three places in the app:
//   * «Профиль → Аккаунт» (dialog): a student joins with a code or signs in with login + password;
//     a coach signs in / signs out. Hidden when the cloud is not configured.
//   * «Ученики» (section, coach only): online lesson button, group summary, students list, one
//     student's card (statistics, the student's games, assign a set, parents' report, code, delete).
//   * «Профиль → Данные» (dialog): the coach's cloud copy (download / open).
// The role (coach / student / none) drives the sections (ui/shell.js).
import { itemBook } from './item-book.js';
import { CONFIG } from '../sync/config.js';
import { CAPTCHA, getCaptchaToken, captchaErrorText } from '../sync/captcha.js';
import { loadClient } from '../sync/client.js';
import { createApi } from '../sync/api.js';
import { createQueue, localStorageBackend } from '../sync/queue.js';
import { createSync } from '../sync/sync.js';
import { normalizeCode, errorText, checkLogin, coachPasswordOk, COACH_PASSWORD_RULE } from '../sync/code.js';
import { setFromBook, isRemoteBook, gameRowToItem } from '../sync/model.js';
import { coachStats, studentStats } from '../coach/stats.js';
import { groupHTML, studentRowHTML, studentLinkHTML } from './coach-view.js';
import { renderParentReport } from './coach-report.js';
import { tipsSteps, tipsHTML, tipsShown, TIPS_KEY, LESSON_FLAG } from './coach-tips.js';
import { makeCloudBackup, parseCloudBackup, backupToData, backupSetsToBooks } from '../coach/backup.js';
import { countLabel } from './plural.js';
import { itemDoubtCount, doubtBadgeHTML, doubtSummary, doubtWarningText } from './assign-doubt.js';
import { ensureBook } from './record.js';
import { BOOK_NAME_MAX, cleanTitle } from '../books/book-name.js';
import { groupLeadersHTML } from './leaders.js';
import { PARTS, COMMON, navRow, pageHead, tabsHTML, firstVisitHTML, attentionHTML, studentHTML, setsHTML, gamesHTML, statsHTML, accessHTML } from './students-pages.js';
import { setCloudCopy } from './data-dialog.js';
import { nav } from './shell.js';
import { playHooks } from '../play/play.js';
import { liveHooks } from '../live/live.js';

import { createGroupsUI, groupsOn, groupsEmptyHTML, groupError } from './groups.js';
import { SOLO, SOLO_NAME, hasGroups, pageStudents, pageGroup, studentTag, groupCardsHTML, groupPageHTML, groupSets, groupSetsHTML, studentGroupsHTML, studyModeHTML, bindStudyMode } from './groups-view.js';
import { STUDENT_GAMES_BOOK, studentDataBooks } from '../coach/local-data.js';
import { attachPreview } from './preview.js';
import { pendingInvite, clearInvite, openCoachesDialog, readInviteHash } from './coach-invites.js';
import { readAuthLanding, cleanAuthUrl, normEmail, signUpExisting } from '../sync/auth-landing.js';
export { STUDENT_GAMES_BOOK };
var RULES_URL = './rules.html'; // template page (public/rules.html), the coach edits the text
// coach sign-in messages (also checked by the tests)
export var MSG_FORGOT_HINT = 'Если вы регистрировались по «Ссылке на почту» или не помните пароль — нажмите «Забыли пароль?».';
export var MSG_NOT_REGISTERED = 'Если вы ещё не регистрировались — нажмите «Зарегистрироваться».';
export function msgNotCoach(email) { return 'Вы вошли как ' + (email || 'тренер') + ', но вы ещё не тренер. Откройте ссылку-приглашение от администратора в этом браузере.'; }
export var MSG_EXISTS = 'Эта почта уже зарегистрирована. Войдите со своим паролем или нажмите «Забыли пароль?».';

// «Ученики» without a coach account: what it is and how to get it.
function studentsExplainHTML(cloud) {
  return '<div class="explain"><h2 class="page-sub">Ученики</h2>' +
    (cloud
      ? '<p>Здесь тренер видит своих учеников: что решено, где ошибки, что пора повторить, и партии, которые они записали. Отсюда же начинается онлайн-урок.</p>' +
        '<p>Чтобы открыть раздел, войдите как тренер: <a href="#/profile">Профиль</a> → «Аккаунт» → «Я тренер».</p>'
      : '<p>Раздел для тренера с облаком: список учеников, их прогресс и партии, онлайн-урок.</p>' +
        '<p>Сейчас облако не подключено, и всё работает только на этом устройстве: книги, партии, задачи, повторение. Подключить облако можно бесплатно — по инструкции для тренера (файл docs/supabase-setup.md в репозитории приложения).</p>') +
    '<p class="hint-note">Книги и PDF в облако не попадают никогда: ученикам уходят только позиции и ходы из наборов.</p></div>';
}

// ctx: { S, Store, toast, openModal, renderAll, esc, lsGet, lsSet, saveFile, openItem }
export function initAccount(ctx) {
  var btn = document.getElementById('btn-account');
  var noop = { onProgress: function () {}, onGame: function () {} };
  // End-to-end tests inject a fake cloud API (window.__tetradCloudTest = { api }); it changes only
  // this page and is the only way to see the coach's screens without a real Supabase project.
  var testCloud = (typeof window !== 'undefined' && window.__tetradCloudTest && typeof window.__tetradCloudTest === 'object' && window.__tetradCloudTest.api) ? window.__tetradCloudTest : null;
  var cloudOn = !!(CONFIG.enabled || testCloud);
  var nc = document.getElementById('pf-nocloud');
  if (nc) nc.hidden = cloudOn;
  if (!cloudOn || !btn) {
    nav.onShow('students', function () { var h = document.getElementById('students-body'); if (h) h.innerHTML = studentsExplainHTML(false); });
    return noop;
  }
  btn.hidden = false;
  var esc = ctx.esc, api = null, sync = null, readyP = null, lastAuto = 0, client = null, roleListeners = [];
  function roleChanged() {
    var role = sync ? sync.state.role : 'none';
    nav.setRole(role, sync ? sync.state.profile : null);
    var sub = document.getElementById('pf-account-sub');
    if (sub) sub.textContent = role === 'coach' ? 'Вы тренер' + (sync.state.profile && sync.state.profile.display_name ? ': ' + sync.state.profile.display_name : '') + ' · облако' : role === 'student' ? 'Вы ученик' + (sync.state.profile && sync.state.profile.nick ? ': ' + sync.state.profile.nick : '') + ' · логин и пароль' : 'Вход тренера или ученика, облако';
    roleListeners.forEach(function (f) { try { f(role); } catch (e) { /* a listener must not break sync */ } });
    showAdmin(role);
  }
  // «Профиль → Тренеры»: only for the administrator (migration 20261203; hidden before it)
  var adminRow = document.getElementById('btn-coaches'), adminAsked = '';
  function showAdmin(role) {
    if (!adminRow) return;
    if (role !== 'coach' || !api || !api.isAdmin) { adminRow.hidden = true; adminAsked = ''; return; }
    var who = (sync && sync.state.profile && sync.state.profile.display_name) || 'coach';
    if (adminAsked === who) return;
    adminAsked = who;
    api.isAdmin().then(function (yes) { adminRow.hidden = !(yes && nav.role() === 'coach'); }, function () { adminAsked = ''; });
  }
  if (adminRow) adminRow.addEventListener('click', function () { openCoachesDialog({ api: api, openModal: ctx.openModal, toast: ctx.toast, esc: esc, base: location.origin + location.pathname }); });

  // A coach invitation (link #coach-invite=…, kept by coach-invites.js): spent after the e-mail sign-in.
  // Returns null (no invitation), {ok: true} or {ok: false, error}.
  // The token is on this device (the link was opened here) or in the account's metadata (kept at
  // sign-up, so the confirmation e-mail may open in any browser, e.g. Gmail's own on an iPhone).
  async function useInvite() {
    var local = pendingInvite();
    var meta = api.accountInvite ? await api.accountInvite() : null;
    if (meta && !readInviteHash('#coach-invite=' + meta)) meta = null;
    var tok = local || meta;
    if (!tok) return null;
    var r = await api.acceptCoachInvite(tok, null);
    if (r && (r.ok || /^invite_|student_cannot_coach/.test(r.error || ''))) {
      if (local) clearInvite();
      if (meta && api.dropAccountInvite) await api.dropAccountInvite();
    }
    return r;
  }
  // after a sign-in that happened outside the dialog (the e-mail confirmation link): a signed-in
  // e-mail user who is not a coach yet uses the invitation
  async function inviteAfterSignIn() {
    if (!sync || sync.state.role !== 'none') return;
    var s = await api.session();
    if (!s || !s.user || s.user.is_anonymous) return;
    if (!pendingInvite() && !(api.accountInvite && await api.accountInvite())) return;
    var r = await useInvite();
    if (r && r.ok) { ctx.lsSet('st.cloud', true); await sync.refreshRole(); ctx.toast('Готово: вы тренер. Добавьте учеников в разделе «Ученики».'); }
    else if (r && r.error !== 'email_not_confirmed') ctx.toast(errorText(r.error), 'bad');
  }

  // Signed in by the confirmation / magic link: finish the coach step right away. With an invitation
  // (this device or the account) it is accepted (inviteAfterSignIn); without one the old way (the
  // allowlist) is tried; if that is not allowed either, one clear line says what to do.
  async function afterLinkSignIn() {
    var hadInvite = !!(pendingInvite() || (api.accountInvite && await api.accountInvite()));
    ctx.lsSet('st.cloud', true);
    await autoSync(true);
    if (hadInvite || !sync || sync.state.role !== 'none') return;
    var r = null;
    try { r = await api.becomeCoach(null); } catch (e) { /* offline: the dialog below explains nothing better */ }
    if (r && r.ok) { await sync.refreshRole(); ctx.toast('Готово: вы тренер. Добавьте учеников в разделе «Ученики».'); return; }
    if (r && r.error === 'student_cannot_coach') { ctx.toast(errorText(r.error), 'bad'); return; }
    open({ cls: 'warn', text: msgNotCoach(await sessionEmail()) });
  }

  // What the e-mail link brought: sign in / new password / a clear line why nothing happened.
  async function handleLanding(l, clean) {
    var dropUrl = function () { try { history.replaceState(history.state, '', location.pathname + clean.search + clean.hash); } catch (e) { /* sandbox */ } };
    if (l.kind === 'error') {
      dropUrl();
      open({ cls: 'bad', text: l.reset ? 'Ссылка для нового пароля устарела или уже использована. Нажмите «Забыли пароль?» ещё раз.'
        : 'Ссылка из письма устарела или уже использована. Если почта уже подтверждена — просто войдите. ' + MSG_FORGOT_HINT });
      return;
    }
    if (l.kind === 'token') {
      dropUrl(); // the token must not stay in the address
      try { await api.verifyEmailLink(l.tokenHash, l.type); }
      catch (e) {
        open({ cls: 'bad', text: l.reset ? 'Ссылка для нового пароля устарела или уже использована. Нажмите «Забыли пароль?» ещё раз.' : 'Ссылка из письма устарела или уже использована. Попробуйте войти.' });
        return;
      }
      if (l.reset) { openNewPassword(); return; }
      await afterLinkSignIn();
      return;
    }
    // ?code=: supabase-js used it already if this browser asked for the e-mail
    var s = await api.session();
    var signed = !!(s && s.user && !s.user.is_anonymous);
    dropUrl();
    if (signed && l.reset) { openNewPassword(); return; }
    if (signed) { await afterLinkSignIn(); return; }
    if (ctx.lsGet('st.cloud', false)) autoSync(true);
    open({ cls: 'warn', text: l.reset
      ? 'Ссылка для нового пароля открылась не в том браузере, где вы нажали «Забыли пароль?». Откройте её в том же браузере (на iPhone: нажмите на ссылку и удерживайте → «Открыть в Safari») или нажмите «Забыли пароль?» здесь ещё раз.'
      : 'Почта подтверждена. Войдите с почтой и паролем. ' + MSG_FORGOT_HINT });
  }

  function putBook(book) {
    var i = ctx.S.books.findIndex(function (b) { return b.id === book.id; });
    if (i >= 0) {
      var wasCurrent = ctx.S.book === ctx.S.books[i];
      ctx.S.books[i] = book;
      if (wasCurrent) ctx.S.book = book;
    } else ctx.S.books.push(book);
    ctx.Store.put(JSON.parse(JSON.stringify(book)));
  }

  function ensure() {
    if (!readyP) {
      readyP = (testCloud ? Promise.resolve(null) : loadClient()).then(function (c) {
        client = c;
        api = testCloud ? testCloud.api : createApi(client, {
          redirectTo: location.origin + location.pathname,
          // CAPTCHA (off by default): a token for every sign-in when VITE_CAPTCHA_* are set
          captcha: CAPTCHA.enabled ? function () { return getCaptchaToken(CAPTCHA, { openModal: ctx.openModal }); } : null
        });
        sync = createSync({
          api: api, queue: createQueue(localStorageBackend('st.syncq')),
          attempts: createQueue(Object.assign({ keyOf: function (r) { return r.id; }, max: 2000 }, localStorageBackend('st.attq'))),
          // the student's recorded games for the coach: one pending row per game (the latest state)
          games: createQueue(Object.assign({ keyOf: function (r) { return r.id; }, batchSize: 50 }, localStorageBackend('st.gameq'))),
          getBooks: function () { return ctx.S.books; }, putBook: putBook, onChange: ctx.renderAll
        });
        // the online lesson (live/live.js) and the sections follow the role: coach / student / signed out
        // the reset link opened in the browser that asked for it: supabase-js signs in and says so
        // (deferred: auth calls inside the auth callback would wait for its lock)
        if (api.onAuthChange) api.onAuthChange(function (ev) { if (ev === 'PASSWORD_RECOVERY') setTimeout(openNewPassword, 0); });
        var refresh = sync.refreshRole, syncNow = sync.syncNow;
        sync.refreshRole = async function () { var r = await refresh(); roleChanged(); return r; };
        sync.syncNow = async function () { var r = await syncNow(); roleChanged(); loadLeaders(); return r; };
        return sync;
      }).catch(function (e) { readyP = null; throw e; });
    }
    return readyP;
  }

  // The student's leaders: after a sync and when «Задания» are opened (what was just solved is sent first).
  // Without the SQL whoami() has no «leaders» and nothing is asked.
  var leadersRun = 0;
  async function loadLeaders() {
    var p = sync && sync.state.role === 'student' ? sync.state.profile : null, run = ++leadersRun;
    if (!p || !p.leaders || !api.myLeaders) { ctx.setLeaders([]); return; }
    try {
      await sync.flush();
      var list = await api.myLeaders();
      if (run === leadersRun && sync.state.role === 'student') ctx.setLeaders(list);
    } catch (e) { /* offline: the last ones stay */ }
  }

  async function autoSync(force) {
    if (!ctx.lsGet('st.cloud', false) || !navigator.onLine) return;
    if (!force && Date.now() - lastAuto < 60000) return;
    lastAuto = Date.now();
    try { await ensure(); await sync.syncNow(); await inviteAfterSignIn(); } catch (e) { /* offline or not configured: stay local */ }
  }

  async function sessionEmail() { try { var s = await api.session(); return (s && s.user && s.user.email) || ''; } catch (e) { return ''; } }
  // After a coach's e-mail sign-in (password, new password): an invitation first; without it (or if
  // it did not work) the old way, the allowlist. est: the status line of the dialog.
  async function finishCoach(m, body, est) {
    // Already a coach (e.g. made one by an invitation earlier: such an e-mail is not in the allowlist,
    // so become_coach would answer not_allowed): nothing to accept.
    if (await sync.refreshRole() === 'coach') { ctx.lsSet('st.cloud', true); renderCoachAccount(m, body); return; }
    var inv = await useInvite();
    var r = inv && inv.ok ? inv : await api.becomeCoach(null);
    if (!r || !r.ok) {
      var invErr = inv && !inv.ok && inv.error !== 'no_invites' ? inv.error : null;
      status(est, 'bad', !invErr && r && r.error === 'not_allowed' ? msgNotCoach(await sessionEmail()) : errorText(invErr || (r && r.error)));
      return;
    }
    ctx.lsSet('st.cloud', true);
    await sync.refreshRole();
    renderCoachAccount(m, body);
  }

  // «Новый пароль»: the reset link signed the user in (same browser: supabase-js sends
  // PASSWORD_RECOVERY; any browser: the token-hash link, verifyOtp). Opened once.
  var pwOpen = false;
  function openNewPassword() {
    if (pwOpen) return;
    pwOpen = true;
    var m = ctx.openModal('<h3>Новый пароль</h3><div id="acc-body"><p class="hint-note">Придумайте новый пароль для входа тренера (' + COACH_PASSWORD_RULE + ') и введите его два раза.</p>' +
      '<label class="fld">Новый пароль<input id="np-1" type="password" autocomplete="new-password" autocapitalize="none" autocorrect="off" spellcheck="false"></label>' +
      '<label class="fld">Ещё раз<input id="np-2" type="password" autocomplete="new-password" autocapitalize="none" autocorrect="off" spellcheck="false"></label>' +
      '<button class="btn primary" id="np-save">Сохранить пароль</button><p id="np-st" class="status"></p></div>' +
      '<div class="modal-act"><button class="btn" data-close>Закрыть</button></div>', 'wide');
    var prevClose = m.onclose;
    m.onclose = function () { pwOpen = false; if (prevClose) prevClose(); };
    var body = m.el.querySelector('#acc-body'), st = body.querySelector('#np-st');
    body.querySelector('#np-save').addEventListener('click', async function () {
      var a = body.querySelector('#np-1').value, b = body.querySelector('#np-2').value;
      if (!coachPasswordOk(a)) { status(st, 'bad', 'Пароль — ' + COACH_PASSWORD_RULE + '.'); return; }
      if (a !== b) { status(st, 'bad', 'Пароли не совпадают. Введите один и тот же пароль два раза.'); return; }
      status(st, '', 'Сохраняю…');
      try { await api.setPassword(a); }
      catch (e) {
        var t = String((e && e.message) || '') + ' ' + String((e && e.code) || '');
        // the same password as before: nothing to change, the user is signed in anyway
        if (!/same_password|should be different/i.test(t)) {
          status(st, 'bad', /session missing|not authenticated|jwt|expired/i.test(t) ? 'Ссылка устарела. Нажмите «Забыли пароль?» ещё раз.'
            : /weak|pwned|characters/i.test(t) ? 'Пароль слишком простой. Придумайте другой.' : errMsg(e));
          return;
        }
      }
      ctx.toast('Пароль сохранён. Теперь входите с ним.');
      try { await finishCoach(m, body, st); } catch (e) { status(st, 'bad', errMsg(e)); }
    });
  }

  // ---------------------------------------------------------------- «Аккаунт» dialog
  // note: an optional first line for the coach's card ({cls, text}), e.g. after an e-mail link
  function open(note) {
    if (!note || typeof note.text !== 'string') note = null;
    var m = ctx.openModal('<h3>Аккаунт</h3><div id="acc-body"><p class="hint-note">Подключаюсь к облаку…</p></div>' +
      '<div class="modal-act"><button class="btn" data-close>Закрыть</button></div>', 'wide');
    var body = m.el.querySelector('#acc-body');
    ensure().then(function () { return sync.refreshRole(); }).then(function (role) {
      if (role === 'coach') renderCoachAccount(m, body);
      else if (role === 'student') renderStudent(m, body);
      else renderSignedOut(m, body, note);
    }).catch(function (e) {
      body.innerHTML = '<p class="status bad">Нет связи с облаком: ' + esc(e.message || e) + '. Приложение продолжает работать без него.</p>';
    });
  }

  function status(el, cls, text) { el.className = 'status ' + cls; el.textContent = text; }
  // Network failures (offline, cloud unreachable) in plain words.
  function errMsg(e) { var t = String((e && e.message) || e || ''); if (captchaErrorText(e)) return captchaErrorText(e); return /Failed to fetch|NetworkError|Load failed|network/i.test(t) ? 'Нет связи с облаком. Проверьте интернет.' : 'Ошибка: ' + t; }

  function renderSignedOut(m, body, note) {
    var forStudent = '<section class="acc-card"><h4>Я ученик</h4>' +
      '<div class="seg acc-tabs" role="tablist"><button class="btn on" id="acc-tab-code" role="tab" aria-selected="true">По коду</button><button class="btn" id="acc-tab-pass" role="tab" aria-selected="false">По логину и паролю</button></div>' +
      '<div id="acc-by-code"><p class="hint-note">Введите код, который дал тренер. Почта не нужна.</p>' +
      '<label class="fld">Код<input id="acc-code" type="text" class="mono" autocomplete="off" autocapitalize="characters" spellcheck="false" placeholder="ABCD-EFGH-JKMN" maxlength="20"></label>' +
      '<button class="btn primary" id="acc-join">Войти по коду</button><p id="acc-join-st" class="status"></p></div>' +
      '<div id="acc-by-pass" hidden><p class="hint-note">Если вы уже придумали логин и пароль.</p>' +
      '<label class="fld">Логин<input id="acc-login" type="text" autocomplete="username" autocapitalize="none" spellcheck="false" maxlength="30"></label>' +
      '<label class="fld">Пароль<input id="acc-lpass" type="password" autocomplete="current-password" maxlength="72"></label>' +
      '<button class="btn primary" id="acc-login-go">Войти</button><p id="acc-login-st" class="status"></p>' +
      '<p class="hint-note">Забыли пароль? Попросите у тренера новый код, войдите по нему и придумайте новый пароль.</p></div></section>';
    // came by a coach's invitation: the coach's card is first (on a phone it was below the fold)
    body.innerHTML =
      '<div class="acc-grid">' + (pendingInvite() ? '' : forStudent) +
      '<section class="acc-card"><h4>Я тренер</h4>' +
      (pendingInvite() ? '<div class="status good" id="acc-invited"><b>Вас пригласили тренером.</b><ol class="acc-steps">' +
        '<li>Введите почту и придумайте пароль (' + COACH_PASSWORD_RULE + ') → «Зарегистрироваться».</li>' +
        '<li>Откройте письмо с подтверждением почты и нажмите ссылку в нём. Нет письма — проверьте «Спам».</li>' +
        '<li>Вернитесь сюда и нажмите «Войти» с той же почтой и паролем — вы станете тренером.</li></ol>' +
        '<span>Уже регистрировались? Просто нажмите «Войти».</span></div>' : '') +
      // One password field for «Войти» and «Зарегистрироваться» (the same value, never trimmed).
      // autocomplete="current-password": the iPhone offers the saved password and does not slip in
      // a generated one on sign-up that might not be saved.
      '<label class="fld">Почта<input id="acc-email" type="email" inputmode="email" autocomplete="username" autocapitalize="none" autocorrect="off" spellcheck="false"></label>' +
      '<label class="fld">Пароль<input id="acc-pass" type="password" autocomplete="current-password" autocapitalize="none" autocorrect="off" spellcheck="false"></label>' +
      // invited: most likely a new account, so «Зарегистрироваться» comes first
      (pendingInvite()
        ? '<div class="seg wrap"><button class="btn primary" id="acc-up">Зарегистрироваться</button><button class="btn" id="acc-in">Войти</button><button class="btn" id="acc-link">Ссылка на почту</button></div>'
        : '<div class="seg wrap"><button class="btn primary" id="acc-in">Войти</button><button class="btn" id="acc-up">Зарегистрироваться</button><button class="btn" id="acc-link">Ссылка на почту</button></div>') +
      '<button class="btn link" id="acc-forgot" type="button">Забыли пароль?</button>' +
      '<p id="acc-coach-st" class="status"></p></section>' + (pendingInvite() ? forStudent : '') + '</div>' +
      '<p class="hint-note">В облаке хранятся только ник ученика, назначенные наборы (позиции и ходы), прогресс и партии, которые ученик записал сам. Книги и PDF остаются на устройстве тренера. Подробнее — <a href="' + RULES_URL + '" target="_blank" rel="noopener">«Правила и данные»</a>.</p>';
    var codeIn = body.querySelector('#acc-code'), jst = body.querySelector('#acc-join-st');
    function tab(pass) {
      body.querySelector('#acc-by-code').hidden = pass; body.querySelector('#acc-by-pass').hidden = !pass;
      [['#acc-tab-code', !pass], ['#acc-tab-pass', pass]].forEach(function (x) { var b = body.querySelector(x[0]); b.classList.toggle('on', x[1]); b.setAttribute('aria-selected', String(x[1])); });
    }
    body.querySelector('#acc-tab-code').addEventListener('click', function () { tab(false); });
    body.querySelector('#acc-tab-pass').addEventListener('click', function () { tab(true); });
    body.querySelector('#acc-login-go').addEventListener('click', async function () {
      var lst = body.querySelector('#acc-login-st'), login = body.querySelector('#acc-login').value, pass = body.querySelector('#acc-lpass').value;
      if (!login.trim() || !pass) { status(lst, 'bad', 'Введите логин и пароль.'); return; }
      status(lst, '', 'Вхожу…');
      try {
        var r = await api.studentLogin(login, pass);
        if (!r || !r.ok) { status(lst, 'bad', errorText(r && r.error, r && r.message)); return; }
        ctx.lsSet('st.cloud', true);
        await sync.syncNow();
        ctx.toast('Здравствуйте, ' + r.nick + '! Ваши наборы и прогресс загружены.');
        renderStudent(m, body);
      } catch (e) { status(lst, 'bad', errMsg(e)); }
    });
    codeIn.addEventListener('input', function () { var c = normalizeCode(codeIn.value); if (c.valid) status(jst, 'good', 'Код похож на верный: ' + c.code); else status(jst, '', ''); });
    body.querySelector('#acc-join').addEventListener('click', async function () {
      status(jst, '', 'Проверяю код…');
      try {
        var r = await api.studentJoin(codeIn.value);
        if (!r || !r.ok) { status(jst, 'bad', errorText(r && r.error, r && r.message)); return; }
        ctx.lsSet('st.cloud', true);
        await sync.syncNow();
        ctx.toast('Готово: ' + r.nick + ', задания тренера загружены.');
        renderSetLogin(m, body, true);
      } catch (e) { status(jst, 'bad', errMsg(e)); }
    });
    var est = body.querySelector('#acc-coach-st');
    if (note) status(est, note.cls || '', note.text);
    function creds() { return { email: normEmail(body.querySelector('#acc-email').value), pass: body.querySelector('#acc-pass').value }; }
    body.querySelector('#acc-in').addEventListener('click', async function () {
      var c = creds();
      if (!c.email || !c.pass) { status(est, 'bad', 'Введите почту и пароль.'); return; }
      status(est, '', 'Вхожу…');
      try { await api.coachSignIn(c.email, c.pass); await finishCoach(m, body, est); }
      catch (e) { status(est, 'bad', /Invalid login/i.test(e.message) ? 'Неверная почта или пароль. ' + MSG_NOT_REGISTERED + ' ' + MSG_FORGOT_HINT : /not confirmed/i.test(e.message) ? 'Подтвердите почту по ссылке из письма.' : errMsg(e)); }
    });
    body.querySelector('#acc-up').addEventListener('click', async function () {
      var c = creds();
      if (!c.email) { status(est, 'bad', 'Введите почту.'); return; }
      if (!coachPasswordOk(c.pass)) { status(est, 'bad', 'Пароль — ' + COACH_PASSWORD_RULE + '.'); return; }
      try {
        var d = await api.coachSignUp(c.email, c.pass, pendingInvite());
        // an e-mail that is already registered: Supabase sends nothing and keeps the old password
        if (signUpExisting(d)) status(est, 'warn', MSG_EXISTS);
        else if (d && d.session) await finishCoach(m, body, est);
        else status(est, 'good', 'Письмо отправлено. Подтвердите почту по ссылке из письма и войдите' + (pendingInvite() ? ' — приглашение сработает в любом браузере.' : '.'));
      } catch (e) { status(est, 'bad', /already registered|already exists/i.test(String(e.message)) ? MSG_EXISTS : errMsg(e)); }
    });
    body.querySelector('#acc-link').addEventListener('click', async function () {
      var c = creds();
      if (!c.email) { status(est, 'bad', 'Введите почту.'); return; }
      try { await api.sendMagicLink(c.email, pendingInvite()); status(est, 'good', 'Ссылка для входа отправлена на ' + c.email + '. Откройте её в этом же браузере. Пароля у такого входа нет: чтобы входить с паролем, нажмите «Забыли пароль?».'); }
      catch (e) { status(est, 'bad', errMsg(e)); }
    });
    body.querySelector('#acc-forgot').addEventListener('click', async function () {
      var c = creds();
      if (!c.email) { status(est, 'bad', 'Введите почту, на которую регистрировались, и нажмите «Забыли пароль?» ещё раз.'); body.querySelector('#acc-email').focus(); return; }
      if (!api.resetPassword) { status(est, 'bad', 'Сброс пароля недоступен.'); return; }
      status(est, '', 'Отправляю письмо…');
      try {
        await api.resetPassword(c.email);
        status(est, 'good', 'Письмо для нового пароля отправлено на ' + c.email + ' (если эта почта зарегистрирована). Откройте ссылку из письма и придумайте новый пароль.');
      } catch (e) { status(est, 'bad', /only request this after|rate limit|too many/i.test(String(e.message)) ? 'Письмо уже отправлено недавно. Подождите минуту и попробуйте снова.' : errMsg(e)); }
    });
  }

  function renderStudent(m, body) {
    var p = sync.state.profile || {};
    var remote = ctx.S.books.filter(isRemoteBook);
    body.innerHTML = '<p class="status good">Вы ученик: <b>' + esc(p.nick || '') + '</b>' + (p.coach_name ? ' · тренер: ' + esc(p.coach_name) : '') + '.</p>' +
      '<p class="hint-note">Наборов от тренера: ' + remote.length + '. Последняя синхронизация: ' + (sync.state.lastSync ? new Date(sync.state.lastSync).toLocaleTimeString('ru-RU') : '—') + '.</p>' +
      (sync.state.gamesLimit ? '<p class="status warn">В облаке уже много ваших партий: новые тренеру не отправляются. Удалите старые партии из «Мои партии» или скажите тренеру.</p>' : '') +
      '<div class="seg wrap"><a class="btn primary" href="#/tasks" data-close>Открыть «Задания»</a><button class="btn" id="acc-sync">Синхронизировать сейчас</button></div><p id="acc-sync-st" class="status"></p>' +
      '<p class="hint-note" id="acc-my-login">Логин: …</p><button class="btn" id="acc-set-pass">Сменить пароль</button>' +
      '<p class="hint-note">Решайте задачи и без интернета — прогресс отправится тренеру, когда связь появится. Партии, которые вы записываете в «Тетрадь → + Новая партия», тоже видит тренер. Другой телефон или компьютер? Войдите там по логину и паролю: прогресс будет тот же.</p>' +
      '<div class="seg wrap st-more"><button class="btn danger" id="acc-st-out">Выйти из аккаунта</button></div>';
    api.myStudentLogin().then(function (l) {
      var el = body.querySelector('#acc-my-login'), b = body.querySelector('#acc-set-pass');
      if (!el) return;
      el.textContent = l ? 'Ваш логин: ' + l + '. Пароль знаете только вы.' : 'Логина и пароля пока нет: войти на другом устройстве можно только по новому коду тренера.';
      b.textContent = l ? 'Сменить пароль' : 'Придумать логин и пароль';
    });
    body.querySelector('#acc-set-pass').addEventListener('click', function () { renderSetLogin(m, body, false); });
    body.querySelector('#acc-st-out').addEventListener('click', function () { askStudentSignOut(m, body); });
    body.querySelector('#acc-sync').addEventListener('click', async function () {
      var st = body.querySelector('#acc-sync-st'); status(st, '', 'Синхронизирую…');
      try { await sync.syncNow(); status(st, 'good', 'Готово.'); ctx.renderAll(); } catch (e) { status(st, 'bad', errMsg(e)); }
    });
  }

  // The student's «Выйти» (user's decision, audit A8). First the results not sent yet are sent if there
  // is a network; what still cannot be sent is named. After the sign-out: the coach's sets leave this
  // device (they come back with the next sign-in), the queues are emptied, the anonymous session ends.
  // The student's own books, recorded games, lessons and played games stay on the device.
  async function askStudentSignOut(m, body) {
    body.innerHTML = '<p class="hint-note">Проверяю, всё ли отправлено тренеру…</p>';
    if (navigator.onLine) { try { await sync.flush(); } catch (e) { /* offline: counted below */ } }
    var left = sync.pending();
    api.myStudentLogin().then(function (l) {
      body.innerHTML = '<section class="acc-card" id="acc-st-out-ask"><h4>Выйти из аккаунта ученика?</h4>' +
        (left ? '<p class="status warn">Ещё не отправлено тренеру: ' + esc(countLabel(left, 'запись', 'записи', 'записей')) + '. Если выйти сейчас, они пропадут. Подключитесь к интернету и нажмите «Синхронизировать сейчас».</p>' : '') +
        '<p class="hint-note">Наборы тренера уберутся с этого устройства, прогресс сохранён в облаке. Ваши книги, записанные партии и уроки останутся здесь. ' +
        (l ? 'Войти снова: «Я ученик» → «По логину и паролю» (ваш логин: ' + esc(l) + ').' : 'Логина и пароля у вас нет: войти снова можно только по новому коду от тренера.') + '</p>' +
        '<div class="seg wrap"><button class="btn danger" id="acc-st-out-yes">Выйти</button><button class="btn" id="acc-st-out-no">Отмена</button></div></section>';
      body.querySelector('#acc-st-out-no').addEventListener('click', function () { renderStudent(m, body); });
      body.querySelector('#acc-st-out-yes').addEventListener('click', function () { studentSignOut(m, body); });
    });
  }
  async function studentSignOut(m, body) {
    try { await api.signOut(); } catch (e) { /* offline: sign out locally anyway */ }
    ctx.lsSet('st.cloud', false);
    sync.signedOut();
    removeBooks(ctx.S.books.filter(isRemoteBook));
    leadersRun++; ctx.setLeaders([]);
    roleChanged(); renderSignedOut(m, body);
    ctx.toast('Вы вышли из аккаунта ученика.');
  }

  // "Придумайте логин и пароль": right after joining by code, or later from the account
  function renderSetLogin(m, body, first) {
    body.innerHTML = '<section class="acc-card acc-setlogin"><h4>Придумайте логин и пароль</h4>' +
      '<p class="hint-note">С ними вы войдёте на любом телефоне или компьютере и увидите свои задачи. Почта не нужна. Пароль никому не говорите — даже тренеру.</p>' +
      '<label class="fld">Логин (латинские буквы и цифры, 3–30)<input id="acc-new-login" type="text" autocomplete="username" autocapitalize="none" spellcheck="false" maxlength="30" placeholder="пример: arman2014"></label>' +
      '<label class="fld">Пароль (не короче 8 знаков)<input id="acc-new-pass" type="password" autocomplete="new-password" maxlength="72"></label>' +
      '<label class="fld">Пароль ещё раз<input id="acc-new-pass2" type="password" autocomplete="new-password" maxlength="72"></label>' +
      '<div class="seg wrap"><button class="btn primary" id="acc-save-login">Сохранить</button><button class="btn" id="acc-skip-login">' + (first ? 'Пропустить' : 'Отмена') + '</button></div>' +
      '<p id="acc-setlogin-st" class="status"></p>' +
      (first ? '<p class="hint-note">Если пропустить: на другом устройстве войти можно будет только по новому коду от тренера. Придумать логин можно и позже: «Профиль → Аккаунт → Придумать логин и пароль».</p>' : '') + '</section>';
    api.myStudentLogin().then(function (l) { var i = body.querySelector('#acc-new-login'); if (l && i && !i.value) i.value = l; });
    var st = body.querySelector('#acc-setlogin-st');
    body.querySelector('#acc-skip-login').addEventListener('click', function () { renderStudent(m, body); });
    body.querySelector('#acc-save-login').addEventListener('click', async function () {
      var login = body.querySelector('#acc-new-login').value, p1 = body.querySelector('#acc-new-pass').value, p2 = body.querySelector('#acc-new-pass2').value;
      var bad = checkLogin(login, p1, p2);
      if (bad) { status(st, 'bad', errorText(bad)); if (bad === 'no_login' || bad === 'bad_login') body.querySelector('#acc-new-login').focus(); return; }
      status(st, '', 'Сохраняю…');
      try {
        var r = await api.setStudentLogin(login, p1);
        if (!r || !r.ok) { status(st, 'bad', errorText(r && r.error)); return; }
        ctx.toast('Готово! Ваш логин: ' + r.login + '. Запомните пароль.');
        renderStudent(m, body);
      } catch (e) { status(st, 'bad', /set_student_login/.test(String(e && e.message)) ? 'Вход по паролю ещё не включён в облаке. Скажите тренеру.' : errMsg(e)); }
    });
  }

  // The coach's account in the dialog: who is signed in, where the students are, sign out.
  function renderCoachAccount(m, body) {
    var p = (sync && sync.state.profile) || {};
    body.innerHTML = '<p class="status good">Вы тренер' + (p.display_name ? ': ' + esc(p.display_name) : '') + '.</p>' +
      '<p class="hint-note">Ученики, их прогресс и партии — в разделе «Ученики». Копия облака — в «Профиль → Данные».</p>' +
      '<div class="seg wrap"><a class="btn primary" href="#/students" data-close>Открыть «Ученики»</a><button class="btn" id="acc-out">Выйти</button></div>' +
      '<p class="hint-note">При выходе статистика учеников стирается из памяти браузера. Если на устройстве есть партии учеников (книги «Партии учеников» и «Партии зала …»), приложение спросит, удалить ли их. Ваши книги остаются.</p>';
    body.querySelector('#acc-out').addEventListener('click', function () {
      var books = studentDataBooks(ctx.S.books);
      if (!books.length) { coachSignOut(m, body, false); return; }
      // audit A7 (user's decision): the students' games do not stay on a shared device unless the coach wants it
      body.innerHTML = '<section class="acc-card" id="acc-out-ask"><h4>Удалить партии учеников с этого устройства?</h4>' +
        '<p class="hint-note">На этом устройстве: ' + books.map(function (b) { return '«' + esc(b.name) + '» (' + b.items.length + ')'; }).join(', ') + '. В облаке партии остаются. Если это общий компьютер, лучше удалить.</p>' +
        '<div class="seg wrap"><button class="btn danger" id="acc-out-del">Да, удалить и выйти</button><button class="btn" id="acc-out-keep">Нет, оставить и выйти</button><button class="btn" id="acc-out-cancel">Отмена</button></div></section>';
      body.querySelector('#acc-out-del').addEventListener('click', function () { coachSignOut(m, body, true); });
      body.querySelector('#acc-out-keep').addEventListener('click', function () { coachSignOut(m, body, false); });
      body.querySelector('#acc-out-cancel').addEventListener('click', function () { renderCoachAccount(m, body); });
    });
  }
  // books are removed from the library and from IndexedDB (the same as deleting a book in «Тетрадь»)
  function removeBooks(list) {
    if (!list.length) return 0;
    var ids = list.map(function (b) { return b.id; });
    ids.forEach(function (id) { ctx.Store.del(id); });
    var open = ctx.S.item && itemBook(ctx.S);
    ctx.S.books = ctx.S.books.filter(function (b) { return ids.indexOf(b.id) < 0; });
    if (open && ids.indexOf(open.id) >= 0) ctx.S.item = null;
    if (ctx.S.book && ids.indexOf(ctx.S.book.id) >= 0) ctx.S.book = ctx.S.books[0] || null;
    ctx.renderAll();
    return ids.length;
  }
  async function coachSignOut(m, body, dropGames) {
    try { await api.signOut(); } catch (e) { /* offline: sign out locally anyway */ }
    ctx.lsSet('st.cloud', false);
    try { localStorage.removeItem(COACH_CACHE); } catch (e) { /* storage blocked */ } // the students' data does not stay on a shared device
    lastGot = null; from = null;
    var n = dropGames ? removeBooks(studentDataBooks(ctx.S.books)) : 0;
    sync.state.role = 'none'; sync.state.profile = null; roleChanged(); renderSignedOut(m, body);
    ctx.toast(n ? 'Вы вышли. Партии учеников удалены с этого устройства.' : 'Вы вышли из аккаунта.');
  }

  // ---------------------------------------------------------------- «Ученики» section
  // Coach's data: from the cloud, or (offline) the last copy saved on this device.
  var COACH_CACHE = 'st.coachCache', lastGot = null, loading = null;
  // The list a student's page was opened from: null (all students), 'g-<group>' or 'solo'.
  var from = null;
  function cardParent() {
    var d = lastGot && lastGot.data;
    return d && from && pageStudents(d, from) ? from : null;
  }
  function isGroupPage(id) { return id === SOLO || /^g-/.test(id || ''); }
  // one step up: a part -> the student -> the list it was opened from; a group -> the groups
  nav.setStudentsParent(function (route) {
    return route.sub ? route.id : isGroupPage(route.id) ? 'groups' : COMMON[route.id] ? null : cardParent();
  });
  var groupsUI = createGroupsUI({
    api: function () { return api; }, data: function () { return lastGot ? lastGot.data : {}; }, openModal: ctx.openModal, toast: ctx.toast, errMsg: errMsg,
    changed: groupsChanged
  });
  async function loadCoachData() {
    try {
      var data = await api.coachOverview();
      var at = Date.now();
      ctx.lsSet(COACH_CACHE, { at: at, data: data });
      return { data: data, at: at, offline: false };
    } catch (e) {
      var c = ctx.lsGet(COACH_CACHE, null);
      if (c && c.data && c.data.students) return { data: c.data, at: c.at, offline: true, error: e };
      throw e;
    }
  }
  function host() { return document.getElementById('students-body'); }

  // shown on every visit of the section; the data is downloaded again when coming from another
  // section (or by «Обновить»), not when moving between the list and a card
  async function showStudents(route, prev) {
    var h = host(); if (!h) return;
    if (nav.role() !== 'coach') { setBody(h, studentsExplainHTML(true)); return; }
    var fresh = !lastGot || !prev || prev.section !== 'students';
    if (fresh) {
      if (!lastGot) setBody(h, '<p class="hint-note">Загружаю учеников…</p>');
      try { await ensure(); } catch (e) { setBody(h, '<p class="status bad">' + esc(errMsg(e)) + '</p>'); return; }
      try {
        loading = loading || loadCoachData();
        lastGot = await loading;
      } catch (e) {
        if (!lastGot) { setBody(h, '<p class="status bad">' + esc(errMsg(e)) + '</p>'); return; }
      } finally { loading = null; }
      if (nav.section() !== 'students') return;
    }
    drawStudents(nav.route());
  }
  function reload() { lastGot = null; showStudents(nav.route(), null); }

  function gamesOf(data, sid) { return (data.games || []).filter(function (g) { return g.student_id === sid; }); }
  function byNewest(a, b) { return Date.parse(b.updated_at || b.created_at || 0) - Date.parse(a.updated_at || a.created_at || 0); }
  function isNew(g) { return !g.reviewed_at; }

  // «Начать онлайн-урок» is a fixed button of live/live.js: it stands among the actions of the main page
  // and must not be wiped with the page.
  function setBody(h, html) {
    var live = document.getElementById('btn-live');
    if (live && h.contains(live)) h.parentNode.insertBefore(live, h);
    h.innerHTML = html;
    var slot = h.querySelector('#sp-live');
    if (live && slot) slot.appendChild(live);
    var sec = document.getElementById('sec-students');
    if (sec) sec.setAttribute('data-sub', !slot && h.querySelector('.st-wrap') ? '1' : '');
  }

  // One page at a time (ui/students-pages.js): the list, a page about everybody, a group, a student or a
  // part of a student's page.
  function drawStudents(route) {
    var h = host(); if (!h || !lastGot) return;
    var got = lastGot, data = got.data, on = groupsOn(data), st = coachStats(data, Date.now()), id = route.id, sub = route.sub;
    var missing = data.missing || [], noAttempts = missing.indexOf('attempts') >= 0;
    var group = isGroupPage(id), common = !group && !sub && COMMON[id];
    var sel = id && !group && !common && id !== 'groups' ? st.students.filter(function (s) { return s.id === id; })[0] || null : null;
    // no such student or part, or a group that was deleted: the list
    if (sub && sel && !PARTS[sub]) { nav.go('students', id, { replace: true }); return; }
    if (id && !sel && !common && !(id === 'groups' && on && st.students.length) && !(group && !sub && pageStudents(data, id))) { nav.go('students', group && on ? 'groups' : null, { replace: true }); return; }
    if (!id) from = null; else if (group) from = id;
    var offline = got.offline ? '<p class="status warn">Нет связи с облаком. Показаны данные, загруженные ' + esc(new Date(got.at).toLocaleString('ru-RU', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })) + '. Добавлять учеников и назначать наборы можно, когда появится интернет.</p>' : '';
    function page(html, view) { setBody(h, '<div class="st-wrap" data-view="' + view + '">' + offline + html + '</div>'); var up = h.querySelector('[data-up]'); if (up) up.addEventListener('click', function () { nav.back(); }); return h.querySelector('#st-card'); }
    if (sel && sub) {
      nav.setTitle(PARTS[sub]);
      drawPart(page(pageHead(sel.nick, PARTS[sub], sel.nick) + '<div id="st-card"></div>', sub), sel.id, sub);
    } else if (sel) {
      var up = cardParent();
      nav.setTitle(sel.nick);
      drawCard(page(pageHead(up ? (pageGroup(data, up) || { name: SOLO_NAME }).name : 'Ученики', '') + '<div id="st-card"></div>', 'student'), sel.id);
    } else if (group) drawGroupPage(page(pageHead('Группы', '') + '<div class="sp-card" id="st-card"></div>', 'group'), id, id);
    else if (common) {
      nav.setTitle(common);
      var el = page(pageHead('Ученики', common) + '<div id="st-card"></div>', id);
      if (id === 'stats') el.innerHTML = groupHTML(st, { noAttempts: noAttempts, page: true }) || '<p class="empty-note">Учеников пока нет.</p>';
      else if (id === 'consent') {
        var no = missing.indexOf('consent') >= 0 ? [] : st.students.filter(function (s) { return !s.consentAt; });
        el.innerHTML = no.length ? '<div class="sp-grid">' + no.map(function (s) { return navRow({ to: s.id + '/access', icon: 'access', title: s.nick, sub: 'Согласие не отмечено' }); }).join('') + '</div>' : '<p class="empty-note">Согласие отмечено у всех.</p>';
      } else drawGames(el, newGames(st), { all: true });
    } else if (id === 'groups') {
      page('<div class="sp-top">' + tabsHTML(st.students.length, 'groups') + '</div><div id="st-list">' + (hasGroups(data) ? groupCardsHTML(data, st, { offline: got.offline, noAttempts: noAttempts }) : groupsEmptyHTML(got.offline)) + '</div>' + REFRESH, 'groups');
      h.querySelector('#acc-refresh').addEventListener('click', reload);
      h.querySelector('#gr-new').addEventListener('click', function () { groupsUI.edit(null, { done: function (g) { nav.go('students', 'g-' + g); } }); });
    } else drawHome(h, page, st, on);
  }

  var REFRESH = '<div class="seg wrap st-more"><button class="btn" id="acc-refresh">Обновить</button></div>';
  function newGames(st) {
    var nick = {};
    st.students.forEach(function (s) { nick[s.id] = s.nick; });
    return (lastGot.data.games || []).filter(function (g) { return isNew(g) && nick[g.student_id]; }).map(function (g) { return Object.assign({}, g, { nick: nick[g.student_id] }); }).sort(byNewest);
  }

  function drawHome(h, page, st, on) {
    var data = lastGot.data, off = lastGot.offline, n = st.students.length;
    var steps = tipsSteps(data, { lessonStarted: !!ctx.lsGet(LESSON_FLAG, 0) }), tips = n > 0 && tipsShown(steps, ctx.lsGet(TIPS_KEY, null));
    var more = '<div class="seg wrap st-more"><button class="btn" id="acc-refresh">Обновить</button>' + (n && !tips ? '<button class="btn" id="cv-tips-show">Показать подсказки</button>' : '') + '</div>';
    page(n ? '<div class="sp-top">' + (on ? tabsHTML(n, '') : '<h2 class="page-sub">Ученики · ' + n + '</h2>') + '<div class="sp-acts"><span id="sp-live"></span><button class="btn primary" id="acc-add"' + (off ? ' disabled' : '') + '>+ Добавить ученика</button></div></div><div id="acc-panel"></div>' +
      (tips ? tipsHTML(steps) : '') +
      attentionHTML({ games: newGames(st), consent: (data.missing || []).indexOf('consent') >= 0 ? [] : st.students.filter(function (s) { return !s.consentAt; }) }) +
      '<section class="sp-sec"><h2 class="page-sub">Все ученики</h2><div class="acc-list sp-grid" id="st-list">' + studentRows(st, null) + '</div></section>' +
      navRow({ to: 'stats', icon: 'stats', title: COMMON.stats, sub: 'Активность и наборы всех учеников' }) + more
      : firstVisitHTML(off) + '<div id="acc-panel"></div>' + more, 'home');
    var hide = h.querySelector('#cv-tips-close'), show = h.querySelector('#cv-tips-show');
    if (hide) hide.addEventListener('click', function () { ctx.lsSet(TIPS_KEY, { hidden: true }); drawStudents(nav.route()); });
    if (show) show.addEventListener('click', function () { ctx.lsSet(TIPS_KEY, { hidden: false }); drawStudents(nav.route()); });
    h.querySelector('#acc-refresh').addEventListener('click', reload);
    h.querySelector('#acc-add').addEventListener('click', function () { var p = h.querySelector('#acc-panel'); addStudentPanel(p); p.scrollIntoView({ block: 'nearest' }); });
  }

  function studentRows(st, ids) {
    var data = lastGot.data;
    return st.students.filter(function (s) { return !ids || ids.indexOf(s.id) >= 0; }).map(function (s) {
      return studentLinkHTML(s, { newGames: gamesOf(data, s.id).filter(isNew).length });
    }).join('');
  }

  var groupTab = { page: '', tab: '' }; // the open tab of the group's page
  var board = { group: '', unit: 'week', rows: null, error: '', at: null }; // «Лидеры»; at: the overview it belongs to
  function drawGroupPage(el, page, routeId) {
    var data = lastGot.data, group = pageGroup(data, page), ids = pageStudents(data, page), name = group ? group.name : SOLO_NAME;
    var st = coachStats(Object.assign({}, data, { students: data.students.filter(function (s) { return ids.indexOf(s.id) >= 0; }) }), Date.now());
    if (groupTab.page !== page) groupTab = { page: page, tab: '' };
    el.innerHTML = groupPageHTML(page, name, st.group, studentRows(st, null), { offline: lastGot.offline, noAttempts: (data.missing || []).indexOf('attempts') >= 0,
      tab: groupTab.tab, sets: groupSets(data, st).length, setsHTML: groupSetsHTML(data, st, { offline: lastGot.offline }),
      leadersHTML: group && data.leaders ? groupLeadersHTML({ on: !!group.leaders, unit: board.unit, offline: lastGot.offline, rows: board.group === group.id ? board.rows : null, error: board.group === group.id ? board.error : '', students: st.students }) : undefined });
    if (routeId) nav.setTitle(name);
    if (!group) return;
    if (groupTab.tab === 'leaders' && data.leaders) bindLeaders(el, page, routeId, group);
    el.querySelectorAll('[data-renset]').forEach(function (b) {
      b.addEventListener('click', function (e) { e.preventDefault(); e.stopPropagation(); renameSetDialog(b.getAttribute('data-renset')); });
    });
    el.querySelectorAll('[data-tab]').forEach(function (b) {
      b.addEventListener('click', function () {
        groupTab.tab = b.getAttribute('data-tab');
        drawGroupPage(el, page, routeId);
        el.querySelector('[data-tab="' + groupTab.tab + '"]').focus({ preventScroll: true });
      });
    });
    // a window over the page: the page may be drawn again under it
    el.querySelector('#gp-assign').addEventListener('click', function () {
      var m = ctx.openModal('<h3>Назначить набор: ' + esc(name) + '</h3><div id="gp-panel"></div>', 'gr-modal as-modal');
      var panel = m.el.querySelector('#gp-panel');
      m.onclose = function () { if (panel._pv) panel._pv.destroy(); };
      renderAssign(panel, data, { group: { name: name, ids: ids }, changed: reload }, function () { m.close(); groupTab.tab = 'sets'; reload(); });
      var c = panel.querySelector('#as-cancel'); if (c) c.addEventListener('click', function () { m.close(); });
    });
    el.querySelector('#gp-lesson').addEventListener('click', function () { if (liveHooks.start) liveHooks.start(ids, name); });
    el.querySelector('#gp-rename').addEventListener('click', function () { groupsUI.edit(group.id, { only: 'name' }); });
    var add = el.querySelector('#gp-add'); // not in «Задания»
    if (add) add.addEventListener('click', function () { groupsUI.edit(group.id, { only: 'students' }); });
    el.querySelector('#gp-del').addEventListener('click', function () { groupsUI.remove(group.id); });
  }

  // «Лидеры»: the points are counted by the cloud, asked for once per visit of the page or «Обновить»
  function bindLeaders(el, page, routeId, group) {
    var again = function () { if (groupTab.page === page && groupTab.tab === 'leaders' && document.body.contains(el) && el.querySelector('#ld-on')) drawGroupPage(el, page, routeId); };
    el.querySelectorAll('[data-lead]').forEach(function (b) {
      b.addEventListener('click', function () { board.unit = b.getAttribute('data-lead'); again(); el.querySelector('[data-lead="' + board.unit + '"]').focus({ preventScroll: true }); });
    });
    var box = el.querySelector('#ld-on');
    box.addEventListener('change', async function () {
      var on = box.checked;
      box.disabled = true;
      try {
        if (!(await api.setGroupLeaders(group.id, on))) throw new Error('group_gone');
        group.leaders = on;
        if (lastGot) ctx.lsSet(COACH_CACHE, { at: lastGot.at, data: lastGot.data });
        ctx.toast(on ? 'Таблица включена. Дети увидят её в «Заданиях».' : 'Таблица выключена, дети её больше не видят.');
      } catch (e) { ctx.toast(groupError(e, errMsg), 'warn'); }
      again();
    });
    if (lastGot.offline || (board.group === group.id && board.at === lastGot)) return;
    var mine = board = { group: group.id, unit: board.unit, rows: null, error: '', at: lastGot };
    api.groupLeaders(group.id).then(function (r) { mine.rows = r; }, function (e) { mine.error = errMsg(e); }).then(function () { if (board === mine) again(); });
  }

  // «✎» at an assigned set («Задания» of a group or a student): updates sets.title in the cloud
  function renameSetDialog(setId) {
    if (!lastGot || lastGot.offline) return;
    var data = lastGot.data, set = (data.sets || []).filter(function (x) { return x.id === setId; })[0];
    if (!set) return;
    var m = ctx.openModal('<h3>Переименовать набор</h3>' +
      '<label class="fld">Название<input class="gr-title" type="text" maxlength="' + BOOK_NAME_MAX + '" autocomplete="off" value="' + esc(set.title) + '"></label>' +
      '<p class="hint-note">Новое название увидят все ученики, которым назначен этот набор, после синхронизации.</p>' +
      '<p class="status gr-st" role="status"></p>' +
      '<div class="modal-act"><button type="button" class="btn" data-close>Отмена</button><button type="button" class="btn primary gr-save">Сохранить</button></div>', 'gr-modal');
    var input = m.el.querySelector('.gr-title'), btn = m.el.querySelector('.gr-save'), st = m.el.querySelector('.gr-st');
    input.addEventListener('keydown', function (e) { if (e.key === 'Enter') btn.click(); });
    input.focus();
    btn.addEventListener('click', async function () {
      if (btn.disabled) return;
      var title = cleanTitle(input.value, BOOK_NAME_MAX);
      if (!title) { st.className = 'status bad gr-st'; st.textContent = 'Введите название набора.'; input.focus(); return; }
      if (title === set.title) { m.close(); return; }
      btn.disabled = true; st.className = 'status gr-st'; st.textContent = 'Сохраняю…';
      try {
        var ok = await api.renameSet(set.id, title);
        if (!ok) { st.className = 'status bad gr-st'; st.textContent = 'Набор уже удалили на другом устройстве. Закройте окно и нажмите «Обновить».'; return; }
        set.title = title;
        ctx.lsSet(COACH_CACHE, { at: lastGot.at, data: data });
        m.close();
        drawStudents(nav.route());
        ctx.toast('Набор «' + set.title + '» переименован.');
      } catch (e) {
        st.className = 'status bad gr-st'; st.textContent = errMsg(e);
      } finally { btn.disabled = false; }
    });
  }

  function drawCardGroups(sid, nick) {
    var el = document.getElementById('cv-groups');
    if (!el || !lastGot) return;
    el.innerHTML = studentGroupsHTML(lastGot.data, sid, lastGot.offline);
    var b = el.querySelector('#cv-gr');
    if (b) b.addEventListener('click', function () { groupsUI.editStudent(sid, nick); });
  }

  // A group or its students changed (saved in the cloud already): the copy on the device and the screen.
  function groupsChanged() {
    board.at = null; // another list of students: the points are asked for again
    if (!lastGot) return;
    ctx.lsSet(COACH_CACHE, { at: lastGot.at, data: lastGot.data });
    if (nav.section() !== 'students' || !document.querySelector('#students-body .st-wrap')) return;
    var focus = document.activeElement && document.activeElement.id;
    var line = document.getElementById('cv-groups');
    // «Данные и вход»: only its line, a code shown there stays
    if (line) { var sid = line.getAttribute('data-card'); drawCardGroups(sid, (lastGot.data.students.filter(function (x) { return x.id === sid; })[0] || {}).nick); } else drawStudents(nav.route());
    var b = focus && document.getElementById(focus);
    if (b && b !== document.activeElement) b.focus({ preventScroll: true });
  }

  function addStudentPanel(panel) {
    panel.innerHTML = '<div class="acc-card"><label class="fld">Ник ученика (без фамилии)<input id="acc-nick" type="text" maxlength="40" placeholder="Например: Арман"></label>' +
      '<label class="chk"><input type="checkbox" id="acc-consent"> Согласие родителя получено</label>' + studyModeHTML(lastGot ? lastGot.data : {}) +
      '<p class="hint-note">Без согласия родителя (или другого законного представителя) ученик не создаётся. В облаке сохранится только дата этой отметки. Что хранится и кто видит — <a href="' + RULES_URL + '" target="_blank" rel="noopener">«Правила и данные»</a>; ссылку можно отправить родителям.</p>' +
      '<div class="seg wrap"><button class="btn primary" id="acc-create" disabled>Создать и показать код</button><button class="btn" id="acc-add-cancel">Отмена</button></div><p id="acc-create-st" class="status"></p></div>';
    var chosenGroups = bindStudyMode(panel.querySelector('#acc-mode'));
    var consent = panel.querySelector('#acc-consent'), createBtn = panel.querySelector('#acc-create');
    consent.addEventListener('change', function () { createBtn.disabled = !consent.checked; });
    panel.querySelector('#acc-add-cancel').addEventListener('click', function () { panel.innerHTML = ''; });
    createBtn.addEventListener('click', async function () {
      var st2 = panel.querySelector('#acc-create-st');
      if (!consent.checked) { status(st2, 'bad', errorText('consent_required')); return; }
      // one student per press: a second tap while the cloud answers must not create a twin
      if (createBtn.getAttribute('aria-busy') === 'true') return;
      createBtn.disabled = true; createBtn.setAttribute('aria-busy', 'true'); status(st2, '', 'Создаю…');
      try {
        var r = await api.createStudent(panel.querySelector('#acc-nick').value, consent.checked);
        if (!r.ok) { status(st2, 'bad', errorText(r.error)); return; }
        if (r.consentNotStored) ctx.toast('Облако ещё не обновлено (этап 6, шаг 2): дата согласия не сохранилась. После обновления отметьте её: ученик → «Данные и вход» → «Отметить».', 'warn');
        // the student exists already: a failure here must not hide the code
        var groups = chosenGroups(), warn = '';
        if (groups.length) {
          try { await api.addGroupMembers(groups.map(function (g) { return { group_id: g, student_id: r.student_id }; })); }
          catch (e) { warn = 'Ученик создан, но в группу не добавлен. ' + groupError(e, errMsg) + ' Добавить можно позже: ученик → «Данные и вход» → «Добавить в группу».'; }
        }
        showCode(panel, r.nick, r.code, reload, warn);
      } catch (e) { status(st2, 'bad', errMsg(e)); }
      finally { createBtn.removeAttribute('aria-busy'); createBtn.disabled = !consent.checked; }
    });
    var nick = panel.querySelector('#acc-nick'); if (nick) nick.focus();
  }

  // A student's page (from the data already loaded: works offline too).
  function drawCard(el, sid) {
    var data = lastGot.data, missing = data.missing || [], s = studentStats(data, sid, Date.now()), games = gamesOf(data, sid);
    el.innerHTML = studentHTML(s, { offline: lastGot.offline, groups: groupsOn(data) ? studentTag(data, sid) : '', games: games.length, fresh: games.filter(isNew).length,
      noGames: missing.indexOf('games') >= 0, noAttempts: missing.indexOf('attempts') >= 0, consentMissing: missing.indexOf('consent') < 0 && !s.consentAt });
    // «Играть»: the challenge form with this student chosen
    el.querySelector('#cv-play').addEventListener('click', function () { if (playHooks.challenge) playHooks.challenge(sid); });
    bindAssign(el, sid);
  }
  function bindAssign(el, sid) {
    var panel = el.querySelector('#cv-panel');
    el.querySelector('#cv-assign').addEventListener('click', function () { renderAssign(panel, lastGot.data, { only: sid, changed: reload }, function () { panel.innerHTML = ''; reload(); }); panel.scrollIntoView({ block: 'nearest' }); });
  }

  // A part of a student's page: #/students/<id>/<part>
  function drawPart(el, sid, part) {
    var got = lastGot, data = got.data, missing = data.missing || [], noAttempts = missing.indexOf('attempts') >= 0, s = studentStats(data, sid, Date.now());
    if (part === 'sets') {
      el.innerHTML = setsHTML(s, { offline: got.offline });
      bindAssign(el, sid);
      el.querySelectorAll('[data-renset]').forEach(function (b) { b.addEventListener('click', function () { renameSetDialog(b.getAttribute('data-renset')); }); });
    } else if (part === 'games') drawGames(el, gamesOf(data, sid).map(function (g) { return Object.assign({}, g, { nick: s.nick }); }).sort(byNewest), {});
    else if (part === 'stats') el.innerHTML = statsHTML(s, { noAttempts: noAttempts });
    else if (part === 'report') renderParentReport(el, s, { coachName: ((sync && sync.state.profile) || {}).display_name || '', noAttempts: noAttempts, toast: ctx.toast, appUrl: location.origin + location.pathname });
    else drawAccess(el, s);
  }

  function drawGames(el, games, opts) {
    el.innerHTML = gamesHTML(games, { missing: (lastGot.data.missing || []).indexOf('games') >= 0, now: Date.now(), offline: lastGot.offline, all: opts.all });
    el.querySelectorAll('[data-game]').forEach(function (b) {
      b.addEventListener('click', function () { var id = b.getAttribute('data-game'); openStudentGame(id, games.filter(function (g) { return g.id === id; })[0].nick); });
    });
    el.querySelectorAll('[data-review]').forEach(function (b) { b.addEventListener('click', function () { markReviewed(b); }); });
  }
  async function markReviewed(b) {
    var got = lastGot, id = b.getAttribute('data-review'), g = (got.data.games || []).filter(function (x) { return x.id === id; })[0];
    if (!g) return;
    var to = !g.reviewed_at;
    b.disabled = true;
    try {
      var r = await api.markGameReviewed(id, to);
      if (!r || !r.ok) { ctx.toast(errorText(r && r.error)); b.disabled = false; return; }
      g.reviewed_at = to ? (r.reviewed_at || new Date().toISOString()) : null;
      ctx.lsSet(COACH_CACHE, { at: got.at, data: got.data });
      if (nav.section() === 'students') drawStudents(nav.route());
    } catch (e) { b.disabled = false; ctx.toast(errMsg(e)); }
  }

  function drawAccess(el, s) {
    var data = lastGot.data, sid = s.id, row = (data.students || []).filter(function (x) { return x.id === sid; })[0] || {};
    el.innerHTML = accessHTML(s, { offline: lastGot.offline, groups: groupsOn(data), noConsent: (data.missing || []).indexOf('consent') >= 0, consentAt: row.consent_at || null, hasPassword: !!row.has_password });
    drawCardGroups(sid, s.nick);
    var panel = el.querySelector('#cv-panel');
    el.querySelector('#cv-code').addEventListener('click', function () {
      panel.innerHTML = '<div class="acc-card"><h4>Новый код для ученика «' + esc(s.nick) + '»</h4>' +
        '<p class="hint-note">Пароль знает только ученик, тренер его не видит. Код одноразовый и действует 7 дней.</p>' +
        '<div class="seg wrap"><button class="btn primary" id="cv-newcode">Показать код</button><button class="btn" id="cv-code-close">Отмена</button></div></div>';
      panel.querySelector('#cv-code-close').addEventListener('click', function () { panel.innerHTML = ''; });
      panel.querySelector('#cv-newcode').addEventListener('click', async function () {
        try { var r = await api.reissueInvite(sid); if (!r.ok) { ctx.toast(errorText(r.error)); return; } showCode(panel, s.nick, r.code); }
        catch (e) { ctx.toast(errMsg(e)); }
      });
      panel.scrollIntoView({ block: 'nearest' });
    });
    var cons = el.querySelector('#cv-consent');
    if (cons) cons.addEventListener('click', async function () {
      if (!confirm('Подтвердите: согласие родителя ученика «' + s.nick + '» получено. В облаке сохранится сегодняшняя дата.')) return;
      try { var r = await api.setParentConsent(sid); if (!r || !r.ok) { ctx.toast(errorText(r && r.error)); return; } reload(); }
      catch (e) { ctx.toast(errMsg(e)); }
    });
    el.querySelector('#cv-del').addEventListener('click', async function () {
      if (!confirm('Удалить ученика «' + s.nick + '» и весь его прогресс и партии из облака? Это нельзя отменить.')) return;
      try { await api.deleteStudent(sid); ctx.toast('Ученик «' + s.nick + '» удалён.'); var up = cardParent(); lastGot = null; nav.go('students', up, { replace: true }); } catch (e) { ctx.toast(errMsg(e)); }
    });
  }

  // A student's game opens on the board, as a record in the coach's book «Партии учеников»
  // (the coach can comment it). Notes the coach already made on this device are kept.
  async function openStudentGame(id, nick) {
    var name = STUDENT_GAMES_BOOK, now = Date.now();
    var book = ctx.S.books.filter(function (b) { return b.name === name && !b.remote; })[0];
    var local = book && book.items.filter(function (i) { return i.id === 'sg-' + id; })[0];
    var row = null;
    try { row = await api.studentGame(id); } catch (e) { if (!local) { ctx.toast(errMsg(e)); return; } }
    var item = row ? gameRowToItem(row, nick) : null;
    if (!item && !local) { ctx.toast('Партию не удалось открыть.'); return; }
    var r = ensureBook(ctx.S.books, name, function () { return 'b' + now.toString(36) + Math.random().toString(36).slice(2, 6); }, now);
    book = r.book;
    if (local && item) {
      var edited = local.text !== (local.fromStudent && local.fromStudent.cloudText);
      if (edited) { if (item.text !== local.fromStudent.cloudText) ctx.toast('Открыта ваша копия с пометками. Ученик с тех пор менял партию.', 'warn'); item = local; }
      else { Object.assign(local, item); item = local; }
    } else if (local) item = local;
    else book.items.push(item);
    ctx.Store.put(JSON.parse(JSON.stringify(book)));
    ctx.openItem(book, item);
  }

  function showCode(panel, nick, code, done, warn) {
    panel.innerHTML = '<div class="acc-card acc-code"><p>Код для ученика «<b>' + esc(nick) + '</b>»:</p><p class="acc-big mono">' + esc(code) + '</p>' + (warn ? '<p class="status warn">' + esc(warn) + '</p>' : '') +
      '<p class="hint-note">Передайте код ученику лично или в сообщении. Он одноразовый и действует 7 дней. Ученик: «Профиль → Аккаунт → Я ученик».</p>' +
      '<div class="seg wrap"><button class="btn" id="acc-copy">Скопировать</button><button class="btn primary" id="acc-done">Готово</button></div></div>';
    panel.querySelector('#acc-copy').addEventListener('click', function () {
      // no clipboard (permission, old browser): the code is shown in the toast to copy by hand
      try { navigator.clipboard.writeText(code).then(function () { ctx.toast('Код скопирован'); }, function () { ctx.toast(code); }); } catch (e) { ctx.toast(code); }
    });
    panel.querySelector('#acc-done').addEventListener('click', function () { panel.innerHTML = ''; if (done) done(); });
  }

  // «Назначить набор»: from the book open in «Тетрадь»; opts.only = the student whose card it is
  // (nobody is ticked by default otherwise: a set must not go to the wrong students)
  // opts.group: {name, ids}: only the students of this group, all ticked; opts.changed: a part was saved before an error
  // opts.book: a temporary book to assign from (a topic of «Темы»), opts.title: the set's name
  function renderAssign(panel, data, opts, done) {
    var book = (opts && opts.book) || ctx.S.book;
    var group = (opts && opts.group) || null, who = data.students.filter(function (s) { return !group || group.ids.indexOf(s.id) >= 0; });
    if (!book || isRemoteBook(book)) { panel.innerHTML = '<p class="status warn">Сначала откройте в «Тетради» свою книгу, из которой нужно взять задачи.</p>'; return; }
    panel.innerHTML = '<div class="acc-card"><h4>Набор из книги «' + esc(book.name) + '»</h4>' +
      '<label class="fld">Название набора<input id="as-title" type="text" maxlength="120" value="' + esc((opts && opts.title) || book.name) + '"></label>' +
      '<div class="acc-pick-bar">' +
        '<div class="seg wrap"><button class="btn" id="as-all">Выбрать все</button><button class="btn" id="as-puz">Только задачи</button><button class="btn" id="as-none">Снять все</button></div>' +
        '<div class="acc-range">С № <input id="as-from" type="number" min="1" max="' + book.items.length + '" value="1" inputmode="numeric" aria-label="С номера"> по № <input id="as-to" type="number" min="1" max="' + book.items.length + '" value="' + Math.min(50, book.items.length) + '" inputmode="numeric" aria-label="По номер"> <button class="btn" id="as-range">Отметить</button></div>' +
        '<p class="hint-note" id="as-count">Выбрано: 0 из ' + book.items.length + '</p>' +
      '</div>' +
      '<div class="acc-pick">' + book.items.map(function (it, i) {
        return '<div class="pv-row" data-pv="' + i + '"><label class="chk"><input type="checkbox" data-i="' + i + '"> <span class="acc-num">' + (i + 1) + '.</span> ' + esc(it.title) + doubtBadgeHTML(itemDoubtCount(it)) + '</label>' +
          '<button type="button" class="pv-eye" data-eye="' + i + '" aria-label="Показать позицию № ' + (i + 1) + '" title="Показать позицию" aria-describedby="pv-pop"><svg viewBox="0 0 24 24" width="18" height="18" aria-hidden="true"><path d="M1.5 12S5.5 5 12 5s10.5 7 10.5 7S18.5 19 12 19 1.5 12 1.5 12z" fill="none" stroke="currentColor" stroke-width="2" stroke-linejoin="round"/><circle cx="12" cy="12" r="3.2" fill="currentColor"/></svg></button></div>';
      }).join('') + '</div>' +
      (group ? '<p class="as-who">Кому: <b id="as-who"></b></p>' : '<p class="hint-note">Кому:</p>') + '<div class="' + (group ? 'gr-pick' : 'seg wrap') + '">' + who.map(function (s) {
        return '<label class="chk' + (group ? ' gr-row' : '') + '"><input type="checkbox" data-s="' + esc(s.id) + '"' + (group || (opts && opts.only === s.id) ? ' checked' : '') + '> <span>' + esc(s.nick) + '</span></label>';
      }).join('') + '</div>' +
      '<label class="chk"><input type="checkbox" id="as-cm"> Отправить мои комментарии к ходам</label>' +
      '<label class="chk"><input type="checkbox" id="as-sol"> Разрешить показ решения</label>' +
      '<p class="hint-note">Без этой галочки ученик не видит решение и не может включить движок, пока не решит задачу сам; вместо «Показать решение» у него кнопка «Пропустить» (задача попадёт в «не решено»).</p>' +
      '<p class="hint-note">Отправляются позиции, ходы и варианты. Комментарии — только если это ваш собственный текст, не текст книги. Источник («' + esc(book.name) + '») подставится сам.</p>' +
      '<div class="as-doubt-warn status warn" id="as-doubt-warn" role="status" hidden><span id="as-doubt-text"></span><button type="button" class="btn" id="as-drop-doubt">Снять записи с «?»</button></div>' +
      '<div class="seg wrap"><button class="btn primary" id="as-go">Назначить</button><button class="btn" id="as-cancel">Отмена</button></div><p id="as-st" class="status" role="status"></p></div>';
    var sent = { key: '', plan: {} }; // the set of the last press, so that a retry goes on with it without a duplicate
    if (group) {
      var countWho = function () {
        var n = panel.querySelectorAll('[data-s]:checked').length;
        panel.querySelector('#as-who').textContent = group.name + ' · ' + (n === who.length ? countLabel(n, 'ученик', 'ученика', 'учеников') : n + ' из ' + countLabel(who.length, 'ученика', 'учеников', 'учеников'));
      };
      panel.querySelector('.gr-pick').addEventListener('change', countWho);
      countWho();
    }
    var boxes = Array.prototype.slice.call(panel.querySelectorAll('[data-i]'));
    var doubtWarn = panel.querySelector('#as-doubt-warn'), doubtText = panel.querySelector('#as-doubt-text');
    function recount() {
      var picked = [];
      boxes.forEach(function (c, i) { if (c.checked) picked.push(book.items[i]); });
      panel.querySelector('#as-count').textContent = 'Выбрано: ' + picked.length + ' из ' + boxes.length;
      var ds = doubtSummary(picked);
      if (ds.records > 0) { doubtText.textContent = doubtWarningText(ds.records, ds.moves); doubtWarn.hidden = false; }
      else { doubtText.textContent = ''; doubtWarn.hidden = true; }
    }
    function mark(pred) { boxes.forEach(function (c, i) { c.checked = pred(i); }); recount(); }
    panel.querySelector('.acc-pick').addEventListener('change', recount);
    panel.querySelector('#as-drop-doubt').addEventListener('click', function () {
      boxes.forEach(function (c, i) { if (itemDoubtCount(book.items[i]) > 0) c.checked = false; });
      recount();
    });
    // a small board of the task's position: hover, long press or a tap on the eye (ui/preview.js)
    if (panel._pv) panel._pv.destroy();
    panel._pv = attachPreview(panel.querySelector('.acc-pick'), function (i) { return book.items[i]; });
    panel.querySelector('#as-cancel').addEventListener('click', function () { panel._pv.destroy(); panel.innerHTML = ''; });
    panel.querySelector('#as-all').addEventListener('click', function () { mark(function () { return true; }); });
    panel.querySelector('#as-puz').addEventListener('click', function () { mark(function (i) { return book.items[i].type === 'puzzle'; }); });
    panel.querySelector('#as-none').addEventListener('click', function () { mark(function () { return false; }); });
    panel.querySelector('#as-range').addEventListener('click', function () {
      var a = parseInt(panel.querySelector('#as-from').value, 10), b = parseInt(panel.querySelector('#as-to').value, 10);
      if (!(a >= 1) || !(b >= 1)) { status(panel.querySelector('#as-st'), 'bad', 'Введите номера, например с 1 по 50.'); return; }
      if (a > b) { var t = a; a = b; b = t; }
      // adds the range to what is already selected (so several ranges can be combined; «Снять все» resets)
      boxes.forEach(function (c, i) { if (i + 1 >= a && i + 1 <= b) c.checked = true; });
      recount();
      status(panel.querySelector('#as-st'), '', '');
    });
    panel.querySelector('#as-go').addEventListener('click', async function () {
      var st = panel.querySelector('#as-st');
      var items = Array.prototype.filter.call(panel.querySelectorAll('[data-i]'), function (c) { return c.checked; }).map(function (c) { return book.items[+c.getAttribute('data-i')]; });
      var sids = Array.prototype.filter.call(panel.querySelectorAll('[data-s]'), function (c) { return c.checked; }).map(function (c) { return c.getAttribute('data-s'); });
      if (!items.length || !sids.length) { status(st, 'bad', 'Выберите задачи и хотя бы одного ученика.'); return; }
      var set = setFromBook(book, items, { title: panel.querySelector('#as-title').value, includeComments: panel.querySelector('#as-cm').checked, allowSolution: panel.querySelector('#as-sol').checked, topic: (opts && opts.topic) || '' });
      // one set per press: a second tap while it is being sent must not assign it twice
      var go = this;
      if (go.disabled) return;
      go.disabled = true;
      status(st, '', 'Отправляю…');
      try {
        var sess = await api.session();
        var key = JSON.stringify(set);
        if (sent.key !== key) sent = { key: key, plan: {} };
        ctx.toast(await assignToGroup(sess.user.id, set, sids, sent.plan));
        if (panel._pv) panel._pv.destroy();
        if (done) done();
      } catch (e) { go.disabled = false; if (e && e.partText) { status(st, 'bad', e.partText); st.scrollIntoView({ block: 'nearest' }); if (e.known && opts && opts.changed) opts.changed(); return; } status(st, 'bad', /allow_solution/.test(String(e && e.message)) ? 'Показ решения ещё не включён в облаке (нужно обновление, см. инструкцию). Снимите галочку «Разрешить показ решения» или обновите облако.' : errMsg(e)); }
    });
  }

  // One set for the ticked students of a group. Returns the text of the toast. After an error asks the
  // cloud who has the set (the answer may be lost, not the request) and throws {partText, known}.
  async function assignToGroup(coachId, set, sids, plan) {
    var n = countLabel(set.rows.length, 'запись', 'записи', 'записей');
    function label(k) { return countLabel(k, 'ученик', 'ученика', 'учеников'); }
    try {
      var had = (await api.assignSet(coachId, set, sids, plan)).already.length;
      if (had === sids.length) return 'Этот набор уже есть у всех отмеченных. Второй раз он не назначен.';
      return 'Назначено: ' + n + ' · ' + label(sids.length - had) + (had ? '. Уже был: ' + label(had) + '.' : '');
    } catch (e) {
      if (/allow_solution/.test(String(e && e.message))) throw e;
      var have = null;
      if (plan.setId && api.setStudents) { try { have = await api.setStudents(plan.setId); } catch (e2) { /* still no connection */ } } else if (!plan.setId) have = [];
      var why = groupError(e, errMsg);
      // a student or the group was deleted on another device: pressing again will not help
      var again = why === errMsg(e);
      if (!have) throw { partText: why + ' Не удалось проверить, кому набор уже назначен. Когда связь появится, нажмите «Назначить» ещё раз: набор получат только те, у кого его нет.' };
      var got = sids.filter(function (id) { return have.indexOf(id) >= 0; }), left = sids.filter(function (id) { return have.indexOf(id) < 0; });
      if (!left.length) return 'Назначено: ' + n + ' · ' + label(sids.length);
      throw { known: got.length > 0, partText: why + (got.length
        ? ' Набор уже есть: ' + nicks(got) + '. Ещё не назначен: ' + nicks(left) + '.' + (again ? ' Нажмите «Назначить» ещё раз: набор получат только они.' : '')
        : ' Набор пока никому не назначен.' + (again ? ' Нажмите «Назначить» ещё раз.' : '')) };
    }
  }
  function nicks(ids) {
    var all = (lastGot && lastGot.data.students) || [];
    return ids.map(function (id) { return (all.filter(function (s) { return s.id === id; })[0] || {}).nick || 'ученик'; }).join(', ');
  }

  // ---------------------------------------------------------------- cloud copy («Профиль → Данные»)
  function cloudCopyBind(root) {
    var panel = root.querySelector('#acc-panel');
    root.querySelector('#acc-backup').addEventListener('click', async function () {
      var b = this; b.disabled = true;
      try {
        await ensure();
        var file = makeCloudBackup(await api.coachBackup(), Date.now());
        await ctx.saveFile('tetrad-cloud-' + new Date().toISOString().slice(0, 10) + '.json', JSON.stringify(file, null, 1), 'application/json');
        ctx.lsSet('st.cloudBackupAt', Date.now());
        ctx.toast('Копия облака сохранена: учеников ' + file.students.length + ', наборов ' + file.sets.length + ', партий учеников ' + file.games.length + (file.topics.length ? ', тем ' + file.topics.filter(function (t) { return !t.deleted; }).length : '') + (file.groups.length ? ', групп ' + file.groups.length : '') + '. Храните файл в надёжном месте: в нём ники, прогресс и партии учеников.');
      } catch (e) { ctx.toast(errMsg(e), 'bad'); }
      finally { b.disabled = false; }
    });
    root.querySelector('#acc-restore').addEventListener('click', function () { openCloudCopy(panel); });
  }
  setCloudCopy({
    available: function () { return nav.role() === 'coach'; },
    html: function () {
      return '<h4>Копия облака</h4><p class="hint-note">Всё, что у вас в облаке: ученики (ники), наборы, назначения, прогресс, попытки, партии учеников, ваши темы. Без паролей и кодов.</p>' +
        '<div class="data-list"><button class="btn" id="acc-backup">Скачать копию облака</button><button class="btn" id="acc-restore">Открыть копию облака</button></div><div id="acc-panel"></div>';
    },
    bind: cloudCopyBind
  });

  // «Открыть копию облака»: view the statistics from the file, add its sets to the local library.
  // Nothing is written to the cloud (students, codes and passwords cannot be restored from a file).
  function openCloudCopy(panel) {
    var inp = document.createElement('input');
    inp.type = 'file'; inp.accept = '.json,application/json'; inp.id = 'acc-restore-file'; inp.hidden = true;
    panel.appendChild(inp);
    inp.addEventListener('change', function () {
      var f = inp.files && inp.files[0];
      if (!f) return;
      f.text().then(function (text) {
        var r = parseCloudBackup(text);
        if (!r.ok) { panel.innerHTML = '<p class="status bad">' + esc(r.error) + '</p>'; return; }
        showCloudCopy(panel, r);
      });
    });
    inp.click();
  }
  function showCloudCopy(panel, r) {
    var b = r.backup, sm = r.summary, st = coachStats(backupToData(b), Date.now());
    panel.innerHTML = '<div class="acc-card cv-copy"><h4>Копия облака от ' + esc(new Date(b.created).toLocaleString('ru-RU', { day: 'numeric', month: 'long', year: 'numeric', hour: '2-digit', minute: '2-digit' })) + '</h4>' +
      '<p class="hint-note">Учеников: ' + sm.students + ', наборов: ' + sm.sets + ' (записей ' + sm.items + '), назначений: ' + sm.assignments + ', строк прогресса: ' + sm.progress + ', попыток: ' + sm.attempts + ', партий учеников: ' + sm.games + (sm.topics ? ', тем: ' + sm.topics : '') + (sm.groups ? ', групп: ' + sm.groups : '') + '. Это просмотр: в облако ничего не записывается.</p>' +
      groupHTML(st) +
      (st.students.length ? '<div class="acc-list">' + st.students.map(function (s) { return studentRowHTML(s); }).join('') + '</div>' : '') +
      '<div class="seg wrap"><button class="btn primary" id="cc-import"' + (sm.sets ? '' : ' disabled') + '>Добавить наборы в библиотеку</button><button class="btn" id="cc-close">Закрыть</button></div>' +
      '<p class="hint-note">Наборы появятся в библиотеке как ваши книги «… (из копии облака)»: их можно открыть и снова назначить ученикам. Учеников и их коды из файла восстановить нельзя: при потере облака добавьте учеников заново и выдайте новые коды.</p></div>';
    panel.querySelectorAll('[data-stat]').forEach(function (x) { x.remove(); }); // no per-student screen in the view mode
    panel.querySelector('#cc-close').addEventListener('click', function () { panel.innerHTML = ''; });
    panel.querySelector('#cc-import').addEventListener('click', function () {
      var books = backupSetsToBooks(b, Date.now()), add = 0, rep = 0;
      books.forEach(function (bk) {
        var i = ctx.S.books.findIndex(function (x) { return x.id === bk.id; });
        if (i >= 0) { ctx.S.books[i] = bk; rep++; } else { ctx.S.books.push(bk); add++; }
        ctx.Store.put(JSON.parse(JSON.stringify(bk)));
      });
      ctx.renderAll();
      ctx.toast('Добавлено книг: ' + add + (rep ? ', обновлено: ' + rep : '') + '.');
    });
    panel.scrollIntoView({ block: 'nearest' });
  }

  btn.addEventListener('click', open);
  nav.onShow('students', showStudents);
  window.addEventListener('online', function () { autoSync(true); });
  document.addEventListener('visibilitychange', function () { if (document.visibilityState === 'visible') autoSync(false); });
  // Returning from an e-mail link (sign-up, magic link, password reset) or a returning user.
  var landing = readAuthLanding(location.search, location.hash);
  if (landing) {
    var clean = cleanAuthUrl(location.search, location.hash);
    ensure().then(function () { return handleLanding(landing, clean); }).catch(function () {});
  } else if (ctx.lsGet('st.cloud', false)) {
    ensure().then(function () { return autoSync(true); }).catch(function () {});
  }
  // Opened by an invitation link and not signed in yet: the account dialog right away
  if (pendingInvite() && !ctx.lsGet('st.cloud', false) && !landing) setTimeout(open, 0);

  return {
    onProgress: function (book, item, attempt) {
      if (!isRemoteBook(book)) return;
      ensure().then(function (s) { s.onProgress(book, item, attempt); }).catch(function () {});
    },
    // a lesson puzzle that is also in the student's set: one attempt for the coach's statistics
    onAttempt: function (book, item, attempt) {
      if (!isRemoteBook(book) || nav.role() !== 'student') return;
      ensure().then(function (s) { s.onAttempt(book, item, attempt); }).catch(function () {});
    },
    loadLeaders: function () { loadLeaders(); },
    // «Темы» → «Назначить ученику»: the usual set assignment for a temporary book of the topic's links
    assign: function (book, title) {
      var m = ctx.openModal('<h3>Назначить ученику</h3><div id="tp-assign"><p class="hint-note">Загружаю учеников…</p></div>', 'tp-modal');
      var panel = m.el.querySelector('#tp-assign');
      (async function () {
        try {
          await ensure();
          if (nav.role() !== 'coach') { panel.innerHTML = '<p class="status warn">Назначать может только тренер, вошедший в облако.</p>'; return; }
          var got = lastGot || (lastGot = await loadCoachData());
          renderAssign(panel, got.data, { book: book, title: title, topic: title, changed: function () { lastGot = null; } }, function () { lastGot = null; m.close(); });
          var c = panel.querySelector('#as-cancel'); if (c) c.addEventListener('click', function () { m.close(); });
        } catch (e) { panel.innerHTML = '<p class="status bad">' + esc(errMsg(e)) + '</p>'; }
      })();
    },
    // a student's own recorded game changed (or was deleted): queued for the coach
    onGame: function (item, deleted) {
      // after a sign-out a shared game is not queued: it would go to the next account on this device
      if (!item || !item.shared || nav.role() !== 'student') return;
      ensure().then(function (s) { s.onGame(item, deleted); }).catch(function () {});
    },
    // «Темы» in the cloud: the API while a coach is signed in (else null); role changes
    coachApi: function () { return api && sync && sync.state.role === 'coach' ? api : null; },
    onRole: function (cb) { roleListeners.push(cb); },
    // for the online lesson (not in the fake-cloud tests: the lesson has its own test backend)
    cloud: testCloud ? undefined : {
      ready: function () { return ensure().then(function () { return { api: api, client: client }; }); },
      role: function () { return sync ? sync.state.role : 'none'; },
      profile: function () { return sync ? sync.state.profile : null; },
      onRole: function (cb) { roleListeners.push(cb); }
    }
  };
}
