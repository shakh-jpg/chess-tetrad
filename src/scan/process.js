// Per-page processing of a scanned book (stage B): find the diagrams on the page, read the
// side-to-move marker and recognize the pieces. Each result keeps two small images:
//  - view: the diagram with its number/marker area, for the coach to compare (JPEG);
//  - board: the inner board at 48 px per square (PNG), so it can be recognized again with the
//    book's learned samples after the coach corrects a few boards (stage D).
import { findBoards, readMarker } from './boards.js';
import { recognizeBoardAuto, recognizeSquares, recognizeSquaresCnn, boardSquares, grayToCanvas } from './recognize.js';
import { altsFrom, CONFIDENT } from './review.js';
import { readMoves, readPageMoves, tokenize, toMovetext } from './moves.js';
import { diagramNumbers } from './answers.js';
import { ocrPage, ocrPageLinks } from './ocr.js';
import { readingOrder } from './segment.js';
import { Samples } from '../recognition/samples.js';
import { makeRef } from '../recognition/refs.js';
import { squareName } from './cnn-post.js';
import { fenToMap } from '../board/position.js';

/** Learned piece samples are kept per book (the file name without extension). */
export function profileName(file) { return String(file && file.name || 'Скан').replace(/\.[^.]+$/, '').slice(0, 80); }

function dataUrl(g, r, w, type, quality) {
  var cv = grayToCanvas(g, r), out = document.createElement('canvas');
  var scale = w / r.w; out.width = Math.round(r.w * scale); out.height = Math.round(r.h * scale);
  var ctx = out.getContext('2d'); ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(cv, 0, 0, out.width, out.height);
  var url = out.toDataURL(type, quality);
  cv.width = cv.height = out.width = out.height = 0;
  return url;
}

/** View area: the board plus some room on the left (number, □/■ marker) and below. */
export function viewRect(g, b) {
  var o = b.outer, padL = Math.round(o.w * 0.2), padB = Math.round(o.w * 0.06);
  var x = Math.max(0, o.x - padL), y = Math.max(0, o.y - Math.round(o.w * 0.04));
  return { x: x, y: y, w: Math.min(g.width - x, o.x + o.w + 2 - x), h: Math.min(g.height - y, o.y + o.h + padB - y) };
}

// The recognizer draws its reference pieces with the app's chess font once and keeps them; they
// must not be drawn before the font is loaded (a fallback font reads white pawns as rooks).
var fontReady = null;
export function recogFontReady() {
  if (!fontReady) {
    fontReady = typeof document !== 'undefined' && document.fonts && document.fonts.load
      ? document.fonts.load('52px "Noto Sans Symbols 2"', '♔♕♖♗♘♙♚♛♜♝♞♟').then(function () {}, function () {})
      : Promise.resolve();
  }
  return fontReady;
}

/**
 * Moves for a position from the page text (see scan/moves.js readMoves). Without a □/■ marker
 * the side to move is unknown: both are tried, and the side whose moves read better is returned.
 * toks: tokenize(text) when the caller has it (the runs read on it are kept, scan/moves.js).
 */
export function movesFor(fen, text, sideKnown, toks) {
  var sides = sideKnown === false ? ['w', 'b'] : [fen.split(' ')[1]], best = null, list = toks || tokenize(text || '');
  sides.forEach(function (s) {
    var f = fen.replace(/ [wb] /, ' ' + s + ' '), run = readMoves(f, list);
    if (!best || run.sure > best.run.sure) best = { run: run, fen: f };
  });
  var r = best.run;
  return { fen: best.fen, side: best.fen.split(' ')[1], moves: r.moves.length ? toMovetext(best.fen, r.moves) : '', movesList: r.moves.map(function (m) { return { san: m.san, sure: m.sure }; }) };
}

/**
 * @param opts { ocr: boolean, text?: { hi, k, layer }, onText?: (page, text, layer) => any } ocr: read the
 *   page text (diagram numbers and moves) with OCR — from text.hi, the page rendered k times sharper,
 *   or its PDF text layer; onText gets the moves of every page read, with the diagram places and
 *   marks (pages without diagrams too: a game's moves go on over them; scan/book-text.js);
 *   onLinksText gets the page's moves read the older way (for the diagram links, scan/best-of.js);
 *   the scan dialog does not ask for it any more: that second reading of every page doubled the
 *   scan time, so it runs only from «Сверить связи диаграмм» on the review screen (linksPageText)
 */
