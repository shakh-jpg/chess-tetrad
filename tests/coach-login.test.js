// Coach e-mail sign-in: e-mail normalisation, an already registered e-mail at sign-up, «Забыли пароль?»
// (the reset e-mail, the link back in the same or another browser, the new password).
import { describe, it, expect } from 'vitest';
import { createApi } from '../src/sync/api.js';
import { readAuthLanding, cleanAuthUrl, normEmail, signUpExisting } from '../src/sync/auth-landing.js';

function authClient(over) {
  const calls = [];
  const auth = {
    getSession: async () => ({ data: { session: null } }),
    signInWithPassword: async (a) => { calls.push(['password', a]); return { data: {}, error: null }; },
    signUp: async (a) => { calls.push(['signup', a]); return { data: {}, error: null }; },
    signInWithOtp: async (a) => { calls.push(['otp', a]); return { data: {}, error: null }; },
    resetPasswordForEmail: async (e, o) => { calls.push(['reset', e, o]); return { data: {}, error: null }; },
    verifyOtp: async (a) => { calls.push(['verify', a]); return { data: { session: { user: { id: 'u' } } }, error: null }; },
    updateUser: async (a) => { calls.push(['update', a]); return { data: { user: { id: 'u' } }, error: null }; }
  };
  return { calls, rpc: async () => ({ data: { ok: true }, error: null }), auth: Object.assign(auth, over || {}) };
}

describe('e-mail and password as typed', () => {
  it('the e-mail is trimmed and lower-cased before every auth call; the password is never trimmed', async () => {
    const c = authClient();
    const api = createApi(c, { redirectTo: 'https://x.test/app/' });
    const E = '  Coach.Name@Gmail.COM ', P = ' pass word 1 ';
    await api.coachSignIn(E, P);
    await api.coachSignUp(E, P);
    await api.sendMagicLink(E);
    await api.resetPassword(E);
    expect(c.calls[0]).toEqual(['password', { email: 'coach.name@gmail.com', password: P }]);
    expect(c.calls[1][1]).toMatchObject({ email: 'coach.name@gmail.com', password: P });
    expect(c.calls[2][1].email).toBe('coach.name@gmail.com');
    expect(c.calls[3][1]).toBe('coach.name@gmail.com');
    expect(normEmail(null)).toBe('');
  });
});

describe('sign-up for an e-mail that is already registered', () => {
  it('Supabase (Confirm email on) answers with a stand-in user without identities', () => {
    expect(signUpExisting({ user: { id: 'x', identities: [] }, session: null })).toBe(true);
    expect(signUpExisting({ user: { id: 'x', identities: [{ provider: 'email' }] }, session: null })).toBe(false);
    expect(signUpExisting({ user: { id: 'x' }, session: null })).toBe(false); // older servers: no list, not decided
    expect(signUpExisting(null)).toBe(false);
  });
});

describe('«Забыли пароль?»', () => {
  it('the reset e-mail links back to the app with the reset mark; with CAPTCHA it carries a token', async () => {
    const c = authClient();
    await createApi(c, { redirectTo: 'https://x.test/app/' }).resetPassword('a@b.kz');
    expect(c.calls[0]).toEqual(['reset', 'a@b.kz', { redirectTo: 'https://x.test/app/?reset=1' }]);
    const c2 = authClient();
    await createApi(c2, { redirectTo: 'https://x.test/app/', captcha: async () => 'tok' }).resetPassword('a@b.kz');
    expect(c2.calls[0][2]).toEqual({ redirectTo: 'https://x.test/app/?reset=1', captchaToken: 'tok' });
  });
  it('the token-hash link is verified (any browser), then the new password is saved', async () => {
    const c = authClient();
    const api = createApi(c, {});
    await api.verifyEmailLink('pkce_abcdef0123456789', 'recovery');
    await api.setPassword(' new pass 1 ');
    expect(c.calls).toEqual([['verify', { token_hash: 'pkce_abcdef0123456789', type: 'recovery' }], ['update', { password: ' new pass 1 ' }]]);
  });
  it('errors keep their code (same_password, weak_password, otp_expired)', async () => {
    const c = authClient({ updateUser: async () => ({ data: null, error: { message: 'New password should be different from the old password.', code: 'same_password' } }) });
    await expect(createApi(c, {}).setPassword('password1')).rejects.toMatchObject({ code: 'same_password' });
  });
});

describe('the link back from an e-mail', () => {
  it('reads the token-hash link, the PKCE code, our reset mark and errors', () => {
    expect(readAuthLanding('?token_hash=pkce_abc123def456&type=recovery', '')).toEqual({ kind: 'token', tokenHash: 'pkce_abc123def456', type: 'recovery', reset: true });
    expect(readAuthLanding('?token_hash=abc123def456&type=signup', '#/profile')).toEqual({ kind: 'token', tokenHash: 'abc123def456', type: 'signup', reset: false });
    expect(readAuthLanding('?reset=1&code=0b6f-11', '')).toEqual({ kind: 'code', reset: true });
    expect(readAuthLanding('?code=0b6f-11', '')).toEqual({ kind: 'code', reset: false });
    expect(readAuthLanding('?reset=1', '#error=access_denied&error_code=otp_expired&error_description=Email+link+is+invalid+or+has+expired')).toEqual({ kind: 'error', reset: true, expired: true });
    expect(readAuthLanding('?error=access_denied&error_description=x', '')).toMatchObject({ kind: 'error', reset: false });
  });
  it('ignores ordinary addresses and odd values', () => {
    expect(readAuthLanding('', '')).toBe(null);
    expect(readAuthLanding('', '#/students')).toBe(null);
    expect(readAuthLanding('', '#coach-invite=AbCdEfGhIjKlMnOpQrStUvWx')).toBe(null);
    expect(readAuthLanding('?as=coach', '')).toBe(null);
    expect(readAuthLanding('?token_hash=abc123def456&type=sms', '')).toBe(null); // not an e-mail type
    expect(readAuthLanding('?token_hash=<script>&type=recovery', '')).toBe(null);
  });
  it('the sign-in parameters leave the address; others and the section stay', () => {
    expect(cleanAuthUrl('?token_hash=abc&type=recovery', '')).toEqual({ search: '', hash: '' });
    expect(cleanAuthUrl('?x=1&code=abc&reset=1', '#/profile')).toEqual({ search: '?x=1', hash: '#/profile' });
    expect(cleanAuthUrl('?reset=1', '#error=access_denied&error_code=otp_expired')).toEqual({ search: '', hash: '#/profile' });
  });
});
