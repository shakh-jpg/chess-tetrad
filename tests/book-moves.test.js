// Moves between the diagrams of a book game, read from OCR text with the next diagram as the
// checkpoint (scan/segment.js, scan/game-moves.js), and the game record they make (one line with
// the diagrams as marked half-moves: core/key-lines.js). All data here is generated: random legal
// games written the way books print them and spoiled the way OCR spoils them.
import { describe, it, expect } from 'vitest';
import { Chess } from '../src/core/chess.js';
import { readSegment, stretchTokens, markedText, readingOrder, classify, splitText, placementDiff, movesToPick, DIAG } from '../src/scan/segment.js';
import { readGameMoves, fixMove, clearFix, linkSig, START_FEN } from '../src/scan/game-moves.js';
import { MAIN, VAR } from '../src/scan/moves.js';
import { gameItemFrom, scanUpdate, mergeScanItems } from '../src/scan/to-items.js';
import { mergeGroup, scanGroups } from '../src/scan/games.js';
import { lineOf, plyOf, keyAt, keyNode, keyRows, lineSource } from '../src/core/key-lines.js';
import { Core } from '../src/core/index.js';
import { sanitizeItem, pgnsOf } from '../src/ui/backup.js';
import { expandKeys } from '../src/sync/model.js';
import { movesHTML } from '../src/ui/moves-view.js';

// ---------- generated games
function rng(seed) { let s = seed >>> 0; return () => { s = (s * 1664525 + 1013904223) >>> 0; return s / 4294967296; }; }
/** A random legal game (captures a little more likely, like real games). */
function randomGame(seed, plies) {
  const r = rng(seed), c = new Chess(), fens = [c.fen()], sans = [];
  for (let i = 0; i < plies; i++) {
    const ms = c.moves({ verbose: true });
    if (!ms.length) break;
    const caps = ms.filter((m) => m.captured);
    const m = caps.length && r() < 0.3 ? caps[Math.floor(r() * caps.length)] : ms[Math.floor(r() * ms.length)];
    c.move(m.san); sans.push(m.san); fens.push(c.fen());
  }
  return { sans, fens };
}
const RU = { K: 'Кр', Q: 'Ф', R: 'Л', B: 'С', N: 'К' };
const FIG = { K: '♔', Q: '♕', R: '♖', B: '♗', N: '♘' };
/**
 * Book text of plies [from, to) of a game, spoiled like OCR spoils it (seeded):
 * figurines read as a digit or lost, c/e swapped, a move lost, a variation in regular type.
 */
