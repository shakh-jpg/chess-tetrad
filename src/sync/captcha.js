// @ts-check
// Optional CAPTCHA for Supabase sign-in (anonymous student sign-in, coach's password / sign-up /
// magic link): Cloudflare Turnstile or hCaptcha. OFF unless both build variables are set:
//   VITE_CAPTCHA_PROVIDER = turnstile | hcaptcha
//   VITE_CAPTCHA_SITE_KEY = the PUBLIC site key of the widget
// The secret key goes only into Supabase (Authentication → Attack Protection), never here.
// The provider's script is loaded only when a sign-in actually needs a token.

/** @typedef {{provider: ''|'turnstile'|'hcaptcha', siteKey: string, enabled: boolean}} CaptchaConfig */

var SCRIPTS = {
  turnstile: 'https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit',
  hcaptcha: 'https://js.hcaptcha.com/1/api.js?render=explicit&recaptchacompat=off'
};

/**
 * @param {Record<string, any>} [env]
 * @returns {CaptchaConfig}
 */
export function readCaptchaConfig(env) {
  /** @type {Record<string, any>} */
  var e = env || (typeof import.meta !== 'undefined' && /** @type {any} */ (import.meta).env) || {};
  var p = String(e.VITE_CAPTCHA_PROVIDER || '').trim().toLowerCase();
  var key = String(e.VITE_CAPTCHA_SITE_KEY || '').trim();
  /** @type {''|'turnstile'|'hcaptcha'} */
  var provider = p === 'turnstile' || p === 'hcaptcha' ? p : '';
  var enabled = !!provider && /^[A-Za-z0-9_-]{10,100}$/.test(key);
  return { provider: enabled ? provider : '', siteKey: enabled ? key : '', enabled: enabled };
}

export var CAPTCHA = readCaptchaConfig();

/** @type {Record<string, Promise<any>>} */
var loading = {};
/** @param {string} provider */
function loadProvider(provider) {
  var g = /** @type {any} */ (window);
  var name = provider === 'turnstile' ? 'turnstile' : 'hcaptcha';
  if (g[name]) return Promise.resolve(g[name]);
  if (!loading[provider]) {
    loading[provider] = new Promise(function (resolve, reject) {
      var s = document.createElement('script');
      s.src = SCRIPTS[provider]; s.async = true; s.defer = true;
      s.onload = function () { var t = 0; (function wait() { if (g[name]) resolve(g[name]); else if (++t > 100) reject(new Error('captcha_load')); else setTimeout(wait, 50); })(); };
      s.onerror = function () { delete loading[provider]; reject(new Error('captcha_load')); };
      document.head.appendChild(s);
    });
  }
  return loading[provider];
}

/**
 * Shows the check in a small dialog and resolves with a one-time token.
 * @param {CaptchaConfig} cfg
 * @param {{openModal: (html: string, cls?: string) => any, load?: (provider: string) => Promise<any>}} deps
 * @returns {Promise<string>}
 */
export function getCaptchaToken(cfg, deps) {
  if (!cfg || !cfg.enabled) return Promise.reject(new Error('captcha_off'));
  var load = deps.load || loadProvider;
  return new Promise(function (resolve, reject) {
    var done = false;
    var m = deps.openModal('<h3>Проверка</h3><p class="hint-note">Подтвердите, что вы не робот. Это защищает облако учеников от спама.</p>' +
      '<div class="captcha-box" id="captcha-box"><p class="hint-note">Загружаю проверку…</p></div>' +
      '<div class="modal-act"><button class="btn" data-close>Отмена</button></div>');
    m.onclose = function () { if (!done) { done = true; reject(new Error('captcha_cancelled')); } };
    var box = m.el.querySelector('#captcha-box');
    function finish(token) { if (done) return; done = true; m.close(); resolve(token); }
    function fail(e) { if (done) return; box.innerHTML = '<p class="status bad">Проверка не загрузилась. Проверьте интернет и попробуйте ещё раз.</p>'; done = true; reject(e || new Error('captcha_failed')); }
    load(cfg.provider).then(function (lib) {
      box.innerHTML = '';
      var holder = document.createElement('div');
      box.appendChild(holder);
      var opts = { sitekey: cfg.siteKey, callback: finish, 'error-callback': function () { fail(new Error('captcha_failed')); } };
      if (cfg.provider === 'turnstile') lib.render(holder, Object.assign({ language: 'ru', 'expired-callback': function () {} }, opts));
      else lib.render(holder, Object.assign({ hl: 'ru' }, opts));
    }, fail);
  });
}

/** Error text for the sign-in screens. */
export function captchaErrorText(e) {
  var m = String((e && e.message) || e || '');
  if (/captcha_cancelled/.test(m)) return 'Проверка отменена. Нажмите кнопку ещё раз.';
  if (/captcha_load|captcha_failed/.test(m)) return 'Проверка «я не робот» не загрузилась. Проверьте интернет и попробуйте ещё раз.';
  if (/captcha/i.test(m)) return 'Облако не приняло проверку «я не робот». Попробуйте ещё раз.';
  return '';
}
