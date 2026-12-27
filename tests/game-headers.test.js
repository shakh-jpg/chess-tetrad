// Game headers of scanned books (E1-2): «Player – Player / place year» starts a game and gives its
// PGN tags; a reference to another game inside the author's text, and an example «1.…» in a comment,
// do not start a game. All names, places and moves here are made up (never from real books).
import { describe, it, expect } from 'vitest';
import { headerTags, headerMark, structureMarks } from '../src/scan/page-text.js';
import { bookStream, sameNames, segments, gameStart, readBookGames, START_FEN, P } from '../src/scan/book-text.js';
import { Chess } from '../src/core/chess.js';

/** A line of words at height y, from x on, 30 px per word and 10 px apart. */
function lineOf(text, x, y) {
  return text.split(' ').map(function (t, i) { return { text: t, x0: x + i * 40, y0: y, x1: x + i * 40 + 30, y1: y + 20 }; });
}
/** A paragraph line that fills the column [100, 900]: words spread over the whole width. */
function fullLine(text, y, x0) {
  var ws = text.split(' '), left = x0 || 100, step = (900 - left - 30) / Math.max(1, ws.length - 1);
  return ws.map(function (t, i) { return { text: t, x0: Math.round(left + i * step), y0: y, x1: Math.round(left + i * step) + 30, y1: y + 20 }; });
}
var COL = [{ x0: 0, x1: 1000, y0: 0, y1: 3000 }];

describe('headerTags: players, place and year of a header block', function () {
  it('one line: players, place and year', function () {
    expect(headerTags(['Ivan Sokol – Pyotr Gorn, Lindau 1931'])).toEqual({ White: 'Ivan Sokol', Black: 'Pyotr Gorn', Site: 'Lindau', Date: '1931.??.??' });
  });
  it('the dash ends the first line, the second player below, then an event and the place with the year', function () {
    expect(headerTags(['Тимур Соколов —', 'Остап Горный', 'Кубок Северных озёр,', 'Нижнеозёрск 1968']))
      .toEqual({ White: 'Тимур Соколов', Black: 'Остап Горный', Event: 'Кубок Северных озёр', Site: 'Нижнеозёрск', Date: '1968.??.??' });
  });
  it('the round in parentheses is not part of the place', function () {
    expect(headerTags(['Ivan Sokol –', 'Pyotr Gorn', 'Lindau (3) 1931'])).toEqual({ White: 'Ivan Sokol', Black: 'Pyotr Gorn', Site: 'Lindau', Date: '1931.??.??' });
  });
  it('a hyphenated place is not a pair of players', function () {
    expect(headerTags(['Сан-Озёрск 1950'])).toEqual({});
  });
  it('the mark carries the tags as one word of the page text', function () {
    var m = headerMark({ White: 'Ivan Sokol', Black: 'Pyotr Gorn', Date: '1931.??.??' });
    expect(m).not.toMatch(/\s/);
    expect(m.charAt(0)).toBe('ⓗ');
    expect(headerMark({})).toBe('ⓗ');
  });
});

