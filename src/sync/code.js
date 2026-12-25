// @ts-check
// Student invite codes: XXXX-XXXX-XXXX from an alphabet without look-alikes (no 0 O 1 I L).
export var CODE_ALPHABET = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';

// Cyrillic letters that look like Latin ones (a Russian keyboard layout is common).
var CYR = { 'А': 'A', 'В': 'B', 'Е': 'E', 'К': 'K', 'М': 'M', 'Н': 'H', 'Р': 'P', 'С': 'C', 'Т': 'T', 'Х': 'X', 'У': 'Y', 'З': '3' };

// Returns { code: 'ABCD-EFGH-JKMN', valid: boolean }.
export function normalizeCode(input) {
  var s = String(input || '').toUpperCase().replace(/[АВЕКМНРСТХУЗ]/g, function (c) { return CYR[c]; });
  s = s.replace(/[^A-Z0-9]/g, '');
  var valid = s.length === 12 && s.split('').every(function (c) { return CODE_ALPHABET.indexOf(c) >= 0; });
  var code = (s.match(/.{1,4}/g) || []).join('-');
  return { code: code, valid: valid };
}

var ERRORS = {
  invalid_code: 'Код не подошёл. Проверьте его и попробуйте ещё раз.',
  code_locked: 'Код заблокирован после нескольких ошибок. Попросите у тренера новый код.',
  code_expired: 'Срок кода истёк (7 дней). Попросите у тренера новый код.',
  too_many_attempts: 'Слишком много попыток. Подождите час или попросите новый код.',
  coach_cannot_join: 'Вы вошли как тренер. Код ученика нужно вводить на устройстве ученика.',
  not_signed_in: 'Не удалось войти. Проверьте интернет и попробуйте ещё раз.',
  anon_failed: 'Не удалось подключиться к облаку. Проверьте интернет.',
  not_allowed: 'Этот адрес ещё не тренер. Нужна ссылка-приглашение от администратора: откройте её и войдите снова.',
  not_a_coach: 'Сначала войдите как тренер.',
  bad_nick: 'Ник должен быть от 1 до 40 символов.',
  too_many_students: 'Слишком много учеников.',
  not_found: 'Ученик не найден.',
  consent_required: 'Отметьте «Согласие родителя получено»: без согласия ученик не создаётся.',
  // login and password of a student
  no_login: 'Впишите логин в верхнее поле. Серый текст «arman2014» — только пример, его нужно заменить своим.',
  bad_login: 'Логин: только латинские буквы и цифры, от 3 до 30 знаков.',
  bad_password: 'Пароль должен быть не короче 8 знаков.',
  weak_password: 'Такой пароль легко угадать (например, 12345678 или qwerty123). Придумайте другой: смешайте буквы и цифры.',
  login_taken: 'Такой логин уже занят. Придумайте другой.',
  invalid_login: 'Логин или пароль не подошли. Проверьте и попробуйте ещё раз.',
  not_student: 'Сначала войдите по коду тренера.',
  password_mismatch: 'Пароли не совпадают.',
  no_session: 'Не удалось подключиться к облаку. Проверьте интернет.',
  captcha: 'Проверка «я не робот» не пройдена или отменена. Нажмите кнопку ещё раз.',
  // coach invitations
  invite_invalid: 'Ссылка-приглашение не подошла. Попросите у администратора новую.',
  invite_used: 'Это приглашение уже использовано. Попросите у администратора новую ссылку.',
  invite_expired: 'Срок приглашения истёк (7 дней). Попросите у администратора новую ссылку.',
  invite_revoked: 'Это приглашение отозвано. Попросите у администратора новую ссылку.',
  email_not_confirmed: 'Подтвердите почту по ссылке из письма, затем войдите ещё раз.',
  student_cannot_coach: 'Это устройство вошло как ученик. Тренеру нужен свой вход по почте.',
  no_invites: 'Приглашения тренеров в облаке ещё не включены. Скажите администратору.',
  not_admin: 'Приглашать тренеров может только администратор.',
  too_many: 'Слишком много открытых приглашений. Отзовите ненужные или подождите день.'
};

// Passwords that are guessed first (the same list is checked on the server, migration 20261213000001).
var COMMON = ['password', 'password1', 'password123', 'qwerty123', 'qwertyui', 'qwertyuiop', '1q2w3e4r', '1q2w3e4r5t',
  'iloveyou', 'abcdefgh', 'abc12345', '123qweasd', 'qwerty12', 'asdfghjk', 'zxcvbnm1', 'йцукенгш', 'пароль123'];

/**
 * A password that an attacker tries first: one repeated symbol, a run of digits (12345678, 87654321),
 * a well-known password or the login itself. The same rule is in set_student_login on the server.
 * @param {string} pass @param {string} [login]
 */
export function weakPassword(pass, login) {
  var p = String(pass || '').toLowerCase();
  if (/^(.)\1+$/.test(p)) return true;
  if (/^[0-9]+$/.test(p) && ('0123456789012345678901234567890123456789'.indexOf(p) >= 0 || '9876543210987654321098765432109876543210'.indexOf(p) >= 0)) return true;
  if (COMMON.indexOf(p) >= 0) return true;
  return !!login && p === String(login).trim().toLowerCase();
}

/** What a coach's password must be, as the project's Supabase settings ask («Minimum password length», «Letters and digits»). */
export var COACH_PASSWORD_RULE = 'не короче 10 символов, латинские буквы и цифры';
/** Is this new password of a coach good enough to send? @param {string} pass */
export function coachPasswordOk(pass) { var p = String(pass || ''); return p.length >= 10 && /[A-Za-z]/.test(p) && /[0-9]/.test(p); }

/** Checks a login and a password before sending them: error code or ''. */
export function checkLogin(login, pass, pass2) {
  if (!String(login || '').trim()) return 'no_login';
  if (!/^[a-zA-Z0-9]{3,30}$/.test(String(login || '').trim())) return 'bad_login';
  if (String(pass || '').length < 8 || String(pass).length > 72) return 'bad_password';
  if (weakPassword(pass, login)) return 'weak_password';
  if (pass2 !== undefined && pass !== pass2) return 'password_mismatch';
  return '';
}
export function errorText(code, fallback) {
  return ERRORS[code] || fallback || 'Ошибка: ' + (code || 'неизвестная');
}
