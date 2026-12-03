// @vitest-environment happy-dom
// CAPTCHA (stage 6): off by default, switched on only by build variables; tokens reach Supabase.
import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { readCaptchaConfig, getCaptchaToken, captchaErrorText, CAPTCHA } from '../src/sync/captcha.js';
import { createApi } from '../src/sync/api.js';

function authClient() {
  const calls = [];
  let session = null;
  return {
    calls,
    rpc: async (fn) => { calls.push(['rpc', fn]); return { data: { ok: true }, error: null }; },
    auth: {
      getSession: async () => ({ data: { session } }),
      signInAnonymously: async (arg) => { calls.push(['anon', arg]); session = { user: { id: 'a' } }; return { data: { session }, error: null }; },
      signInWithPassword: async (arg) => { calls.push(['password', arg]); return { data: {}, error: null }; },
      signUp: async (arg) => { calls.push(['signup', arg]); return { data: {}, error: null }; },
      signInWithOtp: async (arg) => { calls.push(['otp', arg]); return { data: {}, error: null }; },
      updateUser: async (arg) => { calls.push(['update', arg]); return { data: {}, error: null }; }
    },
    setSession: (s) => { session = s; }
  };
}

describe('configuration', () => {
  it('is off without variables (the default build)', () => {
    expect(readCaptchaConfig({})).toEqual({ provider: '', siteKey: '', enabled: false });
    expect(CAPTCHA.enabled).toBe(false);
  });
  it('needs a known provider and a plausible site key', () => {
    expect(readCaptchaConfig({ VITE_CAPTCHA_PROVIDER: 'Turnstile', VITE_CAPTCHA_SITE_KEY: '0x4AAAAAAAAAAAAAAAAAAAAA' })).toEqual({ provider: 'turnstile', siteKey: '0x4AAAAAAAAAAAAAAAAAAAAA', enabled: true });
    expect(readCaptchaConfig({ VITE_CAPTCHA_PROVIDER: 'hcaptcha', VITE_CAPTCHA_SITE_KEY: '10000000-ffff-ffff-ffff-000000000001' }).enabled).toBe(true);
    expect(readCaptchaConfig({ VITE_CAPTCHA_PROVIDER: 'recaptcha', VITE_CAPTCHA_SITE_KEY: '0x4AAAAAAAAAAAAAAAAAAAAA' }).enabled).toBe(false);
    expect(readCaptchaConfig({ VITE_CAPTCHA_PROVIDER: 'turnstile', VITE_CAPTCHA_SITE_KEY: '' }).enabled).toBe(false);
    expect(readCaptchaConfig({ VITE_CAPTCHA_PROVIDER: 'turnstile', VITE_CAPTCHA_SITE_KEY: '<script>' }).enabled).toBe(false);
  });
  it('no keys in the repository: .env.example and the deploy workflow keep them empty / in GitHub variables', () => {
    const ex = fs.readFileSync(path.join(process.cwd(), '.env.example'), 'utf8');
    expect(ex).toMatch(/^VITE_CAPTCHA_PROVIDER=$/m);
    expect(ex).toMatch(/^VITE_CAPTCHA_SITE_KEY=$/m);
    const wf = fs.readFileSync(path.join(process.cwd(), '.github', 'workflows', 'deploy.yml'), 'utf8');
    expect(wf).toMatch(/VITE_CAPTCHA_SITE_KEY: \$\{\{ vars\.CAPTCHA_SITE_KEY \}\}/);
    expect(wf).not.toMatch(/0x4A|secret_key|CAPTCHA_SECRET/i);
  });
});

