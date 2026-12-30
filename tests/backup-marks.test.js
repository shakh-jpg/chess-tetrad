// @ts-check
// A copy of the library («Данные») keeps the moves «под вопросом» and the diagrams inside
// variations of a game read from a book. Made-up moves only.
import { describe, it, expect } from 'vitest';
import { Chess } from '../src/core/chess.js';
import { Core } from '../src/core/index.js';
import { pathNode, keyNode, offMain } from '../src/core/key-lines.js';
import { gameItemFromText, mergeScanItems, forgetGame, sameGame } from '../src/scan/to-items.js';
import { makeBackup, parseBackup } from '../src/ui/backup.js';

function after(sans) { var c = new Chess(); sans.forEach(function (m) { c.move(m); }); return c.fen(); }
var MAIN = ['e4', 'e5', 'Nf3', 'Nc6'], SIDE = ['e4', 'c5', 'Nf3', 'd6'], TAIL = after(MAIN.concat('Bb5', 'a6'));
function diag(id, index, fen) { return { id: id, page: 0, index: index, fen: fen, side: 'w', task: false, valid: true, status: 'confirmed' }; }

// diagrams: on the main line, inside a variation, and one that starts a line of its own
function game() {
  var m = [diag('0:0', 0, after(MAIN)), diag('0:1', 1, after(SIDE)), diag('0:2', 2, TAIL)];
  var text = {
    start: 'start', found: 3, total: 3, unsure: 3,
    lines: [{ fen: Core.START, text: '1. e4 e5 (1... c5 2. Nf3 d6) 2. Nf3 Nc6', ti: MAIN }, { rid: '0:2', fen: TAIL, text: '4. Ba4 Nf6', ti: [] }],
    keys: { '0:0': { line: 0, path: MAIN }, '0:1': { line: 0, path: SIDE, off: true }, '0:2': { line: 1, path: [] } },
    doubt: [{ line: 0, path: MAIN.slice(0, 3) }, { line: 0, path: SIDE.slice(0, 3) }, { line: 1, path: ['Ba4', 'Nf6'] }]
  };
  return gameItemFromText({ id: '0:0', members: m, text: text }, 'Book', 'fp');
}
function restored(it) {
  var r = /** @type {any} */ (parseBackup(JSON.stringify(makeBackup([{ id: 'b', name: 'Book', created: 1, items: [it] }], null, 1, null))));
  return r.books[0].items[0];
}

describe('a copy of the library and a game read from a book', function () {
  it('every move «под вопросом» is still marked, on the main line, in a variation and on another line', function () {
    var it0 = game(), c = restored(it0);
    expect(it0.doubt.map(function (d) { return d.line; })).toEqual([-1, -1, 2]);
    expect(c.doubt).toEqual(it0.doubt);
    c.doubt.forEach(function (d) {
      var src = d.line === -1 ? { fen: c.startFen, text: c.text } : c.keys[d.line];
      expect(pathNode(Core.parseMovetext(src.fen, src.text).root, d.path)).toBeTruthy();
    });
  });
  it('the diagrams stay where they were, also inside a variation', function () {
    var it0 = game(), c = restored(it0);
    expect(c.keys).toEqual(it0.keys);
    expect(offMain(c, 1)).toBe(true);
    expect(keyNode(Core.parseMovetext(c.startFen, c.text).root, c, 1).fen.split(' ')[0]).toBe(after(SIDE).split(' ')[0]);
  });
  it('saving the scan again after the copy was loaded keeps what the coach wrote', function () {
    var c = restored(game()), book = { items: [c] };
    c.text = c.text.replace('e4 e5', 'e4 {My note} e5');
    mergeScanItems(book, [game()]);
    expect(book.items[0].text).toContain('My note');
    expect(book.items[0].doubt).toEqual(game().doubt);
  });
  it('marks of a game the app put together, and the games the coach deleted, stay', function () {
    var it0 = Object.assign(game(), { byApp: true, broken: 1, spot: 'scan-game-0-1' }), c = restored(it0);
    expect([c.byApp, c.broken, c.spot]).toEqual([true, 1, 'scan-game-0-1']);
    var book = /** @type {any} */ ({ id: 'b', name: 'Book', created: 1, scanFp: 'fp', items: [it0] });
    forgetGame(book, game());
    book.gone.push(null, { id: 'x', startFen: 'junk' });
    var b = /** @type {any} */ (parseBackup(JSON.stringify(makeBackup([book], null, 1, null)))).books[0];
    expect(b.scanFp).toBe('fp');
    expect(b.gone).toHaveLength(1);
    expect(sameGame(b.gone[0], game())).toBe(true);
    var bad = restored(Object.assign(game(), { byApp: 'yes', broken: '<b>', spot: 5 }));
    expect([bad.byApp, bad.broken, bad.spot]).toEqual([undefined, undefined, undefined]);
  });
  it('a game without diagrams and a single position keep their «?»', function () {
    var doubt = [{ line: -1, path: ['e4', 'e5'] }];
    ['game', 'puzzle'].forEach(function (type) {
      expect(restored({ id: 'scan-text-1-1', type: type, title: 'Game', startFen: Core.START, text: '1. e4 e5', plies: 2, doubt: doubt }).doubt).toEqual(doubt);
    });
  });
  it('a copied copy is the same', function () {
    var c = restored(game());
    expect(restored(c)).toEqual(c);
  });
  it('broken marks in a file are dropped, the game is kept', function () {
    var it0 = /** @type {any} */ (game()), good = it0.doubt[0];
    it0.doubt = [good, null, 5, {}, { line: 9, path: ['e4'] }, { line: -2, path: ['e4'] }, { line: 0.5, path: ['e4'] }, { line: '0', path: ['e4'] },
      { line: -1, path: 'e4' }, { line: -1, path: [] }, { line: -1, path: [{}] }, { line: -1, path: ['x'.repeat(13)] }];
    it0.keys[1].path = ['<img src=x onerror=1>'];
    var c = restored(it0);
    expect(c.doubt).toEqual([good]);
    expect(c.keys[1].path).toBeUndefined();
    expect(c.keys[1].offMain).toBeUndefined();
    it0.doubt = 'x';
    expect(restored(it0).doubt).toBeUndefined();
  });
});
