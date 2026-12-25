// «Играть»: clocks, rules of a played game, the messages and pairing checks, the engine opponent,
// a game against the engine (no DOM, no workers: fakes).
import { describe, it, expect } from 'vitest';
import { TIME_CONTROLS, tcById, validTc, tcLabel, fmtClock, clockView, afterMove, createServerClock } from '../src/play/clock.js';
import { replay, playUci, endCode, resultOfEnd, canMate, flagResult, resultText, movetextOf, START_FEN } from '../src/play/rules.js';
import { cleanGame, cleanMoveMsg, cleanMyPlay, pairUp, checkPairs, cleanName } from '../src/play/protocol.js';
import { createBot, scriptedBot, levelOf, LEVELS } from '../src/play/bot.js';
import { createEngineGame } from '../src/play/engine-game.js';
import { Chess } from '../src/core/chess.js';

const ID = '11111111-2222-4333-8444-555555555555';

describe('clock', () => {
  it('time controls are the allowed ones (same rule as SQL)', () => {
    TIME_CONTROLS.forEach((t) => expect(validTc(t.base, t.inc)).toBe(true));
    expect(validTc(30, 0)).toBe(false);
    expect(validTc(0, 3)).toBe(false);
    expect(validTc(90, 0)).toBe(false);
    expect(validTc(5460, 0)).toBe(false);
    expect(validTc(600, 61)).toBe(false);
    expect(tcById('10+5')).toMatchObject({ base: 600, inc: 5 });
    expect(tcById('nonsense').id).toBe('none');
    expect(tcLabel(600, 5)).toBe('10+5');
    expect(tcLabel(0, 0)).toBe('без часов');
  });
  it('formats: minutes, hours, tenths under 10 s, never negative', () => {
    expect(fmtClock(600000)).toBe('10:00');
    expect(fmtClock(59001)).toBe('1:00');
    expect(fmtClock(42000)).toBe('0:42');
    expect(fmtClock(9400)).toBe('0:09.4');
    expect(fmtClock(-5)).toBe('0:00.0');
    expect(fmtClock(3723000)).toBe('1:02:03');
  });
  it('only the side to move loses time; a finished game stands still', () => {
    const g = { base_s: 300, white_ms: 100000, black_ms: 90000, last_move_ms: 1000, turn: 'b', live: true };
    expect(clockView(g, 11000)).toEqual({ on: true, w: 100000, b: 80000, running: 'b' });
    expect(clockView(g, 1e9).b).toBe(0);
    expect(clockView(Object.assign({}, g, { live: false }), 11000)).toEqual({ on: true, w: 100000, b: 90000, running: null });
    expect(clockView({ base_s: 0, white_ms: null, black_ms: null, last_move_ms: null, turn: 'w', live: true }, 5).on).toBe(false);
  });
  it('a move: the time used is taken, the increment added; too late is null', () => {
    expect(afterMove({ white_ms: 60000, black_ms: 60000, last_move_ms: 0 }, 'w', 7000, 3)).toEqual({ white_ms: 56000, black_ms: 60000, last_move_ms: 7000 });
    expect(afterMove({ white_ms: 5000, black_ms: 60000, last_move_ms: 0 }, 'w', 5000, 3)).toBe(null);
  });
  it('the server clock: offset from the fastest round trip, device speed does not matter', () => {
    let t = 1000;
    const c = createServerClock(() => t);
    c.sample(50000, 900, 1100); // rtt 200 -> offset 49000
    c.sample(60000, 1000, 1020); // rtt 20 -> offset 58990 (trusted)
    c.sample(10, 1000, 3000); // a slow answer is ignored
    expect(c.offset()).toBe(58990);
    t = 2000;
    expect(c.now()).toBe(60990);
    c.sample(NaN, 0, 1);
    expect(c.offset()).toBe(58990);
  });
});