export async function processScanPage(img, page, file, opts) {
  // the diagrams in reading order (columns): the order of a game's positions (scan/games.js)
  var boards = readingOrder(findBoards(img), img.width);
  var prof = profileName(file), samples = { old: Samples.list(prof), nn: Samples.nnList(prof) };
  var ocr = null;
  if (opts && opts.ocr && (boards.length || opts.onText)) {
    ocr = await pageText(img, boards, page, opts);
    if (!boards.length) return [];
  }
  // (after the text: pages ask for their text in page order, scan/ocr.js)
  if (boards.length) await recogFontReady();
  var out = [], nums = ocr ? diagramNumbers(ocr.words, boards.map(function (b) { return b.outer; })) : [];
  for (var k = 0; k < boards.length; k++) {
    var b = boards[k], mk = readMarker(img, b);
    var rec = await recognizeBoardAuto(img, b, mk, samples);
    // a piece of a photograph or a drawing: no result. The other diagrams keep their index: ids, the
    // marks in the page text and the book's items refer to it
    if (rec.frame === 'picture') continue;
    if (rec.frame === 'doubt') doubtFrame(rec);
    var r = {
      id: page + ':' + k, page: page, index: k,
      fen: rec.fen, side: rec.side, sideKnown: rec.sideKnown, task: rec.task,
      valid: rec.valid, problems: rec.problems, low: Object.keys(rec.low), conf: Math.round(rec.conf * 1000) / 1000,
      alts: altsFrom(rec.raw),
      // what the recognizer read, kept apart from the coach's edits (recognition references, recognition/refs.js)
      net: rec.fen.split(' ')[0], netLow: Object.keys(rec.low), netCnn: !!rec.cnn,
      view: dataUrl(img, viewRect(img, b), 360, 'image/jpeg', 0.85),
      board: dataUrl(img, b.inner, 384, 'image/png'),
      status: 'new'
    };
    if (rec.frame === 'doubt') r.drawing = true; // the review screen says so also when the position is possible
    if (ocr) {
      if (nums[k]) r.number = nums[k];
      // the text of the moves is kept with the images (scan-store): moves are found again after the coach fixes the board
      r.text = ocr.moves || ocr.text;
    }
    out.push(r);
  }
  if (ocr) pageMoves(out, out.length ? out[0].text : '');
  return out;
}

/** A frame that may be a picture stays for the coach: said on the review screen, never among the «confident» ones. */
function doubtFrame(rec) {
  if (!rec.valid) rec.problems = rec.problems.concat('возможно, это рисунок, а не диаграмма');
  rec.conf = Math.min(rec.conf, CONFIDENT.conf / 2);
}

/**
 * The page text with OCR (or the PDF text layer), stored through opts.onText. When the text cannot
 * be read (the OCR files did not load: offline on the first scan, a failed download; a page that
 * reads too long) the scan goes on without it: opts.onTextFail gets the error, the page keeps no
 * text and «Дочитать текст» reads it later. @returns {Promise<any>} null without text
 */
async function pageText(img, boards, page, opts) {
  var ocr;
  try { ocr = await ocrPage(img, boards, opts.text || null); }
  catch (e) {
    if (opts.onTextFail) await opts.onTextFail(e);
    return null;
  }
  if (opts.onText) await opts.onText(page, ocr.marked, ocr.layer);
  // the older reading of the page for the diagram links (scan/best-of.js)
  if (opts.onLinksText) await opts.onLinksText(page, (await ocrPageLinks(img, boards)).marked);
  return ocr;
}

// all diagrams of the page at once: a stretch of moves belongs to one diagram only.
// Without a □/■ marker the side to move comes from the moves (movesFor tries both).
// keep: results that stay as they are (a board the coach confirmed, moves already there or removed)
function pageMoves(out, text, keep) {
  var toks = tokenize(text);
  var fens = out.map(function (r) { return !r.valid ? null : keep && keep(r) ? r.fen : r.sideKnown ? r.fen : movesFor(r.fen, r.text, false, r.text === text ? toks : undefined).fen; });
  readPageMoves(fens, toks).forEach(function (run, k) {
    if (!fens[k] || !run.moves.length || (keep && keep(out[k]))) return;
    out[k].fen = fens[k]; out[k].side = fens[k].split(' ')[1];
    out[k].moves = toMovetext(fens[k], run.moves);
    out[k].movesList = run.moves.map(function (m) { return { san: m.san, sure: m.sure }; });
  });
}

/**
 * «Дочитать текст»: the text of a page processed earlier without it (a scan before 17.12 without
 * «Читать текст», or the OCR files did not load). The diagrams are not searched or recognized
 * again: the page's results get their diagram numbers, the text kept with their images and the
 * moves after them, as a scan with text gives them. The coach's work stays: a confirmed board is
 * not changed, moves the coach removed are not put back.
 * «Перечитать текст» (opts.reread) reads a page again that has its text: the moves read before give
 * way to the new ones too, except those of a confirmed board.
 * @param img the page at the scan dpi @param {number} page @param {any[]} results the results of
 *   this page (changed in place) @param opts as processScanPage, plus getImages/putImages (scan-store)
 * @returns {Promise<boolean>} the text was read
 */
