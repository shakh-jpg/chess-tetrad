// Client-side fixes of the security audit (reports/2026-12-13_security_audit.md).
import { describe, it, expect } from 'vitest';
import { checkLogin, weakPassword, errorText } from '../src/sync/code.js';
import { Samples } from '../src/recognition/samples.js';

describe('student password: easy-to-guess passwords are refused before sending', () => {
  it('runs of digits, one repeated symbol, well-known passwords and the login itself', () => {
    for (const p of ['12345678', '123456789', '87654321', '01234567', '11111111', 'aaaaaaaa', 'qwerty123', 'Password', 'ЙЦУКЕНГШ']) {
      expect(weakPassword(p, 'arman2014')).toBe(true);
    }
    expect(weakPassword('Arman2014', 'arman2014')).toBe(true);
    expect(checkLogin('arman2014', '12345678', '12345678')).toBe('weak_password');
    expect(errorText('weak_password')).toMatch(/легко угадать/);
  });
  it('ordinary passwords pass (the same rule as set_student_login on the server)', () => {
    for (const p of ['secret123', 'masha12345', 'konb4kf3', '12345679', '24681357']) expect(weakPassword(p, 'arman2014')).toBe(false);
    expect(checkLogin('arman2014', 'secret123', 'secret123')).toBe('');
  });
});

describe('recognition samples from a backup file', () => {
  const sample = { p: 'wN', e: Array.from({ length: 16 }, () => 0.25) };
  it('a "__proto__" key does not replace the prototype of the profiles object', () => {
    Samples.merge(JSON.parse('{"__proto__": [' + JSON.stringify(sample) + '], "Книга": [' + JSON.stringify(sample) + ']}'));
    expect(Samples.names()).toEqual(['Книга']);
    expect(Samples.count('Книга')).toBe(1);
    expect(Samples.count('length')).toBe(0);
    expect(Samples.count('__proto__')).toBe(0);
  });
  it('book names that are names of Object methods work as ordinary names', () => {
    expect(Samples.count('constructor')).toBe(0);
    expect(Samples.nnList('toString')).toEqual([]);
    Samples.merge({ constructor: [sample] });
    expect(Samples.count('constructor')).toBe(1);
  });
});
