// Online lesson session: the coach's board is the source of truth, students follow it.
// No DOM here: the app passes its state object S and a few hooks, so the whole exchange can be
// tested in Node with the in-memory transport (tests/live.test.js).
//
// Coach -> students ('c' channel): state (everything, only when someone (re)connects or a new
//   record is opened), mv (one move: tiny), tree (other edits: movetext), cur (current move and
//   the coach's arrows / marked squares on it: 'dw'; every message with the current move carries
//   'dw', so a student who joins late or reconnects gets the drawing with the board), mode (who moves, engine, board side), end. Every message that carries the current
//   move also carries 'sv': the coach's puzzle-solving state (null: free analysis), so a student's
//   board is in the same mode as the coach's: «Решать», hints, «Ещё раз», «Показать решение» are
//   the coach's buttons only, students follow them.
// Students -> coach ('s' channel): hello (please send the state), mv / go (only when the coach
//   lets students move). The coach checks every request with chess.js and applies it; students
//   never apply each other's requests, so every board stays identical to the coach's. While the
//   coach is solving a puzzle a student's move is a solving attempt: the coach's app checks it
//   against the solution (hooks.solveMove), exactly like a move on the coach's own board.
import { Core } from '../core/index.js';
import { Chess } from '../core/chess.js';
import * as P from './protocol.js';

/**
 * @param {{ role: 'c'|'s', transport: any, S: any, me: {k: string, n: string}, coachName?: string, hooks: any }} o
 * hooks: applied(kind), info(), toast(text), engineOff(), applyDraw(dw), drawPayload(), isOwnItem(), ended(reason),
 *   coach: solvePayload() -> the solving state or undefined, solving() -> a puzzle is being solved,
 *          solveMove(san, nick) -> true / false: the verdict (sent to everyone without a name), null: not taken now;
 *   student: applySolve(sv|null) -> puts the board into (or out of) the coach's solving mode
 */
var CUR_MS = 60, DRAW_MS = 120;

