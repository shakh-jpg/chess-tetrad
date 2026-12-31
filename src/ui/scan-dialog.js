// "Распознать скан": page range, progress, cancel and continue for scanned PDF / DjVu books.
// A few pages are read at once on a computer, one on a phone (scan-job.js pagesAtOnce); the per-page processing (diagram search,
// OCR) is plugged in through ctx.processPage. Nothing leaves the device.
// The page text (diagram numbers, the moves of the games) is always read (17.12: the coach's
// decision, there is no «Читать текст» box any more). Pages processed without text (older scans,
// or the OCR files did not load) are read later: «Дочитать текст», or «Продолжить» over them.
import { $, esc } from './util.js';
import { openModal, toast } from './dialogs.js';
import { loadJob, saveJob, stashImages, putPageText, pagesWithoutText, getImages, putImages } from '../scan/scan-store.js';
import { ocrClose } from '../scan/ocr.js';
import { openScanSource, fileFingerprint } from '../scan/source.js';
import { createScanJob, createEta, etaLabel, newScanState, pagesAtOnce, runPages, textFailReason, pagesShort } from '../scan/scan-job.js';
import { countLabel } from './plural.js';

export var SCAN_DPI = 200;
// the page text is read from a sharper picture (moves are small type)
export var TEXT_DPI = 300;
// the text of this many pages in a row was not read: the reading is broken, not a page
var TEXT_FAILS = 5;
// The run started last owns the OCR workers: a closed run may end after the next one has started.
var lastRun = 0;