describe('structureMarks: numbered headers and misread letters', function () {
  function heads(lines) {
    var ws = [].concat(fullLine('a paragraph line of the author text goes on', 100), fullLine('and another line of the same paragraph here', 150));
    lines.forEach(function (l, i) { ws = ws.concat(lineOf(l, 380, 260 + i * 50)); });
    ws = ws.concat(fullLine('the next paragraph of text starts right here', 260 + lines.length * 50 + 60));
    return structureMarks(ws, { cols: COL }).filter(function (m) { return m.text.charAt(0) === 'ⓗ'; });
  }
  it('«№ 46. Spanish game» over the players is a header with the players', function () {
    var h = heads(['№ 46. Spanish game', 'Ivan Sokol – Pyotr Gorn']);
    expect(h.length).toBe(1);
    expect(bookStream([{ page: 0, text: h[0].text + ' 1. e4' }], [])[0].tags).toEqual({ No: '46', White: 'Ivan Sokol', Black: 'Pyotr Gorn' });
  });
  it('names in capitals under the number, the sign «№» misread, Latin look-alikes', function () {
    var tags = function (ls) { var h = heads(ls); expect(h.length).toBe(1); return bookStream([{ page: 0, text: h[0].text + ' 1. e4' }], [])[0].tags; };
    expect(tags(['№ 5. Лесная защита', 'ОЗЁРНЫЙ — ЛУГОВОЙ'])).toEqual({ No: '5', White: 'Озёрный', Black: 'Луговой' });
    expect(tags(['Ne 6. Лесная защита', 'ЛУГОВОЙ — ОЗЁРНЫЙ'])).toEqual({ No: '6', White: 'Луговой', Black: 'Озёрный' });
    expect(tags(['№ 7. Лесная защита', 'KOPHEB — ЛУГОВОЙ'])).toEqual({ No: '7', White: 'Корнев', Black: 'Луговой' });
    expect(tags(['№ 8. Лесная защита', 'SBE — ЛУГОВОЙ'])).toEqual({ No: '8', Black: 'Луговой' });
  });
  it('words of a heading in capitals are not players', function () {
    var h = heads(['КОРОЛЬ — ЛАДЬЯ']);
    expect(h.some(function (m) { return /White/.test(m.text); })).toBe(false);
  });
  it('a name misread by one letter takes the spelling of the other headers', function () {
    var t = [{ White: 'Соболев' }, { Black: 'Соболев' }, { White: 'Соболев' }, { Black: 'Соволев' }, { White: 'Соколев' }];
    sameNames(t);
    expect(t[3].Black).toBe('Соболев');
    expect(t[4].White).toBe('Соколев');
  });
  it('a bare «№ 75» is the number of a diagram, not a header', function () {
    expect(heads(['№ 75']).length).toBe(0);
  });
  it('two misread letters around a dash are not players', function () {
    expect(heads(['Ca — Uo']).length).toBe(0);
  });
});

describe('structureMarks: a header is set apart from the text', function () {
  // a column of paragraph lines [100, 900] with a header block centred in it
  var words = [].concat(
    fullLine('first paragraph line of the author text goes', 100),
    fullLine('on and on about the opening and the', 150),
    lineOf('ends here.', 100, 200),
    lineOf('Ivan Sokol —', 380, 300),
    lineOf('Pyotr Gorn', 390, 350),
    lineOf('Lindau (3) 1931', 390, 400),
    fullLine('the game began quietly and then White', 500, 160),
    fullLine('played well, as in the game Ilya Brod – Oleg Vint,', 550),
    fullLine('Ostrov 1925, where the knight went to f5', 600),
    // a reference that starts a line of the paragraph: a full line, not set apart
    fullLine('Ilya Brod – Oleg Vint, Ostrov 1925, a long fight', 650),
    fullLine('followed by a quiet ending which Black held', 700),
    // in parentheses
    lineOf('(Ilya Brod – Oleg Vint)', 380, 800)
  );
  it('finds the centred block with its tags and nothing in the paragraphs', function () {
    var heads = structureMarks(words, { cols: COL }).filter(function (m) { return m.text.charAt(0) === 'ⓗ'; });
    expect(heads.length).toBe(1);
    expect(heads[0].y0).toBe(300);
    expect(heads[0].y1).toBe(420);
    expect(bookStream([{ page: 0, text: heads[0].text + ' 1. e4' }], [])[0].tags).toEqual({ White: 'Ivan Sokol', Black: 'Pyotr Gorn', Site: 'Lindau', Date: '1931.??.??' });
  });
  it('a short line after a paragraph with space above it is a header too (left-aligned books)', function () {
    var ws = [].concat(fullLine('a paragraph line of the author text goes on', 100), fullLine('and another line of the same paragraph here', 150),
      lineOf('Ilya Brod – Oleg Vint', 100, 260), fullLine('the next paragraph of text starts right here', 310));
    var heads = structureMarks(ws, { cols: COL }).filter(function (m) { return m.text.charAt(0) === 'ⓗ'; });
    expect(heads.length).toBe(1);
    expect(heads[0].y0).toBe(260);
  });
});

