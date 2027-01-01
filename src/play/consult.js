// «Консультационная игра», no DOM: the common game of two teams (online-game.js: the captains move, the
// others read), the team's trial board, the division into single games at 5 minutes.
//
// The server is the truth (migration 20270102000001): who is in which team, the captains, the trial board,
// the moment of the division. The trial board goes over the channel play:<game>:<w|b>, which the other team
// cannot join; it belongs to one position of the common game and disappears when the next move is made.
import { createOnlineGame } from './online-game.js';
import { replay, playUci, uciOf, isUci } from './rules.js';
import { cleanName, isId } from './protocol.js';

export var SPLIT_MS = 300000;
export var TEAM_TIMES = [10, 15, 20, 30, 45, 60];
var TRIAL_MAX = 60, REFRESH_MS = 8000, SPLIT_RETRY_MS = 1500;
var RESULTS = ['*', '1-0', '0-1', '1/2-1/2'];

function side(v) { return v === 'w' || v === 'b' ? v : null; }
function int(v) { return Number.isInteger(v) && v >= 0 ? v : 0; }
function result(v) { return RESULTS.indexOf(v) >= 0 ? v : '*'; }
function cleanTrial(t) {
  if (!t || typeof t !== 'object' || !Array.isArray(t.line) || t.line.length > TRIAL_MAX || !t.line.every(isUci)) return null;
  return { ply: int(t.ply), line: t.line.slice(), rev: int(t.rev) };
}

/** consult_get() -> a clean object, or null. @param {any} r */
export function cleanConsult(r) {
  if (!r || typeof r !== 'object' || !isId(r.id) || !isId(r.game_id)) return null;
  var e = r.engine && typeof r.engine === 'object' && side(r.engine.side) ? r.engine : null;
  return {
    id: r.id, gameId: r.game_id, hallId: isId(r.hall_id) ? r.hall_id : null, title: cleanName(r.title, 80), base_s: int(r.base_s),
    phase: ['team', 'boards', 'over'].indexOf(r.phase) >= 0 ? r.phase : 'over', result: result(r.result), side: side(r.side), ply: int(r.ply),
    soloMode: r.solo_mode === 'coach' || r.solo_mode === 'engine' ? r.solo_mode : null, soloLevel: Math.min(8, Math.max(1, int(r.solo_level) || 1)),
    members: (Array.isArray(r.members) ? r.members : []).slice(0, 16).filter(function (m) { return m && side(m.side); }).map(function (m) {
      return { id: isId(m.id) ? m.id : null, nick: cleanName(m.nick) || '?', side: m.side, seat: int(m.seat), captain: m.captain === true, me: m.me === true };
    }),
    trial: { w: cleanTrial(r.w_trial), b: cleanTrial(r.b_trial) },
    boards: (Array.isArray(r.boards) ? r.boards : []).slice(0, 9).filter(function (b) { return b && isId(b.id); }).map(function (b) {
      return { id: b.id, white: cleanName(b.white_name) || '?', black: cleanName(b.black_name) || '?', result: result(b.result), live: b.live === true, me: b.me === true };
    }),
    engine: e ? { name: cleanName(e.name) || '?', level: Math.min(8, Math.max(1, int(e.level) || 1)), me: e.me === true, side: e.side, result: result(e.result), live: e.live === true,
      moves: Array.isArray(e.moves) && e.moves.length <= 600 && e.moves.every(isUci) ? e.moves : null, white_ms: int(e.white_ms), black_ms: int(e.black_ms) } : null
  };
}

/** my_consults() -> a clean list. @param {any} r */
export function cleanConsults(r) {
  return (Array.isArray(r) ? r : []).slice(0, 50).filter(function (c) { return c && isId(c.id) && isId(c.game_id); }).map(function (c) {
    return { id: c.id, gameId: c.game_id, title: cleanName(c.title, 80), base_s: int(c.base_s), soloLive: c.solo_live === true,
      phase: ['team', 'boards', 'over'].indexOf(c.phase) >= 0 ? c.phase : 'over', boards: (Array.isArray(c.boards) ? c.boards : []).filter(isId) };
  });
}

