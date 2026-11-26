// Content-Security-Policy for the built app, as a <meta http-equiv> tag (GitHub Pages cannot send
// HTTP headers). A second layer behind escaping (ui/util.js esc): even if some text from a book, a PGN
// or the cloud ever became markup, the browser would not run an inline script or a script from
// another site. Only for `vite build`: the dev server (hot reload) is left without it.
//
// What the app needs, and why:
//   script-src 'self' 'wasm-unsafe-eval'  Stockfish, onnxruntime (SquareNet), DjVu and OCR are WebAssembly;
//                                         no eval of JavaScript (pdf.js runs with isEvalSupported: false)
//   worker-src 'self'                     engine, scan, pdf.js and OCR workers are files of the app
//   connect-src 'self' + Supabase         the cloud of this build only (https + wss for Realtime)
//   img-src 'self' data: blob:            pictures pasted into «Диаграмма», scanned pages
//   style-src 'self' 'unsafe-inline'      style="" attributes (bars, widths) set by the app
//   font-src 'self' data:                 small font files are inlined into the CSS by Vite
//   CAPTCHA (when switched on)            the provider's script and frame
// Not possible in a meta tag (and not needed for a static site): frame-ancestors, report-uri, sandbox.

var CAPTCHA_HOSTS = {
  turnstile: ['https://challenges.cloudflare.com'],
  hcaptcha: ['https://hcaptcha.com', 'https://*.hcaptcha.com']
};

/**
 * The policy for a build with these variables (import.meta.env / process.env).
 * @param {Record<string, string|undefined>} env
 */
export function cspFor(env) {
  env = env || {};
  var url = String(env.VITE_SUPABASE_URL || '').trim().replace(/\/$/, '');
  var cloud = /^https:\/\/[a-z0-9-]+\.supabase\.co$/i.test(url) ? [url, url.replace(/^https:/, 'wss:')] : [];
  var provider = String(env.VITE_CAPTCHA_PROVIDER || '').trim().toLowerCase();
  var captcha = String(env.VITE_CAPTCHA_SITE_KEY || '').trim() && CAPTCHA_HOSTS[provider] ? CAPTCHA_HOSTS[provider] : [];
  var d = [
    ["default-src", ["'self'"]],
    ['script-src', ["'self'", "'wasm-unsafe-eval'"].concat(captcha)],
    ['worker-src', ["'self'"]],
    ['connect-src', ["'self'"].concat(cloud, captcha)],
    ['img-src', ["'self'", 'data:', 'blob:']],
    ['style-src', ["'self'", "'unsafe-inline'"]],
    ['font-src', ["'self'", 'data:']],
    ['frame-src', captcha.length ? captcha : ["'none'"]],
    ['object-src', ["'none'"]],
    ['base-uri', ["'self'"]],
    ['form-action', ["'self'"]],
    ['manifest-src', ["'self'"]]
  ];
  return d.map(function (x) { return x[0] + ' ' + x[1].join(' '); }).join('; ');
}

export default function cspPlugin() {
  var env = {};
  return {
    name: 'tetrad-csp',
    apply: 'build',
    configResolved: function (c) { env = Object.assign({}, process.env, c.env); },
    transformIndexHtml: function () {
      return [{ tag: 'meta', attrs: { 'http-equiv': 'Content-Security-Policy', content: cspFor(env) }, injectTo: 'head-prepend' }];
    }
  };
}
