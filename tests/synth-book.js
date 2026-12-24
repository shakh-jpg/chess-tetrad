// Generated books for the «text first» reader (scan/book-text.js): random legal games with
// variations and diagrams, written in several notations and layouts, spoiled the way OCR spoils
// them, cut into pages with the diagram marks of scan/ocr.js. Nothing here comes from a real book.
import { Chess } from '../src/core/chess.js';

export const MAIN = 'ⓜ', VAR = 'ⓥ', RESULT = 'ⓡ', HEAD = 'ⓗ';
export const START = 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1';

/** mulberry32: a small seeded generator (an LCG repeats patterns at a fixed stride of calls). */
export function rng(seed) {
  let a = (seed * 2654435761) >>> 0;
  return () => { a = (a + 0x6D2B79F5) >>> 0; let t = a; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}
const pick = (r, a) => a[Math.floor(r() * a.length)];

/** Random legal moves from a position (captures a little more likely, like real games). */
export function randomLine(r, fen, plies) {
  const c = new Chess(fen), fens = [c.fen()], sans = [];
  for (let i = 0; i < plies; i++) {
    const ms = c.moves({ verbose: true });
    if (!ms.length) break;
    const caps = ms.filter((m) => m.captured);
    const m = caps.length && r() < 0.3 ? pick(r, caps) : pick(r, ms);
    c.move(m.san); sans.push(m.san); fens.push(c.fen());
  }
  return { sans, fens };
}

const RU = { K: 'Кр', Q: 'Ф', R: 'Л', B: 'С', N: 'К' };
const DE = { K: 'K', Q: 'D', R: 'T', B: 'L', N: 'S' };
const FIG = { K: '♔', Q: '♕', R: '♖', B: '♗', N: '♘' };

/** A move written in a notation. @param {string} fen position before @param {string} san */
export function writeMove(fen, san, notation) {
  const c = new Chess(fen), m = c.move(san);
  const p = m.piece === 'p' ? '' : m.piece.toUpperCase(), cap = !!m.captured;
  const sign = /[+#]$/.test(m.san) ? m.san.slice(-1) : '';
  if (m.flags.includes('k')) return notation === 'en' || notation === 'fig' ? 'O-O' + sign : '0-0' + sign;
  if (m.flags.includes('q')) return notation === 'en' || notation === 'fig' ? 'O-O-O' + sign : '0-0-0' + sign;
  const promo = m.promotion ? m.promotion.toUpperCase() : '';
  const short = m.san.replace(/[+#]/g, '');
  switch (notation) {
    case 'fig': return (p ? FIG[p] + short.slice(1) : short) + sign;
    case 'ru': return (p ? RU[p] + short.slice(1) : short).replace('x', ':') + (promo ? '' : '') + sign;
    case 'ru-long': return (p ? RU[p] : '') + m.from + (cap ? ':' : '—') + m.to + (promo ? RU[promo] || promo : '') + sign;
    case 'de-long': return (p ? DE[p] : '') + m.from + (cap ? '×' : '-') + m.to + (promo ? DE[promo] : '') + sign;
    default: return m.san;
  }
}

/** OCR damage of one written move (seeded). */
function spoil(r, t, notation, level) {
  if (!level) return t;
  let s = t;
  const x = r();
  if (notation === 'fig' && /^[♔♕♖♗♘]/.test(s)) {
    // figurines: Tesseract reads them as a digit, a sign, or loses them
    if (x < 0.45) s = pick(r, ['2', '5', '7', '3', '4', '9']) + s.slice(1);
    else if (x < 0.65) s = s.slice(1);
    else if (x < 0.8) s = pick(r, ['*', '&', '%', '#']) + s.slice(1);
  }
  if (notation === 'de-long' || notation === 'ru-long') {
    if (r() < 0.25 * level) s = s.replace(/[—-]/, pick(r, ['', '—', '–', '-', '.']));
  }
  if (s !== t && /^[a-h]/.test(s) && /^[♔♕♖♗♘]/.test(t)) return s; // a lost figurine: the rest reads well
  if (r() < 0.06 * level) s = s.replace(/c/, 'e'); else if (r() < 0.04 * level) s = s.replace(/e/, 'c');
  if (r() < 0.03 * level) s = s.replace(/b/, 'h');
  if (r() < 0.03 * level) s = s.replace(/3/, '8'); else { const r2 = r(); if (r2 < 0.03 * level) s = s.replace(/6/, '5'); }
  if (r() < 0.02 * level) s = s.replace(/1/, 'l');
  if (r() < 0.02 * level) s = s + pick(r, ['!', '?', ',', '.']);
  return s;
}

const PROSE = {
  ru: ['белые', 'сильнее', 'было', 'после', 'чёрные', 'теперь', 'угрожая', 'позиция', 'выигрывает', 'лучше', 'с', 'идеей', 'и', 'на'],
  de: ['Weiss', 'besser', 'war', 'nach', 'Schwarz', 'droht', 'Stellung', 'gewinnt', 'mit', 'und', 'auf', 'der'],
  en: ['White', 'better', 'was', 'after', 'Black', 'threatens', 'position', 'wins', 'with', 'and', 'the', 'on']
};

/**
 * A book of several games.
 * opts: { notation: 'en'|'fig'|'ru'|'ru-long'|'de-long', style: 'bold'|'paren'|'table', noise: 0..2,
 *   games, full (share of games from move 1), headers (print headers/results), varRate, foreign, puzzles }
 * Returns { pages: [{ page, text }], diagrams, truth: { games: [{ id, start, startFen, main, moves: Set('placement side|san'), diagrams: [ids] }], foreign: [ids], puzzles: [ids] } }
 */
export function makeBook(seed, opts = {}) {
  const r = rng(seed);
  const o = Object.assign({ notation: 'fig', style: 'bold', noise: 1, games: 4, full: 0.5, headers: true, varRate: 0.15, foreign: 0.3, puzzles: 1, lang: 'ru', lost: 0.02 }, opts);
  const toks = []; // { t } or { diag }
  const diagrams = [], truth = { games: [], foreign: [], puzzles: [] };
  let did = 0;
  const addDiag = (fen, extra) => { const d = Object.assign({ id: 'd' + did++, fen, side: fen.split(' ')[1], sideKnown: r() < 0.6, valid: true, status: 'new', task: false }, extra); diagrams.push(d); toks.push({ diag: d }); return d; };
  const prose = (n) => { for (let i = 0; i < n; i++) toks.push({ t: pick(r, PROSE[o.lang]) }); };
  const flagMain = () => { if (o.style === 'bold') toks.push({ t: MAIN }); };
  const flagVar = () => { if (o.style === 'bold') toks.push({ t: VAR }); };
  const W = (fen, san) => spoil(r, writeMove(fen, san, o.notation), o.notation, o.noise);
  const numTok = (n, white) => {
    let t = white ? n + '.' : n + '...';
    if (o.noise && r() < 0.05 * o.noise) t = white ? n + ',' : n + '..';
    return t;
  };
  for (let g = 0; g < o.games; g++) {
    const full = r() < o.full;
    const plies = 30 + Math.floor(r() * 40);
    let line = randomLine(r, START, plies + 24);
    while (line.sans.length < 40) line = randomLine(r, START, plies + 24); // a random game ended early (mate)
    const from = full ? 0 : 16 + Math.floor(r() * 8);
    const startFen = line.fens[from];
    const game = { id: '', start: full ? 'start' : 'diagram', startFen, main: line.sans.slice(from), moves: new Set(), diagrams: [] };
    game.byNum = new Set();
    const addTruth = (fen, san) => { game.moves.add(fen.split(' ').slice(0, 2).join(' ') + '|' + san.replace(/[+#]/g, '')); game.byNum.add(fen.split(' ')[5] + fen.split(' ')[1] + san.replace(/[+#]/g, '')); };
    if (o.headers) { toks.push({ t: HEAD }); prose(2); }
    if (!full) { const d = addDiag(startFen); game.diagrams.push(d.id); game.id = d.id; }
    // main-line diagrams: at a few plies
    const diagAt = new Set();
    const nd = 1 + Math.floor(r() * 3);
    for (let i = 0; i < nd; i++) diagAt.add(from + 4 + Math.floor(r() * (line.sans.length - from - 6)));
    let white = startFen.split(' ')[1] === 'w', inRow = 0;
    flagMain();
    for (let i = from; i < line.sans.length; i++) {
      const fen = line.fens[i], san = line.sans[i], n = parseInt(fen.split(' ')[5], 10);
      addTruth(fen, san);
      const lost = o.noise && r() < o.lost * o.noise && i > from + 1;
      if (white) toks.push({ t: numTok(n, true) });
      else if (i === from || inRow === 0) toks.push({ t: numTok(n, false) });
      // the bold type misread: a main move marked as regular (and back)
      const flip = o.style === 'bold' && o.noise && r() < 0.04 * o.noise;
      if (flip) flagVar();
      if (!lost) toks.push({ t: W(fen, san) });
      if (flip) flagMain();
      inRow++;
      // a diagram after this move: the position after it
      if (diagAt.has(i)) {
        const d = addDiag(line.fens[i + 1]); game.diagrams.push(d.id); inRow = 0;
        if (o.style === 'bold') flagMain();
      }
      // a variation instead of this move (printed after it, as books do)
      if (i > from && i < line.sans.length - 1 && r() < o.varRate) {
        const vf = line.fens[i], vc = new Chess(vf), alts = vc.moves().filter((m) => m !== line.sans[i]);
        if (alts.length) {
          const first = pick(r, alts), c2 = new Chess(vf); c2.move(first);
          const rest = randomLine(r, c2.fen(), Math.floor(r() * 6));
          const vs = [first].concat(rest.sans), vfens = [vf].concat(rest.fens);
          if (o.style === 'paren' || o.style === 'table') toks.push({ t: '(' }); else { prose(Math.floor(r() * 2)); flagVar(); }
          let vw = vf.split(' ')[1] === 'w';
          for (let k = 0; k < vs.length; k++) {
            const vn = parseInt(vfens[k].split(' ')[5], 10);
            if (vw) toks.push({ t: numTok(vn, true) }); else if (k === 0) toks.push({ t: numTok(vn, false) });
            toks.push({ t: W(vfens[k], vs[k]) });
            addTruth(vfens[k], vs[k]);
            vw = !vw;
          }
          // a diagram inside the variation (sometimes): the position after its last move
          if (vs.length >= 2 && r() < 0.25) { const c3 = new Chess(vfens[vs.length - 1]); c3.move(vs[vs.length - 1]); const d = addDiag(c3.fen()); game.diagrams.push(d.id); }
          if (o.style === 'paren' || o.style === 'table') toks.push({ t: ')' }); else { prose(1 + Math.floor(r() * 3)); flagMain(); }
          inRow = 0;
        }
      }
      // some prose between moves
      if (r() < 0.1) { prose(1 + Math.floor(r() * 3)); inRow = 0; }
      white = !white;
    }
    // a diagram of another game for comparison
    if (r() < o.foreign) {
      prose(3);
      const other = randomLine(r, START, 20 + Math.floor(r() * 30));
      const d = addDiag(other.fens[other.fens.length - 1]); truth.foreign.push(d.id);
      prose(2);
      const sc = new Chess(d.fen), sm = sc.moves();
      if (sm.length) { flagVar(); toks.push({ t: numTok(parseInt(d.fen.split(' ')[5], 10), d.fen.split(' ')[1] === 'w') }); toks.push({ t: W(d.fen, sm[0]) }); }
      flagMain();
    }
    if (o.headers) toks.push({ t: pick(r, ['1-0', '0-1', '½-½', RESULT]) });
    if (game.id === '') game.id = 'start' + g;
    truth.games.push(game);
    // puzzles between the games («ход белых»)
    for (let p = 0; p < o.puzzles; p++) {
      if (r() < 0.5) continue;
      const pl = randomLine(r, START, 20 + Math.floor(r() * 20));
      const d = addDiag(pl.fens[pl.fens.length - 1], { task: true }); truth.puzzles.push(d.id);
      prose(4);
    }
  }
  // pages of about 140 tokens; diagram marks numbered per page
  const pages = [];
  let cur = [], page = 0, k = 0;
  const per = 110 + Math.floor(r() * 60);
  toks.forEach((x, i) => {
    if (x.diag) { x.diag.page = page; x.diag.index = k++; cur.push('ⓓ' + x.diag.index); }
    else cur.push(x.t);
    if (cur.length >= per && i < toks.length - 1 && !x.diag) { pages.push({ page, text: cur.join(' ') }); cur = []; page++; k = 0; }
  });
  if (cur.length) pages.push({ page, text: cur.join(' ') });
  return { pages, diagrams, truth, toks };
}

/**
 * Scores a reading against the truth, the way a coach compares it with the book: a main-line move
 * is right when the book's main line has the same move at the same place (index from the line's
 * start); a variation move when the book has that move with that number and side in this game.
 */
export function score(book, games) {
  const out = { games: 0, truthGames: book.truth.games.length, moves: 0, right: 0, sure: 0, unsure: 0, wrongSure: 0, wrongUnsure: 0, diagrams: 0, found: 0, foreignIn: 0, puzzlesIn: 0, mainTruth: 0, mainRight: 0 };
  const byDiag = {};
  book.truth.games.forEach((g) => { g.diagrams.forEach((d) => { byDiag[d] = g; }); out.diagrams += g.diagrams.length; out.mainTruth += g.main.length; });
  games.forEach((rg) => {
    out.games++;
    const votes = {};
    rg.members.forEach((id) => { const g = byDiag[id]; if (g) votes[g.id] = (votes[g.id] || 0) + 1; if (book.truth.foreign.includes(id)) out.foreignIn++; if (book.truth.puzzles.includes(id)) out.puzzlesIn++; });
    const tg = book.truth.games.find((g) => g.id === Object.keys(votes).sort((a, b) => votes[b] - votes[a])[0]) || null;
    rg.members.forEach((id) => { if (tg && tg.diagrams.includes(id) && rg.missing.indexOf(id) < 0) out.found++; });
    const truthMain = tg ? mainPositions(tg) : null;
    rg.lines.forEach((ln) => {
      // where this line starts in the book's main line (-1: not on it)
      const i0 = truthMain ? truthMain.findIndex((p) => p === ln.fen.split(' ').slice(0, 2).join(' ')) : -1;
      walkText(ln.fen, ln.text, (fen, san, sure, path, isMain) => {
        out.moves++;
        let ok;
        // the book's move from this very position, or (main line) the book's move at this place
        ok = !!tg && tg.moves.has(fen.split(' ').slice(0, 2).join(' ') + '|' + san.replace(/[+#]/g, ''));
        if (!ok && isMain && i0 >= 0) ok = !!tg.main[i0 + path.length - 1] && tg.main[i0 + path.length - 1].replace(/[+#]/g, '') === san.replace(/[+#]/g, '');
        if (!ok && !isMain) ok = !!tg && tg.byNum.has(numKey(fen, san));
        if (ok) out.right++;
        if (sure) { out.sure++; if (!ok) { out.wrongSure++; (out.list = out.list || []).push({ game: rg, line: rg.lines.indexOf(ln), path: path.join(' '), san, fen }); } } else { out.unsure++; if (!ok) out.wrongUnsure++; }
        if (ok && isMain && i0 >= 0 && ln === rg.lines[0]) out.mainRight++;
      }, rg, ln);
    });
  });
  return out;
}
const numKey = (fen, san) => fen.split(' ')[5] + fen.split(' ')[1] + san.replace(/[+#]/g, '');
/** Placement+side of each position of the true main line. */
function mainPositions(tg) {
  if (!tg.byNum) { tg.byNum = new Set(); tg.moves.forEach((k) => {}); }
  const c = new Chess(tg.startFen), out = [c.fen().split(' ').slice(0, 2).join(' ')];
  tg.main.forEach((san) => { c.move(san); out.push(c.fen().split(' ').slice(0, 2).join(' ')); });
  return out;
}
/** Walks every move of a movetext with variations: fn(fenBefore, san, sure). */
export function walkText(fen, text, fn, rg, ln) {
  const doubt = new Set((rg.doubt || []).filter((d) => d.line === rg.lines.indexOf(ln)).map((d) => d.path.join(' ')));
  const toks = String(text).replace(/\(/g, ' ( ').replace(/\)/g, ' ) ').split(/\s+/).filter((t) => t && !/^\d+\.+$/.test(t) && !/^\{/.test(t));
  const stack = [];
  let cur = { fen, path: [] }, prev = null;
  for (const t of toks) {
    if (t === '(') { stack.push({ cur, prev }); cur = prev; continue; }
    if (t === ')') { ({ cur, prev } = stack.pop()); continue; }
    const c = new Chess(cur.fen), m = c.move(t.replace(/[!?]+$/, ''), { sloppy: true });
    if (!m) return;
    const path = cur.path.concat([m.san.replace(/[+#]/g, '')]);
    fn(cur.fen, m.san, !doubt.has(path.join(' ')), path, stack.length === 0);
    prev = cur; cur = { fen: c.fen(), path };
  }
}

// ---------- books of other types (24.12): no bold type, full notation, tables, endings, short games

/** Kinds of books of makeTypeBook. */
export const TYPES = ['soviet', 'mini', 'plain', 'columns', 'endings', 'modern'];

/** A random sparse position (kings, a rook or a minor piece each, a few pawns), the side to move not in check. */
export function randomEnding(r) {
  const files = 'abcdefgh';
  for (;;) {
    const at = {}, put = (p, lo, hi) => { for (let k = 0; k < 20; k++) { const sq = pick(r, files.split('')) + (lo + Math.floor(r() * (hi - lo + 1))); if (!at[sq]) { at[sq] = p; return; } } };
    put('K', 1, 8); put('k', 1, 8);
    if (r() < 0.7) { put(pick(r, ['R', 'R', 'B', 'N']), 1, 8); put(pick(r, ['r', 'r', 'b', 'n']), 1, 8); }
    for (let i = 1 + Math.floor(r() * 3); i > 0; i--) put('P', 2, 6);
    for (let i = Math.floor(r() * 4); i > 0; i--) put('p', 3, 7);
    const rows = [];
    for (let y = 8; y >= 1; y--) { let s = '', n = 0; for (const f of files) { const p = at[f + y]; if (!p) n++; else { if (n) s += n; n = 0; s += p; } } if (n) s += n; rows.push(s); }
    const side = r() < 0.6 ? 'w' : 'b', pos = rows.join('/'), c = new Chess(), o = new Chess();
    if (!c.load(pos + ' ' + side + ' - - 0 1') || !o.load(pos + ' ' + (side === 'w' ? 'b' : 'w') + ' - - 0 1')) continue;
    if (o.in_check() || c.moves().length < 3) continue;
    return c.fen();
  }
}

/** A move as the book prints it: pawn captures by two files («cd») in Russian short notation, «long» in full. */
function printed(r, fen, san, notation, pawnFiles) {
  const m = new Chess(fen).move(san);
  if (pawnFiles && m.piece === 'p' && m.captured && !m.promotion && r() < 0.8) return m.from[0] + m.to[0] + (/[+#]$/.test(m.san) ? m.san.slice(-1) : '');
  const t = writeMove(fen, san, notation === 'fig-ru' ? 'fig' : notation);
  return notation === 'fig-ru' ? t.replace('x', ':') : t;
}

/** What the OCR does to a word of a book in full notation or in letters. Returns the words it becomes. */
function damage(r, t, noise, long) {
  if (!noise) return t;
  const p = (x) => r() < x * noise;
  if (p(0.012)) return '';
  if (p(0.012)) return pick(r, ['Lff', 'se.', 'e.+.', 'L', '♔.6 ∞', 'e♔8∞']);
  let s = t;
  if (long) {
    if (p(0.2)) s = s.replace(':', pick(r, [' ± ', ' : ', ': ', ' :', '+ ', '! ', '± ']));
    if (p(0.12)) s = s.replace('—', pick(r, ['— ', '—−', '-', ' —', '']));
    if (p(0.12) && /^[a-h]/.test(s)) s = pick(r, ['♘', '♘ ', '— ♘']) + s;
    if (p(0.06)) s = '—' + s;
  }
  if (p(0.12)) s = s.replace(/^К(?=[a-h:])/, 'K');
  if (p(0.02)) s = s.replace(/^[ФЛСК♔♕♖♗♘]/, pick(r, ['', 'W', '2', 'Q', '♔К']));
  if (p(0.015)) s = s.replace(/c/, 'e'); if (p(0.01)) s = s.replace(/3/, '8');
  if (p(0.08)) s += pick(r, ['!', '?', '!?', '??', '!!']);
  return s;
}

/**
 * The damage of a text model that reads letters well («reader: 'clean'»): no stray figurines, but signs
 * are lost: the «:» of a capture, the «№» of a game; one figurine is taken for another.
 */
function lightDamage(r, t, noise, long) {
  if (!noise) return t;
  const p = (x) => r() < x * noise;
  if (p(0.008)) return '';
  let s = t;
  if (long && p(0.3)) s = s.replace(':', pick(r, [' ', ' ', ': ', ' :']));
  if (long && p(0.12)) s = s.replace('—', '— ');
  if (p(0.02)) s = s.replace(/^[♕♖♗♘]/, pick(r, ['♖', '♗']));
  if (p(0.01)) s = s.replace(/c/, 'e');
  if (p(0.08)) s += pick(r, ['!', '?', '!?', '??', '!!']);
  return s;
}

/**
 * A book of one type, spoiled as the OCR spoils it; the text goes in lines, each with the type mark
 * the bold check gives (in a book without bold type: regular, now and then bold by mistake).
 *   soviet   main line in full Russian notation (e2—e4, Кg1—f3), comments in short notation, headers, few diagrams
 *   mini     short games one after another («N 25. 1. e2—e4 …»), no headers, no diagrams
 *   plain    short Russian letters without bold type, variations in brackets, «cd» for a pawn capture
 *   columns  the moves in two columns, one move pair per line, «7. ....» before a black move after a comment
 *   endings  diagrams, each followed by moves numbered from «1.» in its position
 *   modern   figurines, the main line bold, «cd» for a pawn capture, words lost
 *   theory   no games at all: prose with single moves and short examples of openings
 * opts.flip: this share of the lines of a bold book gets the wrong type mark.
 * opts.reader 'clean': the damage of a better text model (lightDamage) instead of the first one's.
 * Returns { pages, diagrams, games: [{ startFen, main, diagrams }], main: Set, vars: Set } (keys «placement side|san»).
 */
export function makeTypeBook(seed, type, opts = {}) {
  const r = rng(seed * 7 + 3), o = Object.assign({ noise: 1, games: type === 'mini' ? 9 : type === 'endings' ? 8 : 3, varRate: 0.15 }, opts), noise = o.noise, clean = o.reader === 'clean', spoilt = clean ? lightDamage : damage;
  const bold = type === 'modern' || (type === 'endings' && r() < 0.5), long = type === 'soviet' || type === 'mini' || type === 'columns';
  const short = type === 'modern' || type === 'endings' ? 'fig-ru' : 'ru', files = type === 'modern' || type === 'plain' || long;
  const lines = [], diagrams = [], book = { games: [], main: new Set(), vars: new Set(), names: new Set() };
  let cur = [], curFlag = '', did = 0;
  const flush = () => { if (cur.length) lines.push({ flag: curFlag, text: cur.join(' ') }); cur = []; };
  const put = (t, flag) => { if (t === '') return; if (flag !== curFlag || cur.length >= 6) { flush(); curFlag = flag; } cur.push(t); };
  const diagram = (fen, extra) => { flush(); const d = Object.assign({ id: 'd' + did++, fen, side: fen.split(' ')[1], sideKnown: r() < 0.6, valid: true, status: 'new', task: false }, extra); diagrams.push(d); lines.push({ diag: d }); return d; };
  const prose = (n, flag) => { for (let i = 0; i < n; i++) put(pick(r, PROSE.ru), flag); };
  const key = (fen, san) => fen.split(' ').slice(0, 2).join(' ') + '|' + san.replace(/[+#]/g, '');
  const number = (n, white) => {
    if (noise && r() < 0.015 * noise) return pick(r, ['', '.' + String(n).slice(-1) + '.', n + ',']);
    return white ? n + '.' : n + (r() < 0.5 ? '...' : pick(r, ['..', '….', '.…..', '. ...']));
  };
  const variation = (fen, avoid, brackets) => {
    const alts = new Chess(fen).moves().filter((m) => m !== avoid); if (!alts.length) return;
    const first = pick(r, alts), c = new Chess(fen); c.move(first);
    const rest = randomLine(r, c.fen(), Math.floor(r() * 5)), vs = [first].concat(rest.sans), fens = [fen].concat(rest.fens);
    if (brackets && !(noise && r() < 0.06 * noise)) put('(', 'v'); else prose(1, 'v');
    vs.forEach((san, k) => {
      const white = fens[k].split(' ')[1] === 'w', n = +fens[k].split(' ')[5];
      if (white || !k) put(number(n, white), 'v');
      put(spoilt(r, printed(r, fens[k], san, short, files), noise, false), 'v');
      book.vars.add(key(fens[k], san)); book.names.add(numKey(fens[k], san));
    });
    if (brackets && !(noise && r() < 0.06 * noise)) put(')', 'v'); else prose(1, 'v');
  };
  /** The main line from a position. */
  const game = (startFen, sans, diagramsOf) => {
    const g = { startFen, main: sans, diagrams: diagramsOf }, c = new Chess(startFen);
    let fresh = true;
    const at = new Set(); if (type !== 'mini' && type !== 'endings') for (let i = 1 + Math.floor(r() * 2); i > 0; i--) at.add(8 + Math.floor(r() * Math.max(1, sans.length - 10)));
    sans.forEach((san, i) => {
      const fen = c.fen(), white = c.turn() === 'w', n = +fen.split(' ')[5];
      if (white || fresh) { if (type === 'columns') flush(); put(number(n, white), 'm'); }
      fresh = false;
      put(spoilt(r, printed(r, fen, san, long ? 'ru-long' : short, files && !long), noise, long), 'm');
      book.main.add(key(fen, san)); book.names.add(numKey(fen, san)); c.move(san);
      if (at.has(i)) { const d = diagram(c.fen()); g.diagrams.push(d.id); fresh = true; }
      if (r() < o.varRate) { variation(fen, san, type === 'plain' || type === 'endings' || (type === 'mini' && r() < 0.6)); fresh = true; }
      else if (r() < 0.06) { prose(1 + Math.floor(r() * 3), 'v'); fresh = true; }
    });
    book.games.push(g);
    flush();
  };
  for (let g = 0; g < o.games; g++) {
    if (type === 'theory') {
      prose(8, 'v'); if (r() < 0.6) variation(START, '', false); prose(5, 'v');
      const l = randomLine(r, START, 12); variation(l.fens[l.fens.length - 1], '', r() < 0.5); prose(6, 'v');
      if (r() < 0.5) diagram(randomEnding(r), {});
      continue;
    }
    if (type === 'endings') {
      const fen = randomEnding(r), l = randomLine(r, fen, 5 + Math.floor(r() * 16));
      if (r() < 0.5) { flush(); lines.push({ flag: '', text: HEAD }); }
      put(5 + '.' + (10 + g), 'v'); const d = diagram(fen, { sideKnown: r() < 0.8 });
      game(fen, l.sans, [d.id]); prose(3, 'v'); flush();
      continue;
    }
    if (type === 'mini') { let l; do l = randomLine(r, START, 13 + Math.floor(r() * 14)); while (l.sans.length < 12); flush(); if (r() < 0.8) put((clean && r() < 0.7 ? pick(r, ['', '', '♔ ', '± ']) : 'N ') + (20 + g) + '.', 'v'); game(START, l.sans, []); if (r() < 0.6) put('×.', 'v'); prose(2, 'v'); flush(); continue; }
    let l; do l = randomLine(r, START, 40 + Math.floor(r() * 40)); while (l.sans.length < 36);
    if (r() < 0.8) { flush(); lines.push({ flag: '', text: HEAD }); }
    game(START, l.sans, []);
    if (r() < 0.5) { flush(); lines.push({ flag: '', text: RESULT }); } else prose(4, 'v');
    flush();
  }
  flush();
  const pages = [], per = 38 + Math.floor(r() * 12);
  let page = 0, k = 0, buf = [];
  lines.forEach((ln) => {
    if (ln.diag) { ln.diag.page = page; ln.diag.index = k++; buf.push('ⓓ' + ln.diag.index); }
    else {
      const seen = bold ? (o.flip && ln.flag && r() < o.flip ? (ln.flag === 'm' ? 'v' : 'm') : ln.flag) : noise && r() < 0.1 ? 'm' : ln.flag && 'v';
      buf.push((seen === 'm' ? MAIN + ' ' : seen === 'v' ? VAR + ' ' : '') + ln.text);
    }
    if (buf.length >= per) { pages.push({ page, text: buf.join(' ') }); buf = []; page++; k = 0; }
  });
  if (buf.length) pages.push({ page, text: buf.join(' ') });
  return Object.assign(book, { pages, diagrams, type });
}

/** A reading of makeTypeBook compared with the truth, move by move (the position and the move must be the book's). */
export function scoreType(book, games) {
  const out = { main: book.main.size, mainOk: 0, mainSure: 0, mainNear: 0, vars: book.vars.size, varOk: 0, wrongSure: 0, wrongUnsure: 0, wrongName: 0, truthGames: book.games.length, games: games.length, falseGames: 0 };
  const seen = new Map(), key = (fen, san) => fen.split(' ').slice(0, 2).join(' ') + '|' + san.replace(/[+#]/g, '');
  // wrongName: sure moves the book does not have at that number at all (the others are its moves in a position one move off)
  const names = book.names;
  games.forEach((g) => {
    let ok = 0, all = 0;
    g.lines.forEach((ln) => walkText(ln.fen, ln.text, (fen, san, sure) => {
      const k = key(fen, san); all++;
      if (book.main.has(k) || book.vars.has(k)) { ok++; seen.set(k, seen.get(k) || sure); } else if (sure) { out.wrongSure++; if (!names.has(numKey(fen, san))) out.wrongName++; } else out.wrongUnsure++;
    }, g, ln));
    if (ok * 2 < all) out.falseGames++;
  });
  book.main.forEach((k) => { if (seen.has(k)) { out.mainOk++; if (seen.get(k)) out.mainSure++; } });
  book.vars.forEach((k) => { if (seen.has(k) && !book.main.has(k)) out.varOk++; });
  // the main line as the coach reads it: the book's move at its number, even past a move put in wrongly
  book.games.forEach((g) => {
    let best = 0;
    const c = new Chess(g.startFen), want = new Set(g.main.map((san) => { const k = c.fen().split(' ')[5] + c.turn() + san.replace(/[+#]/g, ''); c.move(san); return k; }));
    games.forEach((x) => x.lines.forEach((ln) => { let n = 0; if (ln.fen.split(' ')[0] === g.startFen.split(' ')[0]) walkText(ln.fen, ln.text, (fen, san, sure, path, main) => { if (main && want.has(numKey(fen, san))) n++; }, x, ln); best = Math.max(best, n); }));
    out.mainNear += best;
  });
  return out;
}
