// Online lesson (coach's board -> students) over Supabase Realtime. Stage 5.
// Replaces the prototype's window.claude.use('room') version (it worked only inside claude.ai;
// it is in the git history). The exchange itself is in session.js (no DOM), the channels in
// transport.js, the cloud calls in backend.js; this file is the panel, the dialogs and the
// connection to the app (the same functions app.js called before: blocked, treeChanged, ...).
import { Core } from '../core/index.js';
import { Store } from '../storage/store.js';
import { $, esc, uid, lsGet, lsSet } from '../ui/util.js';
import { ensureBook, newGameItem, LESSONS_BOOK, RECORD_BOOK } from '../ui/record.js';
import { createLessonSession } from './session.js';
import { cleanText } from './protocol.js';
import { cloudBackend, testBackend, lessonsMissing } from './backend.js';
import { countLabel } from '../ui/plural.js';
import { itemBook } from '../ui/item-book.js';
import { createTally, scoreLine, lessonSection } from './tally.js';

var OWN_BOOKS = [LESSONS_BOOK, RECORD_BOOK, 'Мои позиции'];
var STORE_KEY = 'st.lesson';
var ATT_KEY = 'st.lesson.att'; // a student: lesson puzzles already sent to the coach's statistics
var MINE_KEY = 'st.lesson.me'; // a student: the own counter of the lesson (kept on this device only)
var POLL_MS = 45000;
var NOT_ENABLED = 'Онлайн-урок ещё не включён в облаке. Нужно обновление облака (инструкция «Обновление: онлайн-урок»).';

// Hook for «Ученики» (a group's page): liveHooks.start(studentIds, groupName) opens the start window with them ticked
export var liveHooks = { start: null };
var MAX_STUDENTS = 30; // the same limit is in the database (start_lesson)

