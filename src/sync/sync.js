// Sync orchestrator. IndexedDB stays the main storage; the cloud receives a queue of progress
// rows and sends down the sets assigned to the student. Works only when the cloud is configured.
import { mergeRemoteSet, statToRow, attemptToRow, isRemoteBook, REMOTE_PREFIX, gameToRow, gameDeleteRow } from './model.js';

// deps: { api, queue, attempts?, games?, getBooks(), putBook(book), removeBook?(id), onChange(), now(), newId?() }
// attempts: a second queue for the attempts log (stage 6, coach's statistics); optional.
// games: a queue of the student's own recorded games for the coach (table student_games); optional.
export function createSync(deps) {
  var api = deps.api, queue = deps.queue, attemptsQ = deps.attempts || null, gamesQ = deps.games || null;
  var now = deps.now || Date.now;
  var state = { role: 'none', profile: null, lastSync: 0, error: null, gamesLimit: false };
  var flushTimer = null;

  async function refreshRole() {
    try {
      // Not signed in: no request (whoami is not available to the anon role).
      if (api.session && !(await api.session())) { state.profile = null; state.role = 'none'; state.error = null; return state.role; }
      state.profile = await api.whoami(); state.role = (state.profile && state.profile.role) || 'none'; state.error = null;
    } catch (e) { state.error = e; throw e; }
    return state.role;
  }

  // Student: download assigned sets and merge progress both ways.
  async function pull() {
    var data = await api.fetchAssigned();
    var books = deps.getBooks();
    var byId = {};
    books.forEach(function (b) { byId[b.id] = b; });
    var changed = 0;
    data.sets.forEach(function (set) {
      var rowsForSet = data.progress.filter(function (p) { return (set.set_items || []).some(function (i) { return i.id === p.item_id; }); });
      var r = mergeRemoteSet(byId[REMOTE_PREFIX + set.id] || null, set, rowsForSet, now());
      r.toPush.forEach(function (row) { queue.enqueue(row); });
      deps.putBook(r.book);
      changed++;
    });
    state.lastSync = now();
    if (changed && deps.onChange) deps.onChange();
    return changed;
  }

  async function flush() {
    if (state.role !== 'student') return { sent: 0 };
    var r = queue.size() ? await queue.flush(function (rows) { return api.pushProgress(rows); }) : { sent: 0 };
    if (r.error) state.error = r.error;
    // attempts after progress (progress matters more); a cloud without the stage-6 migration
    // keeps them queued on the device until it is updated
    if (attemptsQ && attemptsQ.size() && api.pushAttempts) {
      var a = await attemptsQ.flush(function (rows) { return api.pushAttempts(rows); });
      r.attempts = a.sent || 0;
      if (a.error) r.attemptsError = a.error;
    }
    // the student's games last; a cloud without the migration keeps them queued on the device
    if (gamesQ && gamesQ.size() && api.pushGames) {
      var g = await gamesQ.flush(function (rows) {
        return api.pushGames(rows).then(function (res) { if (res && res.limit) state.gamesLimit = true; return res; });
      });
      r.games = g.sent || 0;
      if (g.error) r.gamesError = g.error;
    }
    return r;
  }

  function scheduleFlush(delay) {
    clearTimeout(flushTimer);
    flushTimer = setTimeout(function () { flush().catch(function () {}); }, delay == null ? 1500 : delay);
  }

  return {
    state: state,
    refreshRole: refreshRole,
    pull: pull,
    flush: flush,
    // Full round: who am I -> (student) pull + push.
    syncNow: async function () {
      await refreshRole();
      if (state.role === 'student') { await pull(); await flush(); }
      return state.role;
    },
    // Rows not sent yet: progress, attempts, the student's games (the student's «Выйти» warns about them).
    pending: function () { return queue.size() + (attemptsQ ? attemptsQ.size() : 0) + (gamesQ ? gamesQ.size() : 0); },
    // The student signs out: what was not sent is dropped (it would go to the next account on this device).
    signedOut: function () {
      clearTimeout(flushTimer);
      [queue, attemptsQ, gamesQ].forEach(function (q) { if (q) q.clear(); });
      state.role = 'none'; state.profile = null; state.lastSync = 0; state.gamesLimit = false;
    },
    // Called by the UI after a puzzle result was recorded locally.
    // attempt (optional): { kind, wrong, hints, seconds, at } of the attempt just finished
    onProgress: function (book, item, attempt) {
      if (!isRemoteBook(book) || !item || !item.stat) return false;
      queue.enqueue(statToRow(item.id, item.stat));
      if (attempt && attemptsQ) { var row = attemptToRow(item.id, attempt, deps.newId); if (row) attemptsQ.enqueue(row); }
      if (state.role === 'student') scheduleFlush();
      return true;
    },
    // Only the attempts log (the coach's statistics), not the spaced repetition: a puzzle of the
    // student's set solved together in the online lesson (live/live.js).
    onAttempt: function (book, item, attempt) {
      if (!isRemoteBook(book) || !item || !attemptsQ) return false;
      var row = attemptToRow(item.id, attempt, deps.newId);
      if (!row) return false;
      attemptsQ.enqueue(row);
      if (state.role === 'student') scheduleFlush();
      return true;
    },
    // A shared recorded game was changed (every move is saved) or deleted on this device.
    onGame: function (item, deleted) {
      if (!gamesQ) return false;
      var row = deleted ? gameDeleteRow(item) : gameToRow(item, now());
      if (!row) return false;
      gamesQ.enqueue(row);
      if (state.role === 'student') scheduleFlush(4000);
      return true;
    }
  };
}