export function createLessonSession(o) {
  var S = o.S, T = o.transport, H = o.hooks, isCoach = o.role === 'c';
  var myKey = P.cleanText(o.me && o.me.k, 24);
  var st = {
    role: o.role, status: 'connecting', open: false, members: [], coachHere: false,
    lock: true, eng: false, hide: false, rev: 0, doc: null, synced: false, coach: o.coachName || '', ended: false,
    solve: null
  };
  // a student: own solving moves waiting for the coach's verdict ('av'), matched by document, position and move
  var pending = [];
  var mirror = null, lastMt = '', bookComments = null, applying = false;
  // "Решение: скрыто": nodes present when the record was opened, and the copy last sent
  var original = {}, view = null;
  var docs = {}, order = [], seen = {};
  var curTimer = null, stateTimer = null, lastState = 0, lastHello = 0;
  if (o.me && o.me.n) seen[o.me.n] = true;

  function draw() { return H.drawPayload ? H.drawPayload() : undefined; }
  // coach: the puzzle-solving state that goes with every board update
  function sv() { return H.solvePayload ? (H.solvePayload() || null) : null; }
  function snapshotDoc() {
    // a student who opened an own record has that record in S.root, not the lesson's board:
    // it must not overwrite the lesson's copy (itemLeaving() took the board just before)
    if (!isCoach && !(S.item && S.item.id === 'live')) return;
    if (st.doc && docs[st.doc.id] && S.root) {
      docs[st.doc.id].mt = Core.toMovetext(S.root);
      docs[st.doc.id].fen = S.root.fen;
    }
  }
  function addDoc(d, extra) {
    if (!docs[d.id]) { docs[d.id] = Object.assign({ id: d.id, title: d.title, type: d.type, fen: d.fen, mt: '' }, extra || {}); order.push(d.id); }
  }

  // ------------------------------------------------------------ coach
  // what the students get: the whole tree, or (solution hidden) only the visible part of it
  function project() {
    view = P.projectTree(S.root, { bookComments: bookComments, visible: st.hide ? P.visibleIds(S.root, S.cur, original) : null });
    return Core.toMovetext(view.root);
  }
  function curPath() {
    if (st.hide && view && view.map[S.cur.id]) return P.nodePath(view.map[S.cur.id]);
    return P.nodePath(S.cur);
  }
  // a path from a student (in the tree the student has) -> the coach's node
  function resolve(path) {
    if (!st.hide) return P.nodeAt(S.root, path);
    var n = view && P.nodeAt(view.root, path);
    return n ? n.orig : null;
  }
  function statePayload() {
    return { doc: st.doc, rev: st.rev, mt: lastMt, cur: curPath(), dw: draw(), lock: st.lock, eng: st.eng, flip: !!S.flipped, hide: st.hide, coach: st.coach, sv: sv() };
  }
  // solution hidden: navigation changes what is visible, so every change sends the visible tree
  function hiddenSync() {
    var mt = project();
    if (mt.length > P.LIMITS.bigMsg - 2000) return;
    if (mt === lastMt) { T.sendCoach('cur', { d: st.doc.id, rev: st.rev, path: curPath(), dw: draw(), sv: sv() }); return; }
    st.rev++; lastMt = mt; mirror = null;
    T.sendCoach('tree', { d: st.doc.id, rev: st.rev, mt: mt, cur: curPath(), dw: draw(), sv: sv() });
  }
  function sendState() {
    clearTimeout(stateTimer); stateTimer = null; lastState = Date.now();
    if (st.open && st.doc) T.sendCoach('state', statePayload());
    if (H.stateSent) H.stateSent(); // e.g. the puzzle counters of the students who (re)joined
  }
  // many students may say hello at once (after a network break): one state message for all
  function scheduleState() {
    if (stateTimer) return;
    stateTimer = setTimeout(sendState, Math.max(200, 1000 - (Date.now() - lastState)));
  }
  // the coach opened another record (or started the lesson). The previous record was saved by
  // itemLeaving(), called before the app replaced its tree.
  function docChanged() {
    if (!isCoach || !st.open) return;
    var it = S.item;
    st.doc = { id: P.docId(), fen: S.root.fen, type: it && it.type === 'puzzle' ? 'puzzle' : 'game', title: P.cleanText(it ? it.title : '', P.LIMITS.title) || 'Свободная доска' };
    addDoc(st.doc, { recorded: !!(it && it.recorded), mt: Core.toMovetext(S.root) });
    // a book's own comments are not sent to students (only the coach's)
    bookComments = H.isOwnItem && H.isOwnItem() ? null : P.collectComments(S.root);
    // a record with moves ahead (a puzzle with its solution, a game): the solution starts hidden
    original = P.allIds(S.root);
    st.hide = S.cur.kids.length > 0;
    lastMt = project();
    if (lastMt.length > P.LIMITS.bigMsg - 2000) { H.toast('Запись слишком большая для урока: ученики увидят только позицию.'); lastMt = ''; }
    mirror = st.hide ? null : P.parseTree(st.doc.fen, lastMt);
    st.rev++;
    sendState();
  }
  function treeChanged() {
    if (!isCoach || !st.open || applying || !st.doc) return;
    if (st.hide) { clearTimeout(curTimer); hiddenSync(); return; }
    var mt = project();
    if (mt === lastMt) { curChanged(); return; }
    if (mt.length > P.LIMITS.bigMsg - 2000) return;
    st.rev++;
    var c = S.cur, one = null;
    // the usual case — one new move — goes as a tiny 'mv' message
    if (mirror && c && c.parent && c.san) {
      var at = P.nodePath(c.parent);
      if (P.applyMoveAt(mirror, at, c.san) && Core.toMovetext(mirror) === mt) one = { at: at, san: c.san };
    }
    lastMt = mt;
    clearTimeout(curTimer);
    if (one) T.sendCoach('mv', { d: st.doc.id, rev: st.rev, at: one.at, san: one.san, cur: P.nodePath(S.cur), dw: draw(), sv: sv() });
    else {
      mirror = P.parseTree(st.doc.fen, mt);
      T.sendCoach('tree', { d: st.doc.id, rev: st.rev, mt: mt, cur: P.nodePath(S.cur), dw: draw(), sv: sv() });
    }
  }
  // the current move (with its drawing and the solving state) goes out after a short pause: quick
  // navigation or several strokes in a row make one message
  function sendCur() {
    curTimer = null;
    if (!st.open || !st.doc) return;
    if (st.hide) hiddenSync(); else T.sendCoach('cur', { d: st.doc.id, rev: st.rev, path: P.nodePath(S.cur), dw: draw(), sv: sv() });
  }
  function scheduleCur(ms) { clearTimeout(curTimer); curTimer = setTimeout(sendCur, ms); }
  function curChanged() {
    if (!st.open || applying || !st.doc) return;
    if (isCoach) scheduleCur(CUR_MS);
    else if (st.synced && !st.lock) {
      T.sendStudent('go', { d: st.doc.id, rev: st.rev, at: P.nodePath(S.cur) });
    }
  }
  // coach: an arrow or a mark drawn or removed, «Стереть». The drawing belongs to the current move
  // and travels in the 'cur' message (only squares: never moves of a hidden solution). A student's
  // own drawing is never sent: for a student this does nothing (and live.js calls it for the coach only).
  function drawChanged() {
    if (!isCoach || !st.open || !st.doc) return;
    scheduleCur(DRAW_MS);
  }
  function sendMode() { if (isCoach && st.open) T.sendCoach('mode', { lock: st.lock, eng: st.eng, flip: !!S.flipped }); }
  // the nick of the student who sent a move: from the presence list by the student's key (what the
  // coach sees as «В уроке: …»), else the nick in the message
  function who(m) {
    var p = m.k ? st.members.filter(function (x) { return x.r === 's' && x.k === m.k; })[0] : null;
    return (p && p.n) || m.n || 'Ученик';
  }
  function onStudent(evt, payload) {
    var m = P.parseStudentMsg(evt, payload);
    if (m && m.t === 'tbq') { if (H.takebackAsked) H.takebackAsked({ k: m.k, g: m.g, ply: m.ply, n: m.n }); return; }
    if (!m || !st.doc) return;
    if (m.t === 'hello') { scheduleState(); return; }
    // the coach decides: requests only when students may move, and only for the current version
    if (st.lock || m.d !== st.doc.id || m.rev !== st.rev) return;
    var at = resolve(m.at);
    if (!at) return;
    // the coach is solving a puzzle: no free navigation; a move is an attempt at the current position
    // (the coach's app checks it against the solution, plays the reply and tells everyone)
    if (H.solving && H.solving()) {
      if (m.t === 'mv' && at === S.cur && H.solveMove) {
        var ok = H.solveMove(m.san, who(m));
        // the verdict goes to everyone without a name: only the device that made this move counts it
        if (typeof ok === 'boolean') T.sendCoach('av', { d: st.doc.id, at: m.at, san: m.san, ok: ok });
      }
      return;
    }
    if (m.t === 'go') {
      applying = true;
      try { S.cur = at; S.sel = null; S.dots = []; H.applied('cur'); } finally { applying = false; }
      curChanged();
      return;
    }
    var g = new Chess(at.fen), mv = g.move(m.san);
    if (!mv) return; // not legal
    applying = true;
    try { S.cur = Core.addChild(at, mv.san, g.fen()); S.sel = null; S.dots = []; H.applied('move'); } finally { applying = false; }
    treeChanged();
  }

  // ------------------------------------------------------------ student
  function resync() {
    var t = Date.now();
    if (t - lastHello < 1500) return;
    lastHello = t;
    T.sendStudent('hello', {});
  }
  function setCur(path, dw, solve) {
    S.cur = P.nodeAt(S.root, path) || S.root; S.sel = null; S.dots = []; S.hint = null;
    if (H.applyDraw) H.applyDraw(dw);
    // the coach's solving mode comes with the position (never a local one: no own «Решать» in the lesson)
    st.solve = solve || null;
    if (H.applySolve) H.applySolve(st.solve);
  }
  function applyMode(m) {
    st.lock = m.lock; st.eng = m.eng; S.flipped = m.flip;
    if (typeof m.hide === 'boolean') st.hide = m.hide;
    if (!st.eng && H.engineOff) H.engineOff();
  }
  function syncItem() {
    if (S.item && S.item.id === 'live') { S.item.text = Core.toMovetext(S.root); S.item.plies = Core.mainLine(S.root).length; }
  }
  function applyState(m) {
    var root = P.parseTree(m.doc.fen, m.mt);
    if (!root) return; // an illegal move somewhere: the whole message is rejected
    if (st.doc && st.doc.id !== m.doc.id) snapshotDoc();
    st.doc = m.doc; st.rev = m.rev; st.synced = true;
    if (m.coach) st.coach = m.coach;
    addDoc(m.doc);
    S.item = { id: 'live', type: m.doc.type, title: m.doc.title, startFen: m.doc.fen, text: '', plies: 0, result: '', section: 'Онлайн-урок' };
    S.root = root; S.mode = 'analyse'; S.solve = null;
    setCur(m.cur, m.dw, m.sv);
    applyMode(m);
    syncItem();
    H.applied('state');
  }
  function onCoach(evt, payload) {
    var m = P.parseCoachMsg(evt, payload);
    if (!m || isCoach) return;
    if (m.t === 'end') { finish('ended'); return; }
    if (m.t === 'tba') { if (m.k === myKey && H.takebackAnswer) H.takebackAnswer({ g: m.g, ok: m.ok }); return; }
    if (m.t === 'av') {
      var key = m.d + ' ' + m.at.join('.') + ' ' + m.san, i = pending.indexOf(key);
      if (i >= 0) { pending.splice(i, 1); if (H.myAttempt) H.myAttempt(m.d, m.ok); }
      return;
    }
    if (m.t === 'pz') { if (H.puzzleDone) H.puzzleDone(m); return; }
    if (m.t === 'mode') { applyMode(m); H.applied('mode'); return; }
    if (m.t === 'state') { applyState(m); return; }
    if (!st.synced || !st.doc || m.d !== st.doc.id) { resync(); return; }
    if (m.t === 'cur') {
      if (m.rev !== st.rev) { if (m.rev > st.rev) resync(); return; }
      setCur(m.path, m.dw, m.sv); H.applied('cur'); return;
    }
    if (m.rev !== st.rev + 1) { if (m.rev > st.rev) resync(); return; } // a message was lost
    if (m.t === 'mv') {
      if (!P.applyMoveAt(S.root, m.at, m.san)) { resync(); return; }
    } else {
      if (m.t === 'view') st.hide = m.hide;
      var root = P.parseTree(st.doc.fen, m.mt);
      if (!root) { resync(); return; }
      S.root = root;
    }
    st.rev = m.rev;
    setCur(m.cur, m.dw, m.sv);
    syncItem();
    H.applied(m.t === 'view' ? 'view' : 'tree'); // 'view': "Решение скрыто" changed, the panel must follow
  }
  // the student's move: a request to the coach; the board changes when the coach confirms it
  function proposeMove(mv) {
    if (isCoach || !st.open || !st.synced || st.lock) return false;
    var g = new Chess(S.cur.fen), m = g.move(mv);
    if (m) {
      var at = P.nodePath(S.cur);
      // a solving attempt: remember it, the coach's verdict ('av') tells whether it was right
      if (st.solve && !st.solve.done) { pending.push(st.doc.id + ' ' + at.join('.') + ' ' + m.san); if (pending.length > 20) pending.shift(); }
      T.sendStudent('mv', { d: st.doc.id, rev: st.rev, at: at, san: m.san, k: myKey, n: P.cleanText(o.me && o.me.n, P.LIMITS.nick) });
    }
    return true;
  }

  // ------------------------------------------------------------ both
  function onStatus(s) {
    var was = st.status;
    st.status = s;
    if (s === 'online' && was !== 'online') {
      if (isCoach) { if (st.doc) scheduleState(); } else { lastHello = 0; resync(); }
    }
    H.info();
  }
  function onPresence(list) {
    var was = st.coachHere;
    st.members = (list || []).map(P.cleanPresence).filter(Boolean);
    st.coachHere = st.members.some(function (m) { return m.r === 'c'; });
    st.members.forEach(function (m) { seen[m.n] = true; });
    if (!isCoach && st.coachHere && !was && st.open) { lastHello = 0; resync(); }
    H.info();
  }
  function close() {
    if (!st.open) return;
    snapshotDoc();
    st.open = false;
    clearTimeout(curTimer); clearTimeout(stateTimer); stateTimer = null;
    try { T.close(); } catch (e) { /* already closed */ }
  }
  function finish(reason) {
    if (st.ended) return;
    close();
    st.ended = true;
    if (H.ended) H.ended(reason);
  }
  function snapshot() {
    snapshotDoc();
    return {
      coach: st.coach, participants: Object.keys(seen),
      docs: order.map(function (id) { return docs[id]; }).filter(function (d) { return d && (d.mt || d.fen !== Core.START); })
    };
  }

  return {
    state: st,
    start: async function () {
      st.open = true;
      await T.open({ role: o.role, meta: { r: o.role, n: P.cleanText(o.me && o.me.n, P.LIMITS.nick) || (isCoach ? 'Тренер' : 'Ученик'), k: (o.me && o.me.k) || '' },
        onCoach: onCoach, onStudent: onStudent, onPresence: onPresence, onStatus: onStatus });
      if (isCoach) docChanged();
    },
    docChanged: docChanged, treeChanged: treeChanged, curChanged: curChanged, drawChanged: drawChanged,
    itemLeaving: function () { if (st.open) snapshotDoc(); },
    setMode: function (m) {
      if (!isCoach) return;
      if (typeof m.lock === 'boolean') st.lock = m.lock;
      if (typeof m.eng === 'boolean') st.eng = m.eng;
      sendMode();
    },
    flipChanged: sendMode,
    // a student: ask the coach to allow a takeback in a game against the engine (false: nobody to ask)
    askTakeback: function (game, ply) {
      if (isCoach || !st.open || !st.coachHere) return false;
      T.sendStudent('tbq', { k: myKey, g: String(game).slice(0, 40), ply: ply, n: P.cleanText(o.me && o.me.n, P.LIMITS.nick) });
      return true;
    },
    // the coach: facts about the lesson's puzzles for everyone (never a student's numbers): {t, d?, how?, h?, c?}
    sendPuzzle: function (x) { if (isCoach && st.open) T.sendCoach('pz', x); },
    // the coach: the answer for the student with this key
    answerTakeback: function (key, game, ok) { if (isCoach && st.open) T.sendCoach('tba', { k: key, g: game, ok: !!ok }); },
    coachHere: function () { return !isCoach && st.open && st.coachHere; },
    // coach: "Решение: скрыто / показано" for everyone at once
    setHidden: function (h) {
      if (!isCoach || !st.open || !st.doc || st.hide === !!h) return;
      st.hide = !!h;
      lastMt = project();
      mirror = st.hide ? null : P.parseTree(st.doc.fen, lastMt);
      st.rev++;
      clearTimeout(curTimer);
      T.sendCoach('view', { d: st.doc.id, rev: st.rev, hide: st.hide, mt: lastMt, cur: curPath(), dw: draw(), sv: sv() });
    },
    // coach's own move list while hidden: the same part the students see
    visibleIds: function () { return isCoach && st.open && st.hide ? P.visibleIds(S.root, S.cur, original) : null; },
    proposeMove: proposeMove,
    // coach: end for everyone; student: leave
    end: function () { if (isCoach && st.open) T.sendCoach('end', {}); finish(isCoach ? 'ended' : 'left'); },
    snapshot: snapshot,
    resync: function () { lastHello = 0; resync(); }
  };
}
