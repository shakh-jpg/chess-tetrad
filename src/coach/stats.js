// @ts-check
// Coach's statistics from the cloud overview: per student and for the whole group.
// Pure functions (no network, no DOM) so they can be tested and run on cached data offline.
//
// data = {
//   students:    [{id, nick, bound_at, last_seen_at, has_password?, consent_at?}],
//   sets:        [{id, title, source}],
//   assignments: [{set_id, student_id}],
//   items:       [{id, set_id, position?, kind?, title?}],
//   progress:    [{student_id, item_id, n, res, due_at, last_at}],   // spaced repetition state
//   attempts:    [{student_id, item_id, result, mistakes, hints, seconds, at}] // last weeks (may be missing)
// }
import { dayKey, DAY } from '../srs/srs.js';

export var WEEKS = 4;

function t(v) { var x = v ? Date.parse(v) : NaN; return isNaN(x) ? 0 : x; }

/** Midnight (local time) of the day that contains `now`. */
function dayStart(now) { var d = new Date(now); d.setHours(0, 0, 0, 0); return d.getTime(); }

/**
 * Last `days` calendar days (oldest first) with the number of attempts on each day.
 * @param {Array<{at: string, mistakes?: number}>} attempts
 * @param {number} now
 * @param {number} [days]
 * @returns {Array<{day: string, n: number, mistakes: number}>}
 */
export function activityDays(attempts, now, days) {
  days = days || WEEKS * 7;
  var out = [], idx = {};
  var start = dayStart(now);
  for (var i = days - 1; i >= 0; i--) {
    // noon avoids daylight-saving surprises when stepping back whole days
    var k = dayKey(start - i * DAY + 12 * 3600 * 1000);
    idx[k] = out.length; out.push({ day: k, n: 0, mistakes: 0 });
  }
  (attempts || []).forEach(function (a) {
    var k = dayKey(t(a.at));
    if (idx[k] !== undefined) { out[idx[k]].n++; out[idx[k]].mistakes += a.mistakes || 0; }
  });
  return out;
}

function index(data) {
  var setById = {}, itemById = {}, itemsBySet = {}, prog = {};
  (data.sets || []).forEach(function (s) { setById[s.id] = s; });
  (data.items || []).slice().sort(function (a, b) { return (a.position || 0) - (b.position || 0); }).forEach(function (i) {
    itemById[i.id] = i;
    (itemsBySet[i.set_id] = itemsBySet[i.set_id] || []).push(i);
  });
  (data.progress || []).forEach(function (p) { prog[p.student_id + '|' + p.item_id] = p; });
  return { setById: setById, itemById: itemById, itemsBySet: itemsBySet, prog: prog };
}

function itemLabel(ix, itemId) {
  var it = ix.itemById[itemId];
  if (!it) return { title: 'Задача', set: '' };
  var list = ix.itemsBySet[it.set_id] || [];
  var n = list.indexOf(it) + 1;
  var set = ix.setById[it.set_id];
  return { title: (it.title || (it.kind === 'game' ? 'Партия' : 'Задача')) + (n ? ' (№' + n + ')' : ''), set: set ? set.title : '' };
}

/**
 * Numbers for one student.
 * Rules (the same as the cloud summary): a puzzle is "solved" if the last counted result is not
 * "fail"; "пора повторить" = failed puzzles + solved ones whose review date has come.
 */
