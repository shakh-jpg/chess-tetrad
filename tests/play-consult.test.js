// «Консультационная игра»: the parts without a server (the whole game: tests/sql/consult.test.js, e2e/play-consult.spec.js).
import { describe, it, expect } from 'vitest';
import { cleanConsult, cleanConsults, teamScore, scoreText } from '../src/play/consult.js';

const id = (n) => '00000000-0000-4000-8000-00000000000' + n;
const b = (n, result) => ({ id: id(n), white_name: 'А', black_name: 'Б', result, live: result === '*' });

describe('the score of the teams', () => {
  const c = (o) => cleanConsult({ id: id(1), game_id: id(2), phase: 'boards', ...o });
  it('sums the boards and the engine board; boards that go on are counted apart', () => {
    expect(teamScore(c({ boards: [b(3, '1-0'), b(4, '1/2-1/2'), b(5, '*')], engine: { side: 'b', result: '0-1' } }))).toEqual({ w: 1.5, b: 1.5, left: 1 });
  });
  it('a common game that ended before the division is the result; a stopped one gives nothing', () => {
    expect(teamScore(c({ phase: 'over', result: '0-1' }))).toEqual({ w: 0, b: 1, left: 0 });
    expect(teamScore(c({ phase: 'over', result: '*' }))).toEqual({ w: 0, b: 0, left: 0 });
  });
  it('halves', () => { expect([0, 0.5, 1, 2.5].map(scoreText)).toEqual(['0', '½', '1', '2½']); });
});

describe('answers of the server', () => {
  it('drops what is not expected', () => {
    expect(cleanConsult(null)).toBe(null);
    expect(cleanConsult({ id: 'x', game_id: id(2) })).toBe(null);
    const c = cleanConsult({ id: id(1), game_id: id(2), phase: '?', result: '<b>', members: [{ side: 'x' }, { side: 'w', nick: 'Тимур', seat: 1 }], w_trial: { ply: 1, line: ['zz'], rev: 1 }, b_trial: { ply: 1, line: ['e7e5'], rev: 2 } });
    expect(c).toMatchObject({ phase: 'over', result: '*', trial: { w: null, b: { line: ['e7e5'], rev: 2 } } });
    expect(c.members).toHaveLength(1);
    expect(cleanConsults([{ id: id(1), game_id: id(2), phase: 'team', boards: [id(3), 5] }, null, {}])).toMatchObject([{ phase: 'team', boards: [id(3)] }]);
    expect(cleanConsults(undefined)).toEqual([]);
  });
});
