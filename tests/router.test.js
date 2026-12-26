// Sections and their addresses (ui/router.js).
import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import { parseHash, toHash, resolve, tabsFor, allowed, defaultSection, tabOf, titleOf } from '../src/ui/router.js';

describe('sections by role', () => {
  it('coach: 6 tabs (with «Темы»); student: 4 tabs without coach tools; no account: 4 tabs («Играть» with the engine)', () => {
    expect(tabsFor('coach')).toEqual(['tetrad', 'add', 'play', 'students', 'topics', 'profile']);
    expect(tabsFor('student')).toEqual(['tasks', 'tetrad', 'play', 'profile']);
    expect(tabsFor('local')).toEqual(['tetrad', 'add', 'play', 'profile']);
    for (const r of ['coach', 'student', 'local']) expect(allowed(r, 'play')).toBe(true);
    expect(parseHash('#/play')).toEqual({ section: 'play' });
    expect(titleOf({ section: 'play' })).toBe('Играть');
  });
  it('the student opens «Задания» first, everybody else «Тетрадь»', () => {
    expect(defaultSection('student')).toBe('tasks');
    expect(defaultSection('coach')).toBe('tetrad');
    expect(defaultSection('local')).toBe('tetrad');
  });
  it('a student cannot open the coach sections by address', () => {
    expect(allowed('student', 'add')).toBe(false);
    expect(allowed('student', 'students')).toBe(false);
    expect(resolve({ section: 'students', id: 's1' }, 'student')).toEqual({ section: 'tasks' });
    expect(resolve({ section: 'add' }, 'student')).toEqual({ section: 'tasks' });
    // «Темы»: the coach only (not a student, not a device without an account)
    expect(allowed('student', 'topics')).toBe(false);
    expect(allowed('local', 'topics')).toBe(false);
    expect(allowed('coach', 'topics')).toBe(true);
    expect(resolve({ section: 'topics' }, 'student')).toEqual({ section: 'tasks' });
  });
  it('a coach has no «Задания»; «Новая партия» is for everybody', () => {
    expect(resolve({ section: 'tasks' }, 'coach')).toEqual({ section: 'tetrad' });
    for (const r of ['coach', 'student', 'local']) expect(allowed(r, 'new')).toBe(true);
  });
  it('without an account «Ученики» opens (it explains how to connect the cloud) but has no tab', () => {
    expect(allowed('local', 'students')).toBe(true);
    expect(tabsFor('local')).not.toContain('students');
  });
});

describe('addresses', () => {
  it('reads and writes #/section and #/students/<id>', () => {
    expect(parseHash('#/tetrad')).toEqual({ section: 'tetrad' });
    expect(parseHash('#/students/s1')).toEqual({ section: 'students', id: 's1' });
    expect(parseHash('#/students/a%20b/games')).toEqual({ section: 'students', id: 'a b', sub: 'games' });
    expect(toHash({ section: 'students', id: 'a b', sub: 'games' })).toBe('#/students/a%20b/games');
    expect(parseHash('#/tetrad/x/y')).toBe(null);
    expect(parseHash('#/students/')).toEqual({ section: 'students' });
    expect(toHash({ section: 'students', id: 'a b' })).toBe('#/students/a%20b');
    expect(parseHash(toHash({ section: 'students', id: 'a b' }))).toEqual({ section: 'students', id: 'a b' });
  });
  it('a hash that is not ours (old links, sign-in callbacks, junk) is not a route', () => {
    for (const h of ['', '#', '#top', '#access_token=x&type=magiclink', '#/unknown', '#/tetrad/x/y', '#/__proto__', '#/constructor', 'tetrad']) {
      expect(parseHash(h)).toBe(null);
    }
    expect(resolve(parseHash('#junk'), 'coach')).toEqual({ section: 'tetrad' });
    expect(resolve(null, 'student')).toEqual({ section: 'tasks' });
  });
  it('an id is only kept for a student card; a broken escape gives the list', () => {
    expect(parseHash('#/tetrad/abc')).toEqual({ section: 'tetrad' });
    expect(parseHash('#/students/%E0%A4%A')).toEqual({ section: 'students' });
  });
  it('titles and the lit tab', () => {
    expect(titleOf({ section: 'new' })).toBe('Новая партия');
    expect(tabOf({ section: 'new' })).toBe('tetrad');
    expect(tabOf({ section: 'students', id: 's1' })).toBe('students');
  });
});

// internal audit A22: the old phone «Меню» (ui/menu.js) and its CSS are gone; nothing refers to them
describe('no leftovers of the old header menu', () => {
  it('menu.js is removed and no source mentions it or .top-actions', () => {
    expect(fs.existsSync(new URL('../src/ui/menu.js', import.meta.url))).toBe(false);
    const css = fs.readFileSync(new URL('../src/styles.css', import.meta.url), 'utf8');
    const html = fs.readFileSync(new URL('../index.html', import.meta.url), 'utf8');
    expect(css).not.toMatch(/\.top-actions|menu-open/);
    expect(html).not.toMatch(/top-actions|btn-menu/);
  });
});
