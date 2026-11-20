// @ts-check
// Square classifier on a small neural network (SquareNet, trained in ml/ on synthetic boards).
// onnxruntime-web (WASM backend, one thread) and the model are loaded only when a diagram is
// recognized for the first time; the service worker caches them then (they are not in the first
// offline download). If anything fails, callers fall back to the old classifier (recog.js).

/** Classes of the network output, in order. */
export var CNN_CLASSES = ['empty', 'wK', 'wQ', 'wR', 'wB', 'wN', 'wP', 'bK', 'bQ', 'bR', 'bB', 'bN', 'bP'];
export var CNN_SIZE = 48;

/** @type {any} */ var ort = null;
/** @type {any} */ var session = null;
/** @type {Promise<boolean>|null} */ var loading = null;
/** @type {string|Uint8Array|null} */ var source = null;
var disabled = false;

/** Test hook / Node: the model as bytes or URL; null = the bundled model. @param {string|Uint8Array|null} src */
export function setCnnModel(src) { source = src; session = null; loading = null; }
/** Switches the network off (tests of the fallback, or a user setting). @param {boolean} off */
export function setCnnDisabled(off) { disabled = !!off; }

async function bundledModelUrl() {
  // Vite emits the file into assets/ with a content hash; it is fetched only now.
  var m = await import('./model/squarenet.onnx?url');
  return m.default;
}

/** Loads onnxruntime-web and the model once. @returns {Promise<boolean>} true when the network is ready */
export function loadCnn() {
  if (disabled) return Promise.resolve(false);
  if (session) return Promise.resolve(true);
  if (!loading) {
    loading = (async function () {
      try {
        ort = await import('onnxruntime-web/wasm');
        ort.env.wasm.numThreads = 1;       // no SharedArrayBuffer needed (static hosting without COOP/COEP)
        ort.env.wasm.proxy = false;
        var src = source || await bundledModelUrl();
        session = await ort.InferenceSession.create(src, { executionProviders: ['wasm'], graphOptimizationLevel: 'all' });
        return true;
      } catch (e) {
        if (typeof console !== 'undefined') console.warn('CNN unavailable, using the old recognizer:', e && /** @type {any} */ (e).message || e);
        session = null;
        loading = null; // a later attempt may succeed (e.g. back online)
        return false;
      }
    })();
  }
  return loading;
}

/** Softmax of one row. @param {Float32Array|number[]} row @returns {Float32Array} */
export function softmax(row) {
  var m = -Infinity, out = new Float32Array(row.length), s = 0, i;
  for (i = 0; i < row.length; i++) if (row[i] > m) m = row[i];
  for (i = 0; i < row.length; i++) { out[i] = Math.exp(row[i] - m); s += out[i]; }
  for (i = 0; i < row.length; i++) out[i] /= s;
  return out;
}

/**
 * Classifies gray squares (48x48, 0..255, white = 255).
 * @param {Uint8Array[]|Uint8ClampedArray[]} grays
 * @returns {Promise<{probs: Float32Array, emb: Float32Array}[]|null>} null when the network is unavailable
 */
export async function cnnClassify(grays) {
  if (!grays.length || !(await loadCnn())) return null;
  var n = grays.length, P = CNN_SIZE * CNN_SIZE, x = new Float32Array(n * P);
  for (var i = 0; i < n; i++) { var g = grays[i]; for (var k = 0; k < P; k++) x[i * P + k] = g[k] / 255; }
  var res = await session.run({ x: new ort.Tensor('float32', x, [n, 1, CNN_SIZE, CNN_SIZE]) });
  var L = res.logits.data, E = res.emb.data, C = CNN_CLASSES.length, D = E.length / n, out = [];
  for (var j = 0; j < n; j++) out.push({ probs: softmax(L.subarray(j * C, (j + 1) * C)), emb: E.slice(j * D, (j + 1) * D) });
  return out;
}
