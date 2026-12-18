// Game headers of scanned books (E1-2): the players, place and year of a book game's header reach
// the saved game (title, PGN tags, backups). Made-up names and moves only.
import { describe, it, expect } from 'vitest';
import { headerMark } from '../src/scan/page-text.js';
import { readBookGames } from '../src/scan/book-text.js';
import { gameItemFromText, gameItemFrom, tagsOf, tagsLabel } from '../src/scan/to-items.js';
import { pgnOf } from '../src/ui/backup.js';
import { normalizeHeaders } from '../src/ui/record.js';
import { Chess } from '../src/core/chess.js';

function after(sans) { var c = new Chess(); sans.forEach(function (m) { c.move(m); }); return c.fen(); }
var G1 = ['e4', 'e5', 'Nf3', 'Nc6', 'Bb5', 'a6', 'Ba4', 'Nf6', 'O-O', 'Be7', 'Re1', 'b5', 'Bb3', 'd6', 'c3', 'O-O'];
function diag(id, page, index, fen) { return { id: id, page: page, index: index, fen: fen, valid: true, status: 'confirmed', sideKnown: true }; }

describe('to-items: the tags reach the saved game', function () {
  var tags = { White: 'Ivan Sokol', Black: 'Pyotr Gorn', Site: 'Lindau', Date: '1931.??.??' };
  function members() {
    var a = diag('0:0', 0, 0, after(G1.slice(0, 8))), b = diag('0:1', 0, 1, after(G1));
    return [a, b];
  }
  it('a game read from the text: headers and a title with the players', function () {
    var m = members();
    var pages = [{ page: 0, text: headerMark(tags) + ' ⓜ 1. e4 e5 2. Nf3 Nc6 3. Bb5 a6 4. Ba4 Nf6 ⓓ0 5. O-O Be7 6. Re1 b5 7. Bb3 d6 8. c3 O-O ⓓ1 ⓡ' }];
    var g = readBookGames(pages, m)[0];
    var it2 = gameItemFromText({ id: g.id, members: m, text: g }, 'Book', 'fp');
    expect(it2.headers).toEqual({ White: 'Ivan Sokol', Black: 'Pyotr Gorn', Event: '', Date: '1931.??.??', Result: '*', Site: 'Lindau' });
    expect(it2.title).toBe('Ivan Sokol — Pyotr Gorn, Lindau 1931 · стр. 1 (позиций: 2)');
    var pgn = pgnOf(it2, it2.text);
    expect(pgn).toContain('[White "Ivan Sokol"]');
    expect(pgn).toContain('[Black "Pyotr Gorn"]');
    expect(pgn).toContain('[Site "Lindau"]');
    expect(pgn).toContain('[Date "1931.??.??"]');
  });
  it('a game read by the diagram links keeps the tags of its text game', function () {
    var m = members();
    /** @type {any} */ (m[0]).tgame = { id: '0:0', tags: tags };
    m[1].join = 'yes';
    expect(tagsOf(m)).toEqual(tags);
    var it2 = gameItemFrom({ id: '0:0', members: m }, 'Book');
    expect(it2.headers.White).toBe('Ivan Sokol');
    expect(it2.title.indexOf('Ivan Sokol — Pyotr Gorn')).toBe(0);
  });
  it('no header: the title and the item stay as before', function () {
    var m = members();
    var it2 = gameItemFrom({ id: '0:0', members: m }, 'Book');
    expect(it2.headers).toBeUndefined();
    expect(it2.title).toBe('Партия, стр. 1 (позиций: 2)');
    expect(tagsLabel(null)).toBe('');
  });
  it('the place survives a backup (normalizeHeaders), a recorded game has none', function () {
    expect(normalizeHeaders({ White: 'A', Black: 'B', Site: 'Lindau', Date: '1931.??.??', Result: '*', Event: '' }, 0).Site).toBe('Lindau');
    expect('Site' in normalizeHeaders({ White: 'A', Black: 'B' }, 0)).toBe(false);
  });
});

