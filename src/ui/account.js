// "Аккаунт" dialog: student joins with a code from the coach; coach signs in, adds students,
// assigns sets and sees progress. Hidden entirely when the cloud is not configured.
import { CONFIG } from '../sync/config.js';
import { CAPTCHA, getCaptchaToken, captchaErrorText } from '../sync/captcha.js';
import { loadClient } from '../sync/client.js';
import { createApi } from '../sync/api.js';
import { createQueue, localStorageBackend } from '../sync/queue.js';
import { createSync } from '../sync/sync.js';
import { normalizeCode, errorText, checkLogin } from '../sync/code.js';
import { setFromBook, isRemoteBook } from '../sync/model.js';
import { coachStats, studentStats } from '../coach/stats.js';
import { groupHTML, studentRowHTML, studentDetailHTML } from './coach-view.js';
import { renderParentReport } from './coach-report.js';
import { tipsSteps, tipsHTML, TIPS_KEY, LESSON_FLAG } from './coach-tips.js';
import { makeCloudBackup, parseCloudBackup, backupToData, backupSetsToBooks } from '../coach/backup.js';
import { countLabel } from './plural.js';

// ctx: { S, Store, toast, openModal, renderAll, esc, lsGet, lsSet }
export function initAccount(ctx) {
  var btn = document.getElementById('btn-account');
  var noop = { onProgress: function () {} };
  // End-to-end tests inject a fake cloud API (window.__tetradCloudTest = { api }); it changes only
  // this page and is the only way to see the coach's screens without a real Supabase project.
  var testCloud = (typeof window !== 'undefined' && window.__tetradCloudTest && typeof window.__tetradCloudTest === 'object' && window.__tetradCloudTest.api) ? window.__tetradCloudTest : null;
  if ((!CONFIG.enabled && !testCloud) || !btn) return noop;
  btn.hidden = false;
  var esc = ctx.esc, api = null, sync = null, readyP = null, lastAuto = 0, client = null, roleListeners = [];
  function roleChanged() { roleListeners.forEach(function (f) { try { f(sync ? sync.state.role : 'none'); } catch (e) { /* a listener must not break sync */ } }); }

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
          getBooks: function () { return ctx.S.books; }, putBook: putBook, onChange: ctx.renderAll
        });
        // the online lesson (live/live.js) follows the role: coach / student / signed out
        var refresh = sync.refreshRole, syncNow = sync.syncNow;
        sync.refreshRole = async function () { var r = await refresh(); roleChanged(); return r; };
        sync.syncNow = async function () { var r = await syncNow(); roleChanged(); return r; };
        return sync;
      }).catch(function (e) { readyP = null; throw e; });
    }
    return readyP;
  }

  async function autoSync(force) {
    if (!ctx.lsGet('st.cloud', false) || !navigator.onLine) return;
    if (!force && Date.now() - lastAuto < 60000) return;
    lastAuto = Date.now();
    try { await ensure(); await sync.syncNow(); } catch (e) { /* offline or not configured: stay local */ }
  }

  // ---------------------------------------------------------------- dialog
  function open() {
    var m = ctx.openModal('<h3>Аккаунт</h3><div id="acc-body"><p class="hint-note">Подключаюсь к облаку…</p></div>' +
      '<div class="modal-act"><button class="btn" data-close>Закрыть</button></div>', 'wide');
    var body = m.el.querySelector('#acc-body');
    ensure().then(function () { return sync.refreshRole(); }).then(function (role) {
      if (role === 'coach') renderCoach(m, body);
      else if (role === 'student') renderStudent(m, body);
      else renderSignedOut(m, body);
    }).catch(function (e) {
      // offline coach: the statistics of the last download are still useful
      var c = ctx.lsGet(COACH_CACHE, null);
      if (c && c.data && c.data.students && api) { renderCoach(m, body, { data: c.data, at: c.at, offline: true, error: e }); return; }
      body.innerHTML = '<p class="status bad">Нет связи с облаком: ' + esc(e.message || e) + '. Приложение продолжает работать без него.</p>';
    });
  }

  function status(el, cls, text) { el.className = 'status ' + cls; el.textContent = text; }
  // Network failures (offline, cloud unreachable) in plain words.
  function errMsg(e) { var t = String((e && e.message) || e || ''); if (captchaErrorText(e)) return captchaErrorText(e); return /Failed to fetch|NetworkError|Load failed|network/i.test(t) ? 'Нет связи с облаком. Проверьте интернет.' : 'Ошибка: ' + t; }

  function renderSignedOut(m, body) {
    body.innerHTML =
      '<div class="acc-grid">' +
      '<section class="acc-card"><h4>Я ученик</h4>' +
      '<div class="seg acc-tabs" role="tablist"><button class="btn on" id="acc-tab-code" role="tab">По коду</button><button class="btn" id="acc-tab-pass" role="tab">По логину и паролю</button></div>' +
      '<div id="acc-by-code"><p class="hint-note">Введите код, который дал тренер. Почта не нужна.</p>' +
      '<label class="fld">Код<input id="acc-code" type="text" class="mono" autocomplete="off" autocapitalize="characters" spellcheck="false" placeholder="ABCD-EFGH-JKMN" maxlength="20"></label>' +
      '<button class="btn primary" id="acc-join">Войти по коду</button><p id="acc-join-st" class="status"></p></div>' +
      '<div id="acc-by-pass" hidden><p class="hint-note">Если вы уже придумали логин и пароль.</p>' +
      '<label class="fld">Логин<input id="acc-login" type="text" autocomplete="username" autocapitalize="none" spellcheck="false" maxlength="30"></label>' +
      '<label class="fld">Пароль<input id="acc-lpass" type="password" autocomplete="current-password" maxlength="72"></label>' +
      '<button class="btn primary" id="acc-login-go">Войти</button><p id="acc-login-st" class="status"></p>' +
      '<p class="hint-note">Забыли пароль? Попросите у тренера новый код, войдите по нему и придумайте новый пароль.</p></div></section>' +
      '<section class="acc-card"><h4>Я тренер</h4>' +
      '<label class="fld">Почта<input id="acc-email" type="email" autocomplete="username"></label>' +
      '<label class="fld">Пароль<input id="acc-pass" type="password" autocomplete="current-password"></label>' +
      '<div class="seg wrap"><button class="btn primary" id="acc-in">Войти</button><button class="btn" id="acc-up">Зарегистрироваться</button><button class="btn" id="acc-link">Ссылка на почту</button></div>' +
      '<p id="acc-coach-st" class="status"></p></section></div>' +
      '<p class="hint-note">В облаке хранятся только ник ученика, назначенные наборы (позиции и ходы) и прогресс. Книги и PDF остаются на устройстве тренера. Подробнее — <a href="' + RULES_URL + '" target="_blank" rel="noopener">«Правила и данные»</a>.</p>';
    var codeIn = body.querySelector('#acc-code'), jst = body.querySelector('#acc-join-st');
    function tab(pass) {
      body.querySelector('#acc-by-code').hidden = pass; body.querySelector('#acc-by-pass').hidden = !pass;
      body.querySelector('#acc-tab-code').classList.toggle('on', !pass); body.querySelector('#acc-tab-pass').classList.toggle('on', pass);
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
    function creds() { return { email: body.querySelector('#acc-email').value.trim(), pass: body.querySelector('#acc-pass').value }; }
    async function afterCoachLogin() {
      var r = await api.becomeCoach(null);
      if (!r || !r.ok) { status(est, 'bad', errorText(r && r.error)); return; }
      ctx.lsSet('st.cloud', true);
      await sync.refreshRole();
      renderCoach(m, body);
    }
    body.querySelector('#acc-in').addEventListener('click', async function () {
      var c = creds(); status(est, '', 'Вхожу…');
      try { await api.coachSignIn(c.email, c.pass); await afterCoachLogin(); }
      catch (e) { status(est, 'bad', /Invalid login/i.test(e.message) ? 'Неверная почта или пароль.' : /not confirmed/i.test(e.message) ? 'Подтвердите почту по ссылке из письма.' : errMsg(e)); }
    });
    body.querySelector('#acc-up').addEventListener('click', async function () {
      var c = creds();
      if (c.pass.length < 8) { status(est, 'bad', 'Пароль — не короче 8 символов.'); return; }
      try {
        var d = await api.coachSignUp(c.email, c.pass);
        if (d && d.session) await afterCoachLogin();
        else status(est, 'good', 'Письмо отправлено. Подтвердите почту по ссылке и войдите.');
      } catch (e) { status(est, 'bad', errMsg(e)); }
    });
    body.querySelector('#acc-link').addEventListener('click', async function () {
      var c = creds();
      try { await api.sendMagicLink(c.email); status(est, 'good', 'Ссылка для входа отправлена на ' + c.email + '. Откройте её в этом же браузере.'); }
      catch (e) { status(est, 'bad', errMsg(e)); }
    });
  }

  function renderStudent(m, body) {
    var p = sync.state.profile || {};
    var remote = ctx.S.books.filter(isRemoteBook);
    body.innerHTML = '<p class="status good">Вы ученик: <b>' + esc(p.nick || '') + '</b>' + (p.coach_name ? ' · тренер: ' + esc(p.coach_name) : '') + '.</p>' +
      '<p class="hint-note">Наборов от тренера: ' + remote.length + '. Последняя синхронизация: ' + (sync.state.lastSync ? new Date(sync.state.lastSync).toLocaleTimeString('ru-RU') : '—') + '.</p>' +
      '<button class="btn primary" id="acc-sync">Синхронизировать сейчас</button><p id="acc-sync-st" class="status"></p>' +
      '<p class="hint-note" id="acc-my-login">Логин: …</p><button class="btn" id="acc-set-pass">Сменить пароль</button>' +
      '<p class="hint-note">Решайте задачи и без интернета — прогресс отправится тренеру, когда связь появится. Другой телефон или компьютер? Войдите там по логину и паролю: прогресс будет тот же.</p>';
    api.myStudentLogin().then(function (l) {
      var el = body.querySelector('#acc-my-login'), b = body.querySelector('#acc-set-pass');
      if (!el) return;
      el.textContent = l ? 'Ваш логин: ' + l + '. Пароль знаете только вы.' : 'Логина и пароля пока нет: войти на другом устройстве можно только по новому коду тренера.';
      b.textContent = l ? 'Сменить пароль' : 'Придумать логин и пароль';
    });
    body.querySelector('#acc-set-pass').addEventListener('click', function () { renderSetLogin(m, body, false); });
    body.querySelector('#acc-sync').addEventListener('click', async function () {
      var st = body.querySelector('#acc-sync-st'); status(st, '', 'Синхронизирую…');
      try { await sync.syncNow(); status(st, 'good', 'Готово.'); ctx.renderAll(); } catch (e) { status(st, 'bad', errMsg(e)); }
    });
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
      (first ? '<p class="hint-note">Если пропустить: на другом устройстве войти можно будет только по новому коду от тренера. Придумать логин можно и позже: «Аккаунт → Придумать логин и пароль».</p>' : '') + '</section>';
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

  // Coach's data: from the cloud, or (offline) the last copy saved on this device.
  var COACH_CACHE = 'st.coachCache', lastGot = null;
  var RULES_URL = './rules.html'; // template page (public/rules.html), the coach edits the text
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

  async function renderCoach(m, body, got) {
    if (!got) {
      body.innerHTML = '<p class="hint-note">Загружаю учеников…</p>';
      try { got = await loadCoachData(); } catch (e) { body.innerHTML = '<p class="status bad">' + esc(errMsg(e)) + '</p>'; return; }
    }
    lastGot = got;
    var data = got.data, missing = data.missing || [];
    var st = coachStats(data, Date.now());
    var noAttempts = missing.indexOf('attempts') >= 0, noConsent = missing.indexOf('consent') >= 0;
    var tipsHidden = !!(ctx.lsGet(TIPS_KEY, {}) || {}).hidden;
    var p = (sync && sync.state.profile) || {};
    var off = got.offline ? ' disabled' : '';
    body.innerHTML = '<p class="status good">Вы тренер' + (p.display_name ? ': ' + esc(p.display_name) : '') + '.</p>' +
      (got.offline ? '<p class="status warn">Нет связи с облаком. Показаны данные, загруженные ' + esc(new Date(got.at).toLocaleString('ru-RU', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })) + '. Добавлять учеников и назначать наборы можно, когда появится интернет.</p>' : '') +
      (tipsHidden ? '' : tipsHTML(tipsSteps(data, { lessonStarted: !!ctx.lsGet(LESSON_FLAG, 0) }))) +
      '<div class="seg wrap"><button class="btn primary" id="acc-add"' + off + '>Добавить ученика</button><button class="btn" id="acc-assign"' + (data.students.length && !got.offline ? '' : ' disabled') + '>Назначить набор</button><button class="btn" id="acc-refresh">Обновить</button><button class="btn" id="acc-out"' + off + '>Выйти</button></div>' +
      '<div class="seg wrap"><button class="btn" id="acc-backup"' + off + '>Скачать копию облака</button><button class="btn" id="acc-restore">Открыть копию облака</button><a class="btn" href="' + RULES_URL + '" target="_blank" rel="noopener">Правила и данные</a>' +
      (tipsHidden ? '<button class="btn" id="cv-tips-show">Показать подсказки снова</button>' : '') + '</div>' +
      '<div id="acc-panel"></div>' +
      groupHTML(st, { noAttempts: noAttempts }) +
      '<h4>Ученики</h4>' + (st.students.length ? '<div class="acc-list">' + st.students.map(function (s) {
        return studentRowHTML(s, { consent: !noConsent, actions: (!noConsent && !s.consentAt ? '<button class="btn" data-consent="' + esc(s.id) + '"' + off + '>Отметить согласие</button>' : '') +
          '<button class="btn" data-code="' + esc(s.id) + '"' + off + '>Новый код</button><button class="btn" data-del="' + esc(s.id) + '"' + off + '>Удалить</button>' });
      }).join('') + '</div>' : '<p class="empty-note">Учеников пока нет.</p>') +
      '<p class="hint-note">«Статистика» — решено и не решено по наборам, ошибки, что пора повторить, занятия по дням. «Новый код» нужен, если ученик сменил телефон или потерял код. Код одноразовый и действует 7 дней. «Удалить» стирает ученика и весь его прогресс из облака.</p>';
    var panel = body.querySelector('#acc-panel');
    var tipsClose = body.querySelector('#cv-tips-close'), tipsShow = body.querySelector('#cv-tips-show');
    if (tipsClose) tipsClose.addEventListener('click', function () { ctx.lsSet(TIPS_KEY, { hidden: true }); renderCoach(m, body, got); });
    if (tipsShow) tipsShow.addEventListener('click', function () { ctx.lsSet(TIPS_KEY, { hidden: false }); renderCoach(m, body, got); });
    body.querySelector('#acc-refresh').addEventListener('click', function () { renderCoach(m, body); });
    body.querySelector('#acc-out').addEventListener('click', async function () {
      await api.signOut(); ctx.lsSet('st.cloud', false);
      try { localStorage.removeItem(COACH_CACHE); } catch (e) {} // the students' data does not stay on a shared device
      sync.state.role = 'none'; sync.state.profile = null; roleChanged(); renderSignedOut(m, body);
    });
    body.querySelectorAll('[data-stat]').forEach(function (b) {
      b.addEventListener('click', function () { renderStudentStats(m, body, got, b.getAttribute('data-stat')); });
    });
    body.querySelector('#acc-add').addEventListener('click', function () {
      panel.innerHTML = '<div class="acc-card"><label class="fld">Ник ученика (без фамилии)<input id="acc-nick" type="text" maxlength="40" placeholder="Например: Арман"></label>' +
        '<label class="chk"><input type="checkbox" id="acc-consent"> Согласие родителя получено</label>' +
        '<p class="hint-note">Без согласия родителя (или другого законного представителя) ученик не создаётся. В облаке сохранится только дата этой отметки. Что хранится и кто видит — <a href="' + RULES_URL + '" target="_blank" rel="noopener">«Правила и данные»</a>; ссылку можно отправить родителям.</p>' +
        '<button class="btn primary" id="acc-create" disabled>Создать и показать код</button><p id="acc-create-st" class="status"></p></div>';
      var consent = panel.querySelector('#acc-consent'), createBtn = panel.querySelector('#acc-create');
      consent.addEventListener('change', function () { createBtn.disabled = !consent.checked; });
      createBtn.addEventListener('click', async function () {
        var st2 = panel.querySelector('#acc-create-st');
        if (!consent.checked) { status(st2, 'bad', errorText('consent_required')); return; }
        try {
          var r = await api.createStudent(panel.querySelector('#acc-nick').value, consent.checked);
          if (!r.ok) { status(st2, 'bad', errorText(r.error)); return; }
          if (r.consentNotStored) ctx.toast('Облако ещё не обновлено (этап 6, шаг 2): дата согласия не сохранилась. После обновления отметьте её кнопкой «Отметить согласие».', 'warn');
          showCode(panel, r.nick, r.code, function () { renderCoach(m, body); });
        } catch (e) { status(st2, 'bad', errMsg(e)); }
      });
    });
    body.querySelectorAll('[data-code]').forEach(function (b) {
      b.addEventListener('click', async function () {
        var sid = b.getAttribute('data-code'), s = st.students.find(function (x) { return x.id === sid; });
        try { var r = await api.reissueInvite(sid); if (!r.ok) { ctx.toast(errorText(r.error)); return; } showCode(panel, s ? s.nick : '', r.code); }
        catch (e) { ctx.toast(errMsg(e)); }
      });
    });
    body.querySelectorAll('[data-consent]').forEach(function (b) {
      b.addEventListener('click', async function () {
        var sid = b.getAttribute('data-consent'), s = st.students.find(function (x) { return x.id === sid; });
        if (!confirm('Подтвердите: согласие родителя ученика «' + (s ? s.nick : '') + '» получено. В облаке сохранится сегодняшняя дата.')) return;
        try { var r = await api.setParentConsent(sid); if (!r || !r.ok) { ctx.toast(errorText(r && r.error)); return; } renderCoach(m, body); }
        catch (e) { ctx.toast(errMsg(e)); }
      });
    });
    body.querySelectorAll('[data-del]').forEach(function (b) {
      b.addEventListener('click', async function () {
        var sid = b.getAttribute('data-del'), s = st.students.find(function (x) { return x.id === sid; });
        if (!confirm('Удалить ученика «' + (s ? s.nick : '') + '» и весь его прогресс из облака? Это нельзя отменить.')) return;
        try { await api.deleteStudent(sid); renderCoach(m, body); } catch (e) { ctx.toast(errMsg(e)); }
      });
    });
    body.querySelector('#acc-assign').addEventListener('click', function () { renderAssign(panel, data, function () { renderCoach(m, body); }); });
    body.querySelector('#acc-backup').addEventListener('click', async function () {
      var b = this; b.disabled = true;
      try {
        var file = makeCloudBackup(await api.coachBackup(), Date.now());
        await ctx.saveFile('tetrad-cloud-' + new Date().toISOString().slice(0, 10) + '.json', JSON.stringify(file, null, 1), 'application/json');
        ctx.lsSet('st.cloudBackupAt', Date.now());
        ctx.toast('Копия облака сохранена: учеников ' + file.students.length + ', наборов ' + file.sets.length + '. Храните файл в надёжном месте: в нём ники и прогресс учеников.');
      } catch (e) { ctx.toast(errMsg(e), 'bad'); }
      finally { b.disabled = false; }
    });
    body.querySelector('#acc-restore').addEventListener('click', function () { openCloudCopy(panel); });
  }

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
      '<p class="hint-note">Учеников: ' + sm.students + ', наборов: ' + sm.sets + ' (записей ' + sm.items + '), назначений: ' + sm.assignments + ', строк прогресса: ' + sm.progress + ', попыток: ' + sm.attempts + '. Это просмотр: в облако ничего не записывается.</p>' +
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

  // One student's statistics (from the data already loaded: works offline too).
  function renderStudentStats(m, body, got, sid) {
    var data = got.data, noAttempts = (data.missing || []).indexOf('attempts') >= 0;
    var s = studentStats(data, sid, Date.now());
    body.innerHTML = studentDetailHTML(s, { noAttempts: noAttempts, headActions: '<button class="btn primary" id="cv-report">Отчёт для родителей</button>' });
    body.querySelector('#cv-back').addEventListener('click', function () { renderCoach(m, body, lastGot || got); });
    body.querySelector('#cv-report').addEventListener('click', function () {
      var panel = body.querySelector('#cv-panel');
      renderParentReport(panel, s, { coachName: ((sync && sync.state.profile) || {}).display_name || '', noAttempts: noAttempts, toast: ctx.toast, appUrl: location.origin + location.pathname });
      panel.scrollIntoView({ block: 'nearest' });
    });
    m.el.scrollTop = 0;
  }

  function showCode(panel, nick, code, done) {
    panel.innerHTML = '<div class="acc-card acc-code"><p>Код для <b>' + esc(nick) + '</b>:</p><p class="acc-big mono">' + esc(code) + '</p>' +
      '<p class="hint-note">Передайте код ученику лично или в сообщении. Он одноразовый и действует 7 дней. Ученик: «Меню → Аккаунт → Я ученик».</p>' +
      '<div class="seg wrap"><button class="btn" id="acc-copy">Скопировать</button><button class="btn primary" id="acc-done">Готово</button></div></div>';
    panel.querySelector('#acc-copy').addEventListener('click', function () {
      try { navigator.clipboard.writeText(code).then(function () { ctx.toast('Код скопирован'); }); } catch (e) { ctx.toast(code); }
    });
    panel.querySelector('#acc-done').addEventListener('click', function () { panel.innerHTML = ''; if (done) done(); });
  }

  function renderAssign(panel, data, done) {
    var book = ctx.S.book;
    if (!book || isRemoteBook(book)) { panel.innerHTML = '<p class="status warn">Откройте в библиотеке свою книгу, из которой нужно взять задачи.</p>'; return; }
    panel.innerHTML = '<div class="acc-card"><h4>Набор из книги «' + esc(book.name) + '»</h4>' +
      '<label class="fld">Название набора<input id="as-title" type="text" maxlength="120" value="' + esc(book.name) + '"></label>' +
      '<div class="acc-pick-bar">' +
        '<div class="seg wrap"><button class="btn" id="as-all">Выбрать все</button><button class="btn" id="as-puz">Только задачи</button><button class="btn" id="as-none">Снять все</button></div>' +
        '<div class="acc-range">С № <input id="as-from" type="number" min="1" max="' + book.items.length + '" value="1" inputmode="numeric"> по № <input id="as-to" type="number" min="1" max="' + book.items.length + '" value="' + Math.min(50, book.items.length) + '" inputmode="numeric"> <button class="btn" id="as-range">Отметить</button></div>' +
        '<p class="hint-note" id="as-count">Выбрано: 0 из ' + book.items.length + '</p>' +
      '</div>' +
      '<div class="acc-pick">' + book.items.map(function (it, i) {
        return '<label class="chk"><input type="checkbox" data-i="' + i + '"> <span class="acc-num">' + (i + 1) + '.</span> ' + esc(it.title) + '</label>';
      }).join('') + '</div>' +
      '<p class="hint-note">Кому:</p><div class="seg wrap">' + data.students.map(function (s) {
        return '<label class="chk"><input type="checkbox" data-s="' + esc(s.id) + '" checked> ' + esc(s.nick) + '</label>';
      }).join('') + '</div>' +
      '<label class="chk"><input type="checkbox" id="as-cm"> Отправить мои комментарии к ходам</label>' +
      '<label class="chk"><input type="checkbox" id="as-sol"> Разрешить показ решения</label>' +
      '<p class="hint-note">Без этой галочки ученик не видит решение и не может включить движок, пока не решит задачу сам; вместо «Показать решение» у него кнопка «Пропустить» (задача попадёт в «не решено»).</p>' +
      '<p class="hint-note">Отправляются позиции, ходы и варианты. Комментарии — только если это ваш собственный текст, не текст книги. Источник («' + esc(book.name) + '») подставится сам.</p>' +
      '<button class="btn primary" id="as-go">Назначить</button><p id="as-st" class="status"></p></div>';
    var boxes = Array.prototype.slice.call(panel.querySelectorAll('[data-i]'));
    function recount() {
      var n = boxes.filter(function (c) { return c.checked; }).length;
      panel.querySelector('#as-count').textContent = 'Выбрано: ' + n + ' из ' + boxes.length;
    }
    function mark(pred) { boxes.forEach(function (c, i) { c.checked = pred(i); }); recount(); }
    panel.querySelector('.acc-pick').addEventListener('change', recount);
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
      var set = setFromBook(book, items, { title: panel.querySelector('#as-title').value, includeComments: panel.querySelector('#as-cm').checked, allowSolution: panel.querySelector('#as-sol').checked });
      status(st, '', 'Отправляю…');
      try {
        var sess = await api.session();
        await api.createSetAndAssign(sess.user.id, set, sids);
        ctx.toast('Назначено: ' + countLabel(items.length, 'запись', 'записи', 'записей') + ' · ' + countLabel(sids.length, 'ученик', 'ученика', 'учеников'));
        if (done) done();
      } catch (e) { status(st, 'bad', /allow_solution/.test(String(e && e.message)) ? 'Показ решения ещё не включён в облаке (нужно обновление, см. инструкцию). Снимите галочку «Разрешить показ решения» или обновите облако.' : errMsg(e)); }
    });
  }

  btn.addEventListener('click', open);
  window.addEventListener('online', function () { autoSync(true); });
  document.addEventListener('visibilitychange', function () { if (document.visibilityState === 'visible') autoSync(false); });
  // Returning from a magic link (?code=…) or a returning user: connect in the background.
  if (/[?&]code=/.test(location.search) || ctx.lsGet('st.cloud', false)) {
    ensure().then(function () { ctx.lsSet('st.cloud', true); return autoSync(true); }).catch(function () {});
  }

  return {
    onProgress: function (book, item, attempt) {
      if (!isRemoteBook(book)) return;
      ensure().then(function (s) { s.onProgress(book, item, attempt); }).catch(function () {});
    },
    // for the online lesson (not in the fake-cloud tests: the lesson has its own test backend)
    cloud: testCloud ? undefined : {
      ready: function () { return ensure().then(function () { return { api: api, client: client }; }); },
      role: function () { return sync ? sync.state.role : 'none'; },
      profile: function () { return sync ? sync.state.profile : null; },
      onRole: function (cb) { roleListeners.push(cb); }
    }
  };
}
