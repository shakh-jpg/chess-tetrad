// An online game between two apps (no DOM): two online-game objects talk to the real SQL of the
// migration (PGlite) and to each other over an in-memory channel that applies the Realtime topic
// rules (play_topic_ok) for every subscription and every message. Checks the whole exchange:
// moves both ways, an illegal move from a modified app, a missed message, a reconnection, the
// server's clock and flag, draw offers, resignation, the coach watching.
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { createPlayDb } from '../e2e/play-db.js';
import { createOnlineGame } from '../src/play/online-game.js';
import { testPlayBackend } from '../src/play/backend.js';

const U = {
  coach: { sub: '00000000-0000-4000-8000-0000000000e1', email: 'coach@example.com' },
  a: { sub: '00000000-0000-4000-8000-000000000051', is_anonymous: true },
  b: { sub: '00000000-0000-4000-8000-000000000052', is_anonymous: true },
  c: { sub: '00000000-0000-4000-8000-000000000053', is_anonymous: true }
};
let P, sa, sb, sc;
const wait = async (fn, ms = 4000) => {
  const t = Date.now();
  for (;;) {
    let v; try { v = await fn(); } catch (e) { v = false; }
    if (v) return v;
    if (Date.now() - t > ms) throw new Error('timeout');
    await new Promise((r) => setTimeout(r, 15));
  }
};

// the "Realtime server": topic rules from SQL, delivery to the subscribers who may read
function network() {
  const subs = [];
  const log = [];
  return {
    log,
    busFor(user) {
      return {
        post: async (msg) => {
          const ext = msg.kind === 'presence' ? 'presence' : 'broadcast';
          if (!(await P.canWrite(user, msg.topic, ext))) { log.push('denied-send'); return; }
          for (const s of subs.slice()) if (s.topic === msg.topic && (await P.canRead(s.user, msg.topic, ext))) s.cb(msg);
        },
        subscribe: (cb, topic) => { const s = { cb, topic, user }; subs.push(s); return () => { const i = subs.indexOf(s); if (i >= 0) subs.splice(i, 1); }; }
      };
    }
  };
}
function app(user, net, id, k, extra) {
  const backend = testPlayBackend({ rpc: (fn, args) => P.rpc(user, fn, args), bus: net.busFor(user) });
  const ended = [];
  const g = createOnlineGame(Object.assign({ backend, id, me: { k, n: k }, onEnd: (v) => ended.push(v.result + ' ' + v.reason) }, extra || {}));
  g.ended = ended;
  return g;
}

beforeAll(async () => {
  P = await createPlayDb();
  await P.addCoach(U.coach, 'Тренер Тест');
  sa = await P.addStudent(U.coach, U.a, 'Тимур');
  sb = await P.addStudent(U.coach, U.b, 'Аружан');
  sc = await P.addStudent(U.coach, U.c, 'Ерлан');
}, 60000);
afterAll(async () => { await new Promise((r) => setTimeout(r, 300)); await P.close(); });

