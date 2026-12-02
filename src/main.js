// Entry point.
import './fonts.css';
import './styles.css';
import { start, openModal, appContext, setProgressHook, setAttemptHook, setGamesHook, setLiveCloud } from './ui/app.js';
import { initShell, nav } from './ui/shell.js';
import { initInstall, registerSW } from './pwa/pwa.js';
import { initAccount } from './ui/account.js';
import { maybeRemindBackup } from './ui/backup-reminder.js';
import { CONFIG } from './sync/config.js';
import { createTopics } from './ui/topics.js';
import { lsGet } from './ui/util.js';

// Sections (#/tetrad, #/add, …) first, so the right one is on screen while the library loads.
initShell();
// End-to-end tests of the lesson inject a test backend with a role (window.__tetradLiveTest);
// the sections follow it as they follow the real account. Changes only that test page.
var liveTest = typeof window !== 'undefined' && window.__tetradLiveTest;
if (liveTest && typeof liveTest === 'object' && liveTest.bus && (liveTest.role === 'coach' || liveTest.role === 'student')) nav.setRole(liveTest.role, liveTest.profile || null);
// Local preview of coach-only screens without the cloud (prototype «Темы»): `npm run dev`, then
// http://127.0.0.1:5173/?as=coach . Only in the dev server: import.meta.env.DEV is false in the
// production build, so this whole branch is removed from dist/ (checked by e2e/topics.spec.js).
if (import.meta.env.DEV && /[?&]as=coach(?:&|$)/.test(location.search)) nav.setRole('coach', { display_name: 'Тренер (прототип)' });

start().then(function () {
  // Cloud accounts and sync (stage 4). Without VITE_SUPABASE_* the app stays fully local.
  var ctx = appContext();
  var account = initAccount(ctx);
  setProgressHook(account.onProgress);
  setAttemptHook(account.onAttempt);
  setGamesHook(account.onGame);
  // «Темы» (coach): curriculum by levels, stored on this device
  var topics = createTopics({ S: ctx.S, Store: ctx.Store, toast: ctx.toast, openModal: ctx.openModal, openItem: ctx.openItem, openBook: ctx.openBook, nav: nav, assign: account.assign });
  nav.onShow('topics', function () { topics.show(); });
  // Online lesson (stage 5): needs the cloud account; hidden without it.
  if (account.cloud) setLiveCloud(account.cloud);
  // Backup reminder (every 14 days) when the library lives only in this browser.
  setTimeout(function () {
    maybeRemindBackup({ books: ctx.S.books, cloud: CONFIG.enabled && !!lsGet('st.cloud', false), makeBackup: ctx.exportBackup });
  }, 3000);
});
initInstall(openModal);
// The service worker exists only in the production build (dist/sw.js).
if (import.meta.env.PROD) registerSW('./sw.js');
