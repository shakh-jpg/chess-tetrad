// @ts-check
// What an e-mail link from Supabase brought the app back with (read once at start-up).
//   * ?code=…            the default (PKCE) link: supabase-js exchanges the code itself, but only in
//                        the browser that asked for the e-mail (it keeps the code verifier). Opened in
//                        another browser (an iPhone's Gmail opens its own) the code cannot be used.
//   * ?token_hash=…&type=…  an e-mail template that links here with the token hash (see
//                        reports/2026-12-04_coach_login.md): the app verifies it with verifyOtp, which
//                        works in any browser.
//   * error_code=… / error_description=…  (query or hash) an expired or already used link.
// ?reset=1 is our own mark on the «Забыли пароль?» link (redirectTo), so that a reset link opened in
// another browser gets its own message.

var TYPES = ['recovery', 'signup', 'magiclink', 'email', 'invite', 'email_change'];
var OURS = ['code', 'token_hash', 'type', 'reset', 'error', 'error_code', 'error_description'];

/**
 * @typedef {{ kind: 'token', tokenHash: string, type: string, reset: boolean }
 *   | { kind: 'code', reset: boolean }
 *   | { kind: 'error', reset: boolean, expired: boolean }} Landing
 */

/** @param {string} s '?a=1&b=2' or '#a=1' */
function params(s) {
  try { return new URLSearchParams(String(s || '').replace(/^[?#]/, '')); } catch (e) { return new URLSearchParams(); }
}

/**
 * @param {string} search location.search
 * @param {string} hash location.hash
 * @returns {Landing|null}
 */
export function readAuthLanding(search, hash) {
  var q = params(search), h = /^#\/|^#coach-invite=/.test(String(hash || '')) ? new URLSearchParams() : params(hash);
  var reset = q.get('reset') === '1' || q.get('type') === 'recovery';
  var err = q.get('error_code') || h.get('error_code') || q.get('error_description') || h.get('error_description') || q.get('error') || h.get('error');
  if (err) return { kind: 'error', reset: reset, expired: /expired|invalid|otp/i.test(err) };
  var th = q.get('token_hash'), type = q.get('type') || '';
  if (th && /^[A-Za-z0-9_-]{8,200}$/.test(th) && TYPES.indexOf(type) >= 0) return { kind: 'token', tokenHash: th, type: type, reset: type === 'recovery' };
  if (q.get('code')) return { kind: 'code', reset: reset };
  return null;
}

/**
 * The address without the sign-in parameters (the token must not stay in the history).
 * @param {string} search @param {string} hash
 * @returns {{search: string, hash: string}}
 */
export function cleanAuthUrl(search, hash) {
  var q = params(search);
  OURS.forEach(function (k) { q.delete(k); });
  var s = q.toString();
  var keepHash = /^#\/|^#coach-invite=/.test(String(hash || '')) || !hash;
  return { search: s ? '?' + s : '', hash: keepHash ? String(hash || '') : '#/profile' };
}

/** E-mail as Supabase keeps it: no spaces around, lower case (iPhone may capitalise the first letter). */
export function normEmail(email) { return String(email == null ? '' : email).trim().toLowerCase(); }

/**
 * signUp for an e-mail that is already registered: with «Confirm email» on, Supabase answers without
 * an error but with a stand-in user whose identities list is empty; nothing is sent, the password is
 * not changed.
 * @param {any} data the data of auth.signUp
 */
export function signUpExisting(data) {
  var u = data && data.user;
  return !!(u && Array.isArray(u.identities) && u.identities.length === 0);
}
