// The rules of chess on the server (migration 20261227000001_move_check.sql) against chess.js, the
// library the app uses: the same legal moves, notation, positions and ends of the game. PGlite, no network.
import { describe, it, expect, beforeAll } from 'vitest';
import fs from 'node:fs';
import { createPlayDb } from '../../e2e/play-db.js';
import { Chess } from '../../src/core/chess.js';
import { endCode, START_FEN, uciOf } from '../../src/play/rules.js';

let cloud;
beforeAll(async () => { cloud = await createPlayDb(); }, 60000);
const apply = async (list) => (await cloud.sql(
  'select public._chess_move(t.f, t.u) as r from unnest($1::text[], $2::text[]) with ordinality as t(f, u, i) order by t.i',
  [list.map((x) => x[0]), list.map((x) => x[1])])).rows.map((x) => x.r);

// repeatable «random» numbers
function rng(seed) { let s = seed; return () => { s = (s * 1103515245 + 12345) % 2147483648; return s / 2147483648; }; }
const SQ = []; for (const f of 'abcdefgh') for (let r = 1; r <= 8; r++) SQ.push(f + r);
function expected(fen, uci) {
  const g = new Chess(fen), m = g.move({ from: uci.slice(0, 2), to: uci.slice(2, 4), promotion: uci[4] });
  const e = endCode(g);
  return { fen: g.fen(), san: m.san, end: e === 'fifty' ? null : e };
}
const legalOf = (fen) => new Chess(fen).moves({ verbose: true }).map(uciOf);

// Every from-to pair (promotions included) in a position: the server allows exactly the legal ones.
async function compareAll(fen) {
  const legal = new Set(legalOf(fen)), all = [];
  for (const a of SQ) for (const b of SQ) if (a !== b) { all.push(a + b); if (/[18]$/.test(b) && /[27]$/.test(a)) for (const p of 'qrbn') all.push(a + b + p); }
  const got = await apply(all.map((u) => [fen, u]));
  expect(all.filter((_u, i) => got[i]).sort(), fen).toEqual([...legal].sort());
}

describe('the server knows the rules like chess.js', () => {
  it('hard positions: exactly the legal moves (castling, en passant, pins, promotions, double check)', async () => {
    for (const fen of [
      START_FEN,
      'r3k2r/p1ppqpb1/bn2pnp1/3PN3/1p2P3/2N2Q1p/PPPBBPPP/R3K2R w KQkq - 0 1',
      'r3k2r/p1ppqpb1/bn2pnp1/3PN3/1p2P3/2N2Q1p/PPPBBPPP/R3K2R b KQkq - 0 1',
      '8/2p5/3p4/KP5r/1R3p1k/8/4P1P1/8 w - - 0 1',
      '8/8/8/8/k2Pp2Q/8/8/3K4 b - d3 0 1', // en passant would open the line to the king
      'r3k2r/8/8/8/8/8/8/R3K1R1 b Qkq - 0 1', // castling through an attacked square
      '4k3/8/8/8/8/8/4r3/R3K2R w KQ - 0 1', // in check: no castling
      'rn2k2r/8/8/8/8/8/8/RN2K2R w KQkq - 0 1', // a knight between the king and the rook
      'n1n5/PPPk4/8/8/8/8/4Kppp/5N1N b - - 0 1',
      '4k3/8/8/8/8/5n2/4r3/4K3 w - - 0 1',
      '7k/5Q2/6K1/8/8/8/8/8 b - - 0 1'
    ]) await compareAll(fen);
  }, 60000);

  it('random games: the same notation, position and end after every move', async () => {
    const rnd = rng(20261227), pairs = [];
    for (let n = 0; n < 60; n++) {
      const g = new Chess();
      for (let i = 0; i < 160 && !g.game_over(); i++) {
        const l = g.moves({ verbose: true }), sharp = l.filter((m) => /[x+#=O]/.test(m.san));
        const m = sharp.length && rnd() < 0.35 ? sharp[Math.floor(rnd() * sharp.length)] : l[Math.floor(rnd() * l.length)];
        pairs.push([g.fen(), uciOf(m)]);
        g.move(m.san);
      }
    }
    const got = await apply(pairs), kinds = {};
    pairs.forEach((p, i) => {
      const e = expected(p[0], p[1]);
      expect(got[i], p.join(' ')).toEqual(e);
      kinds[e.end || 'none'] = (kinds[e.end || 'none'] || 0) + 1;
    });
    expect(pairs.length).toBeGreaterThan(4000);
    expect(kinds.mate).toBeGreaterThan(0);
  }, 120000);

  it('mate, stalemate, no material, and what is not the end', async () => {
    const cases = [
      ['7k/8/5KQ1/8/8/8/8/8 w - - 0 1', 'g6g7', 'mate'], ['7k/8/5KQ1/8/8/8/8/8 w - - 0 1', 'g6f7', 'stalemate'],
      ['7k/8/8/8/8/8/6p1/7K w - - 0 1', 'h1g2', 'insufficient'], ['4k3/8/8/8/8/2n5/8/B3K3 w - - 0 1', 'a1c3', 'insufficient'],
      ['4kb2/8/8/8/8/8/3p4/B3K3 w - - 0 1', 'e1d2', 'insufficient'], ['2b1k3/8/8/8/8/8/3p4/B3K3 w - - 0 1', 'e1d2', null],
      ['4k3/8/8/8/8/8/3p4/NN2K3 w - - 0 1', 'e1d2', null]
    ];
    const got = await apply(cases);
    cases.forEach((c, i) => {
      expect(got[i], c.join(' ')).toEqual(expected(c[0], c[1]));
      expect(got[i].end, c.join(' ')).toBe(c[2]);
    });
  });

  it('nonsense instead of a move gives null, not an error', async () => {
    expect(await apply([[START_FEN, 'e2e5'], [START_FEN, 'e2e4q'], [START_FEN, 'e7e5'], [START_FEN, 'e4e5'], [START_FEN, ''], [START_FEN, null], [START_FEN, "e2e4'; --"], ['x', 'e2e4']]))
      .toEqual([null, null, null, null, null, null, null, null]);
  });
});

// the copy the user pastes into Supabase is the same file (reports/ is outside the repository)
it('the file to paste is the same as the migration', () => {
  const f = new URL('../../../reports/SQL_для_вставки_2026-12-27_move_check.sql', import.meta.url), lf = (s) => s.replace(/\r\n/g, '\n');
  if (fs.existsSync(f)) expect(lf(fs.readFileSync(f, 'utf8'))).toBe(lf(fs.readFileSync(new URL('../../supabase/migrations/20261227000001_move_check.sql', import.meta.url), 'utf8')));
});