// made-up games: positions after a few moves
function after(sans) { var c = new Chess(); sans.forEach(function (m) { c.move(m); }); return c.fen(); }
var G1 = ['e4', 'e5', 'Nf3', 'Nc6', 'Bb5', 'a6', 'Ba4', 'Nf6', 'O-O', 'Be7', 'Re1', 'b5', 'Bb3', 'd6', 'c3', 'O-O'];
var G1TEXT = '1. e4 e5 2. Nf3 Nc6 3. Bb5 a6 4. Ba4 Nf6 5. O-O Be7 6. Re1 b5 7. Bb3 d6 8. c3 O-O';
var TAGS = headerMark({ White: 'Ivan Sokol', Black: 'Pyotr Gorn', Site: 'Lindau', Date: '1931.??.??' });
function diag(id, page, index, fen) { return { id: id, page: page, index: index, fen: fen, valid: true, status: 'confirmed', sideKnown: true }; }

describe('book-text: headers in the stream', function () {
  it('a header before «1.» starts the game and gives its tags', function () {
    var d = diag('0:0', 0, 0, after(G1.slice(0, 8)));
    var d2 = diag('0:1', 0, 1, after(G1));
    var pages = [{ page: 0, text: TAGS + ' ⓜ 1. e4 e5 2. Nf3 Nc6 3. Bb5 a6 4. Ba4 Nf6 ⓓ0 5. O-O Be7 6. Re1 b5 7. Bb3 d6 8. c3 O-O ⓓ1 ⓡ' }];
    var games = readBookGames(pages, [d, d2]);
    expect(games.length).toBe(1);
    expect(games[0].start).toBe('start');
    expect(games[0].tags).toEqual({ White: 'Ivan Sokol', Black: 'Pyotr Gorn', Site: 'Lindau', Date: '1931.??.??' });
    expect(games[0].found).toBe(2);
  });

  it('a header followed by moves of the game being read is a reference: it does not cut the game', function () {
    var d = diag('0:0', 0, 0, after(G1.slice(0, 8)));
    var d2 = diag('1:0', 1, 0, after(G1));
    var ref = headerMark({ White: 'Ilya Brod', Black: 'Oleg Vint' });
    var pages = [
      { page: 0, text: TAGS + ' ⓜ 1. e4 e5 2. Nf3 Nc6 3. Bb5 a6 4. Ba4 Nf6 ⓓ0' },
      // «…as in Brod – Vint…» right before the next moves of this game
      { page: 1, text: ref + ' ⓜ 5. O-O Be7 6. Re1 b5 ⓥ 6... d6 ' + ref + ' ⓜ 7. Bb3 d6 8. c3 O-O ⓓ0 ⓡ' }
    ];
    var cls = bookStream(pages, [d, d2]);
    expect(cls.filter(function (c) { return c.kind === 'head'; }).length).toBe(1);
    expect(segments(cls).length).toBe(1);
    var games = readBookGames(pages, [d, d2]);
    expect(games.length).toBe(1);
    expect(games[0].members).toEqual(['0:0', '1:0']);
    expect(games[0].found).toBe(2);
  });

  it('a header followed by a diagram is a game from a position', function () {
    var d = diag('0:0', 0, 0, after(G1.slice(0, 10)));
    var d2 = diag('0:1', 0, 1, after(G1));
    var pages = [{ page: 0, text: TAGS + ' ⓓ0 ⓜ 6. Re1 b5 7. Bb3 d6 8. c3 O-O ⓓ1 ⓡ' }];
    var cls = bookStream(pages, [d, d2]);
    expect(cls[0].kind).toBe('head');
    var games = readBookGames(pages, [d, d2]);
    expect(games.length).toBe(1);
    expect(games[0].tags.White).toBe('Ivan Sokol');
  });

  it('a header over an ending: its diagram number («5.12») is skipped, the diagram and «1…» follow', function () {
    var d = diag('0:0', 0, 0, '8/8/4k3/8/8/4K3/4P3/8 w - - 0 1');
    var cls = bookStream([{ page: 0, text: TAGS + ' ⓜ 5.12 ⓓ0 ⓥ 1. Kd3 Kd5 2. e4+ Ke5' }], [d]);
    expect(cls[0].kind).toBe('head');
    cls = bookStream([{ page: 0, text: TAGS + ' ⓜ 5. 12 ⓥ 1... Kd5 2. Kd3' }], []);
    expect(cls[0].kind).toBe('head');
  });

  it('an example «1.…» in the text after a game is not a game of its own in a book with headers', function () {
    var d = diag('0:0', 0, 0, after(G1));
    var ex = after(['d4', 'Nf6', 'c4', 'g6', 'Nc3', 'd5']);
    var dx = diag('0:1', 0, 1, ex);
    var pages = [{ page: 0, text: TAGS + ' ⓜ ' + G1TEXT + ' ⓓ0 ⓡ ⓜ 1. d4 Nf6 2. c4 g6 3. Nc3 d5 ⓓ1 ⓥ 4. cxd5' }];
    var cls = bookStream(pages, [d, dx]);
    var segs = segments(cls);
    expect(segs.length).toBe(2);
    expect(gameStart(cls, segs[1][0], segs[1][1]).kind).toBe('diagram');
    var games = readBookGames(pages, [d, dx]);
    expect(games.length).toBe(1);
    expect(games[0].members).toEqual(['0:0']);
  });

  it('without headers in the pages a bare «1.» still starts and cuts games (as before)', function () {
    var d = diag('0:0', 0, 0, after(G1));
    var ex = after(['d4', 'Nf6', 'c4', 'g6', 'Nc3', 'd5']);
    var dx = diag('0:1', 0, 1, ex);
    var pages = [{ page: 0, text: 'ⓜ ' + G1TEXT + ' ⓓ0 ⓜ 1. d4 Nf6 2. c4 g6 3. Nc3 d5 ⓓ1' }];
    var cls = bookStream(pages, [d, dx]);
    expect(segments(cls).length).toBe(2);
    var games = readBookGames(pages, [d, dx]);
    expect(games.length).toBe(2);
    expect(games.every(function (g) { return g.start === 'start'; })).toBe(true);
  });

  it('in a book with headers a bare «1.» inside a game does not cut it (P.bareCut off)', function () {
    expect(P.bareCut).toBe(false);
    var d = diag('0:0', 0, 0, after(G1));
    var pages = [{ page: 0, text: TAGS + ' ⓜ ' + G1TEXT + ' ⓥ 1. d4 d5 ⓜ ⓓ0 ⓡ' }];
    var cls = bookStream(pages, [d]);
    expect(segments(cls).length).toBe(1);
  });

  it('the first part of the pages may start a game at «1.» without its header (the header was on an earlier page)', function () {
    var d = diag('0:0', 0, 0, after(G1));
    var pages = [{ page: 0, text: 'ⓜ ' + G1TEXT + ' ⓓ0 ⓡ ' + TAGS + ' ⓜ 1. d4 d5 2. c4 e6' }];
    var cls = bookStream(pages, [d]);
    var segs = segments(cls);
    expect(gameStart(cls, segs[0][0], segs[0][1]).kind).toBe('start');
  });
});

