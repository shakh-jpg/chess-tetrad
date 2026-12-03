// The administrator deletes a coach (migration 20261204000001): the row in «Профиль → Тренеры»,
// the confirmation text, the error texts and api.adminDeleteCoach before / after the SQL.
import { describe, it, expect } from 'vitest';
import { createApi } from '../src/sync/api.js';
import { coachRowHTML, deleteCoachQuestion, deleteCoachError } from '../src/ui/coach-invites.js';

const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
const ID = '00000000-0000-4000-8000-0000000000a1';
function client(rpc) {
  const calls = [];
  return { calls, rpc: async (fn, args) => { calls.push([fn, args]); return rpc(fn, args); } };
}

describe('coach row', () => {
  it('another coach: «Удалить» with the id and the number of students', () => {
    const h = coachRowHTML({ user_id: ID, name: 'Айгерим', email: 'a@example.com', since_ms: 1764700000000, me: false, students: 3 }, esc);
    expect(h).toContain('data-del-coach="' + ID + '"');
    expect(h).toContain('>Удалить</button>');
    expect(h).toContain('учеников: 3');
    expect(h).toContain('a@example.com');
  });
  it('yourself: no button', () => {
    const h = coachRowHTML({ user_id: ID, name: 'Я', email: 'me@example.com', me: true, students: 5 }, esc);
    expect(h).toContain('(вы)');
    expect(h).not.toContain('data-del-coach');
  });
  it('before the SQL (no user_id from admin_coaches): no button, no count', () => {
    const h = coachRowHTML({ name: 'Старый', email: 'o@example.com', me: false }, esc);
    expect(h).not.toContain('data-del-coach');
    expect(h).not.toContain('учеников');
  });
  it('a name and an e-mail are escaped', () => {
    const h = coachRowHTML({ user_id: ID, name: '<img src=x onerror=alert(1)>', email: '"x"@e.com', me: false, students: 0 }, esc);
    expect(h).not.toContain('<img');
    expect(h).toContain('&lt;img');
    expect(h).toContain('&quot;x&quot;');
  });
});

describe('confirmation and errors', () => {
  it('the question names the coach, the e-mail, the number of students and says it cannot be undone', () => {
    expect(deleteCoachQuestion({ name: 'Айгерим', email: 'a@example.com', students: 4 })).toBe(
      'Удалить тренера Айгерим (a@example.com)? Удалятся его ученики (4), наборы, темы, уроки и партии. ' +
      'Почта освободится — по ней можно зарегистрироваться заново. Отменить нельзя.');
    expect(deleteCoachQuestion({ name: 'Б', email: '', students: undefined })).toContain('ученики (0)');
  });
  it('error texts', () => {
    expect(deleteCoachError({ ok: false, error: 'no_delete' })).toMatch(/выполните новый SQL/);
    expect(deleteCoachError({ ok: false, error: 'self' })).toBe('Себя удалить нельзя.');
    expect(deleteCoachError({ ok: false, error: 'delete_failed', code: '42501' })).toMatch(/ничего не изменилось.*\(42501\)$/);
    expect(deleteCoachError(null)).toMatch(/ничего не изменилось/);
  });
});

describe('api.adminDeleteCoach', () => {
  it('calls admin_delete_coach with the user id', async () => {
    const c = client(() => ({ data: { ok: true, students: 2 }, error: null }));
    expect(await createApi(c).adminDeleteCoach(ID)).toEqual({ ok: true, students: 2 });
    expect(c.calls).toEqual([['admin_delete_coach', { p_user: ID }]]);
  });
  it('before the SQL (no function): a clear code, no exception', async () => {
    const c = client(() => ({ data: null, error: { code: 'PGRST202', message: 'Could not find the function public.admin_delete_coach(p_user) in the schema cache' } }));
    expect(await createApi(c).adminDeleteCoach(ID)).toEqual({ ok: false, error: 'no_delete' });
  });
  it('another error (no network) is thrown to the dialog', async () => {
    const c = client(() => ({ data: null, error: { message: 'Failed to fetch' } }));
    await expect(createApi(c).adminDeleteCoach(ID)).rejects.toThrow('Failed to fetch');
  });
});