export function studentStats(data, studentId, now, ix) {
  now = now || Date.now();
  ix = ix || index(data);
  var s = (data.students || []).find(function (x) { return x.id === studentId; }) || { id: studentId, nick: '' };
  var r = {
    id: s.id, nick: s.nick, joined: !!s.bound_at, hasPassword: !!s.has_password, lastSeen: t(s.last_seen_at), consentAt: t(s.consent_at),
    total: 0, solved: 0, clean: 0, failed: 0, due: 0, untouched: 0,
    sets: /** @type {any[]} */ ([]), dueItems: /** @type {any[]} */ ([]), hardItems: /** @type {any[]} */ ([]),
    days: /** @type {any[]} */ ([]), activeDays: 0, attempts28: 0, mistakes28: 0, fails28: 0, avgSeconds: 0,
    week: { attempts: 0, solved: 0, clean: 0, mistakes: 0, fails: 0, activeDays: 0, seconds: 0 }
  };
  (data.assignments || []).forEach(function (a) {
    if (a.student_id !== s.id) return;
    var set = ix.setById[a.set_id] || { id: a.set_id, title: 'Набор', source: '' };
    var row = { id: set.id, title: set.title, source: set.source || '', total: 0, solved: 0, clean: 0, failed: 0, due: 0, untouched: 0 };
    (ix.itemsBySet[a.set_id] || []).forEach(function (it) {
      // games in a set are for reading, not for solving: only puzzles count (as on the student's side, ui/tasks.js)
      if (it.kind === 'game') return;
      row.total++;
      var p = ix.prog[s.id + '|' + it.id];
      if (!p || !p.n) { row.untouched++; return; }
      if (p.res === 'fail') { row.failed++; row.due++; r.dueItems.push(Object.assign({ id: it.id, failed: true }, itemLabel(ix, it.id))); return; }
      row.solved++; if (p.res === 'clean') row.clean++;
      if (p.due_at && t(p.due_at) <= now) { row.due++; r.dueItems.push(Object.assign({ id: it.id, failed: false }, itemLabel(ix, it.id))); }
    });
    ['total', 'solved', 'clean', 'failed', 'due', 'untouched'].forEach(function (k) { r[k] += row[k]; });
    r.sets.push(row);
  });

  var since = dayStart(now) - (WEEKS * 7 - 1) * DAY, weekFrom = dayStart(now) - 6 * DAY;
  var mine = (data.attempts || []).filter(function (a) { return a.student_id === s.id && t(a.at) >= since && t(a.at) <= now + DAY; });
  r.days = activityDays(mine, now);
  r.activeDays = r.days.filter(function (d) { return d.n > 0; }).length;
  var perItem = {}, secSum = 0, secN = 0, weekDays = {}, weekSolved = {};
  mine.forEach(function (a) {
    r.attempts28++; r.mistakes28 += a.mistakes || 0; if (a.result === 'fail') r.fails28++;
    if (a.result !== 'fail' && a.seconds != null) { secSum += a.seconds; secN++; }
    var pi = perItem[a.item_id] = perItem[a.item_id] || { mistakes: 0, fails: 0, n: 0 };
    pi.n++; pi.mistakes += a.mistakes || 0; if (a.result === 'fail') pi.fails++;
    if (t(a.at) >= weekFrom) {
      var w = r.week;
      w.attempts++; w.mistakes += a.mistakes || 0;
      if (a.result === 'fail') w.fails++; else { weekSolved[a.item_id] = true; if (a.result === 'clean') w.clean++; }
      if (a.seconds != null) w.seconds += a.seconds;
      weekDays[dayKey(t(a.at))] = true;
    }
  });
  r.week.solved = Object.keys(weekSolved).length;
  r.week.activeDays = Object.keys(weekDays).length;
  r.avgSeconds = secN ? Math.round(secSum / secN) : 0;
  r.hardItems = Object.keys(perItem).map(function (id) { return Object.assign({ id: id }, perItem[id], itemLabel(ix, id)); })
    .filter(function (x) { return x.mistakes + x.fails * 3 > 0; })
    .sort(function (a, b) { return (b.mistakes + b.fails * 3) - (a.mistakes + a.fails * 3); })
    .slice(0, 5);
  return r;
}

/** Statistics for every student plus a group summary. */
export function coachStats(data, now) {
  now = now || Date.now();
  var ix = index(data);
  var students = (data.students || []).map(function (s) { return studentStats(data, s.id, now, ix); });
  var g = {
    students: students.length, joined: 0, total: 0, solved: 0, due: 0, failed: 0, attempts28: 0, mistakes28: 0,
    activeWeek: 0, days: activityDays([], now), sets: /** @type {any[]} */ ([])
  };
  students.forEach(function (s) {
    if (s.joined) g.joined++;
    g.total += s.total; g.solved += s.solved; g.due += s.due; g.failed += s.failed;
    g.attempts28 += s.attempts28; g.mistakes28 += s.mistakes28;
    if (s.week.attempts > 0) g.activeWeek++;
    s.days.forEach(function (d, i) { g.days[i].n += d.n; g.days[i].mistakes += d.mistakes; });
  });
  // per set: how many students have it and how much of it is solved overall
  var bySet = {};
  students.forEach(function (s) {
    s.sets.forEach(function (row) {
      var b = bySet[row.id] = bySet[row.id] || { id: row.id, title: row.title, students: 0, total: 0, solved: 0, due: 0 };
      b.students++; b.total += row.total; b.solved += row.solved; b.due += row.due;
    });
  });
  g.sets = Object.keys(bySet).map(function (k) { return bySet[k]; });
  return { students: students, group: g, generated: now };
}

/** 0..100, rounded; 0 when there is nothing. */
export function pct(a, b) { return b ? Math.round(a * 100 / b) : 0; }

/** "1 мин 05 с" / "40 с" */
export function fmtSeconds(sec) {
  sec = Math.max(0, Math.round(sec || 0));
  // non-breaking spaces: "46 с" never breaks into "46" / "с"
  if (sec < 60) return sec + '\u00a0с';
  var m = Math.floor(sec / 60), s = sec % 60;
  return m + '\u00a0мин' + (s ? '\u00a0' + ('0' + s).slice(-2) + '\u00a0с' : '');
}
