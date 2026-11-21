// Recognition references ("эталоны"): what is stored, eviction of the oldest, statistics.
import { describe, it, expect } from 'vitest';
import { IDBFactory } from 'fake-indexeddb';
import { makeRef, refEntry, refStats, createRefs, encodeGray, decodeGray, unsureSquares, boardFen, REFS_MAX } from '../src/recognition/refs.js';
import { fenToMap } from '../src/board/position.js';
import { squareName } from '../src/scan/cnn-post.js';

const FINAL = '4k3/8/8/8/8/8/4P3/4K2R';
const gray = (v) => new Uint8Array(48 * 48).fill(v);
function allGrays() { const g = {}; for (let r = 0; r < 8; r++) for (let c = 0; c < 8; c++) g[squareName(r, c, false)] = gray(r * 8 + c); return g; }
// the network read the rook as a knight and missed the pawn; e1 was unsure but right
function ref(extra) {
  const net = fenToMap('4k3/8/8/8/8/8/8/4K2N'), final = fenToMap(FINAL);
  return makeRef({ src: 'diagram', book: 'Книга', page: 12, fen: FINAL + ' w - - 0 1', net, final, cnn: true, unsure: ['e1', 'h1'], grays: allGrays(), now: 1000, ...extra });
}
function memDb() {
  const m = new Map();
  return { m, get: async (id) => m.get(id) || null, put: async (r) => { m.set(r.id, JSON.parse(JSON.stringify(r))); return true; }, del: async (id) => { m.delete(id); return true; } };
}

describe('a reference', () => {
  it('keeps the final position, what was read, the corrected and unsure squares and only their images', () => {
    const r = ref();
    expect(r).toMatchObject({ v: 1, src: 'diagram', book: 'Книга', page: 12, net: '4k3/8/8/8/8/8/8/4K2N', fixed: ['e2', 'h1'], unsure: ['e1'], cnn: true, size: 48 });
    expect(Object.keys(r.cells).sort()).toEqual(['e1', 'e2', 'h1']);
    expect(decodeGray(r.cells.e2)).toEqual(gray(6 * 8 + 4));
    // no personal data: only these fields
    expect(Object.keys(r).sort()).toEqual(['book', 'cells', 'cnn', 'fen', 'fixed', 'id', 'net', 'page', 'size', 'src', 't', 'unsure', 'v']);
  });
  it('the same key replaces (a diagram confirmed twice is one reference)', () => {
    expect(ref({ key: 'scan:fp:3:0' }).id).toBe('ref:scan:fp:3:0');
    expect(ref().id).not.toBe(ref().id);
  });
  it('gray images round-trip through base64', () => {
    const g = new Uint8Array(2304).map((_, i) => i % 256);
    expect(decodeGray(encodeGray(g))).toEqual(g);
    expect(encodeGray(g).length).toBe(3072);
  });
  it('unsure squares: low-confidence pieces, and empty squares with a small network margin', () => {
    const res = [{ sq: 'a1', p: 'wR', conf: 0.05 }, { sq: 'a2', p: 'wP', conf: 0.5 }, { sq: 'a3', p: null, conf: 1, margin: 0.3 }, { sq: 'a4', p: null, conf: 1, margin: 0.95 }];
    expect(unsureSquares(res, true)).toEqual(['a1', 'a3']);
    expect(unsureSquares(res, false)).toEqual(['a1']);
  });
  it('statistics: pieces of the final position the recognizer had right', () => {
    const e = refEntry(ref());
    expect(e).toMatchObject({ pieces: 4, pieceOk: 2, sqOk: 62, fixed: 2 });
    const exact = refEntry(makeRef({ src: 'scan', fen: FINAL, net: fenToMap(FINAL), final: fenToMap(FINAL), cnn: true, grays: {} }));
    expect(refStats([e, exact])).toMatchObject({ boards: 2, pieces: 8, pieceOk: 6, pct: 75, exact: 1, sqOk: 126, squares: 128 });
    expect(refStats([])).toMatchObject({ boards: 0, pct: 0 });
    expect(boardFen(fenToMap(FINAL))).toBe(FINAL);
  });
});

describe('the reference store', () => {
  it('adds, keeps at most `max`, drops the oldest with their images', async () => {
    const db = memDb(), R = createRefs(db, 3);
    for (let i = 0; i < 5; i++) await R.add(ref({ key: 'k' + i, now: 1000 + i }));
    const keys = (await R.entries()).map((e) => e.key);
    expect(keys).toEqual(['ref:k2', 'ref:k3', 'ref:k4']);
    expect(db.m.has('ref:k0')).toBe(false);
    expect(db.m.has('ref:k4')).toBe(true);
    expect((await R.stats()).boards).toBe(3);
    expect(REFS_MAX).toBe(500);
  });
  it('a second confirmation of the same diagram replaces it; parallel adds lose nothing', async () => {
    const R = createRefs(memDb(), 10);
    await Promise.all([R.add(ref({ key: 'a' })), R.add(ref({ key: 'b' })), R.add(ref({ key: 'a', now: 5 }))]);
    const e = await R.entries();
    expect(e.map((x) => x.key)).toEqual(['ref:b', 'ref:a']);
    expect(e[1].t).toBe(5);
  });
  it('export has everything for ml/eval_refs.py; clear removes all', async () => {
    const db = memDb(), R = createRefs(db, 10);
    await R.add(ref({ key: 'a' })); await R.add(ref({ key: 'b' }));
    const out = await R.exportAll();
    expect(out).toMatchObject({ format: 'tetrad-recognition-refs', v: 1, size: 48 });
    expect(out.classes[0]).toBe('empty');
    expect(out.refs.map((r) => r.id)).toEqual(['ref:a', 'ref:b']);
    expect(await R.clear()).toBe(2);
    expect(db.m.size).toBe(0);
    expect((await R.stats()).boards).toBe(0);
  });
  it('works on the scan database (IndexedDB)', async () => {
    const S = await import('../src/scan/scan-store.js');
    S.useScanStore({ indexedDB: new IDBFactory(), storage: null });
    const { Refs } = await import('../src/recognition/refs.js');
    expect(await Refs.add(ref({ key: 'x' }))).toBe(1);
    expect((await Refs.stats())).toMatchObject({ boards: 1, pieces: 4, pieceOk: 2, pct: 50 });
    expect((await Refs.exportAll()).refs[0].cells.e2).toBe(encodeGray(gray(52)));
    await Refs.clear();
    expect((await Refs.stats()).boards).toBe(0);
  });
});
