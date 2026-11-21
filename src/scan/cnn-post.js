// @ts-check
// Post-processing of the network output (recognition/cnn.js) for one board: the piece of each
// square with its confidence and ranked alternatives (in the format of the old classifier, so the
// chess-rule fixes, the orange "unsure" squares and one-click alternatives work the same), the
// book's learned squares as nearest neighbours of the network features, and the board orientation.
import { CNN_CLASSES } from '../recognition/cnn.js';

// A square is "unsure" (orange) when the best class beats the second by less than this
// probability margin. Chosen on synthetic validation (ml/calibrate.py): 0.7 marks ~5% of the
// squares and catches ~80% of the mistakes there; 0.5 would catch only 55%.
export var LOW_MARGIN = 0.7;
// Nearest neighbours among the squares the coach corrected in this book: cosine similarity of the
// features from which a neighbour starts to count, and how strongly the closest ones pull.
// On synthetic boards 87% of same-piece pairs of one board are >= 0.85 and 3% of different-piece pairs.
export var NN_MIN = 0.85;
export var NN_K = 3;

/** Square name of a cut square (row 0 = top of the picture). @param {number} row @param {number} col @param {boolean} [flipped] Black at the bottom */
export function squareName(row, col, flipped) {
  return flipped ? 'abcdefgh'[7 - col] + (row + 1) : 'abcdefgh'[col] + (8 - row);
}

/** @param {ArrayLike<number>} v @returns {Float32Array} unit vector */
export function unit(v) {
  var s = 0, i, out = new Float32Array(v.length);
  for (i = 0; i < v.length; i++) s += v[i] * v[i];
  s = Math.sqrt(s) || 1;
  for (i = 0; i < v.length; i++) out[i] = v[i] / s;
  return out;
}

/**
 * Mixes the network probabilities with the coach's corrections of this book: the closest stored
 * squares (cosine similarity >= NN_MIN) vote for their piece, closer ones stronger.
 * @param {Float32Array} probs @param {ArrayLike<number>} emb
 * @param {{p: string|null, e: number[]}[]|null|undefined} samples
 * @returns {Float32Array}
 */
export function blendWithSamples(probs, emb, samples) {
  if (!samples || !samples.length) return probs;
  var q = unit(emb), near = [];
  for (var i = 0; i < samples.length; i++) {
    var e = samples[i].e, s = 0;
    for (var k = 0; k < q.length && k < e.length; k++) s += q[k] * e[k];
    if (s >= NN_MIN) near.push({ s: s, p: samples[i].p });
  }
  if (!near.length) return probs;
  near.sort(function (a, b) { return b.s - a.s; });
  near = near.slice(0, NN_K);
  var vote = new Float32Array(probs.length), wsum = 0;
  near.forEach(function (n) {
    var w = (n.s - NN_MIN) / (1 - NN_MIN), c = CNN_CLASSES.indexOf(n.p || 'empty');
    if (c >= 0) { vote[c] += w; wsum += w; }
  });
  if (!wsum) return probs;
  // the pull grows with the similarity of the closest stored square (up to 0.9 for an exact twin)
  var pull = 0.9 * (near[0].s - NN_MIN) / (1 - NN_MIN), out = new Float32Array(probs.length);
  for (var j = 0; j < probs.length; j++) out[j] = (1 - pull) * probs[j] + pull * vote[j] / wsum;
  return out;
}

/**
 * One square from class probabilities.
 * scores: per piece type the best probability over both colours (used by applyChessRules/altsFrom).
 * @param {string} sq @param {Float32Array} probs
 */
export function squareFromProbs(sq, probs) {
  var order = Array.from(probs.keys()).sort(function (a, b) { return probs[b] - probs[a]; });
  var best = order[0], label = CNN_CLASSES[best];
  /** @type {Object<string, number>} */ var scores = {};
  for (var c = 1; c < CNN_CLASSES.length; c++) {
    var t = CNN_CLASSES[c][1];
    if (scores[t] === undefined || probs[c] > scores[t]) scores[t] = probs[c];
  }
  var conf = probs[best] - probs[order[1]];
  return { sq: sq, p: label === 'empty' ? null : label, conf: label === 'empty' ? 1 : conf, margin: conf, scores: scores, pEmpty: probs[0] };
}

/** Converts the network's confidence margin to the old classifier's scale (low below 0.1). @param {number} margin */
export function confFromMargin(margin) { return margin < LOW_MARGIN ? 0.05 * margin / LOW_MARGIN : 0.1 + 0.9 * (margin - LOW_MARGIN) / (1 - LOW_MARGIN); }

/**
 * Is the board shown with Black at the bottom? Decided from the pawns only (they move towards
 * the opponent): at least two pawns of each colour, white pawns clearly higher on the picture
 * than black ones. Kings and pieces alone are not reliable (endgames), then null (unknown).
 * @param {{row: number, p: string|null}[]} squares row 0 = top of the picture
 * @returns {boolean|null}
 */
export function detectFlip(squares) {
  var w = [], b = [];
  squares.forEach(function (s) { if (s.p === 'wP') w.push(s.row); else if (s.p === 'bP') b.push(s.row); });
  if (w.length < 2 || b.length < 2) return null;
  var mean = function (a) { return a.reduce(function (x, y) { return x + y; }, 0) / a.length; };
  var d = mean(w) - mean(b); // > 0 normally (white pawns lower on the picture)
  if (d <= -1.5) return true;
  if (d >= 1.5) return false;
  return null;
}