function bookText(g, from, to, seed, noise) {
  const r = rng(seed), out = [];
  for (let i = from; i < to; i++) {
    const n = Math.floor(i / 2) + 1, white = i % 2 === 0;
    if (white) out.push(n + '.'); else if (i === from || out[out.length - 1] === MAIN) out.push(n + '...');
    let t = g.sans[i];
    const p = /^[KQRBN]/.test(t) ? t[0] : '';
    if (noise) {
      const x = r();
      if (p && x < 0.35) t = '25734'['KQRBN'.indexOf(p)] + t.slice(1); // a figurine read as a digit
      else if (p && x < 0.5) t = t.slice(1); // the figurine lost
      else if (p) t = (r() < 0.5 ? RU[p] : FIG[p]) + t.slice(1);
      else if (x < 0.06) t = t.replace('c', 'e'); // look-alike letters
      if (r() < 0.03 && i > from && i < to - 2 && white) { out.pop(); out.push(n + '.'); continue; } // the move lost entirely
      t = t.replace('x', r() < 0.5 ? ':' : 'x');
    } else if (p) t = RU[p] + t.slice(1);
    out.push(t);
    // a variation: another legal move here, in regular type
    if (noise && r() < 0.12 && i < to - 1) {
      const c = new Chess(g.fens[i]), alt = c.moves().filter((m) => m !== g.sans[i]);
      if (alt.length) {
        const a = alt[Math.floor(r() * alt.length)];
        out.push(VAR, (white ? n + '.' : n + '...') + a, MAIN);
      }
    }
  }
  return out.join(' ');
}
const target = (fen, side) => ({ placement: fen.split(' ')[0], side: side ? fen.split(' ')[1] : '' });
/** Every move that differs from the book's is marked unsure (same length). */
const flagged = (moves, want) => moves.length === want.length && moves.every((m, i) => m.san.replace(/[+#]/g, '') === want[i].replace(/[+#]/g, '') || !m.sure);
const sansEq = (a, b) => a.map((x) => x.replace(/[+#]/g, '')).join(' ') === b.map((x) => x.replace(/[+#]/g, '')).join(' ');

describe('reading a segment with the next diagram as the checkpoint', () => {
  const g = randomGame(7, 60);
  it('clean Russian notation: every move, exact', () => {
    const r = readSegment(g.fens[10], splitText(bookText(g, 10, 24, 1, false)), target(g.fens[24], true));
    expect(r.ok).toBe(true);
    expect(sansEq(r.moves.map((m) => m.san), g.sans.slice(10, 24))).toBe(true);
    expect(r.num).toBe(6);
    expect(r.fail).toBe(-1);
  });
  it('figurine garbage, lost figurines and look-alike letters still reach the diagram', () => {
    let ok = 0, right = 0;
    for (let s = 1; s <= 20; s++) {
      const r = readSegment(g.fens[20], splitText(bookText(g, 20, 34, s, true)), target(g.fens[34], false));
      if (r.ok) { ok++; if (sansEq(r.moves.map((m) => m.san), g.sans.slice(20, 34)) || flagged(r.moves, g.sans.slice(20, 34))) right++; }
    }
    expect(ok).toBeGreaterThanOrEqual(17);
    expect(right).toBe(ok); // a reading that reaches the diagram has the book's moves, or marks where it may not
  }, 30000);
  it('a variation that does not reach the checkpoint is skipped', () => {
    // main line 10..16; a variation right after the first move goes elsewhere
    const c = new Chess(g.fens[11]), alt = c.moves().filter((m) => m !== g.sans[11])[0];
    const text = bookText(g, 10, 11, 0, false) + ' ' + VAR + ' 6...' + alt + ' ' + MAIN + ' ' + bookText(g, 11, 16, 0, false).replace(/^\d+\.+\s*/, '');
    const r = readSegment(g.fens[10], splitText(text), target(g.fens[16], true));
    expect(r.ok).toBe(true);
    expect(r.moves.map((m) => m.san)).not.toContain(alt);
    expect(r.moves).toHaveLength(6);
  });
  it('a move lost by the OCR is put in where the numbers show a gap', () => {
    const t = bookText(g, 10, 24, 0, false).split(' ');
    const i = t.indexOf('8.'); t.splice(i - 1, 1); // Black's 7th move is gone
    const r = readSegment(g.fens[10], splitText(t.join(' ')), target(g.fens[24], true));
    expect(r.ok).toBe(true);
    expect(r.moves.find((m) => m.how === 'ins')).toBeTruthy();
    expect(sansEq(r.moves.map((m) => m.san), g.sans.slice(10, 24))).toBe(true);
  });
  it('a text that stops short does not pass, and says where reading stopped', () => {
    const r = readSegment(g.fens[10], splitText(bookText(g, 10, 18, 0, false)), target(g.fens[24], true));
    expect(r.ok).toBe(false);
    expect(r.fail).toBe(r.moves.length); // the next move is missing
    expect(r.moves.length).toBe(8);
  });
  it('the coach fixes a move, the rest is read on from there', () => {
    const t = bookText(g, 10, 24, 0, false).split(' ');
    const k = t.findIndex((x, i) => i > 6 && !/^\d/.test(x)); t[k] = '%%'; // unreadable without a number gap
    const toks = splitText(t.join(' '));
    const first = readSegment(g.fens[10], toks, target(g.fens[24], true));
    const at = first.ok ? -1 : first.fail;
    if (at >= 0) {
      const lastTi = Math.max(-1, ...first.moves.slice(0, at).map((m) => m.ti));
      const r = readSegment(g.fens[10], toks, target(g.fens[24], true), { prefix: g.sans.slice(10, 10 + at + 1), from: lastTi + 1 });
      expect(r.ok).toBe(true);
      expect(r.moves[at].how).toBe('coach');
    } else expect(first.ok).toBe(true); // the rules restored it alone
  });
  it('a dead end after a move taken from a variation points at that move', () => {
    const c = new Chess(g.fens[11]), alt = c.moves().filter((m) => m !== g.sans[11] && new Chess(g.fens[11]).move(m))[0];
    // White's move, then a variation for Black, then Black's real move unreadable
    const text = bookText(g, 10, 11, 0, false) + ' ' + VAR + ' 6...' + alt + ' ' + MAIN + ' 6... %% ' + bookText(g, 12, 16, 0, false);
    const r = readSegment(g.fens[10], splitText(text), target(g.fens[16], true));
    if (!r.ok) { expect(r.fail).toBe(1); expect(r.moves[1].san.replace(/[+#]/g, '')).toBe(alt.replace(/[+#]/g, '')); }
    else expect(r.moves[1].sure).toBe(false); // or the rules found the real move: then it is to check
  });
  it('the side to move of the diagram is checked when it is known', () => {
    const r = readSegment(g.fens[10], splitText(bookText(g, 10, 24, 0, false)), { placement: g.fens[24].split(' ')[0], side: g.fens[24].split(' ')[1] === 'w' ? 'b' : 'w' });
    expect(r.ok).toBe(false);
  });
  it('is fast enough for a phone: a 30-move stretch with noise in well under a second here', () => {
    const t0 = performance.now();
    readSegment(g.fens[20], splitText(bookText(g, 20, 50, 3, true)), target(g.fens[50], false));
    expect(performance.now() - t0).toBeLessThan(1500);
  });
  it('helpers: placement difference, marks kept apart, moves to pick', () => {
    expect(placementDiff(START_FEN, START_FEN)).toBe(0);
    expect(placementDiff(START_FEN, g.fens[1])).toBe(2);
    expect(splitText(MAIN + 'e4 ' + VAR + 'd5 ' + DIAG + '0 Кf3')).toEqual([MAIN, 'e4', VAR, 'd5', DIAG + '0', 'Кf3']);
    expect(classify([MAIN, '12.', 'Кf3', VAR, 'xd5']).map((c) => c.kind + c.flag)).toEqual(['mark', 'numm', 'movem', 'markm', 'movev']);
    const pick = movesToPick(START_FEN, 'Kf3');
    expect(pick[0]).toBe('Nf3');
    expect(pick).toHaveLength(20);
  });
});

describe('page text with the diagram places', () => {
  it('two columns: the diagram goes before the first stretch below it in its column', () => {
    const W = 1000;
    const spans = [{ x0: 600, y0: 10, x1: 900, y1: 30 }, { x0: 50, y0: 100, x1: 450, y1: 120 }, { x0: 50, y0: 700, x1: 450, y1: 720 }, { x0: 550, y0: 200, x1: 950, y1: 220 }];
    const boards = [{ x: 60, y: 300, w: 380, h: 380 }];
    expect(markedText(['P', 'A', 'B', 'C'], spans, boards, W)).toBe('A ' + DIAG + '0 B P C');
  });
  it('boards are numbered in reading order: the left column first', () => {
    const b = [{ outer: { x: 550, y: 50, w: 300, h: 300 } }, { outer: { x: 50, y: 60, w: 300, h: 300 } }, { outer: { x: 50, y: 600, w: 300, h: 300 } }];
    expect(readingOrder(b, 1000).map((x) => x.outer.x + ':' + x.outer.y)).toEqual(['50:60', '50:600', '550:50']);
  });
  it('the stretch between two diagrams, over a page without diagrams', () => {
    const pages = [{ page: 4, text: '1. e4 ' + DIAG + '0 e5 2. Кf3' }, { page: 5, text: 'Кc6 3. Сb5' }, { page: 6, text: 'a6 ' + DIAG + '0 4. Сa4' }];
    expect(stretchTokens(pages, { page: 4, index: 0 }, { page: 6, index: 0 })).toEqual(['e5', '2.', 'Кf3', 'Кc6', '3.', 'Сb5', 'a6']);
    expect(stretchTokens(pages, { page: 4, index: 0 }, { page: 6, index: 0 }, true)).toHaveLength(13);
    expect(stretchTokens(pages, null, { page: 4, index: 0 })).toEqual(['1.', 'e4']);
  });
});

// ---------- a whole game of diagrams
function scanOf(g, keyPlies, seed) {
  // one diagram per page; the text of each page: the moves up to its diagram, the mark, the moves after
  const res = [], pages = [];
  keyPlies.forEach((p, k) => {
    const prev = k ? keyPlies[k - 1] : 0, next = k + 1 < keyPlies.length ? keyPlies[k + 1] : p;
    const before = k === 0 ? bookText(g, 0, p, seed + k, false) : '';
    const after = bookText(g, p, next, seed + k, seed > 0);
    void prev;
    pages.push({ page: 10 + k, text: before + ' ' + DIAG + '0 ' + after });
    res.push({ id: (10 + k) + ':0', page: 10 + k, index: 0, fen: g.fens[p], side: g.fens[p].split(' ')[1], sideKnown: k > 0, valid: true, status: 'confirmed', join: k ? 'yes' : undefined });
  });
  return { res, pages };
}

describe('a game made of diagrams becomes one line of moves', () => {
  const g = randomGame(11, 50);
  it('reads the opening and every link, the record plays move by move', () => {
    const { res, pages } = scanOf(g, [12, 22, 34], 0);
    const grp = scanGroups(res);
    expect(grp).toHaveLength(1);
    expect(readGameMoves(res, pages)).toBe(3);
    expect(res[0].lead.ok).toBe(true);
    expect(res[1].seg.ok && res[2].seg.ok).toBe(true);
    const item = gameItemFrom({ id: res[0].id, members: res }, 'Книга', 'fp');
    expect(item.startFen).toBe(START_FEN);
    expect(item.keys.map((k) => [k.line, k.ply])).toEqual([[-1, 12], [-1, 22], [-1, 34]]);
    expect(item.note).toContain('с первого хода');
    const r = Core.parseMovetext(item.startFen, item.text);
    expect(r.err).toBeFalsy();
    expect(sansEq(Core.mainLine(r.root).map((n) => n.san), g.sans.slice(0, 34))).toBe(true);
    // the diagrams are the half-moves 12, 22, 34
    expect(keyNode(r.root, item, 1).fen.split(' ')[0]).toBe(g.fens[22].split(' ')[0]);
    expect(keyAt(item, -1, 0)).toBe(0); // in the opening: the first diagram's page
    expect(keyAt(item, -1, 25)).toBe(1);
    // nothing to read again
    expect(readGameMoves(res, pages)).toBe(0);
  });
  it('a link that does not reach its diagram starts a line of its own; the coach fixes it', () => {
    const { res, pages } = scanOf(g, [12, 22, 34], 0);
    // the page after diagram 2 lost a stretch: the link 2 -> 3 cannot be read
    pages[1].text = pages[1].text.split(' ').slice(0, 8).join(' ');
    readGameMoves(res, pages);
    expect(res[1].seg.ok).toBe(true);
    expect(res[2].seg.ok).toBe(false);
    const item = gameItemFrom({ id: res[0].id, members: res }, 'Книга');
    expect(item.keys.map((k) => [k.line, k.ply])).toEqual([[-1, 12], [-1, 22], [2, 0]]);
    expect(item.note).toContain('2 из 2'.replace('2 из 2', '1 из 2'));
    expect(lineSource(item, 2).fen).toBe(res[2].fen);
    // the coach picks the missing moves one by one until the diagram is reached
    let guard = 0;
    while (!res[2].seg.ok && guard++ < 20) { fixMove(res[2], res[2].seg.fail, g.sans[22 + res[2].seg.fail]); readGameMoves(res, pages); }
    expect(res[2].seg.ok).toBe(true);
    expect(res[2].seg.moves.filter((m) => m.how === 'coach').length).toBeGreaterThan(0);
    const item2 = gameItemFrom({ id: res[0].id, members: res }, 'Книга');
    expect(item2.keys.map((k) => k.line)).toEqual([-1, -1, -1]);
    clearFix(res[2]); readGameMoves(res, pages);
    expect(res[2].seg.ok).toBe(false);
  });
  it('a changed diagram is read again (signature)', () => {
    const { res, pages } = scanOf(g, [12, 22], 0);
    readGameMoves(res, pages);
    const sig = res[1].seg.sig;
    expect(sig.indexOf(linkSig(res[0], res[1]))).toBe(0);
    res[1].fen = g.fens[24]; // the coach corrected the board
    expect(readGameMoves(res, pages)).toBeGreaterThan(0);
    expect(res[1].seg.ok).toBe(false);
  });
  it('the book keeps the coach\'s moves only while the game stays the same', () => {
    const { res, pages } = scanOf(g, [12, 22], 0);
    readGameMoves(res, pages);
    mergeGroup(scanGroups(res)[0]);
    const book = { items: [] };
    mergeScanItems(book, scanUpdate(res, res, 'Книга').items);
    const item = book.items[0];
    item.text = item.text + ' {мой комментарий}';
    mergeScanItems(book, scanUpdate(res, res, 'Книга').items);
    expect(book.items[0].text).toContain('мой комментарий');
    res[1].seg = null; res[0].lead = null; // reading lost: the layout changes, the read text wins
    mergeScanItems(book, scanUpdate(res, res, 'Книга').items);
    expect(book.items[0].text).not.toContain('мой комментарий');
  });
});

describe('a game record with lines elsewhere in the app', () => {
  const g = randomGame(5, 40);
  const { res, pages } = scanOf(g, [10, 20, 30], 0);
  readGameMoves(res, pages);
  const item = gameItemFrom({ id: res[0].id, members: res }, 'Книга', 'fp');
  it('key lines: prototype items without line/ply keep their old meaning', () => {
    const old = { startFen: g.fens[10], text: '', keys: [{ fen: g.fens[10], page: 1 }, { fen: g.fens[20], page: 2, text: '' }] };
    expect([lineOf(old, 0), lineOf(old, 1), plyOf(old, 1)]).toEqual([-1, 1, 0]);
    expect([lineOf(item, 2), plyOf(item, 2)]).toEqual([-1, 30]);
    const bad = JSON.parse(JSON.stringify(item)); bad.keys[2].line = 1; // line 1 is not a line start
    expect(lineOf(bad, 2)).toBe(2);
  });
  it('sets and PGN: one row per position with the moves to the next one', () => {
    const rows = keyRows(item);
    expect(rows).toHaveLength(3);
    expect(rows[0].fen).toBe(START_FEN); // the opening stays with the first position
    expect(rows[1].fen.split(' ')[0]).toBe(g.fens[20].split(' ')[0]);
    expect(Core.mainLine(Core.parseMovetext(rows[1].fen, rows[1].text).root)).toHaveLength(10);
    const ex = expandKeys([item]);
    expect(ex).toHaveLength(3);
    expect(ex[2].title).toContain('позиция 3 из 3');
    // PGN: the whole game in one, since the moves join all the positions
    expect(pgnsOf(item).match(/\[Event /g)).toHaveLength(1);
    expect(pgnsOf(item)).toContain('позиции 1–3 из 3');
  });
  it('backup keeps lines and half-moves, and the first position of a game from move 1', () => {
    const c = sanitizeItem(JSON.parse(JSON.stringify(item)));
    expect(c.keys.map((k) => [k.line, k.ply || 0])).toEqual([[-1, 10], [-1, 20], [-1, 30]]);
    expect(c.keys[0].fen).toBe(item.keys[0].fen);
    expect(c.autoText).toBe(item.text);
  });
  it('the move list marks the diagrams and they open their position', () => {
    const r = Core.parseMovetext(item.startFen, item.text), n = keyNode(r.root, item, 1);
    const html = movesHTML(r.root, r.root, null, (s) => s, { [n.id]: { k: 1, label: '2 · стр. 12', title: 'Позиция 2 из 3' } });
    expect(html).toContain('data-key="1"');
    expect(html).toContain('◆ 2 · стр. 12');
  });
});

describe('synthetic calibration (the numbers the parameters were checked on)', () => {
  it('40 noisy games, 3 links each: most links verify, every verified link is right', () => {
    let links = 0, ok = 0, right = 0, caught = 0;
    for (let s = 1; s <= 40; s++) {
      const g = randomGame(100 + s, 46);
      if (g.sans.length < 46) continue;
      const { res, pages } = scanOf(g, [10, 20, 32, 44], s);
      readGameMoves(res, pages, { lead: false });
      for (let k = 1; k < res.length; k++) {
        links++;
        const want = g.sans.slice([10, 20, 32, 44][k - 1], [10, 20, 32, 44][k]);
        if (res[k].seg.ok) { ok++; if (sansEq(res[k].seg.moves.map((m) => m.san), want)) right++; else if (flagged(res[k].seg.moves, want)) caught++; else if (process.env.CALIB_DEBUG) console.log('WRONG', s, k, want.join(' '), '|', res[k].seg.moves.map((m) => m.san + (m.sure ? '' : '?') + ':' + m.how).join(' '), '|', res[k].seg.unsure, '|', pages[k - 1].text); }
      }
    }
    if (process.env.CALIB_DEBUG) console.log('CALIB links', links, 'verified', ok, 'exact', right, 'differing moves flagged', caught);
    expect(ok / links).toBeGreaterThan(0.85);
    // a reading that reaches the diagram but differs from the book (a transposition, a made-up move)
    // shows the differing moves as unsure: no wrong move is passed off as sure
    expect(right + caught).toBe(ok);
    expect(caught).toBeLessThanOrEqual(3);
  }, 60000);
});