describe('rules', () => {
  it('replay stops at the first illegal move; promotion needs its piece', () => {
    const r = replay(START_FEN, ['e2e4', 'e7e5', 'e1e3', 'g1f3']);
    expect(r.sans).toEqual(['e4', 'e5']);
    expect(r.badAt).toBe(2);
    const p = new Chess('8/4P1k1/8/8/8/8/8/4K3 w - - 0 1');
    expect(playUci(p, 'e7e8')).toBe(null);
    expect(playUci(p, 'e7e8n').san).toBe('e8=N+');
    expect(playUci(new Chess(START_FEN), 'e2e4q')).toBe(null);
    expect(playUci(new Chess(START_FEN), '<script>')).toBe(null);
  });
  it('end of the game: mate, stalemate, material, repetition, fifty moves', () => {
    expect(endCode(replay(START_FEN, ['f2f3', 'e7e5', 'g2g4', 'd8h4']).g)).toBe('mate');
    expect(resultOfEnd('mate', 'b')).toBe('0-1');
    expect(endCode(new Chess('7k/5Q2/6K1/8/8/8/8/8 b - - 0 1'))).toBe('stalemate');
    expect(endCode(new Chess('7k/8/6K1/8/8/8/8/8 b - - 0 1'))).toBe('insufficient');
    expect(endCode(replay(START_FEN, ['g1f3', 'g8f6', 'f3g1', 'f6g8', 'g1f3', 'g8f6', 'f3g1', 'f6g8']).g)).toBe('repetition');
    expect(endCode(new Chess('7k/8/6K1/8/8/8/8/R7 w - - 100 80'))).toBe('fifty');
    expect(endCode(new Chess(START_FEN))).toBe(null);
  });
  it('flag: a draw when the opponent cannot mate (same rule as SQL)', () => {
    expect(canMate('8/8/8/4k3/8/8/8/4K3 w - - 0 1', 'w')).toBe(false);
    expect(canMate('8/8/8/4k3/8/8/8/3NK3 w - - 0 1', 'w')).toBe(false);
    expect(canMate('8/8/8/4k3/4p3/8/8/3NK3 w - - 0 1', 'w')).toBe(true);
    expect(flagResult('8/8/8/4k3/8/8/8/3QK3 w - - 0 1', 'b')).toEqual({ result: '1-0', reason: 'flag' });
    expect(flagResult('8/8/8/4k3/8/8/8/3QK3 w - - 0 1', 'w')).toEqual({ result: '1/2-1/2', reason: 'flag_draw' });
  });
  it('texts for the player and for the coach watching', () => {
    expect(resultText('1-0', 'mate', 'w')).toBe('Вы выиграли: мат.');
    expect(resultText('1-0', 'resign', 'b')).toBe('Вы проиграли: сдача.');
    expect(resultText('0-1', 'flag', null)).toBe('Чёрные выиграли: время вышло.');
    expect(resultText('1/2-1/2', 'agreed', 'w')).toBe('Ничья по соглашению.');
    expect(resultText('1/2-1/2', 'stalemate', 'w')).toBe('Ничья: пат.');
    expect(movetextOf(['e4', 'e5', 'Nf3'])).toBe('1. e4 e5 2. Nf3');
  });
});