describe('START_FEN sanity', function () {
  it('is the initial position', function () { expect(new Chess().fen()).toBe(START_FEN); });
});

describe('book-text: the «1.» right after a header (E1-4, light part)', function () {
  var d = diag('0:0', 0, 0, after(G1.slice(0, 8)));
  var d2 = diag('0:1', 0, 1, after(G1));
  var rest = ' 2. Nf3 Nc6 3. Bb5 a6 4. Ba4 Nf6 ⓓ0 ⓜ 5. O-O Be7 6. Re1 b5 7. Bb3 d6 8. c3 O-O ⓓ1 ⓡ';
  it('its type misread as regular: the game still starts at move 1', function () {
    var games = readBookGames([{ page: 0, text: TAGS + ' ⓥ 1. e4 e5' + rest }], [d, d2]);
    expect(games.length).toBe(1);
    expect(games[0].start).toBe('start');
    expect(games[0].lines[0].text.indexOf('1. e4 e5 2. Nf3')).toBe(0);
  });
  it('a main-line «1.» later in the game wins over a regular one after the header', function () {
    var cls = bookStream([{ page: 0, text: TAGS + ' ⓥ 1. d4 ⓜ 1. e4 e5' + rest }], [d, d2]);
    var st = gameStart(cls, 0, cls.length);
    expect(st.kind).toBe('start');
    expect(cls[st.at + 1].t).toBe('e4');
  });
  it('without a header a regular «1.» does not start the game (as before)', function () {
    var games = readBookGames([{ page: 0, text: 'ⓥ 1. e4 e5' + rest }], [d, d2]);
    expect(games[0].start).toBe('diagram');
  });
});
