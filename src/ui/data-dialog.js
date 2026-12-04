// "Данные" dialog: library backup (JSON) and PGN export.
// Moved from ui/app.js (review fixes); the code inside is unchanged, app functions come through ctx.
import { Core } from '../core/index.js';
import { $, esc, lsGet, lsSet } from './util.js';
import { toast, openModal } from './dialogs.js';
import { S } from './state.js';
import { Store } from '../storage/store.js';
import { Samples } from '../recognition/samples.js';
import { Refs } from '../recognition/refs.js';
import { countLabel } from './plural.js';
import { parseBackup, makeBackup, pgnOf, pgnsOf, safeName } from './backup.js';
import { parseCloudBackup, backupSetsToBooks } from '../coach/backup.js';

// The coach's cloud copy is shown in «Данные» too (registered by ui/account.js when the cloud is on):
// { available(): boolean, html(): string, bind(root) }
var cloudCopy = null;
export function setCloudCopy(c) { cloudCopy = c; }
// «Темы» in the library copy (registered by main.js): { get(): Promise<record|null>, restore(record|rows): Promise<number> }
var topicsCopy = null;
export function setTopicsCopy(c) { topicsCopy = c; }

export function createDataDialog(ctx) {
  var renderAll = ctx.renderAll;

  // ================= данные: резервная копия и PGN =================
  function saveFile(name, text, mime) {
    var Dl = ctx.getDl();
    if (Dl) return Dl.save({ filename: name, data: text }).then(function () { toast('Файл готов'); }, function (e) { if (!e || e.code !== 'declined') toast('Не удалось сохранить файл: ' + ((e && e.message) || 'ошибка'), 'bad'); });
    var a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([text], { type: mime || 'text/plain' })); a.download = name;
    document.body.appendChild(a); a.click(); setTimeout(function () { URL.revokeObjectURL(a.href); a.remove(); }, 500);
    return Promise.resolve();
  }
  // backup/PGN helpers: ui/backup.js (input from backup files is sanitized there)
  function exportBackup() {
    return (topicsCopy ? topicsCopy.get().catch(function () { return null; }) : Promise.resolve(null)).then(function (topics) {
      return saveFile('shakhmatnaya-tetrad-' + new Date().toISOString().slice(0, 10) + '.json', JSON.stringify(makeBackup(S.books, Samples.exportAll(), Date.now(), topics)), 'application/json');
    }).then(function () { lsSet('st.backupAt', Date.now()); });
  }
  function importBackup(text) {
    var r = parseBackup(text);
    // a coach's cloud copy (Аккаунт → Скачать копию облака): its sets become local books
    if (r.err) {
      var c = /"app"\s*:\s*"shakhmatnaya-tetrad-cloud"/.test(String(text).slice(0, 400)) ? parseCloudBackup(text) : null;
      if (!c || !c.ok) return c ? { err: c.error } : r;
      r = { books: backupSetsToBooks(c.backup, Date.now()), samples: null, skipped: 0, topics: c.backup.topics.length ? { rows: c.backup.topics } : null };
    }
    // «Темы»: merged (the later change of every topic wins), never just replaced
    var topicsP = r.topics && topicsCopy ? topicsCopy.restore(r.topics).catch(function () { return 0; }) : Promise.resolve(0);
    var add = 0, rep = 0;
    r.books.forEach(function (b) {
      var i = -1; S.books.forEach(function (x, k) { if (x.id === b.id) i = k; });
      if (i >= 0) { S.books[i] = b; rep++; } else { S.books.push(b); add++; }
      Store.put(JSON.parse(JSON.stringify(b)));
    });
    if (r.samples) Samples.merge(r.samples);
    S.books.sort(function (a, b) { return (a.created || 0) - (b.created || 0); });
    if (!S.book || !S.books.some(function (x) { return x === S.book; })) S.book = S.books[0] || null;
    renderAll();
    return { add: add, rep: rep, skipped: r.skipped, topics: topicsP };
  }
  function openData() {
    // a coach's set with hidden solutions is not exported to PGN (it would show the solutions)
    var hidden = !!(ctx.solutionHidden && ctx.solutionHidden());
    var cnt = S.books.reduce(function (n, b) { return n + b.items.length; }, 0);
    var m = openModal('<h3>Данные</h3><p class="hint-note">Библиотека хранится только в этом браузере. Если очистить данные сайта или сменить браузер, она пропадёт. Храните копию отдельно. Сейчас в библиотеке: книг ' + S.books.length + ', записей ' + cnt + '.' + (Store.persistent ? '' : ' Хранилище браузера недоступно, всё лежит только до закрытия страницы.') +
      (/^(persisted|granted)$/.test(lsGet('st.persist', '')) ? ' Браузер разрешил хранить библиотеку постоянно.' : (Store.persistent ? ' Браузер может удалить данные, если на устройстве мало места.' : '')) + '</p>' +
      '<div class="data-list">' +
      '<button class="btn primary" id="dt-backup">Скачать копию библиотеки (JSON)</button>' +
      '<label class="btn"><input id="dt-restore" type="file" accept=".json,application/json" hidden>Загрузить копию библиотеки</label>' +
      '<button class="btn" id="dt-pgn-book"' + (S.book && !hidden ? '' : ' disabled') + '>PGN: вся книга «' + esc(S.book ? S.book.name : '') + '»</button>' +
      '<button class="btn" id="dt-pgn-cur"' + (S.item && !hidden ? '' : ' disabled') + '>PGN: текущая запись</button></div>' +
      (hidden ? '<p class="hint-note">Набор тренера с закрытыми решениями в PGN не выгружается.</p>' : '') +
      '<p class="hint-note">PGN сохраняется как текстовый файл (.pgn.txt). Переименуйте его в .pgn, если программа требует. Ходы, варианты, комментарии и оценки сохраняются.</p>' +
      '<h4>Эталоны распознавания</h4><p class="hint-note" id="dt-refs">Считаю…</p>' +
      '<p class="hint-note">Когда вы подтверждаете распознанную доску (окно «Диаграмма» или проверка скана), она сохраняется на этом устройстве как эталон: позиция и маленькие картинки исправленных или неуверенных клеток. Хранятся последние ' + Refs.max + ' досок. Никуда не отправляются. Файл нужен, чтобы проверять и улучшать распознавание.</p>' +
      '<div class="data-list"><button class="btn" id="dt-refs-dl" disabled>Скачать эталоны (JSON)</button><button class="btn danger" id="dt-refs-clear" disabled>Очистить</button></div>' +
      (cloudCopy && cloudCopy.available() ? '<div class="dt-cloud">' + cloudCopy.html() + '</div>' : '') +
      '<div id="dt-status" class="status"></div><div class="modal-act"><button class="btn" data-close>Закрыть</button></div>');
    if (cloudCopy && cloudCopy.available()) cloudCopy.bind(m.el);
    var st = $('#dt-status', m.el);
    $('#dt-backup', m.el).addEventListener('click', exportBackup);
    var refsN = 0;
    function showRefs() {
      return Refs.stats().then(function (r) {
        refsN = r.boards;
        $('#dt-refs', m.el).textContent = 'Эталоны распознавания: ' + countLabel(r.boards, 'доска', 'доски', 'досок') +
          (r.boards ? ', сеть была права в ' + String(r.pct).replace('.', ',') + '% фигур.' : '.');
        $('#dt-refs-dl', m.el).disabled = $('#dt-refs-clear', m.el).disabled = !r.boards;
      }, function () { $('#dt-refs', m.el).textContent = 'Эталоны распознавания: не удалось прочитать.'; });
    }
    showRefs();
    $('#dt-refs-dl', m.el).addEventListener('click', function () {
      Refs.exportAll().then(function (obj) { return saveFile('tetrad-etalony-' + new Date().toISOString().slice(0, 10) + '.json', JSON.stringify(obj), 'application/json'); });
    });
    $('#dt-refs-clear', m.el).addEventListener('click', function () {
      if (!refsN || !confirm('Удалить все эталоны распознавания (' + countLabel(refsN, 'доска', 'доски', 'досок') + ')? Это нельзя отменить. Книги и образцы фигур не затрагиваются.')) return;
      Refs.clear().then(function (n) { toast('Эталоны удалены: ' + n + '.'); showRefs(); });
    });
    $('#dt-restore', m.el).addEventListener('change', function (e) {
      var f = e.target.files[0]; if (!f) return;
      f.text().then(function (t) {
        var r = importBackup(t);
        st.className = 'status ' + (r.err ? 'bad' : 'good');
        st.textContent = r.err || 'Загружено. Новых книг: ' + r.add + ', заменено: ' + r.rep + '.' + (r.skipped ? ' Пропущено записей с ошибками: ' + r.skipped + '.' : '');
        if (!r.err && r.topics) r.topics.then(function (n) { if (n) st.textContent += ' Темы: обновлено ' + n + '.'; });
      });
    });
    $('#dt-pgn-book', m.el).addEventListener('click', function () {
      if (!S.book) return;
      var txt = S.book.items.map(function (it) { return pgnsOf(it); }).join('\n');
      saveFile(safeName(S.book.name) + '.pgn.txt', txt, 'text/plain');
    });
    $('#dt-pgn-cur', m.el).addEventListener('click', function () {
      if (!S.item) return;
      // a game of book diagrams: the key position on the board (its own start position)
      saveFile(safeName(S.item.title) + '.pgn.txt', pgnOf(Object.assign({}, S.item, { startFen: S.root.fen }), Core.toMovetext(S.root)), 'text/plain');
    });
  }

  return { openData: openData, exportBackup: exportBackup, importBackup: importBackup, saveFile: saveFile };
}
