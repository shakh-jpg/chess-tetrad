// @ts-check
// Online lesson: the puzzle counter («Решено: 7 из 9 · с первой попытки: 5»). Pure (no DOM, no
// network): the coach's app feeds it and it answers what to show and what to save.
//
// The board of the lesson is shared, so a puzzle is solved once for everyone. The rules:
//   * A puzzle counts when its solving was started in the lesson and it is finished: solved by moves,
//     the solution shown, or the coach went to another record / ended the lesson («not solved»).
//     Only the first finish counts («Ещё раз» after it does not change the numbers).
//   * «Решено» (the lesson): finished by moves and at least one of the solving moves came from a
//     student. Shown or skipped puzzles, or ones the coach played alone, are not «решено».
//   * «С первой попытки»: solved with no wrong move, no hint and no move played by the coach.
//   * A student: «решено» when the puzzle is solved and the student made at least one correct move
//     in it; «с первой попытки» when, in addition, the student made no wrong move, no hint was given
//     and the coach did not play any of the moves.
//   * Every number is «out of» all puzzles of the lesson counted so far.
// Students are told apart by their nick (stable when a student reconnects).

/** @typedef {{ok: number, wrong: number}} Moves */
/**
 * @typedef {Object} DocTally
 * @property {string} id      lesson document id
 * @property {string} fen     start position (the student's device looks up its own copy of the puzzle by it)
 * @property {boolean} final
 * @property {'solved'|'shown'|'left'|''} how
 * @property {number} wrong   wrong moves (everyone, the coach included)
 * @property {number} hints
 * @property {boolean} coach  the coach played a solving move himself
 * @property {Record<string, Moves>} by  nick -> the student's moves
 */

var MAX_DOCS = 300, MAX_NICKS = 60;

/** @param {unknown} v @param {number} max */
function clip(v, max) { return String(v == null ? '' : v).replace(/[\x00-\x1f\x7f]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, max); }
/** @param {unknown} v */
function int(v) { var n = Math.floor(Number(v)); return isFinite(n) && n > 0 ? Math.min(n, 9999) : 0; }

