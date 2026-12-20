// "Распознать скан": page range, progress, cancel and continue for scanned PDF / DjVu books.
// Pages are rendered one at a time (memory-friendly); the per-page processing (diagram search,
// OCR) is plugged in through ctx.processPage. Nothing leaves the device.
// The page text (diagram numbers, the moves of the games) is always read (17.12: the coach's
// decision, there is no «Читать текст» box any more). Pages processed without text (older scans,
// or the OCR files did not load) are read later: «Дочитать текст», or «Продолжить» over them.
import { $, esc } from './util.js';
import { openModal, toast } from './dialogs.js';
import { loadJob, saveJob, stashImages, putPageText, pagesWithoutText, getImages, putImages } from '../scan/scan-store.js';
import { ocrClose } from '../scan/ocr.js';
import { openScanSource, fileFingerprint } from '../scan/source.js';
import { createScanJob, newScanState, runPages, textFailReason, pagesShort } from '../scan/scan-job.js';
import { countLabel } from './plural.js';

export var SCAN_DPI = 200;
// the page text is read from a sharper picture (moves are small type)
export var TEXT_DPI = 300;

// ctx: { processPage(img, page, file, opts) -> Promise<results[]>, readText?(img, page, results, opts) -> Promise<boolean>, onResults(state, file) }
export function createScanDialog(ctx) {
  async function open(file) {
    var m = openModal('<h3>Распознать скан</h3><div id="sc-body"><p class="hint-note">Открываю «' + esc(file.name) + '»…</p></div>', 'wide');
    var body = $('#sc-body', m.el), source = null, job = null;
    m.onclose = function () { if (job) job.cancel(); if (source) source.close(); ocrClose(); };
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
    }
    await refreshNoText();
    renderSetup();
    return m;

    function renderSetup() {
      var done = state.done.length;
      body.innerHTML =
        '<p class="hint-note">В книге ' + countLabel(source.pages, 'страница', 'страницы', 'страниц') + '. Страницы обрабатываются по одной прямо на этом устройстве; файл никуда не отправляется. ' +
        'Вместе с диаграммами читается текст: номера диаграмм и ходы партий (в первый раз загрузится около 11 МБ). Можно остановить и потом продолжить с того же места.</p>' +
        (done ? '<p class="status warn">Уже обработано: ' + countLabel(done, 'страница', 'страницы', 'страниц') + ', найдено: ' + state.results.length + '.' +
          (state.results.length ? ' <button class="btn" id="sc-review">Проверить найденное</button>' : '') + '</p>' : '') +
        (noText.length ? '<p class="status warn" id="sc-notext">Текст не прочитан: ' + countLabel(noText.length, 'страница', 'страницы', 'страниц') + ' (' + pagesShort(noText) + '), поэтому ходов партий там нет. ' + textButton() + '</p>' : '') +
        '<div class="row2 sc-range"><label class="fld">С страницы<input id="sc-from" type="number" min="1" max="' + source.pages + '" value="1"></label>' +
        '<label class="fld">По страницу<input id="sc-to" type="number" min="1" max="' + source.pages + '" value="' + source.pages + '"></label></div>' +
        '<div class="modal-act">' + (done ? '<button class="btn" id="sc-reset">Начать заново</button>' : '') +
        '<button class="btn" data-close>Закрыть</button><button class="btn primary" id="sc-go">' + (done ? 'Продолжить' : 'Начать') + '</button></div>';
      body.querySelector('[data-close]').addEventListener('click', m.close);
      var reset = body.querySelector('#sc-reset');
      if (reset) reset.addEventListener('click', function () {
        if (state.results.some(function (r) { return r.status === 'confirmed'; }) && !confirm('Начать заново? Отметки проверки этого скана сбросятся (позиции, уже добавленные в книгу, останутся).')) return;
        state = newScanState(fp, file.name, source.pages); noText = []; saveJob(state); renderSetup();
      });
      bindReview(); bindText();
      body.querySelector('#sc-go').addEventListener('click', function () {
        var from = Math.max(1, Math.min(source.pages, parseInt(body.querySelector('#sc-from').value, 10) || 1));
        var to = Math.max(from, Math.min(source.pages, parseInt(body.querySelector('#sc-to').value, 10) || source.pages));
        runRange(from - 1, to - 1, false);
      });
    }

    // onlyText: «Дочитать текст» (only the text of the done pages without it)
    async function runRange(from, to, onlyText) {
      var total = runPages(state, from, to, noText, onlyText).length, fail = null, textRead = 0;
      body.innerHTML = '<div class="progress"><div class="pbar"><i id="sc-fill"></i></div><p id="sc-txt">' +
        (total ? (onlyText ? 'Дочитываю текст: страница 1 из ' + total : 'Читаю страницу 1 из ' + total) + '…' : 'Готовлю страницы…') + '</p></div>' +
        '<p class="status warn" id="sc-warn" hidden></p>' +
        '<div class="modal-act"><button class="btn" id="sc-stop">Остановить</button></div>';
      var fill = body.querySelector('#sc-fill'), txt = body.querySelector('#sc-txt'), warn = body.querySelector('#sc-warn');
      // the text could not be read: the scan goes on without it (the diagrams are kept)
      function onTextFail(e) {
        if (fail) return;
        fail = e;
        warn.hidden = false;
        warn.textContent = 'Текст страниц не читается: ' + textFailReason(e) + '. Диаграммы ищу дальше; ходы можно будет дочитать позже.';
        ocrClose();
        if (onlyText && job) job.cancel();
      }
      function textOpts(text) {
        return { ocr: !fail, text: text, onText: function (p, t, layer) { return putPageText(fp, p, t, layer); }, onTextFail: onTextFail };
      }
      job = createScanJob({
        source: source, state: state, dpi: SCAN_DPI,
        textDpi: function () { return fail ? 0 : TEXT_DPI; },
        textLater: noText,
        processPage: async function (img, page, text) { return stashImages(fp, ctx.processPage ? await ctx.processPage(img, page, file, textOpts(text)) : []); },
        readText: async function (img, page, text) {
          if (fail || !ctx.readText) return;
          var o = Object.assign(textOpts(text), { getImages: function (id) { return getImages(fp, id); }, putImages: function (id, im) { return putImages(fp, id, im); } });
          if (await ctx.readText(img, page, state.results, o)) textRead++;
        },
        save: function (st) { return saveJob(st); }
      });
      body.querySelector('#sc-stop').addEventListener('click', function () { job.cancel(); txt.textContent = 'Останавливаю после текущей страницы…'; });
      try {
        var r = await job.run(from, to, function (p) {
          fill.style.width = (total ? p.index / total * 100 : 100) + '%';
          txt.textContent = (onlyText ? 'Дочитываю текст: прочитано страниц ' : 'Прочитано страниц: ') + p.index + ' из ' + total + ' (стр. ' + (p.page + 1) + ')' +
            (onlyText ? '' : ' · найдено: ' + p.found);
        }, onlyText);
        job = null;
        await refreshNoText();
        renderDone(r.finished && !(onlyText && fail), fail, textRead);
      } catch (e) {
        job = null;
        await refreshNoText();
        body.innerHTML = '<p class="status bad">Ошибка на странице: ' + esc(e.message || String(e)) + '. Обработанное сохранено — можно продолжить.</p>' +
          '<div class="modal-act"><button class="btn" data-close>Закрыть</button><button class="btn primary" id="sc-again">Продолжить</button></div>';
        body.querySelector('[data-close]').addEventListener('click', m.close);
        body.querySelector('#sc-again').addEventListener('click', renderSetup);
      }
    }

    function renderDone(finished, fail, textRead) {
      body.innerHTML = '<p class="status ' + (finished && !noText.length ? 'good' : 'warn') + '">' + (finished ? 'Готово.' : 'Остановлено.') + ' Обработано ' +
        countLabel(state.done.length, 'страница', 'страницы', 'страниц') + ' из ' + source.pages + ', найдено: ' + state.results.length + '.' +
        (textRead ? ' Текст дочитан: ' + countLabel(textRead, 'страница', 'страницы', 'страниц') + '.' : '') + '</p>' +
        (noText.length ? '<p class="status warn" id="sc-notext">Текст не прочитан: ' + countLabel(noText.length, 'страница', 'страницы', 'страниц') + ' (' + pagesShort(noText) + ')' +
          (fail ? ' — ' + esc(textFailReason(fail)) : '') + '. Диаграммы сохранены, ходов партий там пока нет. ' +
          (fail && typeof navigator !== 'undefined' && navigator.onLine === false ? 'Когда появится интернет, нажмите ' : 'Можно нажать ') + textButton() + '</p>' : '') +
        '<div class="modal-act"><button class="btn" id="sc-more">Другие страницы</button>' +
        (state.results.length ? '<button class="btn primary" id="sc-review">Проверить найденное</button>' : '') +
        '<button class="btn" data-close>Закрыть</button></div>';
      body.querySelector('[data-close]').addEventListener('click', m.close);
      body.querySelector('#sc-more').addEventListener('click', renderSetup);
      bindReview(); bindText();
    }
    function bindReview() {
      var rv = body.querySelector('#sc-review');
      if (rv) rv.addEventListener('click', function () { if (ctx.onResults) ctx.onResults(state, file, m); else toast('Найдено: ' + state.results.length); });
    }
  }

  return { open: open };
}
