// Parent consent (stage 6): the app never creates a student without it; the rules page template.
import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import { createApi } from '../src/sync/api.js';
import { errorText } from '../src/sync/code.js';
import { studentRowHTML } from '../src/ui/coach-view.js';

function client(rpc) {
  const calls = [];
  return { calls, rpc: async (fn, args) => { calls.push([fn, args]); return rpc(fn, args); } };
}

describe('create a student only with consent', () => {
  it('without the tick nothing is sent', async () => {
    const c = client(() => ({ data: { ok: true }, error: null }));
    expect(await createApi(c).createStudent('Арман')).toEqual({ ok: false, error: 'consent_required' });
    expect(await createApi(c).createStudent('Арман', 'yes')).toEqual({ ok: false, error: 'consent_required' });
    expect(c.calls).toEqual([]);
    expect(errorText('consent_required')).toMatch(/Согласие родителя/);
  });
  it('with the tick the new function gets p_parent_consent = true', async () => {
    const c = client(() => ({ data: { ok: true, student_id: 's1', nick: 'Арман', code: 'C' }, error: null }));
    expect(await createApi(c).createStudent('Арман', true)).toMatchObject({ ok: true });
    expect(c.calls).toEqual([['create_student', { p_nick: 'Арман', p_parent_consent: true }]]);
  });
  it('a cloud without the migration: the old function is used and the app says the date was not stored', async () => {
    const c = client((fn, args) => args.p_parent_consent
      ? { data: null, error: { message: 'Could not find the function public.create_student(p_nick, p_parent_consent) in the schema cache', code: 'PGRST202' } }
      : { data: { ok: true, student_id: 's1' }, error: null });
    expect(await createApi(c).createStudent('Арман', true)).toMatchObject({ ok: true, consentNotStored: true });
    expect(c.calls.map((x) => Object.keys(x[1]).join(','))).toEqual(['p_nick,p_parent_consent', 'p_nick']);
  });
  it('other errors are not hidden by the fallback', async () => {
    const c = client(() => ({ data: null, error: { message: 'permission denied for function create_student', code: '42501' } }));
    await expect(createApi(c).createStudent('Арман', true)).rejects.toThrow(/permission denied/);
    expect(c.calls.length).toBe(1);
  });
  it('the list marks students without a consent date', () => {
    expect(studentRowHTML({ id: 's', nick: 'А', consentAt: 0, total: 0 }, { consent: true })).toContain('согласие не отмечено');
    expect(studentRowHTML({ id: 's', nick: 'А', consentAt: 5, total: 0 }, { consent: true })).not.toContain('согласие не отмечено');
    expect(studentRowHTML({ id: 's', nick: 'А', consentAt: 0, total: 0 }, { consent: false })).not.toContain('согласие');
  });
});

describe('rules page template', () => {
  const html = fs.readFileSync(new URL('../public/rules.html', import.meta.url), 'utf8');
  it('is marked as a draft with a note to check it against the law of Kazakhstan', () => {
    expect(html).toMatch(/ЧЕРНОВИК/);
    expect(html).toMatch(/проверить по Закону РК о персональных данных/i);
  });
  it('states the facts of the app: Frankfurt, what is (not) stored, how to delete, placeholders for contacts', () => {
    expect(html).toMatch(/Франкфурт/);
    expect(html).toMatch(/Supabase/);
    expect(html).toMatch(/Не хранится/);
    expect(html).toMatch(/Как удалить/);
    expect(html).toMatch(/\[телефон \/ почта \/ Telegram\]/);
    expect(html).not.toMatch(/<script/i); // a static page, nothing runs
  });
});