describe('protocol', () => {
  const row = { id: ID, kind: 'room', hall_id: null, status: 'live', live: true, result: '*', reason: null, base_s: 300, inc_s: 3, start_fen: START_FEN, fen: START_FEN,
    moves: ['e2e4'], sans: ['e4'], white_ms: 1, black_ms: 2, last_move_ms: 3, draw_offer: 'w', my_side: 'b', white_name: 'Тимур', black_name: 'Аружан', now_ms: 4 };
  it('a game from the server: checked and clipped', () => {
    expect(cleanGame(row)).toMatchObject({ id: ID, kind: 'room', moves: ['e2e4'], my_side: 'b', draw_offer: 'w' });
    expect(cleanGame(Object.assign({}, row, { id: 'x' }))).toBe(null);
    expect(cleanGame(Object.assign({}, row, { moves: ['e2e4', 'oops'] }))).toBe(null);
    expect(cleanGame(Object.assign({}, row, { sans: ['<img onerror=1>'] }))).toBe(null);
    expect(cleanGame(Object.assign({}, row, { base_s: 7 }))).toBe(null);
    const g = cleanGame(Object.assign({}, row, { white_name: 'A'.repeat(100) + '‮', my_side: 'x', result: 'evil', reason: 'x' }));
    expect(g.white_name.length).toBe(40);
    expect(g).toMatchObject({ my_side: null, result: '*', reason: null });
    expect(cleanName(' a\n\tb ')).toBe('a b');
  });
  it('a move message: only a real next move', () => {
    expect(cleanMoveMsg({ ply: 1, uci: 'e7e5', san: 'e5', w: 1, b: 2, at: 3 })).toEqual({ ply: 1, uci: 'e7e5', san: 'e5', w: 1, b: 2, at: 3 });
    expect(cleanMoveMsg({ ply: -1, uci: 'e7e5', san: 'e5' })).toBe(null);
    expect(cleanMoveMsg({ ply: 1.5, uci: 'e7e5', san: 'e5' })).toBe(null);
    expect(cleanMoveMsg({ ply: 1, uci: 'e7e9', san: 'e5' })).toBe(null);
    expect(cleanMoveMsg({ ply: 1, uci: 'e7e5', san: '"><b>' })).toBe(null);
    expect(cleanMoveMsg(null)).toBe(null);
  });
  it('my_play: unknown entries dropped', () => {
    const r = cleanMyPlay({ role: 'coach', invites: [{ id: ID, nick: 'Тимур', status: 'invited' }, { id: 'bad' }], games: 'x',
      halls: [{ id: ID, title: 'Среда', games: [{ id: ID, white_name: 'A', black_name: 'B', status: 'live', live: true, ply: 3, fen: 'nonsense', last: 'e2e4' }], bye: { name: 'Данияр', mode: 'engine' } }] });
    expect(r.invites).toHaveLength(1);
    expect(r.games).toEqual([]);
    expect(r.halls[0].games[0]).toMatchObject({ ply: 3, fen: null, last: 'e2e4' });
    expect(r.halls[0].bye).toEqual({ name: 'Данияр', mode: 'engine' });
    expect(cleanMyPlay(null).role).toBe('none');
  });
  it('pairing: in order, the last one rests; mistakes are explained', () => {
    expect(pairUp(['a', 'b', 'c', 'd', 'e'])).toEqual({ pairs: [{ w: 'a', b: 'b' }, { w: 'c', b: 'd' }], bye: 'e' });
    expect(pairUp(['a', 'b'])).toEqual({ pairs: [{ w: 'a', b: 'b' }], bye: null });
    expect(checkPairs([{ w: 'a', b: 'b' }], null)).toBe(null);
    expect(checkPairs([], null)).toMatch(/хотя бы одна/);
    expect(checkPairs([{ w: 'a', b: 'a' }], null)).toMatch(/сам с собой/);
    expect(checkPairs([{ w: 'a', b: 'b' }, { w: 'b', b: 'c' }], null)).toMatch(/двух парах/);
    expect(checkPairs([{ w: 'a', b: 'b' }], 'a')).toMatch(/Отдыхающий/);
    expect(checkPairs([{ w: 'a', b: '' }], null)).toMatch(/не выбран/);
  });
});

// a fake Stockfish worker: answers uci, takes the options, replies with a fixed best move
function fakeStockfish(log, best) {
  const w = {
    onmessage: null, onerror: null,
    postMessage(m) {
      log.push(m);
      if (m === 'uci') setTimeout(() => w.onmessage({ data: 'uciok' }));
      if (String(m).startsWith('go ')) setTimeout(() => w.onmessage({ data: 'bestmove ' + best }));
    },
    terminate() {}
  };
  return w;
}

