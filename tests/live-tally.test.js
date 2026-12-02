// Online lesson: the puzzle counter («Решено: 7 из 9 · с первой попытки: 5»), its messages and
// who-moved in the session.
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { Core } from '../src/core/index.js';
import * as P from '../src/live/protocol.js';
import { createLessonSession } from '../src/live/session.js';
import { createBusTransport, createMemoryBus } from '../src/live/transport.js';
import { createTally, scoreLine, lessonSection } from '../src/live/tally.js';

const F = (i) => ({ id: 'doc' + i + 'aaaa', fen: 'fen' + i });

describe('tally: what counts as solved', () => {
  it('one student: solved by moves, first try, with mistakes, shown, left unfinished', () => {
    const t = createTally();
    // 1: clean
    t.open(F(1)); t.move(F(1).id, 'Аня', true); t.move(F(1).id, 'Аня', true); t.close(F(1).id, 'solved', { hints: 0 });
    // 2: one wrong move, then solved
    t.open(F(2)); t.move(F(2).id, 'Аня', false); t.move(F(2).id, 'Аня', true); t.close(F(2).id, 'solved', { hints: 0 });
    // 3: a hint, then solved
    t.open(F(3)); t.move(F(3).id, 'Аня', true); t.close(F(3).id, 'solved', { hints: 1 });
    // 4: the solution was shown
    t.open(F(4)); t.move(F(4).id, 'Аня', false); t.close(F(4).id, 'shown');
    // 5: the coach went to the next puzzle without a solution
    t.open(F(5)); t.close(F(5).id, 'left');
    // 6: still being solved: not counted yet
    t.open(F(6)); t.move(F(6).id, 'Аня', true);
    const s = t.summary();
    expect(s).toMatchObject({ total: 5, solved: 3, first: 1 });
    expect(s.students).toEqual([{ n: 'Аня', solved: 3, first: 1, tried: 4 }]);
    expect(scoreLine(s)).toBe('Решено: 3 из 5 · с первой попытки: 1');
    const me = t.forStudent('Аня');
    expect(me).toMatchObject({ t: 5, s: 3, f: 1 });
    expect(me.r).toEqual([[F(1).id, 'clean', 0, 0], [F(2).id, 'help', 1, 0], [F(3).id, 'help', 0, 1], [F(4).id, 'fail', 1, 0]]);
  });

  it('only the first finish counts («Ещё раз» after it changes nothing); moves after it are ignored', () => {
    const t = createTally();
    t.open(F(1)); t.close(F(1).id, 'shown');
    expect(t.close(F(1).id, 'solved')).toBe(false);
    t.open(F(1)); t.move(F(1).id, 'Аня', true);
    expect(t.summary()).toMatchObject({ total: 1, solved: 0, first: 0 });
    expect(t.isOpen(F(1).id)).toBe(false);
  });

  it('the coach playing a solving move: not «с первой попытки»; the coach alone: not «решено»', () => {
    const t = createTally();
    t.open(F(1)); t.move(F(1).id, 'Аня', true); t.move(F(1).id, null, true); t.close(F(1).id, 'solved');
    t.open(F(2)); t.move(F(2).id, null, true); t.close(F(2).id, 'solved');
    expect(t.summary()).toMatchObject({ total: 2, solved: 1, first: 0 });
    expect(t.docNote(F(1).id)).toBe('На уроке: решена (с помощью тренера) · Аня');
    expect(t.docNote(F(2).id)).toBe('На уроке: не решена');
  });

  it('a group: each student is counted by own moves; the lesson once per puzzle', () => {
    const t = createTally();
    // 1: Аня finds it straight away
    t.open(F(1)); t.move(F(1).id, 'Аня', true); t.close(F(1).id, 'solved');
    // 2: Боря is wrong, Аня finds it: solved for the lesson and for Аня (not first try for the lesson)
    t.open(F(2)); t.move(F(2).id, 'Боря', false); t.move(F(2).id, 'Аня', true); t.close(F(2).id, 'solved');
    // 3: Боря the first move, Аня the second
    t.open(F(3)); t.move(F(3).id, 'Боря', true); t.move(F(3).id, 'Аня', true); t.close(F(3).id, 'solved');
    const s = t.summary();
    expect(s).toMatchObject({ total: 3, solved: 3, first: 2 });
    expect(s.students).toEqual([{ n: 'Аня', solved: 3, first: 3, tried: 3 }, { n: 'Боря', solved: 1, first: 1, tried: 2 }]);
    expect(t.forStudent('Боря')).toMatchObject({ t: 3, s: 1, f: 1, r: [[F(2).id, 'fail', 1, 0], [F(3).id, 'clean', 0, 0]] });
    expect(t.forStudent('Вова')).toEqual({ t: 3, s: 0, f: 0, r: [] }); // present, never moved
    expect(t.docNote(F(3).id)).toBe('На уроке: решена с первой попытки · Боря, Аня');
    expect(lessonSection('03.12.2026', { t: 3, s: 3, f: 2 }, s.students)).toBe('Урок 03.12.2026 · решено 3 из 3, с первой попытки 2 · Аня 3 (сразу 3), Боря 1 (сразу 1)');
    expect(lessonSection('03.12.2026', { t: 0, s: 0, f: 0 })).toBe('Урок 03.12.2026');
  });

  it('survives the coach\'s page reload (toJSON / restore) and rejects junk', () => {
    const t = createTally();
    t.open(F(1)); t.move(F(1).id, 'Аня', false); t.move(F(1).id, 'Аня', true); t.close(F(1).id, 'solved', { hints: 2 });
    t.open(F(2)); t.move(F(2).id, 'Аня', true);
    const back = createTally(JSON.parse(JSON.stringify(t.toJSON())));
    expect(back.summary()).toEqual(t.summary());
    expect(back.isOpen(F(2).id)).toBe(true);
    const junk = createTally({ v: 1, docs: [null, { id: 5 }, { id: 'x', final: true, how: 'hack', by: { '<b>\u0000': { ok: -3, wrong: 'a' } } }] });
    expect(junk.summary()).toEqual({ total: 0, solved: 0, first: 0, students: [{ n: '<b>', solved: 0, first: 0, tried: 0 }] });
    expect(createTally({ v: 2 }).summary().total).toBe(0);
  });
});