/** The score of the teams: the sum over all boards. @param {any} c a clean consult @returns {{w: number, b: number, left: number}} */
export function teamScore(c) {
  var s = { w: 0, b: 0, left: 0 };
  var all = c.phase === 'boards' ? c.boards.concat(c.engine ? [c.engine] : []) : c.phase === 'over' && c.result !== '*' ? [{ result: c.result }] : [];
  all.forEach(function (b) {
    if (b.result === '1-0') s.w++; else if (b.result === '0-1') s.b++; else if (b.result === '1/2-1/2') { s.w += 0.5; s.b += 0.5; } else s.left++;
  });
  return s;
}
/** 2.5 -> «2½». @param {number} n */
export function scoreText(n) { return n % 1 ? (n > 1 ? Math.floor(n) : '') + '½' : String(n); }

/**
 * @param {{ backend: any, id: string, me?: {k: string, n: string}, clock?: any, onChange?: () => void, onPhase?: (c: any, before: string) => void,
 *   onGameEnd?: (v: any, c: any) => void, toast?: (t: string) => void, deviceNow?: () => number }} o
 */
export function createConsult(o) {
  var B = o.backend, dev = o.deviceNow || Date.now, me = o.me || { k: 'x', n: '' };
  var info = null, game = null, closed = false, chans = {}, online = {}, lastRead = 0, splitAt = 0, reading = null, lost = false;
  var trial = { w: null, b: null }, sending = false, queued = false;

  function changed() { if (!closed && o.onChange) o.onChange(); }
  function ply() { var v = game && game.view(); return v && v.loaded ? v.ucis.length : info ? info.ply : 0; }
  function takeTrial(s, t) { if (t && (!trial[s] || t.rev > trial[s].rev)) trial[s] = t; }
  function onMsg(s, evt, p) {
    if (closed || evt !== 'try') return;
    var t = cleanTrial(p); if (!t) return;
    takeTrial(s, t);
    if (t.ply > ply() && game) game.refresh(); // the team is already ahead: a move was missed here
    changed();
  }
  function openChannels() {
    (info.side ? [info.side] : ['w', 'b']).forEach(function (s) {
      if (chans[s]) return;
      var ch = chans[s] = B.channel('play:' + info.gameId + ':' + s);
      var mine = info.members.filter(function (m) { return m.me; })[0];
      ch.open({
        meta: Object.assign({ k: me.k, n: me.n, s: mine ? mine.seat : 0 }, info.side ? {} : { track: false }),
        onMsg: function (e, p) { onMsg(s, e, p); },
        onPresence: function (list) { online[s] = (list || []).map(function (m) { return m && int(m.s); }); changed(); },
        onStatus: function (st) { if (st === 'online') refresh(); }
      }).catch(function () { /* the next read */ });
    });
  }
  function closeChannels() { Object.keys(chans).forEach(function (s) { chans[s].close(); }); chans = {}; }
  function refresh() {
    if (reading) return reading;
    lastRead = dev();
    reading = B.rpc('consult_get', { p_consult: o.id }).then(function (r) {
      if (closed) return;
      var c = cleanConsult(r);
      if (!c) { lost = !info; return; }
      var before = info && info.phase, caps = info && info.members.filter(function (m) { return m.captain; }).map(function (m) { return m.side + m.seat; }).join();
      info = c;
      takeTrial('w', c.trial.w); takeTrial('b', c.trial.b);
      if (!game) startGame();
      else if (caps !== c.members.filter(function (m) { return m.captain; }).map(function (m) { return m.side + m.seat; }).join() || c.ply > ply() || (c.phase !== 'team' && game.view().live)) game.refresh();
      if (c.phase === 'team') openChannels(); else closeChannels();
      if (before !== c.phase && o.onPhase) o.onPhase(c, before);
    }).catch(function () { /* offline: the next try */ }).then(function () { reading = null; changed(); });
    return reading;
  }
  function startGame() {
    game = createOnlineGame({ backend: B, id: info.gameId, clock: o.clock, me: me, toast: o.toast, deviceNow: o.deviceNow, onChange: changed,
      onEnd: function (v) { refresh().then(function () { if (info && info.phase === 'over' && v.result !== '*' && o.onGameEnd) o.onGameEnd(v, info); }); } });
    game.start().catch(function () { /* read again by tick */ });
  }
  // the trial board of a team: null line = the position of the game
  function trialView(s) {
    var v = game && game.view(); if (!v || !v.loaded) return null;
    var t = trial[s], line = t && t.ply === v.ucis.length ? t.line : [];
    var r = replay(v.startFen, v.ucis.concat(line)), n = v.ucis.length;
    return { line: r.ucis.slice(n), sans: r.sans.slice(n), fen: r.g.fen(), turn: r.g.turn(), ply: n };
  }
  // the newest line is sent; while one is on the way the next waits (only the last of them is sent)
  function push() {
    var s = info.side;
    if (sending) { queued = true; return; }
    sending = true;
    var t = trial[s], sent = { ply: t.ply, line: t.line.slice() };
    B.rpc('consult_trial', { p_consult: o.id, p_ply: sent.ply, p_line: sent.line }).then(function (r) {
      if (r && r.ok) {
        if (!queued && trial[s] === t) t.rev = r.rev;
        if (chans[s]) chans[s].send('try', { ply: sent.ply, line: sent.line, rev: r.rev });
      } else if (game) game.refresh();
    }, function () { if (o.toast) o.toast('Пробный ход не отправлен команде: нет связи.'); }).then(function () {
      sending = false;
      if (queued) { queued = false; push(); }
    });
  }
  function setLine(line) {
    if (!info || !info.side || info.phase !== 'team' || line.length > TRIAL_MAX) return false;
    trial[info.side] = { ply: ply(), line: line, rev: trial[info.side] ? trial[info.side].rev : 0 };
    push(); changed();
    return true;
  }

  return {
    id: o.id,
    refresh: refresh,
    start: function () { return refresh(); },
    view: function () {
      return { info: info, lost: lost, game: game ? game.view() : null, trial: info ? { w: info.side !== 'b' ? trialView('w') : null, b: info.side !== 'w' ? trialView('b') : null } : { w: null, b: null }, online: online };
    },
    game: function () { return game; },
    /** A move on the team's trial board (either colour, in turn). @param {string} uci */
    tryMove: function (uci) {
      var t = info && info.side && trialView(info.side); if (!t) return false;
      var v = game.view(), m = playUci(replay(v.startFen, v.ucis.concat(t.line)).g, uci);
      return m ? setLine(t.line.concat([uciOf(m)])) : false;
    },
    tryBack: function () { var t = info && info.side && trialView(info.side); return !!(t && t.line.length) && setLine(t.line.slice(0, -1)); },
    tryReset: function () { var t = info && info.side && trialView(info.side); return !!(t && t.line.length) && setLine([]); },
    captain: function (sid) { return B.rpc('consult_captain', { p_consult: o.id, p_student: sid }).then(function (r) { return refresh().then(function () { return r; }); }); },
    stop: function () { return B.rpc('consult_close', { p_consult: o.id }).then(function (r) { return refresh().then(function () { return r; }); }); },
    tick: function () {
      if (closed) return;
      if (game) {
        var v = game.view();
        // the division: the server looks at its own clock, so every device may ask
        if (info.phase === 'team' && v.live && v.clock.running && v.clock[v.clock.running] <= SPLIT_MS && dev() - splitAt > SPLIT_RETRY_MS) {
          splitAt = dev();
          B.rpc('consult_split', { p_consult: o.id }).then(function (r) { if (r && (r.ok || r.error === 'over')) { reading = null; return refresh(); } }).catch(function () { /* the next tick */ });
        } else if (info.phase === 'team' && v.loaded && !v.live && dev() - lastRead > 1000) refresh();
      }
      if (dev() - lastRead > REFRESH_MS && (!info || info.phase !== 'over')) refresh();
    },
    close: function () { closed = true; closeChannels(); if (game) game.close(); },
    _chan: function (s) { return chans[s]; }
  };
}
