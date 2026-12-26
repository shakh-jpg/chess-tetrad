// Coach onboarding (stage 6): four first steps, ticked from the coach's own data.
import { describe, it, expect } from 'vitest';
import { tipsSteps, tipsHTML, tipsShown } from '../src/ui/coach-tips.js';

describe('first steps for a coach', () => {
  it('a new coach: nothing is done, steps in the right order', () => {
    const s = tipsSteps({ students: [], assignments: [] });
    expect(s.map((x) => x.title)).toEqual(['Добавить ученика', 'Выдать код', 'Назначить набор', 'Начать урок']);
    expect(s.every((x) => !x.done)).toBe(true);
  });
  it('ticks follow the data: student added, student joined with the code, set assigned, lesson started', () => {
    expect(tipsSteps({ students: [{ id: 's', bound_at: null }] }).map((x) => x.done)).toEqual([true, false, false, false]);
    expect(tipsSteps({ students: [{ id: 's', bound_at: '2026-11-20' }], assignments: [{}] }).map((x) => x.done)).toEqual([true, true, true, false]);
    expect(tipsSteps({ students: [{ id: 's', bound_at: '2026-11-20' }], assignments: [{}] }, { lessonStarted: true }).every((x) => x.done)).toBe(true);
  });
  it('HTML: close button, numbers / ticks, «всё готово» at the end', () => {
    const h = tipsHTML(tipsSteps({ students: [{ id: 's' }] }));
    expect(h).toContain('id="cv-tips-close"');
    expect(h).toContain('✓');
    expect(h).toContain('>2<');
    expect(h).not.toContain('всё готово');
    expect(tipsHTML(tipsSteps({ students: [{ bound_at: 'x' }], assignments: [{}] }, { lessonStarted: true }))).toContain('всё готово');
  });
  it('shown by itself until a student has a set; the coach\'s choice is stronger', () => {
    const early = tipsSteps({ students: [{ id: 's' }] }), ready = tipsSteps({ students: [{ bound_at: 'x' }], assignments: [{}] });
    expect([tipsShown(early, null), tipsShown(ready, null)]).toEqual([true, false]);
    expect([tipsShown(early, { hidden: true }), tipsShown(ready, { hidden: false })]).toEqual([false, true]);
  });
});