/** @param {any} [saved] what toJSON() returned (the coach reloaded the page during the lesson) */
export function createTally(saved) {
  /** @type {Record<string, DocTally>} */
  var docs = {};
  /** @type {string[]} */
  var order = [];

  /** @param {DocTally} d */
  function solved(d) { return d.final && d.how === 'solved' && Object.keys(d.by).some(function (n) { return d.by[n].ok > 0; }); }
  /** @param {DocTally} d */
  function clean(d) { return d.wrong === 0 && d.hints === 0 && !d.coach; }
  /** @param {DocTally} d @param {string} nick */
  function studentSolved(d, nick) { var b = d.by[nick]; return solved(d) && !!b && b.ok > 0; }
  /** @param {DocTally} d @param {string} nick */
  function studentFirst(d, nick) { var b = d.by[nick]; return studentSolved(d, nick) && !!b && b.wrong === 0 && d.hints === 0 && !d.coach; }

  var api = {
    /** solving started on this document (again: nothing changes) @param {{id: string, fen: string}} doc */
    open: function (doc) {
      if (!doc || !doc.id || docs[doc.id] || order.length >= MAX_DOCS) return;
      docs[doc.id] = { id: doc.id, fen: String(doc.fen || ''), final: false, how: '', wrong: 0, hints: 0, coach: false, by: {} };
      order.push(doc.id);
    },
    /** @param {string} id */
    isOpen: function (id) { return !!docs[id] && !docs[id].final; },
    /**
     * A solving move. who: the student's nick, or null for the coach's own move.
     * @param {string} id @param {string|null} who @param {boolean} ok
     */
    move: function (id, who, ok) {
      var d = docs[id];
      if (!d || d.final) return;
      if (!ok) d.wrong++;
      if (who == null) { if (ok) d.coach = true; return; }
      var n = clip(who, 40) || 'Ученик';
      if (!d.by[n]) { if (Object.keys(d.by).length >= MAX_NICKS) return; d.by[n] = { ok: 0, wrong: 0 }; }
      if (ok) d.by[n].ok++; else d.by[n].wrong++;
    },
    /**
     * The puzzle is finished. how: 'solved' (by moves), 'shown' (the solution), 'left' (another record / the end).
     * Returns true if the numbers changed.
     * @param {string} id @param {'solved'|'shown'|'left'} how @param {{hints?: number}} [o]
     */
    close: function (id, how, o) {
      var d = docs[id];
      if (!d || d.final) return false;
      d.final = true; d.how = how;
      d.hints = int(o && o.hints);
      if (o && o.coach) d.coach = true; // a student's device learns it from the coach's 'pz'
      return true;
    },
    /** The whole lesson: {total, solved, first, students: [{n, solved, first, tried}]} (students who made a move) */
    summary: function () {
      var total = 0, ok = 0, first = 0;
      /** @type {Record<string, {n: string, solved: number, first: number, tried: number}>} */
      var by = {};
      /** @type {string[]} */
      var nicks = [];
      order.forEach(function (id) {
        var d = docs[id];
        Object.keys(d.by).forEach(function (n) { if (!by[n]) { by[n] = { n: n, solved: 0, first: 0, tried: 0 }; nicks.push(n); } });
        if (!d.final) return;
        total++;
        if (solved(d)) { ok++; if (clean(d)) first++; }
        Object.keys(d.by).forEach(function (n) {
          by[n].tried++;
          if (studentSolved(d, n)) by[n].solved++;
          if (studentFirst(d, n)) by[n].first++;
        });
      });
      return { total: total, solved: ok, first: first, students: nicks.map(function (n) { return by[n]; }) };
    },
    /**
     * One student's numbers and per-puzzle results (only puzzles the student made a move in).
     * r: [docId, 'clean'|'help'|'fail', wrong moves of the student, hints]
     * @param {string} nick
     */
    forStudent: function (nick) {
      var total = 0, ok = 0, first = 0;
      /** @type {Array<[string, string, number, number]>} */
      var r = [];
      order.forEach(function (id) {
        var d = docs[id];
        if (!d.final) return;
        total++;
        var s = studentSolved(d, nick), f = studentFirst(d, nick);
        if (s) ok++;
        if (f) first++;
        var b = d.by[nick];
        if (b) r.push([id, f ? 'clean' : s ? 'help' : 'fail', b.wrong, d.hints]);
      });
      return { t: total, s: ok, f: first, r: r };
    },
    /** Facts about a finished puzzle for everyone ('pz'): how, hints, the coach's help; null if not finished. @param {string} id */
    finished: function (id) {
      var d = docs[id];
      return d && d.final ? { how: d.how, hints: d.hints, coach: d.coach } : null;
    },
    /** A short line about one puzzle for the record saved in «Уроки» ('' if it was not counted). @param {string} id */
    docNote: function (id) {
      var d = docs[id];
      if (!d || !d.final) return '';
      var nicks = Object.keys(d.by).filter(function (n) { return d.by[n].ok > 0; });
      var who = nicks.length ? ' · ' + nicks.join(', ') : '';
      if (solved(d)) {
        if (clean(d)) return 'На уроке: решена с первой попытки' + who;
        var extra = [];
        if (d.wrong) extra.push('ошибок ' + d.wrong);
        if (d.hints) extra.push('подсказок ' + d.hints);
        if (d.coach) extra.push('с помощью тренера');
        return 'На уроке: решена' + (extra.length ? ' (' + extra.join(', ') + ')' : '') + who;
      }
      return d.how === 'shown' ? 'На уроке: решение показано' : 'На уроке: не решена';
    },
    toJSON: function () { return { v: 1, docs: order.map(function (id) { return docs[id]; }) }; }
  };

  // restore (the coach's page was reloaded); everything is checked, it comes from localStorage
  if (saved && saved.v === 1 && Array.isArray(saved.docs)) {
    saved.docs.slice(0, MAX_DOCS).forEach(function (/** @type {any} */ x) {
      if (!x || typeof x.id !== 'string' || docs[x.id]) return;
      /** @type {Record<string, Moves>} */
      var by = {};
      if (x.by && typeof x.by === 'object') Object.keys(x.by).slice(0, MAX_NICKS).forEach(function (n) { var b = x.by[n] || {}; by[clip(n, 40) || 'Ученик'] = { ok: int(b.ok), wrong: int(b.wrong) }; });
      var how = ['solved', 'shown', 'left'].indexOf(x.how) >= 0 ? x.how : '';
      docs[x.id] = { id: x.id, fen: String(x.fen || ''), final: x.final === true && !!how, how: how, wrong: int(x.wrong), hints: int(x.hints), coach: x.coach === true, by: by };
      order.push(x.id);
    });
  }
  return api;
}

/** «Решено: 7 из 9 · с первой попытки: 5» @param {{total?: number, t?: number, solved?: number, s?: number, first?: number, f?: number}} x */
export function scoreLine(x) {
  var t = x.total != null ? x.total : x.t || 0, s = x.solved != null ? x.solved : x.s || 0, f = x.first != null ? x.first : x.f || 0;
  return 'Решено: ' + s + ' из ' + t + ' · с первой попытки: ' + f;
}

/**
 * The section of the lesson's records in «Уроки»: «Урок 03.12.2026 · решено 7 из 9, с первой попытки 5 · Аня 4 (сразу 3), Боря 3 (сразу 2)»
 * @param {string} date @param {{t: number, s: number, f: number}|null} score @param {Array<{n: string, solved: number, first: number}>} [students]
 */
export function lessonSection(date, score, students) {
  var out = 'Урок ' + date;
  if (score && score.t > 0) out += ' · решено ' + score.s + ' из ' + score.t + ', с первой попытки ' + score.f;
  if (students && students.length > 1) out += ' · ' + students.map(function (s) { return s.n + ' ' + s.solved + (s.first ? ' (сразу ' + s.first + ')' : ''); }).join(', ');
  return out.slice(0, 300);
}
