// Online lesson: the coach's arrows and marked squares reach the students (and nothing else does).
// The drawing model (board/draw.js) is the app's own; the session runs over the in-memory transport.
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { Core } from '../src/core/index.js';
import * as P from '../src/live/protocol.js';
import * as D from '../src/board/draw.js';
import { createLessonSession } from '../src/live/session.js';
import { createBusTransport, createMemoryBus } from '../src/live/transport.js';

const START = Core.START;
function makeS(mt, fen) {
  const r = Core.parseMovetext(fen || START, mt || '');
  return { root: r.root, cur: r.root, item: { id: 'x1', type: 'game', title: 'Партия', startFen: fen || START, text: mt || '' }, flipped: false, mode: 'analyse', solve: null, sel: null, dots: [], draw: null, hint: null };
}
// the app's hooks for drawing (ui/app.js passes exactly these functions of board/draw.js)
function hooks(S, extra) {
  return Object.assign({
    applied: vi.fn(), info: vi.fn(), toast: vi.fn(), engineOff: vi.fn(), isOwnItem: () => true, ended: vi.fn(),
    applyDraw: (dw) => D.applyDraw(S, dw), drawPayload: () => D.drawPayload(S)
  }, extra);
}
const shown = (S) => { const d = D.currentDraw(S); return d ? { a: d.arrows.map((x) => x.from + x.to), m: d.marks.slice() } : null; };

describe('drawing model (board/draw.js)', () => {
  it('a stroke adds an arrow, the same stroke removes it; a click on one square toggles its mark', () => {
    const S = makeS('1. e4');
    expect(D.toggleDraw(S, 'e2', 'e4')).toBe(true);
    expect(D.toggleDraw(S, 'd5', 'd5')).toBe(true);
    expect(shown(S)).toEqual({ a: ['e2e4'], m: ['d5'] });
    expect(D.drawPayload(S)).toEqual({ a: ['e2e4'], m: ['d5'] });
    expect(D.toggleDraw(S, 'e2', 'e4')).toBe(true);
    expect(D.toggleDraw(S, 'd5', 'd5')).toBe(true);
    expect(shown(S)).toBeNull();
    expect(D.drawPayload(S)).toBeUndefined();
    expect(D.toggleDraw(S, 'z9', 'e4')).toBe(false);
  });
  it('the drawing belongs to the move it was drawn on', () => {
    const S = makeS('1. e4 e5');
    S.cur = S.root.kids[0];
    D.toggleDraw(S, 'g1', 'f3');
    S.cur = S.cur.kids[0];
    expect(shown(S)).toBeNull();
    expect(D.drawPayload(S)).toBeUndefined();
    S.cur = S.root.kids[0];
    expect(shown(S)).toEqual({ a: ['g1f3'], m: [] });
  });
  it('«Стереть» empties the current move; limits: 30 arrows, 64 marks', () => {
    const S = makeS('');
    expect(D.clearDraw(S)).toBe(false);
    const sq = [];
    for (const f of 'abcdefgh') for (const r of '12345678') sq.push(f + r);
    for (let i = 0; i < 40; i++) D.toggleDraw(S, sq[i], sq[i + 1]);
    for (const q of sq) D.toggleDraw(S, q, q);
    expect(S.draw.arrows.length).toBe(30);
    expect(S.draw.marks.length).toBe(64);
    expect(D.clearDraw(S)).toBe(true);
    expect(shown(S)).toBeNull();
  });
  it('engine and hint arrows are never part of the drawing', () => {
    const S = makeS('');
    S.hint = { from: 'e2', to: 'e4' };
    S.engineLines = { 1: { pv: ['d2d4'] } };
    expect(D.drawPayload(S)).toBeUndefined();
    D.toggleDraw(S, 'g1', 'f3');
    expect(D.drawPayload(S)).toEqual({ a: ['g1f3'], m: [] });
  });
});

