// End-to-end tests on the production build (npm run build first; CI does it).
// Locally the installed Microsoft Edge is used (no 150 MB browser download);
// in CI Playwright's own Chromium is installed.
// The 'webkit' project (Safari's engine: students on iPhones) runs only when asked:
//   npx playwright install webkit   (one-time download into the user profile, no admin rights)
//   npm run e2e:webkit
import { defineConfig, devices } from '@playwright/test';

// E2E_PORT: another port when 4174 is busy (e.g. a second working copy runs its tests)
const PORT = Number(process.env.E2E_PORT) || 4174;
export default defineConfig({
  testDir: 'e2e',
  timeout: 60000,
  expect: { timeout: 15000 },
  retries: process.env.CI ? 1 : 0,
  workers: 1,
  reporter: process.env.CI ? [['list'], ['html', { open: 'never' }]] : 'list',
  use: {
    baseURL: 'http://127.0.0.1:' + PORT + '/',
    trace: 'retain-on-failure'
    // channel 'msedge' is set per Chromium project below; WebKit has no such channel
  },
  projects: [
    { name: 'desktop', use: { ...devices['Desktop Chrome'], ...(process.env.CI ? {} : { channel: 'msedge' }) }, testIgnore: /screenshots/ },
    { name: 'screenshots', use: { ...(process.env.CI ? {} : { channel: 'msedge' }) }, testMatch: /screenshots/ },
    // Safari's engine; the main flows, the lesson (with the coach's drawing and the student's controls), the phone layout and a photo in «Диаграмма» (scan import is Chromium-only)
    { name: 'webkit', use: { ...devices['Desktop Safari'] }, testMatch: /(app|leaders|live|live-draw|live-student|record|coach|groups|groups-sets|sections|diagram-photo|play|play-modes|play-consult|scan-text|phone-fixes)\.spec/ }
  ],
  webServer: {
    // serves dist/ on loopback only
    command: 'npx vite preview --host 127.0.0.1 --port ' + PORT + ' --strictPort',
    url: 'http://127.0.0.1:' + PORT + '/',
    reuseExistingServer: false,
    timeout: 60000
  }
});
