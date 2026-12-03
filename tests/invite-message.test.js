// The message the administrator sends to a new coach (ui/coach-invites.js).
import { describe, it, expect } from 'vitest';
import { inviteMessage } from '../src/ui/coach-invites.js';

describe('invitation message', () => {
  it('has the link, the steps in order and the date', () => {
    const m = inviteMessage('https://x.test/#coach-invite=abc', '11 декабря');
    expect(m).toContain('https://x.test/#coach-invite=abc');
    const order = ['Откройте ссылку', 'Зарегистрироваться', 'Спам', 'Войти', 'Первые шаги'].map((w) => m.indexOf(w));
    expect(order.every((i) => i >= 0)).toBe(true);
    expect([...order].sort((a, b) => a - b)).toEqual(order);
    expect(m).toContain('действует до 11 декабря');
  });
  it('without a date: no «действует до»', () => {
    expect(inviteMessage('L', '')).not.toContain('действует до');
  });
});