describe('Supabase calls', () => {
  it('without CAPTCHA nothing changes (no captchaToken anywhere)', async () => {
    const c = authClient();
    const api = createApi(c, { redirectTo: 'https://x.test/' });
    await api.studentJoin('ABCD-EFGH-JKMN');
    await api.coachSignIn('c@example.com', 'p');
    await api.coachSignUp('c@example.com', 'password1');
    await api.sendMagicLink('c@example.com');
    expect(JSON.stringify(c.calls)).not.toContain('captchaToken');
    expect(c.calls[0]).toEqual(['anon', undefined]);
  });
  it('with CAPTCHA every sign-in gets a fresh token', async () => {
    const c = authClient();
    let n = 0;
    const api = createApi(c, { redirectTo: 'https://x.test/', captcha: async () => 'tok' + (++n) });
    await api.studentLogin('arman', 'password1');
    await api.coachSignIn('c@example.com', 'p');
    await api.coachSignUp('c@example.com', 'password1');
    await api.sendMagicLink('c@example.com');
    const auth = c.calls.filter((x) => x[0] !== 'rpc');
    expect(auth.map((x) => [x[0], x[1].options.captchaToken])).toEqual([['anon', 'tok1'], ['password', 'tok2'], ['signup', 'tok3'], ['otp', 'tok4']]);
    expect(auth[2][1].options.emailRedirectTo).toBe('https://x.test/');
    expect(auth[3][1].options.shouldCreateUser).toBe(true);
  });
  it('a cancelled check is reported, the code is not sent', async () => {
    const c = authClient();
    const api = createApi(c, { captcha: async () => { throw new Error('captcha_cancelled'); } });
    expect(await api.studentJoin('ABCD-EFGH-JKMN')).toMatchObject({ ok: false, error: 'captcha' });
    expect(c.calls.some((x) => x[0] === 'rpc')).toBe(false);
    expect(captchaErrorText(new Error('captcha_cancelled'))).toMatch(/отменена/);
    expect(captchaErrorText({ message: 'captcha protection: request disallowed (no captcha response)' })).toMatch(/не приняло/);
    expect(captchaErrorText(new Error('Failed to fetch'))).toBe('');
  });
  it('a coach invitation goes into the new account (any browser may open the e-mail) and is dropped once spent', async () => {
    const c = authClient();
    const api = createApi(c, { redirectTo: 'https://x.test/' });
    const T = 'AbCdEfGhIjKlMnOpQrStUvWxYz012345';
    await api.coachSignUp('c@example.com', 'password1', T);
    await api.sendMagicLink('c@example.com', T);
    await api.coachSignUp('d@example.com', 'password1');
    const auth = c.calls.filter((x) => x[0] !== 'rpc');
    expect(auth[0][1].options.data).toEqual({ coach_invite: T });
    expect(auth[0][1].options.emailRedirectTo).toBe('https://x.test/');
    expect(auth[1][1].options.data).toEqual({ coach_invite: T });
    expect(auth[2][1].options.data).toBe(undefined);
    expect(await api.accountInvite()).toBe(null);
    c.setSession({ user: { id: 'u', user_metadata: { coach_invite: T } } });
    expect(await api.accountInvite()).toBe(T);
    await api.dropAccountInvite();
    expect(c.calls.at(-1)).toEqual(['update', { data: { coach_invite: null } }]);
  });
});

describe('the check dialog', () => {
  function modal() {
    const back = document.createElement('div');
    return (html) => {
      back.innerHTML = '<div>' + html + '</div>';
      document.body.appendChild(back);
      const api = { el: back.firstChild, close: () => { back.remove(); if (api.onclose) api.onclose(); } };
      back.querySelector('[data-close]').addEventListener('click', api.close);
      return api;
    };
  }
  const cfg = { provider: 'turnstile', siteKey: '0x4AAAAAAAAAAAAAAAAAAAAA', enabled: true };
  it('renders the widget with the site key and resolves with its token', async () => {
    let seen;
    const lib = { render: (el, o) => { seen = o; setTimeout(() => o.callback('TOKEN'), 0); } };
    const t = await getCaptchaToken(cfg, { openModal: modal(), load: async (p) => { expect(p).toBe('turnstile'); return lib; } });
    expect(t).toBe('TOKEN');
    expect(seen.sitekey).toBe(cfg.siteKey);
    expect(seen.language).toBe('ru');
    expect(document.querySelector('#captcha-box')).toBe(null); // dialog closed
  });
  it('closing the dialog cancels; a failed load rejects', async () => {
    const p = getCaptchaToken(cfg, { openModal: modal(), load: () => new Promise(() => {}) });
    document.querySelector('[data-close]').click();
    await expect(p).rejects.toThrow(/captcha_cancelled/);
    await expect(getCaptchaToken(cfg, { openModal: modal(), load: async () => { throw new Error('captcha_load'); } })).rejects.toThrow(/captcha_load/);
    await expect(getCaptchaToken({ enabled: false }, { openModal: modal() })).rejects.toThrow(/captcha_off/);
  });
});
