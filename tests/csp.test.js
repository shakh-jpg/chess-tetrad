// Content-Security-Policy of the built app (scripts/csp-plugin.mjs).
import { describe, it, expect } from 'vitest';
import { cspFor } from '../scripts/csp-plugin.mjs';

const dir = (p, name) => (p.split('; ').find((d) => d.startsWith(name + ' ')) || '').split(' ').slice(1);

describe('CSP', () => {
  it('no inline scripts, no eval, no foreign scripts; WebAssembly allowed', () => {
    const p = cspFor({});
    expect(dir(p, 'script-src')).toEqual(["'self'", "'wasm-unsafe-eval'"]);
    expect(p).not.toContain("'unsafe-eval'");
    expect(dir(p, 'object-src')).toEqual(["'none'"]);
    expect(dir(p, 'base-uri')).toEqual(["'self'"]);
    expect(dir(p, 'worker-src')).toEqual(["'self'"]);
    expect(dir(p, 'connect-src')).toEqual(["'self'"]);
    // Vite inlines small font files into the CSS as data: URLs
    expect(dir(p, 'font-src')).toEqual(["'self'", 'data:']);
  });
  it('the cloud of this build only (https and wss for Realtime)', () => {
    const p = cspFor({ VITE_SUPABASE_URL: 'https://abcdefgh.supabase.co/' });
    expect(dir(p, 'connect-src')).toEqual(["'self'", 'https://abcdefgh.supabase.co', 'wss://abcdefgh.supabase.co']);
    expect(dir(cspFor({ VITE_SUPABASE_URL: 'https://evil.example.com' }), 'connect-src')).toEqual(["'self'"]);
  });
  it('CAPTCHA hosts only when it is switched on', () => {
    expect(dir(cspFor({ VITE_CAPTCHA_PROVIDER: 'turnstile' }), 'frame-src')).toEqual(["'none'"]);
    const p = cspFor({ VITE_CAPTCHA_PROVIDER: 'turnstile', VITE_CAPTCHA_SITE_KEY: '0x4AAA' });
    expect(dir(p, 'script-src')).toContain('https://challenges.cloudflare.com');
    expect(dir(p, 'frame-src')).toEqual(['https://challenges.cloudflare.com']);
  });
});
