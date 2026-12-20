/* Service worker of "Шахматная тетрадь" (generated at build time by scripts/pwa-plugin.mjs).
 * Precaches the whole app (shell, Stockfish, pdf.js, fonts, icons) so it works offline.
 * Lookups use ignoreVary: hosts send Vary (Origin, Accept-Encoding) that would make
 * precached entries miss for module/CORS-mode requests (seen with pdf.js chunks offline).
 * Strategy: cache-first for precached files; navigations to the app get the cached index.html,
 * to another page of the site (rules.html) that page;
 * other same-origin GET requests are cached at runtime. Nothing cross-origin is cached. */
var VERSION = '__VERSION__';
var PRECACHE = 'tetrad-precache-' + VERSION;
// files cached on first use: a cache per version of the files whose names do not change with the
// content (ocr/, pdfjs/wasm/), so an update of pdf.js or OCR is never mixed with an old copy
var RUNTIME = 'tetrad-runtime-__RUNTIME_VERSION__';
var RUNTIME_FILES = __RUNTIME_FILES__;
var ASSETS = __ASSETS__;

self.addEventListener('install', function (event) {
  event.waitUntil(caches.open(PRECACHE).then(function (c) {
    return c.addAll(ASSETS.map(function (a) { return new Request(a, { cache: 'reload' }); }));
  }));
});

self.addEventListener('activate', function (event) {
  event.waitUntil(caches.keys().then(function (keys) {
    // older precaches and older runtime caches (also the unversioned 'tetrad-runtime' of earlier builds)
    return Promise.all(keys.filter(function (k) {
      return (k.indexOf('tetrad-precache-') === 0 && k !== PRECACHE) || (k.indexOf('tetrad-runtime') === 0 && k !== RUNTIME);
    }).map(function (k) { return caches.delete(k); }));
  }).then(pruneRuntime).then(function () { return self.clients.claim(); }));
});

// files of older builds (chunks with other hashes) leave the runtime cache
function pruneRuntime() {
  var known = {};
  RUNTIME_FILES.forEach(function (f) { known[new URL(f, self.registration.scope).pathname] = true; });
  return caches.open(RUNTIME).then(function (c) {
    return c.keys().then(function (reqs) {
      return Promise.all(reqs.filter(function (r) { return !known[new URL(r.url).pathname]; }).map(function (r) { return c.delete(r); }));
    });
  });
}

self.addEventListener('message', function (event) {
  if (event.data === 'skipWaiting') self.skipWaiting();
});

self.addEventListener('fetch', function (event) {
  var req = event.request;
  if (req.method !== 'GET') return;
  var url = new URL(req.url);
  if (url.origin !== self.location.origin) return;
  if (req.mode === 'navigate') {
    var scope = new URL(self.registration.scope).pathname;
    var app = function () {
      return caches.match('./index.html', { cacheName: PRECACHE, ignoreVary: true }).then(function (r) { return r || fetch(req); });
    };
    // the app itself (scope root, index.html) gets the cached shell; another page of the site
    // (rules.html) is that page: from the cache or the network, the app only when offline without it
    if (url.pathname === scope || url.pathname === scope + 'index.html') { event.respondWith(app()); return; }
    event.respondWith(caches.match(req, { ignoreSearch: true, ignoreVary: true }).then(function (hit) {
      return hit || fetch(req).catch(app);
    }));
    return;
  }
  event.respondWith(caches.match(req, { ignoreSearch: true, ignoreVary: true }).then(function (hit) {
    if (hit) return hit;
    return fetch(req).then(function (res) {
      if (res && res.ok && res.type === 'basic') {
        var copy = res.clone();
        caches.open(RUNTIME).then(function (c) { c.put(req, copy); });
      }
      return res;
    });
  }));
});
