import { describe, it, expect } from 'vitest';
import { groupModes, engineModes, modeSteps, cleanModeId } from '../src/play/home-modes.js';

describe('«Играть»: the ways to play', () => {
  it('every way stands on its own, with a name, a line and a picture', () => {
    for (const coach of [true, false]) {
      const all = groupModes(coach).concat(engineModes());
      expect(all.map((m) => m.id).sort()).toEqual(['challenge', 'engine', 'engine-blind', 'hall', 'hall-blind', 'hall-colour', 'teams']);
      expect(new Set(all.map((m) => m.name)).size).toBe(all.length);
      for (const m of all) { expect(m.line).not.toBe(''); expect(m.art).toMatch(/^<svg/); }
    }
  });
  it('«Одним цветом» has no black pieces, «Вслепую» has none at all', () => {
    const art = (id) => groupModes(true).find((m) => m.id === id).art;
    expect(art('hall-colour')).toContain('#pc-w');
    expect(art('hall-colour')).not.toContain('#pc-b');
    expect(art('hall-blind')).not.toContain('#pc-');
  });
  it('a broken saved choice becomes the ordinary game', () => {
    for (const v of [null, undefined, 'x', 7, '<b>']) expect(cleanModeId(v)).toBe('engine');
    expect(cleanModeId('teams')).toBe('teams');
  });
  it('the consultation game is explained to both', () => {
    expect(modeSteps('teams', true).length).toBe(4);
    expect(modeSteps('teams', false)).toEqual(modeSteps('teams', true));
  });
});