describe('engine opponent', () => {
  it('levels map to skill, depth and time', () => {
    expect(LEVELS).toHaveLength(8);
    expect(levelOf(0).n).toBe(1);
    expect(levelOf(99).n).toBe(8);
    expect(levelOf(8)).toMatchObject({ skill: 20 });
  });
  it('Stockfish gets the skill level and limits; an illegal answer becomes a legal move', async () => {
    const log = [];
    const bot = createBot({ makeStockfish: () => fakeStockfish(log, 'e7e5'), random: () => 0.99 });
    expect(await bot.move('rnbqkbnr/pppppppp/8/8/4P3/8/PPPP1PPP/RNBQKBNR b KQkq e3 0 1', 5)).toBe('e7e5');
    expect(log).toContain('setoption name Skill Level value 11');
    expect(log).toContain('go depth 8 movetime 400');
    const bad = createBot({ makeStockfish: () => fakeStockfish([], 'a1a8'), random: () => 0.5 });
    const u = await bad.move(START_FEN, 4);
    expect(playUci(new Chess(START_FEN), u)).not.toBe(null);
  });
  it('the weakest level plays some random moves; no Stockfish -> the fallback search', async () => {
    const log = [];
    const bot = createBot({ makeStockfish: () => fakeStockfish(log, 'e2e4'), random: () => 0.1 });
    const u = await bot.move(START_FEN, 1);
    expect(log.some((m) => String(m).startsWith('go '))).toBe(false);
    expect(playUci(new Chess(START_FEN), u)).not.toBe(null);
    const fb = {
      onmessage: null, postMessage(m) {
        if (m.cmd === 'uci') setTimeout(() => fb.onmessage({ data: 'uciok' }));
        if (m.cmd === 'go') setTimeout(() => { fb.onmessage({ data: { info: true, pv: ['d2d4'] } }); fb.onmessage({ data: { done: true } }); });
      }, terminate() {}
    };
    const bot2 = createBot({ makeStockfish: () => { throw new Error('no wasm'); }, makeFallback: () => fb, random: () => 0.99 });
    expect(await bot2.move(START_FEN, 6)).toBe('d2d4');
    expect(bot2.kind).toBe('fallback');
  });
  it('a slow Stockfish takes over from the fallback at the next move; after terminate() it is closed', async () => {
    const make = () => {
      const log = [], sf = fakeStockfish(log, 'e2e4'), post = sf.postMessage; let closed = 0;
      sf.postMessage = (m) => { if (m === 'uci') log.push(m); else post(m); }; // «uciok» comes when the test says so
      sf.terminate = () => { closed++; };
      const fb = { onmessage: null, terminate() {}, postMessage(m) {
        if (m.cmd === 'uci') setTimeout(() => fb.onmessage({ data: 'uciok' }));
        if (m.cmd === 'go') setTimeout(() => { fb.onmessage({ data: { info: true, pv: ['d2d4'] } }); fb.onmessage({ data: { done: true } }); });
      } };
      return { sf, log, closed: () => closed, bot: createBot({ makeStockfish: () => sf, makeFallback: () => fb, random: () => 0.99, timeoutMs: 20 }) };
    };
    const a = make();
    expect([await a.bot.move(START_FEN, 6), a.bot.kind, a.closed()]).toEqual(['d2d4', 'fallback', 0]);
    a.sf.onmessage({ data: 'uciok' });
    expect([await a.bot.move(START_FEN, 6), a.bot.kind]).toEqual(['e2e4', 'stockfish']);
    expect(a.log).toContain('setoption name Skill Level value 14');
    const b = make();
    await b.bot.move(START_FEN, 6); b.bot.terminate();
    b.sf.onmessage({ data: 'uciok' });
    expect(b.closed()).toBe(1);
  });
});

describe('a game against the engine', () => {
  const flush = () => new Promise((r) => setTimeout(r, 0));
  it('fool\'s mate against a scripted engine: the game ends and reports it once', async () => {
    const ends = [];
    const gm = createEngineGame({ bot: scriptedBot(['f2f3', 'g2g4']), color: 'b', level: 2, onEnd: (s) => ends.push(s.result + ' ' + s.reason) });
    gm.start(); await flush();
    expect(gm.view().sans).toEqual(['f3']);
    expect(gm.move('e2e4')).toBe(false); // not my piece
    expect(gm.move('e7e5')).toBe(true);
    await flush();
    expect(gm.move('d8h4')).toBe(true);
    expect(gm.view()).toMatchObject({ live: false, result: '0-1', reason: 'mate', sans: ['f3', 'e5', 'g4', 'Qh4#'] });
    expect(ends).toEqual(['0-1 mate']);
    gm.resign();
    expect(ends).toHaveLength(1);
  });
  it('the clock: the player flags; the state survives a reload (stored object)', async () => {
    let t = 0;
    const gm = createEngineGame({ bot: scriptedBot([]), color: 'w', base: 60, inc: 2, now: () => t });
    gm.start();
    t = 5000; expect(gm.move('e2e4')).toBe(true);
    expect(gm.state.white_ms).toBe(57000);
    await flush();
    const copy = JSON.parse(JSON.stringify(gm.state));
    const again = createEngineGame({ bot: scriptedBot([]), state: copy, now: () => t });
    expect(again.view().sans).toEqual(gm.view().sans);
    t = 5000 + 58000; again.tick();
    expect(again.view()).toMatchObject({ live: false, result: '0-1', reason: 'flag' });
  });
  it('resign', () => {
    const gm = createEngineGame({ bot: scriptedBot([]), color: 'w' });
    gm.resign();
    expect(gm.view()).toMatchObject({ live: false, result: '0-1', reason: 'resign' });
    expect(gm.move('e2e4')).toBe(false);
  });
});
