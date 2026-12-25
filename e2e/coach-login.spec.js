// Coach e-mail sign-in with the fake cloud: the hints after a failed sign-in, an e-mail that is already
// registered, «Забыли пароль?» → the link back (any browser with the token-hash template; the default
// PKCE link in the same / another browser) → «Новый пароль» → coach; signed in but not a coach.
import { test, expect } from '@playwright/test';
import { openApp, fakeCloud } from './helpers.js';

const TOKEN = 'AbCdEfGhIjKlMnOpQrStUvWxYz012345';

// a signed-out visitor; opts: { signed, meta, role } of the fake account
async function account(page, opts) {
  await fakeCloud(page, 'none', { signedOut: true });
  await page.addInitScript((o) => {
    const a = window.__tetradCloudTest.api, log = window.__cloudLog;
    let role = o.role || 'none', signed = !!o.signed, meta = o.meta || {};
    a.session = async () => (signed ? { user: { id: 'u-1', email: 'friend@example.com', is_anonymous: false, user_metadata: meta } } : null);
    a.accountInvite = async () => (signed && typeof meta.coach_invite === 'string' ? meta.coach_invite : null);
    a.dropAccountInvite = async () => { log.push(['drop']); meta = {}; };
    a.whoami = async () => (role === 'coach' ? { role: 'coach', display_name: 'Друг' } : { role: 'none' });
    a.coachSignIn = async (e, p) => { log.push(['signIn', e, p]); if (p !== 'right-password') throw new Error('Invalid login credentials'); signed = true; return {}; };
    a.coachSignUp = async (e, p) => { log.push(['signUp', e, p]); return { user: { id: 'fake', identities: [] }, session: null }; };
    a.resetPassword = async (e) => { log.push(['reset', e]); return {}; };
    a.verifyEmailLink = async (h, t) => { log.push(['verify', h, t]); signed = true; return {}; };
    a.setPassword = async (p) => { log.push(['setPassword', p]); return {}; };
    a.becomeCoach = async () => { log.push(['becomeCoach']); return { ok: false, error: 'not_allowed' }; };
    a.acceptCoachInvite = async (t) => { log.push(['accept', t]); role = 'coach'; return { ok: true }; };
    a.isAdmin = async () => false;
  }, opts || {});
}
const log = (page) => page.evaluate(() => window.__cloudLog.filter((x) => x[0] !== 'overview'));
async function openAccount(page) {
  await page.locator('.secnav-i[data-sec="profile"]').click();
  await page.locator('#btn-account').click();
  await expect(page.locator('#acc-email')).toBeVisible();
}

test('a wrong password or an unknown e-mail: the hint says to register or to reset the password; the e-mail is normalised', async ({ page }) => {
  await account(page);
  const errors = await openApp(page);
  await openAccount(page);
  await expect(page.locator('#acc-in')).toHaveClass(/primary/); // no invitation: «Войти» first
  await page.locator('#acc-email').fill('  Friend@Example.COM ');
  await page.locator('#acc-pass').fill(' wrong pass ');
  await page.locator('#acc-in').click();
  const st = page.locator('#acc-coach-st');
  await expect(st).toContainText('Неверная почта или пароль.');
  await expect(st).toContainText('Если вы ещё не регистрировались — нажмите «Зарегистрироваться».');
  await expect(st).toContainText('нажмите «Забыли пароль?»');
  expect(await log(page)).toEqual([['signIn', 'friend@example.com', ' wrong pass ']]); // the password exactly as typed
  expect(errors).toEqual([]);
});

test('sign-up for an e-mail that is already registered: not «Письмо отправлено» but a clear line', async ({ page }) => {
  await account(page);
  const errors = await openApp(page);
  await openAccount(page);
  await page.locator('#acc-email').fill('friend@example.com');
  await page.locator('#acc-pass').fill('another-password-1');
  await page.locator('#acc-up').click();
  await expect(page.locator('#acc-coach-st')).toHaveText('Эта почта уже зарегистрирована. Войдите со своим паролем или нажмите «Забыли пароль?».');
  await expect(page.locator('#acc-coach-st')).not.toContainText('Письмо отправлено');
  expect(errors).toEqual([]);
});

test('signed in but not a coach and no invitation: one clear line with the e-mail', async ({ page }) => {
  await account(page);
  const errors = await openApp(page);
  await openAccount(page);
  await page.locator('#acc-email').fill('friend@example.com');
  await page.locator('#acc-pass').fill('right-password');
  await page.locator('#acc-in').click();
  await expect(page.locator('#acc-coach-st')).toHaveText('Вы вошли как friend@example.com, но вы ещё не тренер. Откройте ссылку-приглашение от администратора в этом браузере.');
  expect(errors).toEqual([]);
});