export function createLive(ctx) {
  var S = ctx.S, toast = ctx.toast, openModal = ctx.openModal;
  var backend = null, session = null, lesson = null, offer = null, resume = null;
  var inited = false, pollTimer = null, saveTimer = null, engineToastShown = false, polling = false, leaveMsg = '', endedIds = {}, peek = false;
  var tally = null; // the coach: the lesson's puzzle counter (tally.js)
  // a student: the own counter, counted on this device from own moves and the coach's facts
  var mine = null, mineId = null, myTotal = 0;

  function role() { return backend ? backend.role() : 'none'; }
  function studentIn() { return !!(session && session.state.role === 's' && session.state.open); }
  function coachIn() { return !!(session && session.state.role === 'c' && session.state.open); }

  // ------------------------------------------------------------ saving the lesson
  function dateLabel(t) { var d = new Date(t); return ('0' + d.getDate()).slice(-2) + '.' + ('0' + (d.getMonth() + 1)).slice(-2) + '.' + d.getFullYear(); }
  function storeSoon() {
    clearTimeout(saveTimer);
    saveTimer = setTimeout(function () {
      if (!session || !lesson) return;
      var v = { id: lesson.id, role: lesson.role, snap: session.snapshot() };
      if (lesson.role === 'c' && tally) v.tally = tally.toJSON();
      if (lesson.role === 's') v.score = myScore();
      lsSet(STORE_KEY, v);
    }, 1500);
  }
  // docs of an earlier session of the same lesson (page reload, reconnection) + the current ones
  function mergeSnap(a, b) {
    if (!a) return b; if (!b) return a;
    var byId = {};
    a.docs.forEach(function (d) { byId[d.id] = d; });
    b.docs.forEach(function (d) { byId[d.id] = d; });
    var ids = a.docs.map(function (d) { return d.id; });
    b.docs.forEach(function (d) { if (ids.indexOf(d.id) < 0) ids.push(d.id); });
    var who = a.participants.slice();
    b.participants.forEach(function (n) { if (who.indexOf(n) < 0) who.push(n); });
    return { coach: b.coach || a.coach, participants: who, docs: ids.map(function (id) { return byId[id]; }) };
  }
  // Every record of the lesson goes to «Уроки» (format of «Записать партию»: headers, source 'live').
  // The coach's games recorded during the lesson are already in «Мои партии» and stay there.
  // extra.tally (the coach) / extra.score (a student: {t, s, f, r}): the puzzle counter — the records
  // get a section «Урок 03.12.2026 · решено 7 из 9, …» and a puzzle a line about its result
  function saveSnap(snap, asCoach, extra) {
    var now = Date.now(), book = null, last = null, n = 0;
    var who = cleanText((snap.participants || []).join(', '), 70);
    var tl = extra && extra.tally, sc = extra && extra.score, section = '', notes = {};
    if (tl) {
      var sum = tl.summary();
      if (sum.total) section = lessonSection(dateLabel(now), { t: sum.total, s: sum.solved, f: sum.first }, sum.students);
    } else if (sc && sc.t) {
      section = lessonSection(dateLabel(now), sc);
      (sc.r || []).forEach(function (x) { notes[x[0]] = x[1] === 'clean' ? 'На уроке: решена с первой попытки' : x[1] === 'help' ? 'На уроке: решена' : 'На уроке: не решена'; });
    }
    (snap.docs || []).forEach(function (d) {
      if (asCoach && d.recorded) return;
      if (!d.mt && d.fen === Core.START) return;
      var r = Core.parseMovetext(d.fen, d.mt || '');
      book = ensureBook(S.books, LESSONS_BOOK, function () { return uid('b'); }, now).book;
      var it = newGameItem({ id: uid('i'), now: now, fen: d.fen, source: 'live', headers: { Event: cleanText('Онлайн-урок' + (who ? ' · ' + who : ''), 80) } });
      it.type = d.type === 'puzzle' ? 'puzzle' : 'game';
      it.title = cleanText(d.title, 100) + ' · урок ' + dateLabel(now);
      it.text = Core.toMovetext(r.root); it.plies = Core.mainLine(r.root).length;
      it.recorded = false;
      if (section) it.section = section;
      var note = tl ? tl.docNote(d.id) : notes[d.id];
      if (note) it.note = note;
      book.items.push(it); last = it; n++;
    });
    if (book) Store.put(JSON.parse(JSON.stringify(book)));
    return { n: n, book: book, last: last };
  }

  function finishLesson(reason, opts) {
    opts = opts || {};
    var s = session, l = lesson;
    if (!s || !l) return;
    session = null; lesson = null;
    clearTimeout(saveTimer);
    // an ended lesson is not offered again (the server may answer a little later)
    if (reason === 'ended') { endedIds[l.id] = true; if (offer && offer.lesson_id === l.id) offer = null; }
    var stored = lsGet(STORE_KEY, null);
    var snap = mergeSnap(stored && stored.id === l.id ? stored.snap : null, s.snapshot());
    lsSet(STORE_KEY, null);
    // the puzzle on the board when the lesson ends counts as not solved (if its solving was started)
    if (l.role === 'c' && tally && s.state.doc) tally.close(s.state.doc.id, 'left');
    var score = l.role === 's' ? myScore() : null;
    if (l.role === 's' && reason === 'ended') lsSet(MINE_KEY, null);
    var r = saveSnap(snap, l.role === 'c', l.role === 'c' ? { tally: tally } : { score: score });
    if (l.role === 's') sendAttempts(l.id, snap, score);
    tally = null;
    // the coach's solving mode was only a mirror: it does not outlive the lesson
    if (l.role === 's' && S.solve && S.solve.live) { S.mode = 'analyse'; S.solve = null; S.hint = null; }
    if (l.role === 'c') backend.endLesson(l.id).catch(function () { /* ends by itself after 12 hours */ });
    // the student keeps analysing the saved copy (the live board is not stored anywhere)
    if (l.role === 's' && opts.loadCopy !== false && r.last && S.item && S.item.id === 'live') ctx.loadItem(r.book, r.last, true);
    var where = r.n ? ' Ходы сохранены в книгу «' + LESSONS_BOOK + '».' : '';
    if (reason === 'ended') toast((l.role === 'c' ? 'Урок закончен.' : 'Тренер закончил урок.') + where);
    else if (reason === 'left') toast((leaveMsg || 'Вы вышли из урока.') + where);
    leaveMsg = '';
    ctx.renderAll();
    bar();
  }

  // ------------------------------------------------------------ hooks for the session
  function isOwnItem() {
    var it = S.item;
    if (!it || it.recorded || it.source === 'live') return true;
    var book = itemBook(S);
    return !!(book && !book.remote && OWN_BOOKS.indexOf(book.name) >= 0);
  }
  function hooks(asCoach) {
    return {
      applied: function (kind) {
        if (asCoach && kind === 'move') ctx.saveItem();
        if (!asCoach && kind === 'state') { engineToastShown = false; if (window.innerWidth < 900) S.pane = 'board'; }
        ctx.renderAll(); ctx.scheduleEngine();
        if (kind === 'state' || kind === 'mode' || kind === 'view') bar();
        storeSoon();
      },
      // the coach: a student who (re)joined gets the own counter (the presence list may come after the state)
      info: bar,
      toast: toast,
      engineOff: function () {
        if (asCoach || !S.engineOn) return;
        S.engineOn = false; ctx.stopEngineRun(); ctx.renderEngine(); ctx.renderBoard(); ctx.renderNavState();
        if (!engineToastShown) { engineToastShown = true; toast('Тренер выключил движок на время урока.'); }
      },
      applyDraw: ctx.applyDraw,
      drawPayload: ctx.drawPayload,
      isOwnItem: isOwnItem,
      // puzzle solving: the coach's state goes out, students' boards take it (see session.js)
      solvePayload: asCoach ? ctx.solvePayload : undefined,
      solving: asCoach ? ctx.solving : undefined,
      solveMove: asCoach ? ctx.solveMove : undefined,
      applySolve: asCoach ? undefined : ctx.applySolve,
      ended: function (reason) { finishLesson(reason); },
      stateSent: asCoach ? function () { sendPuzzle(null); } : undefined,
      myAttempt: asCoach ? undefined : myAttempt,
      puzzleDone: asCoach ? undefined : puzzleDone,
      // «Попросить вернуть ход»: the coach's side asks the play screen, the student's side gets the answer
      takebackAsked: asCoach && ctx.onTakebackAsked ? ctx.onTakebackAsked : undefined,
      takebackAnswer: !asCoach && ctx.onTakebackAnswer ? ctx.onTakebackAnswer : undefined
    };
  }

  // ------------------------------------------------------------ coach
  async function beginCoach(id) {
    await backend.prepare();
    var p = backend.profile();
    if (S.mode === 'solve') { S.mode = 'analyse'; S.solve = null; S.hint = null; }
    lesson = { id: id, role: 'c' };
    var stored = lsGet(STORE_KEY, null);
    tally = createTally(stored && stored.id === id && stored.role === 'c' ? stored.tally : null);
    session = createLessonSession({ role: 'c', transport: backend.transport(id), S: S, me: { k: 'coach', n: p.display_name || 'Тренер' }, coachName: p.display_name || 'Тренер', hooks: hooks(true) });
    await session.start();
    ctx.renderAll(); bar();
    if (ctx.showBoard) ctx.showBoard(); // the lesson is led on the board («Тетрадь»)
  }
  // only: {ids, name} of a group: its students are ticked and come first (the coach can change the list)
  function openStart(only) {
    var m = openModal('<h3>Онлайн-урок' + (only ? ': ' + esc(only.name) : '') + '</h3><div id="lv-body"><p class="hint-note">Загружаю учеников…</p></div>' +
      '<div class="modal-act lv-dlg"><button class="btn" data-close>Отмена</button><button class="btn primary" id="lv-go" disabled>Начать урок</button></div>');
    var body = m.el.querySelector('#lv-body'), go = m.el.querySelector('#lv-go');
    backend.listStudents().then(function (list) {
      list = list || [];
      if (!list.length) { body.innerHTML = '<p class="status warn">Учеников пока нет. Добавьте их в разделе «Ученики» → «+ Добавить ученика».</p>'; return; }
      var inGroup = function (s) { return !!only && only.ids.indexOf(s.id) >= 0; };
      if (only) list = list.filter(inGroup).concat(list.filter(function (s) { return !inGroup(s); }));
      body.innerHTML = '<p class="hint-note">Кого позвать на урок? Им придёт приглашение в приложении. Ученики увидят вашу доску: ходы, варианты, стрелки и ваши комментарии. Текст книг не отправляется.</p>' +
        '<div class="lv-pick">' + list.map(function (s) {
          var on = only ? inGroup(s) : s.bound_at !== null;
          return '<label class="chk"><input type="checkbox" data-s="' + esc(s.id) + '"' + (on ? ' checked' : '') + '> ' + esc(s.nick) + (s.bound_at ? '' : ' <span class="hint-note">(ещё не вошёл)</span>') + '</label>';
        }).join('') + '</div><p id="lv-st" class="status" role="status"></p>';
      // the limit of a lesson: said at once, not after «Начать урок»
      var st = body.querySelector('#lv-st'), over = false;
      var check = function () {
        var n = Array.prototype.filter.call(body.querySelectorAll('[data-s]'), function (c) { return c.checked; }).length;
        var was = over; over = n > MAX_STUDENTS;
        go.disabled = over;
        if (over) { st.className = 'status warn'; st.textContent = 'Отмечено ' + countLabel(n, 'ученик', 'ученика', 'учеников') + ', а на один урок можно позвать не больше ' + MAX_STUDENTS + '. Снимите лишние галочки: ' + (n - MAX_STUDENTS) + '.'; }
        else if (was) { st.className = 'status'; st.textContent = ''; }
      };
      body.querySelector('.lv-pick').addEventListener('change', check);
      check();
    }).catch(function (e) { body.innerHTML = '<p class="status bad">' + esc(lessonsMissing(e) ? NOT_ENABLED : 'Нет связи с облаком. Проверьте интернет.') + '</p>'; });
    go.addEventListener('click', async function () {
      var ids = Array.prototype.filter.call(body.querySelectorAll('[data-s]'), function (c) { return c.checked; }).map(function (c) { return c.getAttribute('data-s'); });
      var st = body.querySelector('#lv-st');
      if (!ids.length) { st.className = 'status bad'; st.textContent = 'Выберите хотя бы одного ученика.'; return; }
      go.disabled = true; st.className = 'status'; st.textContent = 'Начинаю…';
      try {
        var r = await backend.startLesson(ids);
        if (!r || !r.ok) { st.className = 'status bad'; st.textContent = r && r.error === 'not_found' ? 'Ученик не найден. Обновите список.' : 'Не удалось начать урок.'; go.disabled = false; return; }
        m.close();
        lsSet('st.tips.lesson', Date.now()); // the coach's «first steps» list ticks «Начать урок»
        await beginCoach(r.lesson_id);
        toast('Урок начат. Приглашённые ученики увидят «Присоединиться».');
      } catch (e) {
        st.className = 'status bad'; st.textContent = lessonsMissing(e) ? NOT_ENABLED : 'Нет связи с облаком. Проверьте интернет.'; go.disabled = false;
      }
    });
  }

  // ------------------------------------------------------------ student
  async function join() {
    if (!offer || session) return;
    try { await backend.prepare(); } catch (e) { toast('Нет связи с облаком. Проверьте интернет.'); return; }
    var p = backend.profile();
    lesson = { id: offer.lesson_id, role: 's' };
    loadMine(offer.lesson_id);
    session = createLessonSession({ role: 's', transport: backend.transport(offer.lesson_id), S: S, me: { k: 's' + Math.random().toString(36).slice(2, 10), n: p.nick || 'Ученик' }, coachName: offer.coach_name || '', hooks: hooks(false) });
    await session.start();
    bar();
    if (ctx.showBoard) ctx.showBoard(); // the coach's board is in «Тетрадь»
  }
  async function poll() {
    if (!backend || polling) return;
    var r = role();
    if (r !== 'student' && r !== 'coach') { offer = null; resume = null; bar(); return; }
    polling = true;
    try {
      if (r === 'student') {
        offer = await backend.myLiveLesson();
        if (offer && (typeof offer.lesson_id !== 'string' || endedIds[offer.lesson_id])) offer = null;
        // the lesson ended while we did not hear it (no network): save what we have
        if (studentIn() && (!offer || offer.lesson_id !== lesson.id)) session.end();
        var stored = lsGet(STORE_KEY, null);
        if (stored && stored.role === 's' && !session && (!offer || offer.lesson_id !== stored.id)) {
          var res = saveSnap(stored.snap, false, { score: stored.score }); lsSet(STORE_KEY, null);
          sendAttempts(stored.id, stored.snap, stored.score);
          if (res.n) { toast('Прошлый урок сохранён в книгу «' + LESSONS_BOOK + '».'); ctx.renderAll(); }
        }
      } else if (!session) {
        resume = await backend.myCoachLesson();
      }
    } catch (e) { /* offline or the cloud is not updated yet: no lesson */ }
    finally { polling = false; }
    bar();
  }

  // ------------------------------------------------------------ the puzzle counter (tally.js)
  // coach: the board's solving state -> the counter (solving started; solved or shown)
  function observe() {
    if (!coachIn() || !tally) return;
    var d = session.state.doc;
    if (!d || !S.item || S.item.type !== 'puzzle' || S.mode !== 'solve' || !S.solve) return;
    tally.open({ id: d.id, fen: d.fen });
    if (S.solve.done && tally.close(d.id, S.solve.shown ? 'shown' : 'solved', { hints: S.solve.hints })) scoreChanged(d.id);
  }
  // coach: the record on the board is replaced: an unfinished puzzle counts as not solved
  // now: the lesson is ending — the facts go out at once, before 'end'
  function closeCurrent(now) {
    if (!coachIn() || !tally || !session.state.doc) return;
    if (tally.close(session.state.doc.id, 'left')) scoreChanged(session.state.doc.id, now);
  }
  // the puzzle docId was finished: everyone gets the facts. A tick later: the verdict on the move that
  // finished it ('av', sent when the coach's app returns from checking the move) must arrive first.
  function scoreChanged(docId, now) {
    if (now) sendPuzzle(docId); else setTimeout(function () { sendPuzzle(docId); }, 0);
    storeSoon(); bar();
  }
  // coach -> everyone: how many puzzles are counted, and (docId) how this one ended. No names, no
  // student's numbers: each student's device counts its own line (puzzleDone / myAttempt below).
  function sendPuzzle(docId) {
    if (!coachIn() || !tally) return;
    var x = { t: tally.summary().total }, f = docId ? tally.finished(docId) : null;
    if (f) { x.d = docId; x.how = f.how; x.h = f.hints; x.c = f.coach; }
    session.sendPuzzle(x);
  }
  // ---- a student's own counter (only on this device; after a reconnection it is read back by lesson id)
  function loadMine(id) {
    var v = lsGet(MINE_KEY, null);
    mine = createTally(v && v.id === id ? v.tally : null);
    myTotal = v && v.id === id ? Math.max(0, Math.floor(Number(v.t) || 0)) : 0;
    mineId = id;
  }
  function saveMine() { if (mine && mineId) lsSet(MINE_KEY, { id: mineId, tally: mine.toJSON(), t: myTotal }); }
  // the coach's verdict on my own solving move
  function myAttempt(docId, ok) {
    if (!mine) return;
    var d = session && session.state.doc && session.state.doc.id === docId ? session.state.doc : { id: docId, fen: '' };
    mine.open({ id: docId, fen: d.fen });
    mine.move(docId, 'me', ok);
    saveMine(); bar();
  }
  // a puzzle of the lesson is finished (or just the lesson's total after joining)
  function puzzleDone(m) {
    if (!mine) return;
    if (m.d) mine.close(m.d, m.how, { hints: m.h, coach: m.c });
    myTotal = Math.max(myTotal, m.total || 0);
    saveMine(); bar(); storeSoon();
  }
  function myScore() {
    if (!mine) return null;
    var x = mine.forStudent('me');
    return { t: Math.max(myTotal, x.t), s: x.s, f: x.f, r: x.r };
  }
  // a student, after the lesson: a lesson puzzle that is also in a coach's set the student has goes to
  // the coach's statistics as one attempt (the attempts log only; the spaced repetition is not touched).
  // Matched by the start position. Each puzzle of a lesson is sent once (leaving and joining again).
  function sendAttempts(lessonId, snap, score) {
    if (!score || !score.r || !score.r.length || !ctx.lessonAttempt) return;
    var sent = lsGet(ATT_KEY, null);
    var ids = sent && sent.id === lessonId && Array.isArray(sent.d) ? sent.d.slice() : [];
    var fenOf = {};
    ((snap && snap.docs) || []).forEach(function (d) { fenOf[d.id] = d.fen; });
    var now = Date.now();
    score.r.forEach(function (x) {
      var fen = fenOf[x[0]];
      if (!fen || ids.indexOf(x[0]) >= 0) return;
      var hit = null;
      S.books.some(function (b) {
        if (!b.remote) return false;
        var it = (b.items || []).filter(function (i) { return i.type === 'puzzle' && i.startFen === fen; })[0];
        if (it) hit = { book: b, item: it };
        return !!it;
      });
      if (!hit) return;
      ids.push(x[0]);
      ctx.lessonAttempt(hit.book, hit.item, { kind: x[1], wrong: x[2], hints: x[3], seconds: null, at: now });
    });
    lsSet(ATT_KEY, { id: lessonId, d: ids.slice(-300) });
  }

  // ------------------------------------------------------------ the panel
  function names(list, r) {
    var out = [];
    list.forEach(function (m) { if (m.r === r && out.indexOf(m.n) < 0) out.push(m.n); });
    return out;
  }
  // «Решено: 7 из 9 · с первой попытки: 5»; with two or more students also each of them
  function coachScore() {
    if (!tally) return '';
    var sum = tally.summary();
    if (!sum.total) return '';
    var kids = sum.students.length > 1 ? '<span class="lv-kids">' + sum.students.map(function (x) {
      return '<span class="lv-kid" data-score-kid="' + esc(x.n) + '"><b>' + esc(x.n) + '</b> ' + x.solved + ' из ' + sum.total + (x.first ? ', сразу ' + x.first : '') + '</span>';
    }).join('') + '</span>' : '';
    return '<span class="lv-score" data-score="all">' + esc(scoreLine(sum)) + '</span>' + kids;
  }
  function bar() {
    var el = $('#livebar'), btn = $('#btn-live');
    if (!el || !btn) return;
    var r = role(), html = '';
    btn.hidden = !(r === 'coach' && inited);
    btn.textContent = coachIn() ? 'Закончить урок' : 'Начать онлайн-урок';
    btn.classList.toggle('on', coachIn());
    if (coachIn()) {
      var s = session.state, kids = names(s.members, 's');
      var net = s.status === 'denied' ? ' Нет доступа к каналу урока: проверьте настройки облака.' : s.status !== 'online' ? ' Нет связи, переподключаюсь…' : '';
      html = '<span class="dot-live"></span><strong>Урок идёт</strong><span class="lv-who">' + (kids.length ? 'В уроке: ' + esc(kids.join(', ')) + '.' : 'Ученики ещё не подключились.') + esc(net) + '</span>' + coachScore() +
        '<div class="ban-act lv-act"><span class="seg lv-seg" role="group" aria-label="Кто двигает фигуры"><span class="lv-lbl">Двигает:</span>' +
        '<button class="btn' + (s.lock ? ' on' : '') + '" data-live="lock" aria-pressed="' + s.lock + '">Ходит только тренер</button>' +
        '<button class="btn' + (!s.lock ? ' on' : '') + '" data-live="unlock" aria-pressed="' + !s.lock + '">Тренер и ученики</button></span>' +
        '<button class="btn' + (s.eng ? ' on' : '') + '" data-live="eng" aria-pressed="' + s.eng + '">' + (s.eng ? 'Движок ученикам: можно' : 'Движок ученикам: нельзя') + '</button>' +
        '<button class="btn' + (s.hide ? ' on' : '') + '" data-live="hide" aria-pressed="' + s.hide + '">' + (s.hide ? 'Решение: скрыто' : 'Решение: показано') + '</button>' +
        (s.hide ? '<button class="btn' + (peek ? ' on' : '') + '" data-live="peek" aria-pressed="' + peek + '" title="Только на вашем экране">' + (peek ? 'Спрятать у меня' : 'Показать мне') + '</button>' : '') +
        '<button class="btn" data-live="end">Закончить урок</button></div>';
    } else if (studentIn()) {
      var t = session.state, msg = [];
      if (!t.synced) msg.push('Загружаю доску тренера…');
      msg.push(t.lock ? 'Сейчас ходит только тренер.' : 'Можно ходить вместе с тренером.');
      if (!t.eng) msg.push('Движок выключен тренером.');
      if (t.hide) msg.push('Решение скрыто.');
      if (t.status === 'denied') msg.push('Нет доступа к уроку.');
      else if (t.status !== 'online') msg.push('Нет связи, переподключаюсь…');
      else if (!t.coachHere) msg.push('Тренер сейчас не на связи.');
      html = '<span class="dot-live"></span><strong>Идёт урок' + (t.coach ? ' · ' + esc(t.coach) : '') + '</strong><span class="lv-who">' + esc(msg.join(' ')) + '</span>' +
        (myScore() && myScore().t ? '<span class="lv-score" data-score="me">' + esc(scoreLine(myScore())) + '</span>' : '') +
        '<div class="ban-act"><button class="btn" data-live="leave">Выйти из урока</button></div>';
    } else if (r === 'student' && offer) {
      html = '<span class="dot-live"></span><strong>Тренер' + (offer.coach_name ? ' ' + esc(cleanText(offer.coach_name, 60)) : '') + ' начал урок</strong><span>Его доска появится у вас на экране.</span>' +
        '<div class="ban-act"><button class="btn primary" data-live="join">Присоединиться</button></div>';
    } else if (r === 'coach' && resume) {
      html = '<strong>Урок не закончен</strong><span>Продолжите его или закончите для всех.</span>' +
        '<div class="ban-act"><button class="btn primary" data-live="resume">Продолжить урок</button><button class="btn" data-live="endold">Закончить</button></div>';
    }
    el.hidden = !html; el.innerHTML = html;
    var et = $('#engine-toggle'); if (et) et.disabled = engineBlocked();
    ctx.renderNavState();
  }
  async function onBarClick(e) {
    var b = e.target.closest('[data-live]'); if (!b) return;
    var a = b.getAttribute('data-live');
    if (a === 'lock' || a === 'unlock') {
      if (!coachIn()) return;
      session.setMode({ lock: a === 'lock' }); bar();
      toast(a === 'lock' ? 'Ходит только тренер.' : 'Ученики тоже могут двигать фигуры.');
    } else if (a === 'eng') {
      if (!coachIn()) return;
      session.setMode({ eng: !session.state.eng }); bar();
      toast(session.state.eng ? 'Ученики могут включить движок.' : 'Движок у учеников выключен.');
    } else if (a === 'hide') {
      if (!coachIn()) return;
      session.setHidden(!session.state.hide); peek = false; ctx.renderAll(); bar();
      toast(session.state.hide ? 'Решение скрыто у всех.' : 'Решение показано всем.');
    } else if (a === 'peek') {
      if (!coachIn()) return;
      peek = !peek; ctx.renderAll(); bar();
    } else if (a === 'end') { if (coachIn()) { closeCurrent(true); session.end(); } }
    else if (a === 'leave') { if (studentIn()) session.end(); }
    else if (a === 'join') { join().catch(function () { toast('Не удалось подключиться к уроку.'); }); }
    else if (a === 'resume') {
      var id = resume && resume.lesson_id; resume = null;
      if (id) beginCoach(id).then(function () { toast('Урок продолжается.'); }).catch(function () { toast('Не удалось продолжить урок.'); });
    } else if (a === 'endold') {
      var old = resume; resume = null; bar();
      if (old) {
        backend.endLesson(old.lesson_id).catch(function () {});
        var stored = lsGet(STORE_KEY, null);
        if (stored && stored.id === old.lesson_id) { saveSnap(stored.snap, true, { tally: createTally(stored.tally) }); lsSet(STORE_KEY, null); ctx.renderAll(); }
        toast('Урок закончен.');
      }
    }
  }
  function startFor(ids, name) {
    if (role() !== 'coach') { toast('Урок ещё загружается. Попробуйте через несколько секунд.'); return; }
    if (coachIn()) { toast('Урок уже идёт. Закончите его, потом начните новый.'); return; }
    openStart({ ids: ids, name: name });
  }
  function toggleLesson() {
    if (role() !== 'coach') return;
    if (coachIn()) { closeCurrent(true); session.end(); } else openStart();
  }

  // ------------------------------------------------------------ app hooks
  function blocked() { return studentIn() && (session.state.lock || !session.state.synced); }
  function editBlocked() { return studentIn(); }
  function engineBlocked() { return studentIn() && !session.state.eng; }
  function setBackend(b) {
    backend = b;
    if (b.onRole) b.onRole(function () { poll(); bar(); });
    bar(); poll();
  }

  function init() {
    // claude.ai file saving (the prototype ran there); elsewhere a normal download is used
    try { if (window.claude && window.claude.use) window.claude.use('downloads').then(ctx.setDl, function () { ctx.setDl(null); }); } catch (e) { ctx.setDl(null); }
    inited = true;
    $('#livebar').addEventListener('click', onBarClick);
    $('#btn-live').addEventListener('click', toggleLesson);
    liveHooks.start = startFor;
    var t = window.__tetradLiveTest;
    if (t && typeof t === 'object' && t.bus) { t.poll = poll; setBackend(testBackend(t)); }
    document.addEventListener('visibilitychange', function () { if (document.visibilityState === 'visible') poll(); });
    window.addEventListener('online', function () { poll(); if (studentIn()) session.resync(); });
    pollTimer = setInterval(function () { if (document.visibilityState === 'visible' && !coachIn()) poll(); }, POLL_MS);
    bar();
  }

  return {
    init: init,
    setCloud: function (cloud) { if (!backend && cloud) setBackend(cloudBackend(cloud)); },
    engineBlocked: engineBlocked,
    // the coach's move list while the solution is hidden (null: show everything)
    visibleIds: function () { return coachIn() && !peek ? session.visibleIds() : null; },
    blocked: blocked,
    editBlocked: editBlocked,
    // a student in the lesson: no «Решать», «Подсказка», «Ещё раз», «Следующая задача», … — the coach leads
    controlsBlocked: function () { return studentIn(); },
    // the coach's solving changed (started, a move, the reply, a hint, «Показать решение», …)
    solveChanged: function () { if (coachIn()) { observe(); session.curChanged(); storeSoon(); } },
    // a solving move on the coach's board: who — the student's nick, null — the coach's own move
    solveAttempt: function (who, ok) {
      if (!coachIn() || !tally) return;
      observe();
      if (session.state.doc) tally.move(session.state.doc.id, who, ok);
    },
    isOn: function () { return coachIn() || (studentIn() && session.state.synced); },
    canSaveSetup: function () { return !studentIn(); },
    setup: function () { /* the position editor is not mirrored; a saved position opens as a new record and is sent */ },
    treeChanged: function () { if (coachIn()) { session.treeChanged(); storeSoon(); } },
    curChanged: function () { if (session) session.curChanged(); },
    // the coach's arrows and marks go to the students; a student's own drawing stays on the student's screen
    drawChanged: function () { if (coachIn()) session.drawChanged(); },
    flipChanged: function () { if (coachIn()) session.flipChanged(); },
    // before the app replaces the board with another record: the lesson keeps the old one
    // (the student: the live board is kept, then itemLoaded() takes the student out of the lesson)
    itemLeaving: function () { if (coachIn()) closeCurrent(); if (coachIn() || studentIn()) session.itemLeaving(); },
    itemLoaded: function () {
      if (!inited) return;
      if (coachIn()) { session.docChanged(); peek = false; observe(); storeSoon(); ctx.renderAll(); bar(); return; }
      if (studentIn()) { leaveMsg = 'Вы открыли свою запись и вышли из урока (вернуться — «Присоединиться»).'; session.end(); }
    },
    // the student's move during the lesson is a request to the coach
    interceptMove: function (mv) {
      if (!studentIn()) return false;
      if (!session.proposeMove(mv)) toast('Сейчас ходит только тренер.');
      return true;
    },
    // takeback requests in a game against the engine go to the coach of the lesson the student is in
    takebackReachable: function () { return studentIn() && session.coachHere(); },
    askTakeback: function (game, ply) { return studentIn() && session.askTakeback(game, ply); },
    answerTakeback: function (key, game, ok) { if (coachIn()) session.answerTakeback(key, game, ok); },
    _poll: poll,
    _pollTimer: function () { return pollTimer; }
  };
}