describe('protocol: the counter messages carry no student\'s numbers', () => {
  it('"pz" (facts about a puzzle) and "av" (verdict on a move) are checked; "sc" no longer exists', () => {
    expect(P.parseCoachMsg('pz', { t: 3 })).toEqual({ t: 'pz', total: 3 });
    expect(P.parseCoachMsg('pz', { t: 3, d: 'abcd1234', how: 'solved', h: 1, c: true })).toEqual({ t: 'pz', total: 3, d: 'abcd1234', how: 'solved', h: 1, c: true });
    expect(P.parseCoachMsg('pz', { t: 3, d: 'abcd1234', how: 'won' })).toBeNull();
    expect(P.parseCoachMsg('pz', { t: -1 })).toBeNull();
    expect(P.parseCoachMsg('av', { d: 'abcd1234', at: [0, 1], san: 'Rd8+', ok: false })).toEqual({ t: 'av', d: 'abcd1234', at: [0, 1], san: 'Rd8+', ok: false });
    expect(P.parseCoachMsg('av', { d: 'abcd1234', at: [0], san: '<b>', ok: true })).toBeNull();
    expect(P.parseCoachMsg('av', { d: 'abcd1234', at: [0], san: 'e4', ok: 'yes' })).toBeNull();
    expect(P.parseCoachMsg('sc', { k: 'sx1', t: 9, s: 7, f: 5, r: [] })).toBeNull();
    expect(P.parseStudentMsg('mv', { d: 'abcd1234', rev: 1, at: [], san: 'e4', k: 'sx1', n: 'Аня\u0007' })).toEqual({ t: 'mv', d: 'abcd1234', rev: 1, at: [], san: 'e4', k: 'sx1', n: 'Аня' });
    expect(P.cleanPresence({ r: 's', n: 'Аня', k: 'sx1' })).toEqual({ r: 's', n: 'Аня', k: 'sx1' });
  });
  it('a student\'s device counts its own line from own verdicts and the shared facts', () => {
    const me = createTally();
    me.open(F(1)); me.move(F(1).id, 'me', false); me.move(F(1).id, 'me', true);
    me.close(F(1).id, 'solved', { hints: 0 });
    me.open(F(2)); me.move(F(2).id, 'me', true);
    me.close(F(2).id, 'solved', { hints: 0, coach: true }); // the coach helped: not first try
    me.close(F(3).id, 'solved');                             // a puzzle I did not touch: nothing
    expect(me.forStudent('me')).toMatchObject({ t: 2, s: 2, f: 0 });
    expect(me.finished(F(2).id)).toEqual({ how: 'solved', hints: 0, coach: true });
    expect(me.finished(F(3).id)).toBeNull();
  });
});