describe('protocol: drawings from the network', () => {
  it('only real squares; no zero-length arrows, repeats or other types; limits', () => {
    expect(P.cleanDraw(null)).toBeUndefined();
    expect(P.cleanDraw('e2e4')).toBeUndefined();
    expect(P.cleanDraw([['e2e4']])).toBeUndefined();
    expect(P.cleanDraw({ a: 'e2e4', m: 'd5' })).toBeUndefined();
    expect(P.cleanDraw({ a: [], m: [] })).toBeUndefined();
    expect(P.cleanDraw({ a: ['e2e4', 'e2e4', 'e4e4', 'E2E4', 'e2e9', 'e2e4x', 5, null, {}, ['e2e4']], m: ['d5', 'd5', 'D5', 'i1', '<b>', 7] })).toEqual({ a: ['e2e4'], m: ['d5'] });
    const sq = [];
    for (const f of 'abcdefgh') for (const r of '12345678') sq.push(f + r);
    const many = P.cleanDraw({ a: sq.slice(1).map((q) => 'a1' + q), m: sq.concat(sq) });
    expect(many.a.length).toBe(30);
    expect(many.m.length).toBe(64);
    expect(P.cleanDraw({ a: new Array(100000).fill('zz'), m: new Array(100000).fill(1) })).toBeUndefined(); // bounded work
    expect(P.LIMITS.arrows).toBe(30);
    expect(P.LIMITS.marks).toBe(64);
  });
  it('a bad drawing does not reject the move; it is just dropped', () => {
    const m = P.parseCoachMsg('cur', { d: 'abcd1234', rev: 2, path: [0], dw: { a: ['<svg onload=x>'], m: 'x' } });
    expect(m).toMatchObject({ t: 'cur', path: [0] });
    expect(m.dw).toBeUndefined();
    expect(P.parseCoachMsg('cur', { d: 'abcd1234', rev: 2, path: [0], dw: { a: ['g1f3'], m: ['e5'], col: 'red' } }).dw).toEqual({ a: ['g1f3'], m: ['e5'] });
    for (const evt of ['mv', 'tree', 'view']) {
      const p = { d: 'abcd1234', rev: 3, at: [0], san: 'e5', cur: [0], mt: '1. e4', hide: false, dw: { a: ['a1a1', 'b1c3'] } };
      expect(P.parseCoachMsg(evt, p).dw).toEqual({ a: ['b1c3'], m: [] });
    }
  });
});

describe('lesson session: the coach\'s drawing', () => {
  let bus, sent, cS, coach, students;
  async function addStudent(nick) {
    const S = makeS('');
    const tr = createBusTransport(bus);
    const s = createLessonSession({ role: 's', transport: tr, S, me: { k: nick, n: nick }, hooks: hooks(S) });
    await s.start();
    const st = { s, S, tr };
    students.push(st);
    return st;
  }
  beforeEach(async () => {
    vi.useFakeTimers();
    bus = createMemoryBus();
    sent = [];
    const post = bus.post;
    bus.post = (m) => { if (m.evt) sent.push({ ch: m.ch, evt: m.evt, payload: m.payload }); post(m); };
    cS = makeS('1. e4 e5 2. Nf3');
    coach = createLessonSession({ role: 'c', transport: createBusTransport(bus), S: cS, me: { k: 'c', n: 'Тренер' }, coachName: 'Тренер', hooks: hooks(cS) });
    await coach.start();
    coach.setHidden(false);
    students = [];
    await addStudent('Петя');
    vi.advanceTimersByTime(1100);
    cS.cur = cS.root.kids[0]; coach.curChanged(); vi.advanceTimersByTime(100);
    sent.length = 0;
  });
  afterEach(() => { vi.useRealTimers(); });
  const draw = (from, to) => { D.toggleDraw(cS, from, to); coach.drawChanged(); };

  it('an arrow and a mark appear on the student\'s board; several quick strokes make one message', () => {
    const [p] = students;
    draw('g1', 'f3'); draw('d5', 'd5'); draw('f1', 'c4');
    expect(shown(p.S)).toBeNull(); // not yet: a short pause first
    vi.advanceTimersByTime(150);
    expect(shown(p.S)).toEqual({ a: ['g1f3', 'f1c4'], m: ['d5'] });
    expect(p.S.cur).toBe(p.S.root.kids[0]);
    expect(sent.map((m) => m.ch + ':' + m.evt)).toEqual(['c:cur']);
  });

  it('removing an arrow or a mark and «Стереть» reach the student too', () => {
    const [p] = students;
    draw('g1', 'f3'); draw('d5', 'd5'); vi.advanceTimersByTime(150);
    draw('g1', 'f3'); vi.advanceTimersByTime(150);
    expect(shown(p.S)).toEqual({ a: [], m: ['d5'] });
    draw('b1', 'c3'); vi.advanceTimersByTime(150);
    expect(D.clearDraw(cS)).toBe(true); coach.drawChanged(); vi.advanceTimersByTime(150);
    expect(shown(p.S)).toBeNull();
    expect(p.S.draw).toBeNull();
  });

  it('the drawing follows the move, as on the coach\'s board', () => {
    const [p] = students;
    draw('g1', 'f3'); vi.advanceTimersByTime(150);
    cS.cur = cS.cur.kids[0]; coach.curChanged(); vi.advanceTimersByTime(100);   // forward: another move
    expect(shown(p.S)).toBeNull();
    cS.cur = cS.cur.parent; coach.curChanged(); vi.advanceTimersByTime(100);    // back: the drawing again
    expect(shown(p.S)).toEqual({ a: ['g1f3'], m: [] });
    // a new move by the coach: the new position has no drawing
    cS.cur = Core.tryMove(cS.cur, 'c5').node; coach.treeChanged();
    expect(shown(p.S)).toBeNull();
    expect(Core.toMovetext(p.S.root)).toBe(Core.toMovetext(cS.root));
  });

  it('a student who joins late or reconnects gets the drawing with the board', async () => {
    draw('g1', 'f3'); draw('e5', 'e5'); vi.advanceTimersByTime(150);
    const late = await addStudent('Маша');
    vi.advanceTimersByTime(1100);
    expect(late.S.item.id).toBe('live');
    expect(shown(late.S)).toEqual({ a: ['g1f3'], m: ['e5'] });
    // a network break: the coach changes the drawing meanwhile; after reconnecting it is the new one
    late.tr.drop();
    draw('g1', 'f3'); draw('b1', 'c3'); vi.advanceTimersByTime(150);
    expect(shown(late.S)).toEqual({ a: ['g1f3'], m: ['e5'] }); // missed
    late.tr.restore();
    vi.advanceTimersByTime(1100);
    expect(shown(late.S)).toEqual({ a: ['b1c3'], m: ['e5'] });
  });

  it('a student\'s own drawing stays on the student\'s screen; students never send drawings', () => {
    const [p] = students;
    coach.setMode({ lock: false });
    D.toggleDraw(p.S, 'a2', 'a4');
    p.s.drawChanged();                       // does nothing for a student
    p.S.cur = p.S.root.kids[0].kids[0]; p.s.curChanged();
    p.s.proposeMove({ from: 'b1', to: 'c3' });
    vi.advanceTimersByTime(200);
    const fromStudents = sent.filter((m) => m.ch === 's');
    expect(fromStudents.length).toBeGreaterThan(0);
    for (const m of fromStudents) expect(JSON.stringify(m.payload)).not.toMatch(/a2a4|"dw"/);
    expect(cS.draw).toBeNull();              // nothing reached the coach's board
  });

  it('only the coach\'s channel carries drawings: a forged drawing from a student is refused', () => {
    const [p] = students;
    bus.post({ ch: 'c', evt: 'cur', payload: { d: coach.state.doc.id, rev: coach.state.rev, path: [0], dw: { a: ['h1h8'] } }, from: 'x', role: 's' });
    expect(shown(p.S)).toBeNull();
  });
});