export async function readScanPageText(img, page, results, opts) {
  var boards = readingOrder(findBoards(img), img.width);
  var ocr = await pageText(img, boards, page, opts);
  if (!ocr) return false;
  var mine = results.filter(function (r) { return r.page === page; }).sort(function (a, b) { return a.index - b.index; });
  var text = ocr.moves || ocr.text, nums = diagramNumbers(ocr.words, boards.map(function (b) { return b.outer; }));
  for (var i = 0; i < mine.length; i++) {
    var r = mine[i], b = boards[r.index];
    if (b && !r.number && nums[r.index]) r.number = nums[r.index];
    r.text = text;
    if (opts.getImages && opts.putImages) {
      var im = await opts.getImages(r.id);
      if (im) await opts.putImages(r.id, { view: im.view, board: im.board, text: text });
    }
  }
  pageMoves(mine, text, function (r) { return r.status === 'confirmed' || r.noMoves || (!opts.reread && !!(r.moves && r.moves.length)); });
  mine.forEach(function (r) { delete r.text; });
  return true;
}

/**
 * The page's moves read the older way (200 dpi, as main read them) for the diagram links: the
 * coach's «Сверить связи диаграмм» on the review screen. @param {any} img the page at 200 dpi
 */
export async function linksPageText(img) {
  var boards = readingOrder(findBoards(img), img.width);
  return (await ocrPageLinks(img, boards)).marked;
}

// --- learning from the coach's corrections (stage D): work on the stored board image

/** @param {string} url data URL of a stored board image @returns {Promise<{width:number,height:number,gray:Uint8ClampedArray}>} */
export function grayFromUrl(url) {
  return new Promise(function (res, rej) {
    var img = new Image();
    img.onload = function () {
      var cv = document.createElement('canvas'); cv.width = img.naturalWidth; cv.height = img.naturalHeight;
      var ctx = cv.getContext('2d', { willReadFrequently: true }); ctx.drawImage(img, 0, 0);
      var d = ctx.getImageData(0, 0, cv.width, cv.height).data, g = new Uint8ClampedArray(cv.width * cv.height);
      for (var i = 0, j = 0; i < g.length; i++, j += 4) g[i] = (d[j] * 299 + d[j + 1] * 587 + d[j + 2] * 114) / 1000;
      var out = { width: cv.width, height: cv.height, gray: g };
      cv.width = cv.height = 0; res(out);
    };
    img.onerror = function () { rej(new Error('board image')); };
    img.src = url;
  });
}
function wholeBoard(g) { return { x: 0, y: 0, w: g.width, h: g.height }; }

/**
 * Remembers the pieces of a corrected board as samples of the book: network features (when the
 * network is available) and the shape features of the old classifier (its fallback).
 * @returns {Promise<number>} samples added
 */
export async function learnBoard(profile, boardUrl, cells) {
  await recogFontReady();
  var g = await grayFromUrl(boardUrl), whole = wholeBoard(g);
  var cnn = await recognizeSquaresCnn(boardSquares(g, whole), null, false);
  var added = cnn ? Samples.learn(profile, null, cells, cnn.squares) : 0;
  return added + Samples.learn(profile, null, cells, recognizeSquares(g, whole, null).squares);
}

/** Recognizes a stored board again with the book's samples; returns the fields to update. */
export async function recognizeAgain(result, boardUrl, profile) {
  await recogFontReady();
  var g = await grayFromUrl(boardUrl), samples = { old: Samples.list(profile), nn: Samples.nnList(profile) };
  var rec = await recognizeBoardAuto(g, { inner: wholeBoard(g) }, { side: result.side, task: result.task }, samples);
  return { fen: rec.fen, valid: rec.valid, problems: rec.problems, low: Object.keys(rec.low), conf: Math.round(rec.conf * 1000) / 1000, alts: altsFrom(rec.raw),
    net: rec.fen.split(' ')[0], netLow: Object.keys(rec.low), netCnn: !!rec.cnn };
}

/**
 * Recognition reference of a confirmed scan result (recognition/refs.js): the squares are cut from
 * the stored board image exactly as for recognition. Null for results of older versions that did
 * not keep what the recognizer read.
 * @param {any} result confirmed result @param {string} boardUrl stored board image
 * @param {string} profile the book @param {string} key stable per diagram (a second confirmation replaces it)
 */
export async function referenceFromScan(result, boardUrl, profile, key) {
  if (!result || !result.net || !boardUrl) return null;
  var g = await grayFromUrl(boardUrl), grays = {};
  boardSquares(g, wholeBoard(g)).forEach(function (q) { grays[squareName(q.row, q.col, false)] = q.gray; });
  return makeRef({
    src: 'scan', key: 'scan:' + key, book: profile, page: typeof result.page === 'number' ? result.page + 1 : null,
    fen: result.fen, net: fenToMap(result.net), final: fenToMap(result.fen), cnn: !!result.netCnn,
    unsure: result.netLow || [], grays: grays
  });
}

// The review screen (ui/scan-review.js) is plugged in here by ui/app.js.
var resultsHandler = null;
export function setScanResultsHandler(fn) { resultsHandler = fn; }
export function onScanResults(state, file, modal) {
  return resultsHandler ? resultsHandler(state, file, modal) : null;
}