// ctx: { processPage(img, page, file, opts) -> Promise<results[]>, readText?(img, page, results, opts) -> Promise<boolean>,
//   onResults(state, file, modal): «Проверить найденное»,
//   onStart?(state): pages begin to be read (again), onDone?(state, file, modal): the last screen of the run is
//   shown and something was found }
export function createScanDialog(ctx) {
  async function open(file) {
    var m = openModal('<h3>Распознать скан</h3><div id="sc-body"><p class="hint-note">Открываю «' + esc(file.name) + '»…</p></div>', 'wide');
    var body = $('#sc-body', m.el), source = null, job = null, closed = false;
    // the pages being read are dropped; the ones already read are saved
    m.onclose = function () { closed = true; if (job) job.abort(); if (source) source.close(); ocrClose(); };
    try { source = await openScanSource(file); }
    catch (e) {
      body.innerHTML = '<p class="status bad">' + esc(e.message || String(e)) + '</p><div class="modal-act"><button class="btn" data-close>Закрыть</button></div>';
      body.querySelector('[data-close]').addEventListener('click', m.close);
      return m;
    }
    var fp = fileFingerprint(file);
    var saved;
    try { saved = await loadJob(fp); } catch (e) { saved = null; }
    var state = saved && saved.pages === source.pages ? saved : newScanState(fp, file.name, source.pages);
    // done pages whose text is not read yet
    var noText = [];
    async function refreshNoText() { try { noText = await pagesWithoutText(fp, state.done); } catch (e) { noText = []; } }
    function textButton() { return '<button class="btn" id="sc-text">Дочитать текст (' + countLabel(noText.length, 'страница', 'страницы', 'страниц') + ')</button>'; }
    function bindText() {
      var b = body.querySelector('#sc-text');
      if (b) b.addEventListener('click', function () { runRange(0, source.pages - 1, true); });
      var g = body.querySelector('#sc-reread-go');
      if (g) g.addEventListener('click', function () { runRange(0, source.pages - 1, true, true); });
    }
    // «Перечитать текст»: the text of done pages is read again by the newer rules (surnames, moves).
    // The diagrams and the coach's answers stay. The pages still to read are kept with the scan
    // (state.reread), so a stopped reading goes on later; until then a page keeps its old text.
    function rereadLeft() { return state.reread || []; }
    function rereadNote() {
      var n = rereadLeft().length;
      return n ? '<p class="status warn" id="sc-reread-left">Текст перечитан не весь: осталось ' + countLabel(n, 'страница', 'страницы', 'страниц') + ' (' + pagesShort(rereadLeft()) + '). <button class="btn" id="sc-reread-go">Перечитать дальше</button></p>' : '';
    }
    function startReread(from, to) {
      var pages = state.done.filter(function (p) { return p >= from && p <= to; });
      if (!pages.length) { toast('Эти страницы ещё не обработаны. Нажмите «Продолжить».', 'warn'); return; }
      state.reread = rereadLeft().concat(pages).filter(function (p, i, a) { return a.indexOf(p) === i; }).sort(function (a, b) { return a - b; });
      saveJob(state);
      runRange(from, to, true, true);
    }
    await refreshNoText();
    renderSetup();
    return m;

    function renderSetup() {
      var done = state.done.length;
      body.innerHTML =
        '<p class="hint-note">В книге ' + countLabel(source.pages, 'страница', 'страницы', 'страниц') + '. Страницы обрабатываются прямо на этом устройстве; файл никуда не отправляется. ' +
        'Вместе с диаграммами читается текст: номера диаграмм и ходы партий (в первый раз загрузится около 11 МБ). Можно остановить и потом продолжить с того же места.</p>' +
        (done ? '<p class="status warn">Уже обработано: ' + countLabel(done, 'страница', 'страницы', 'страниц') + ', найдено: ' + state.results.length + '.' +
          (somethingFound() ? ' <button class="btn" id="sc-review">Проверить найденное</button>' : '') + '</p>' : '') +
        (noText.length ? '<p class="status warn" id="sc-notext">Текст не прочитан: ' + countLabel(noText.length, 'страница', 'страницы', 'страниц') + ' (' + pagesShort(noText) + '), поэтому ходов партий там нет. ' + textButton() + '</p>' : '') + rereadNote() +
        '<div class="row2 sc-range"><label class="fld">С страницы<input id="sc-from" type="number" min="1" max="' + source.pages + '" value="1"></label>' +
        '<label class="fld">По страницу<input id="sc-to" type="number" min="1" max="' + source.pages + '" value="' + source.pages + '"></label></div>' +
        (done > noText.length ? '<p class="hint-note" id="sc-reread-box"><button class="btn" id="sc-reread">Перечитать текст</button> Фамилии и ходы на этих страницах прочитаются заново. Диаграммы и ваши подтверждения останутся.</p>' : '') +
        '<div class="modal-act">' + (done ? '<button class="btn" id="sc-reset">Начать заново</button>' : '') +
        '<button class="btn" data-close>Закрыть</button><button class="btn primary" id="sc-go">' + (done ? 'Продолжить' : 'Начать') + '</button></div>';
      body.querySelector('[data-close]').addEventListener('click', m.close);
      var reset = body.querySelector('#sc-reset');
      if (reset) reset.addEventListener('click', function () {
        if (state.results.some(function (r) { return r.status === 'confirmed'; }) && !confirm('Начать заново? Отметки проверки этого скана сбросятся (позиции, уже добавленные в книгу, останутся).')) return;
        state = newScanState(fp, file.name, source.pages); noText = []; saveJob(state); renderSetup();
      });
      bindReview(); bindText();
      function range() {
        var from = Math.max(1, Math.min(source.pages, parseInt(body.querySelector('#sc-from').value, 10) || 1));
        return [from - 1, Math.max(from, Math.min(source.pages, parseInt(body.querySelector('#sc-to').value, 10) || source.pages)) - 1];
      }
      body.querySelector('#sc-go').addEventListener('click', function () { var r = range(); runRange(r[0], r[1], false); });
      var again = body.querySelector('#sc-reread');
      if (again) again.addEventListener('click', function () { var r = range(); startReread(r[0], r[1]); });
    }

    // onlyText: «Дочитать текст» (only the text of the done pages without it);
    // reread: the text of the pages of state.reread instead («Перечитать текст»)
    async function runRange(from, to, onlyText, reread) {
      var later = reread ? rereadLeft().slice() : noText, doing = reread ? 'Перечитываю' : 'Дочитываю';
      var total = runPages(state, from, to, later, onlyText).length, fail = null, textRead = 0, textFails = 0;
      if (ctx.onStart) ctx.onStart(state);
      var atOnce = pagesAtOnce(), eta = createEta(atOnce), me = ++lastRun;
      body.innerHTML = '<div class="progress"><div class="pbar"><i id="sc-fill"></i></div><p id="sc-txt">' +
        (total ? (onlyText ? doing + ' текст: страница 1 из ' + total : 'Читаю страницу 1 из ' + total) + '…' : 'Готовлю страницы…') + '</p><p class="hint-note" id="sc-eta"></p></div>' +
        '<p class="status warn" id="sc-warn" hidden></p>' +
        '<div class="modal-act"><button class="btn" id="sc-stop">Остановить</button></div>';
      var fill = body.querySelector('#sc-fill'), txt = body.querySelector('#sc-txt'), warn = body.querySelector('#sc-warn'), left = body.querySelector('#sc-eta');
      if (total > 5) left.textContent = 'Оцениваю время…';
      // the text could not be read: the scan goes on without it (the diagrams are kept). One page
      // that was not read is left for «Дочитать текст», the text of the other pages is read on.
      function onTextFail(e) {
        if (fail || closed || (!e.load && ++textFails < TEXT_FAILS)) return;
        fail = e;
        warn.hidden = false;
        warn.textContent = 'Текст страниц не читается: ' + textFailReason(e) + (reread ? '. Прежние фамилии и ходы остаются.' : '. Диаграммы ищу дальше; ходы можно будет дочитать позже.');
        ocrClose();
        if (onlyText && job) job.cancel();
      }
      function textOpts(text) {
        return { ocr: !fail, text: text, onText: function (p, t, layer) { textFails = 0; return putPageText(fp, p, t, layer); }, onTextFail: onTextFail };
      }
      job = createScanJob({
        source: source, state: state, dpi: SCAN_DPI, parallel: atOnce,
        textDpi: function () { return fail ? 0 : TEXT_DPI; },
        textLater: later,
        processPage: async function (img, page, text) { return stashImages(fp, ctx.processPage ? await ctx.processPage(img, page, file, textOpts(text)) : []); },
        readText: async function (img, page, text) {
          if (fail || !ctx.readText) return;
          var o = Object.assign(textOpts(text), { getImages: function (id) { return getImages(fp, id); }, putImages: function (id, im) { return putImages(fp, id, im); }, reread: !!reread });
          if (!(await ctx.readText(img, page, state.results, o))) return;
          textRead++;
          if (state.reread) { state.reread = state.reread.filter(function (p) { return p !== page; }); if (!state.reread.length) delete state.reread; }
        },
        save: function (st) { return saveJob(st); }
      });
      body.querySelector('#sc-stop').addEventListener('click', function () { job.cancel(); left.textContent = ''; txt.textContent = atOnce > 1 ? 'Останавливаю: дочитываю начатые страницы…' : 'Останавливаю после текущей страницы…'; });
      try {
        var r = await job.run(from, to, function (p) {
          eta.page();
          fill.style.width = (total ? p.index / total * 100 : 100) + '%';
          if (job && job.cancelled) return; // «Останавливаю…» stays
          var time = etaLabel(p.index < total ? eta.left(total - p.index) : null);
          left.textContent = time ? time.charAt(0).toUpperCase() + time.slice(1) : p.index < total && total > 5 ? 'Оцениваю время…' : '';
          txt.textContent = (onlyText ? doing + ' текст: прочитано страниц ' : 'Прочитано страниц: ') + p.index + ' из ' + total + ' (стр. ' + (p.page + 1) + ')' +
            (onlyText ? '' : ' · найдено: ' + p.found);
        }, onlyText);
        job = null; if (me === lastRun) ocrClose();
        if (closed) return;
        await refreshNoText();
        renderDone(r.finished && !(onlyText && fail), fail, textRead, r.failed, reread);
      } catch (e) {
        job = null; if (me === lastRun) ocrClose();
        if (closed) return;
        await refreshNoText();
        body.innerHTML = '<p class="status bad">Ошибка на странице: ' + esc(e.message || String(e)) + '. Обработанное сохранено — можно продолжить.</p>' +
          '<div class="modal-act"><button class="btn" data-close>Закрыть</button><button class="btn primary" id="sc-again">Продолжить</button></div>';
        body.querySelector('[data-close]').addEventListener('click', m.close);
        body.querySelector('#sc-again').addEventListener('click', renderSetup);
      }
    }

    function renderDone(finished, fail, textRead, failed, reread) {
      body.innerHTML = '<p class="status ' + (finished && !noText.length && !failed.length && !(reread && rereadLeft().length) ? 'good' : 'warn') + '">' + (finished ? 'Готово.' : 'Остановлено.') + ' Обработано ' +
        countLabel(state.done.length, 'страница', 'страницы', 'страниц') + ' из ' + source.pages + ', найдено: ' + state.results.length + '.' +
        (textRead ? ' Текст ' + (reread ? 'перечитан' : 'дочитан') + ': ' + countLabel(textRead, 'страница', 'страницы', 'страниц') + '.' : '') + '</p>' +
        (failed.length ? '<p class="status warn" id="sc-failed">Не получилось прочитать: ' + countLabel(failed.length, 'страница', 'страницы', 'страниц') + ' (' + pagesShort(failed.map(function (x) { return x.page; })) + ') — ' +
          esc(failed[0].error && failed[0].error.message || String(failed[0].error)) + '. Остальные прочитаны. <button class="btn" id="sc-retry">Прочитать ещё раз</button></p>' : '') +
        (noText.length ? '<p class="status warn" id="sc-notext">Текст не прочитан: ' + countLabel(noText.length, 'страница', 'страницы', 'страниц') + ' (' + pagesShort(noText) + ')' +
          (fail ? ' — ' + esc(textFailReason(fail)) : '') + '. Диаграммы сохранены, ходов партий там пока нет. ' +
          (fail && typeof navigator !== 'undefined' && navigator.onLine === false ? 'Когда появится интернет, нажмите ' : 'Можно нажать ') + textButton() + '</p>' : '') +
        (reread && fail ? '<p class="status warn" id="sc-reread-fail">Текст не перечитан: ' + esc(textFailReason(fail)) + '. Прежние фамилии и ходы остались.</p>' : '') + rereadNote() +
        '<div class="modal-act"><button class="btn" id="sc-more">Другие страницы</button>' +
        (somethingFound() ? '<button class="btn primary" id="sc-review">Проверить найденное</button>' : '') +
        '<button class="btn" data-close>Закрыть</button></div>';
      body.querySelector('[data-close]').addEventListener('click', m.close);
      body.querySelector('#sc-more').addEventListener('click', renderSetup);
      bindReview(); bindText();
      // only the pages not done yet inside the range of the failed ones
      var again = body.querySelector('#sc-retry');
      if (again) again.addEventListener('click', function () { runRange(failed[0].page, failed[failed.length - 1].page, failed.every(function (x) { return state.done.indexOf(x.page) >= 0; }), reread); });
      if (ctx.onDone && somethingFound()) ctx.onDone(state, file, m);
    }
    // diagrams, or pages with their text read: there may be games printed without a diagram
    function somethingFound() { return state.results.length > 0 || state.done.length > noText.length; }
    function bindReview() {
      var rv = body.querySelector('#sc-review');
      if (rv) rv.addEventListener('click', function () { if (ctx.onResults) ctx.onResults(state, file, m); else toast('Найдено: ' + state.results.length); });
    }
  }

  return { open: open };
}