// ---------------------------------------------------------------- the session: who moved, verdicts without names
function makeS(mt, fen) {
  const r = Core.parseMovetext(fen || Core.START, mt || '');
  return { root: r.root, cur: r.root, item: { id: 'x1', type: 'puzzle', title: 'Задача', startFen: fen || Core.START, text: mt || '' }, flipped: false, mode: 'analyse', solve: null, sel: null, dots: [] };
}
function hooks(extra) {
  return Object.assign({ applied: vi.fn(), info: vi.fn(), toast: vi.fn(), engineOff: vi.fn(), applyDraw: vi.fn(), drawPayload: () => undefined, isOwnItem: () => true, ended: vi.fn() }, extra);
}

describe('lesson session: who moved; the coach\'s channel has no student\'s numbers or names', () => {
  const FEN = '6k1/5ppp/8/8/8/8/5PPP/3R2K1 w - - 0 1';
  let bus, cS, coach, kids, solveMove, stateSent, wire;
  beforeEach(async () => {
    vi.useFakeTimers();
    bus = createMemoryBus();
    wire = [];
    const post = bus.post;
    bus.post = (m) => { if (m.ch === 'c' && m.evt) wire.push(m.evt + ' ' + JSON.stringify(m.payload)); post(m); };
    cS = makeS('1. Rd8# 1-0', FEN);
    solveMove = vi.fn((san) => san === 'Rd8#');
    stateSent = vi.fn();
    const sv = { done: false, wrong: 0, hints: 0, msg: '', hint: null };
    coach = createLessonSession({ role: 'c', transport: createBusTransport(bus), S: cS, me: { k: 'c', n: 'Т' }, hooks: hooks({ solving: () => true, solveMove, stateSent, solvePayload: () => sv }) });
    await coach.start();
    kids = [];
    for (const [k, n] of [['sa1', 'Аня'], ['sb2', 'Боря']]) {
      const S = makeS('');
      const h = hooks({ applySolve: vi.fn(), myAttempt: vi.fn(), puzzleDone: vi.fn() });
      const s = createLessonSession({ role: 's', transport: createBusTransport(bus), S, me: { k, n }, hooks: h });
      await s.start();
      kids.push({ s, S, h, k, n });
    }
    vi.advanceTimersByTime(1100);
    coach.setMode({ lock: false });
  });
  afterEach(() => { vi.useRealTimers(); });

  it('a solving move reaches the coach with the nick; only the device that made it counts the verdict', () => {
    kids[1].s.proposeMove('h3');                                   // Боря: wrong
    expect(solveMove).toHaveBeenLastCalledWith('h3', 'Боря');
    expect(kids[1].h.myAttempt).toHaveBeenLastCalledWith(coach.state.doc.id, false);
    kids[0].s.proposeMove('Rd8#');                                 // Аня: right
    expect(solveMove).toHaveBeenLastCalledWith('Rd8#', 'Аня');
    expect(kids[0].h.myAttempt).toHaveBeenCalledTimes(1);
    expect(kids[0].h.myAttempt).toHaveBeenLastCalledWith(coach.state.doc.id, true);
    expect(kids[1].h.myAttempt).toHaveBeenCalledTimes(1);            // Боря does not get Аня's verdict
    expect(stateSent).toHaveBeenCalled();
  });

  it('the facts about a puzzle reach everyone; nothing on the coach\'s channel names a student or carries a key', () => {
    kids[1].s.proposeMove('h3');
    kids[0].s.proposeMove('Rd8#');
    coach.sendPuzzle({ t: 1, d: coach.state.doc.id, how: 'solved', h: 0, c: false });
    for (const k of kids) expect(k.h.puzzleDone).toHaveBeenLastCalledWith({ t: 'pz', total: 1, d: coach.state.doc.id, how: 'solved', h: 0, c: false });
    expect(wire.some((w) => w.startsWith('av '))).toBe(true);
    for (const w of wire) for (const bad of ['Аня', 'Боря', 'sa1', 'sb2']) expect(w).not.toContain(bad);
    expect(wire.some((w) => w.startsWith('sc '))).toBe(false);
    // a student cannot send on the coach's channel
    kids[1].s.sendPuzzle({ t: 9 });
    expect(kids[0].h.puzzleDone).toHaveBeenCalledTimes(1);
  });
});
