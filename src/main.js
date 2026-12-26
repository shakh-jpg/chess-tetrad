// Entry point.
import './fonts.css';
import './styles.css';
import { start, openModal, appContext, setProgressHook, setAttemptHook, setGamesHook, setTasksHook, setLiveCloud } from './ui/app.js';
import { setTopicsCopy } from './ui/data-dialog.js';
import { initShell, nav } from './ui/shell.js';
import { initInstall, registerSW } from './pwa/pwa.js';
import { initAccount } from './ui/account.js';
import { maybeRemindBackup } from './ui/backup-reminder.js';
import { CONFIG } from './sync/config.js';
import { createTopics } from './ui/topics.js';
import { createTopicsCloud } from './topics/cloud.js';
import { captureInvite } from './ui/coach-invites.js';
import { lsGet } from './ui/util.js';

// A coach invitation link (#coach-invite=…) is remembered before the sections read the address.
captureInvite(window);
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
  if (account.loadLeaders) setTasksHook(account.loadLeaders);
  // «Темы» (coach): curriculum by levels, stored on this device and copied to the coach's other
  // devices through the cloud (when the 20261203 migration is applied)
  var topicsCloud = null;
  var topics = createTopics({ S: ctx.S, Store: ctx.Store, toast: ctx.toast, openModal: ctx.openModal, openItem: ctx.openItem, openBook: ctx.openBook, nav: nav, assign: account.assign,
    onSaved: function () { if (topicsCloud) topicsCloud.soon(); } });
  nav.onShow('topics', function () { topics.show(); if (topicsCloud) topicsCloud.sync(); });
  // «Темы» go into the library copy («Профиль → Данные») and come back from it
  setTopicsCopy({ get: topics.exportRecord, restore: topics.restore });
  if (account.coachApi) {
    topicsCloud = createTopicsCloud({ topics: topics, api: account.coachApi });
    account.onRole(function (role) { if (role === 'coach') topicsCloud.sync(); else topicsCloud.stop(); });
    window.addEventListener('online', function () { topicsCloud.sync(); });
    document.addEventListener('visibilitychange', function () { if (document.visibilityState === 'visible' && account.coachApi()) topicsCloud.sync(); });
  }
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