test('an invitation on this device: «Зарегистрироваться» is the main button', async ({ page }) => {
  await account(page);
  const errors = await openApp(page, './#coach-invite=' + TOKEN);
  await expect(page.locator('#acc-invited')).toBeVisible();
  await expect(page.locator('#acc-up')).toHaveClass(/primary/);
  await expect(page.locator('#acc-in')).not.toHaveClass(/primary/);
  expect(errors).toEqual([]);
});

test('«Забыли пароль?»: the e-mail, then the link (token-hash, any browser) → «Новый пароль» twice → coach by the invitation of the account', async ({ page }) => {
  await account(page, { meta: { coach_invite: TOKEN } });
  const errors = await openApp(page);
  await openAccount(page);
  await page.locator('#acc-forgot').click();
  await expect(page.locator('#acc-coach-st')).toContainText('Введите почту');
  await page.locator('#acc-email').fill(' Friend@example.com');
  await page.locator('#acc-forgot').click();
  await expect(page.locator('#acc-coach-st')).toContainText('Письмо для нового пароля отправлено на friend@example.com');
  expect(await log(page)).toEqual([['reset', 'friend@example.com']]);

  // the link from the e-mail (opened anywhere: the fake page is a new load)
  await page.goto('./?token_hash=pkce_0123456789abcdef&type=recovery');
  const dlg = page.locator('.modal', { has: page.locator('#np-1') });
  await expect(dlg).toBeVisible();
  expect(await page.evaluate(() => location.search)).toBe(''); // the token left the address bar
  await dlg.locator('#np-1').fill('new-password-1');
  await dlg.locator('#np-2').fill('new-password-2');
  await dlg.locator('#np-save').click();
  await expect(dlg.locator('#np-st')).toContainText('Пароли не совпадают');
  await dlg.locator('#np-1').fill('short');
  await dlg.locator('#np-2').fill('short');
  await dlg.locator('#np-save').click();
  await expect(dlg.locator('#np-st')).toContainText('не короче 10');
  await dlg.locator('#np-1').fill('new-password-1');
  await dlg.locator('#np-2').fill('new-password-1');
  await dlg.locator('#np-save').click();
  await expect(page.locator('.modal .status.good')).toContainText('Вы тренер');
  const l = await page.evaluate(() => window.__cloudLog.filter((x) => x[0] !== 'overview'));
  expect(l).toEqual([['verify', 'pkce_0123456789abcdef', 'recovery'], ['setPassword', 'new-password-1'], ['accept', TOKEN], ['drop']]);
  expect(errors).toEqual([]);
});

test('the default reset link: same browser → «Новый пароль»; another browser (no session) → a clear line', async ({ browser }) => {
  // same browser: supabase-js has already exchanged the code, the user is signed in
  let ctx = await browser.newContext();
  let page = await ctx.newPage();
  await account(page, { signed: true, role: 'coach' });
  let errors = await openApp(page, './?reset=1&code=abc-123');
  await expect(page.locator('#np-1')).toBeVisible();
  expect(await page.evaluate(() => location.search)).toBe('');
  await page.locator('#np-1').fill('new-password-1');
  await page.locator('#np-2').fill('new-password-1');
  await page.locator('#np-save').click();
  await expect(page.locator('.modal .status.good')).toContainText('Вы тренер'); // an existing coach: no become_coach needed
  expect((await log(page)).map((x) => x[0])).toEqual(['setPassword']);
  expect(errors).toEqual([]);
  await ctx.close();

  // another browser: the code cannot be used here
  ctx = await browser.newContext();
  page = await ctx.newPage();
  await account(page);
  errors = await openApp(page, './?reset=1&code=abc-123');
  await expect(page.locator('#acc-coach-st')).toContainText('открылась не в том браузере');
  await expect(page.locator('#np-1')).toHaveCount(0);
  expect(errors).toEqual([]);
  await ctx.close();
});

test('back from the confirmation link without an invitation: tries the old way, then says why it is not a coach', async ({ page }) => {
  await account(page, { signed: true });
  const errors = await openApp(page, './?code=abc-123');
  await expect(page.locator('#acc-coach-st')).toHaveText('Вы вошли как friend@example.com, но вы ещё не тренер. Откройте ссылку-приглашение от администратора в этом браузере.');
  expect(await log(page)).toEqual([['becomeCoach']]);
  expect(errors).toEqual([]);
});

test('an expired link: a clear line instead of silence', async ({ page }) => {
  await account(page);
  const errors = await openApp(page, './?reset=1#error=access_denied&error_code=otp_expired&error_description=Email+link+is+invalid+or+has+expired');
  await expect(page.locator('#acc-coach-st')).toContainText('устарела или уже использована');
  expect(await page.evaluate(() => location.hash)).toBe('#/profile');
  expect(errors).toEqual([]);
});