describe('online game between two apps', () => {
  let id, net, A, Bk, W;
  it('the hall starts; both apps load the game; the coach watches', async () => {
    const r = await P.rpc(U.coach, 'play_start_hall', { p_title: 'Тест', p_base: 300, p_inc: 3, p_pairs: [{ w: sa, b: sb }] });
    id = r.games[0].id;
    net = network();
    A = app(U.a, net, id, 'a'); Bk = app(U.b, net, id, 'b'); W = app(U.coach, net, id, 'coach');
    await A.start(); await Bk.start(); await W.start();
    expect(A.view()).toMatchObject({ myColor: 'w', whiteName: 'Тимур', blackName: 'Аружан', live: true, turn: 'w' });
    expect(Bk.view().myColor).toBe('b');
    expect(W.view().myColor).toBe(null);
    expect(A.view().clock).toMatchObject({ on: true, running: 'w' });
    await wait(() => A.view().opponentHere);
  });
  it('moves go both ways; a move out of turn or an illegal one is not sent', async () => {
    expect(await Bk.move('e7e5')).toBe(false);
    expect(await A.move('e2e5')).toBe(false);
    expect(await A.move('e2e4')).toBe(true);
    await wait(() => Bk.view().sans.length === 1);
    await wait(() => W.view().sans.length === 1);
    expect(await Bk.move('e7e5')).toBe(true);
    await wait(() => A.view().sans.join(' ') === 'e4 e5');
    expect(net.log).not.toContain('denied-send');
  });
  it('a modified app sends an illegal move on the channel: ignored, the server copy decides', async () => {
    const before = A.view().sans.join(' ');
    // straight onto the channel as the opponent would (the server never saw it)
    await net.busFor(U.b).post({ topic: 'play:' + id, evt: 'mv', payload: { ply: 2, uci: 'e1e8', san: 'Ke8' }, from: 'x' });
    await new Promise((r) => setTimeout(r, 50));
    expect(A.view().sans.join(' ')).toBe(before);
  });
  it('a missed message: the app reads the game again after a reconnection', async () => {
    Bk._chan().drop();
    expect(await A.move('g1f3')).toBe(true);
    await new Promise((r) => setTimeout(r, 50));
    expect(Bk.view().sans).toHaveLength(2);
    Bk._chan().restore();
    await wait(() => Bk.view().sans.length === 3);
    expect(Bk.view().net).toBe('online');
  });
  it('the server keeps the time: a slow device does not matter, the flag is decided by the server', async () => {
    // black thinks for 306 s by the server's clock; black's app clock reaches zero -> asks the server
    await P.age(id, 306000);
    await A.refresh(); await Bk.refresh();
    expect(Bk.view().clock.b).toBe(0);
    A.tick();
    await wait(() => !A.view().live);
    await wait(() => !Bk.view().live);
    expect(A.view()).toMatchObject({ result: '1-0', reason: 'flag' });
    expect(A.ended).toEqual(['1-0 flag']);
    expect(Bk.ended).toEqual(['1-0 flag']);
    expect(await Bk.move('b8c6')).toBe(false);
    A.close(); Bk.close(); W.close();
  });
  it('draw by agreement and resignation reach the other app', async () => {
    const r = await P.rpc(U.coach, 'play_start_hall', { p_title: '', p_base: 0, p_inc: 0, p_pairs: [{ w: sa, b: sb }] });
    const id2 = r.games[0].id;
    const n2 = network();
    const A2 = app(U.a, n2, id2, 'a'), B2 = app(U.b, n2, id2, 'b');
    await A2.start(); await B2.start();
    expect(A2.view().clock.on).toBe(false);
    await A2.offerDraw();
    await wait(() => B2.view().drawOffer === 'w');
    await B2.answerDraw(false);
    await wait(() => A2.view().drawOffer === null);
    await A2.offerDraw();
    await wait(() => B2.view().drawOffer === 'w');
    await B2.answerDraw(true);
    await wait(() => !A2.view().live);
    expect(A2.view()).toMatchObject({ result: '1/2-1/2', reason: 'agreed' });
    A2.close(); B2.close();

    const id3 = (await P.rpc(U.coach, 'play_start_hall', { p_title: '', p_base: 0, p_inc: 0, p_pairs: [{ w: sb, b: sc }] })).games[0].id;
    const n3 = network();
    const B3 = app(U.b, n3, id3, 'b'), C3 = app(U.c, n3, id3, 'c');
    await B3.start(); await C3.start();
    await C3.resign();
    await wait(() => !B3.view().live);
    expect(B3.view()).toMatchObject({ result: '1-0', reason: 'resign' });
    expect(B3.ended).toEqual(['1-0 resign']);
    B3.close(); C3.close();
  });
  it('a student of another pair cannot join the channel or read the game', async () => {
    const n4 = network();
    const id4 = (await P.rpc(U.coach, 'play_start_hall', { p_title: '', p_base: 0, p_inc: 0, p_pairs: [{ w: sa, b: sb }] })).games[0].id;
    const C4 = app(U.c, n4, id4, 'c');
    await C4.start();
    expect(C4.view().loaded).toBe(false);
    expect(await C4.move('e2e4')).toBe(false);
    await n4.busFor(U.c).post({ topic: 'play:' + id4, evt: 'sync', payload: {}, from: 'x' });
    expect(n4.log).toContain('denied-send');
    C4.close();
  });
});

describe('online game: «Попросить вернуть ход» (client over the real SQL)', () => {
  let id, net, A, Bk;
  it('only the one who has just moved can ask; the opponent sees the request; nobody moves meanwhile', async () => {
    const r = await P.rpc(U.coach, 'play_start_hall', { p_title: 'Возврат', p_base: 0, p_inc: 0, p_pairs: [{ w: sa, b: sb }] });
    id = r.games[0].id; net = network();
    A = app(U.a, net, id, 'a'); Bk = app(U.b, net, id, 'b');
    await A.start(); await Bk.start();
    expect(A.view().takeback).toMatchObject({ supported: true, can: false });
    expect(await A.move('e2e4')).toBe(true);
    await wait(() => Bk.view().sans.length === 1);
    expect(A.view().takeback.can).toBe(true);
    expect(Bk.view().takeback.can).toBe(false);
    expect(await A.askTakeback()).toEqual({ ok: true });
    await wait(() => Bk.view().takeback.incoming);
    expect(A.view().takeback).toMatchObject({ pending: true, can: false });
    expect(await Bk.move('e7e5')).toBe(false); // the server says takeback_pending
    expect((await P.sql('select moves from public.play_games where id = $1', [id])).rows[0].moves).toEqual(['e2e4']);
  });
  it('declined: the asker is told and waits; accepted: both apps show the position before the move', async () => {
    expect(await Bk.answerTakeback(false)).toEqual({ ok: true });
    await wait(() => !A.view().takeback.pending && A.view().takeback.note);
    expect(A.view().takeback.note).toMatch(/отклонил/);
    expect(A.view().takeback.wait).toBeGreaterThan(0);
    expect((await A.askTakeback()).ok).toBe(false); // the pause
    await P.sql("update public.play_games set tb_wait_until = null where id = $1", [id]);
    await A.refresh();
    expect(await A.askTakeback()).toEqual({ ok: true });
    await wait(() => Bk.view().takeback.incoming);
    expect(await Bk.answerTakeback(true)).toEqual({ ok: true });
    await wait(() => A.view().sans.length === 0 && Bk.view().sans.length === 0);
    expect(A.view()).toMatchObject({ turn: 'w', takeback: { left: 2 } });
    expect(Bk.view().fen).toBe(A.view().fen);
    expect(await A.move('d2d4')).toBe(true);
    await wait(() => Bk.view().sans.join() === 'd4');
  });
  it('an old server without the update: no takeback at all', async () => {
    const backend = testPlayBackend({ rpc: async (fn, args) => { const r = await P.rpc(U.a, fn, args); if (fn === 'play_get' && r) delete r.tb_ok; return r; }, bus: net.busFor(U.a) });
    const old = createOnlineGame({ backend, id, me: { k: 'old', n: 'old' } });
    await old.start();
    expect(old.view().takeback).toMatchObject({ supported: false, can: false });
    old.close();
  });
});