describe('lesson session: drawing while the solution is hidden', () => {
  const FEN = '6k1/5ppp/8/8/8/8/5PPP/3R2K1 w - - 0 1';
  let bus, wire, cS, coach, sS;
  beforeEach(async () => {
    vi.useFakeTimers();
    bus = createMemoryBus();
    wire = [];
    const post = bus.post;
    bus.post = (m) => { if (m.ch === 'c' && m.payload) wire.push(m.evt + ' ' + JSON.stringify(m.payload)); post(m); };
    cS = makeS('1. Rd8# (1. Rd7 h6 2. Rd8+) 1-0', FEN);
    cS.item.type = 'puzzle';
    coach = createLessonSession({ role: 'c', transport: createBusTransport(bus), S: cS, me: { k: 'c', n: 'Т' }, hooks: hooks(cS, { isOwnItem: () => false }) });
    await coach.start();
    sS = makeS('');
    const stu = createLessonSession({ role: 's', transport: createBusTransport(bus), S: sS, me: { k: 's', n: 'С' }, hooks: hooks(sS) });
    await stu.start();
    vi.advanceTimersByTime(1100);
  });
  afterEach(() => { vi.useRealTimers(); });

  it('the coach\'s arrows are shown to the student; the solution moves still do not travel', () => {
    expect(coach.state.hide).toBe(true);
    wire.length = 0;
    D.toggleDraw(cS, 'd1', 'd8'); D.toggleDraw(cS, 'g8', 'g8'); coach.drawChanged();
    vi.advanceTimersByTime(150);
    expect(shown(sS)).toEqual({ a: ['d1d8'], m: ['g8'] });
    expect(sS.root.kids.length).toBe(0);                 // still no moves on the student's device
    expect(wire.length).toBe(1);
    expect(wire[0]).toMatch(/^cur /);                    // only the current move and the drawing
    // without the random device id: it may hold «h6» by chance
    const sent = () => wire.join('\n').replace(/"d":"[^"]*"/g, '');
    expect(sent()).not.toMatch(/Rd8|Rd7|h6/);
    // solving: the coach's solving state and the drawing go together, still without the solution
    cS.mode = 'solve'; cS.solve = { node: cS.root, done: false, wrong: 0, hints: 0, busy: false, msg: '' };
    D.toggleDraw(cS, 'd5', 'd5'); coach.drawChanged(); vi.advanceTimersByTime(150);
    expect(shown(sS)).toEqual({ a: ['d1d8'], m: ['g8', 'd5'] });
    expect(sS.root.kids.length).toBe(0);
    expect(sent()).not.toMatch(/Rd8|Rd7|h6/);
  });
});
