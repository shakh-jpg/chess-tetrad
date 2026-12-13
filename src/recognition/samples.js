// User piece samples for diagram recognition, one set per book.
// Moved verbatim from the prototype (shakhmatnaya-tetrad_artifact_2026-11-13.html); see git history.
import { Store } from '../storage/store.js';

var Samples = (function () {
  var KEY = '__recog', data = { id: KEY, created: 0, profiles: {}, last: '' }, MAXP = 8, MAXNN = 24, MAXNN_SURE = 3;
  function load(rec) { if (rec && rec.profiles) data = rec; }
  function persist() { Store.put(JSON.parse(JSON.stringify(data))); }
  function names() { return Object.keys(data.profiles); }
  // two kinds of samples share a book's list: shape features of the old classifier (bits, asp, rel, dr)
  // and network features (e: unit vector of SquareNet, see recognition/cnn.js)
  function all(name) { var a = Object.prototype.hasOwnProperty.call(data.profiles, name) ? data.profiles[name] : null; return Array.isArray(a) ? a : []; }
  function list(name) { return all(name).filter(function (m) { return m.bits; }); }
  function nnList(name) { return all(name).filter(function (m) { return m.e; }); }
  function count(name) { return all(name).length; }
  // известные результаты распознавания → образцы (по одному набору на книгу)
  function learn(name, feats, cells, res) {
    if (name === '__proto__') return 0; // not a usable key of a plain object
    var arr = data.profiles[name] = all(name), added = 0;
    res.forEach(function (r) {
      var exp = cells[r.sq] || null;
      if (r.emb) { added += learnNn(arr, r, exp); return; }
      if (!r.f) return;
      if (r.p === exp && r.conf >= 0.2) return;           // и так уверенно распознаётся
      var dup = arr.some(function (m) { return m.bits && m.p === exp && Math.abs(m.asp - r.f.asp) < 0.03 && Math.abs(m.rel - r.f.rel) < 0.03 && Math.abs((m.dr || 0) - r.f.dr) < 0.1 && m.bits.every(function (v, i) { return Math.abs(v - r.f.bits[i]) < 0.12; }); });
      if (dup) return;
      var same = arr.filter(function (m) { return m.bits && m.p === exp; });
      if (same.length >= MAXP) arr.splice(arr.indexOf(same[0]), 1);
      arr.push({ p: exp, bits: r.f.bits, asp: r.f.asp, rel: r.f.rel, dr: r.f.dr }); added++;
    });
    data.last = name; persist(); return added;
  }
  // Network features: every misread or unsure square is kept, plus a few sure ones of each piece
  // (so that the neighbours of a corrected square are not only mistakes). Near-duplicates are skipped.
  function learnNn(arr, r, exp) {
    var mine = arr.filter(function (m) { return m.e && m.p === exp; });
    var sure = r.p === exp && r.conf >= 0.5;
    if (sure && mine.length >= MAXNN_SURE) return 0;
    var dup = mine.some(function (m) { var s = 0; for (var i = 0; i < m.e.length; i++) s += m.e[i] * r.emb[i]; return s > 0.985; });
    if (dup) return 0;
    if (mine.length >= MAXNN) arr.splice(arr.indexOf(mine[0]), 1);
    arr.push({ p: exp, e: r.emb.slice() });
    return 1;
  }
  function reset(name) { delete data.profiles[name]; persist(); }
  function exportAll() { return JSON.parse(JSON.stringify(data.profiles)); }
  function merge(profiles) {
    if (!profiles || typeof profiles !== 'object') return;
    Object.keys(profiles).forEach(function (n) {
      // a backup file is untrusted: the key "__proto__" must not replace the object's prototype
      if (n === '__proto__') return;
      var arr = profiles[n]; if (!Array.isArray(arr)) return;
      data.profiles[n] = arr.filter(function (m) {
        return m && ((Array.isArray(m.bits) && m.bits.length === 256 && typeof m.asp === 'number' && typeof m.rel === 'number') ||
          (Array.isArray(m.e) && m.e.length >= 16 && m.e.length <= 512 && m.e.every(function (v) { return typeof v === 'number' && isFinite(v); })));
      }).slice(0, 400);
    });
    persist();
  }
  return { exportAll: exportAll, merge: merge, load: load, names: names, list: list, nnList: nnList, count: count, learn: learn, reset: reset, get last() { return data.last; }, setLast: function (n) { data.last = n; persist(); } };
})();

export { Samples };
export default Samples;
