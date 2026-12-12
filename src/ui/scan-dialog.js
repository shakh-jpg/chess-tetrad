// "Распознать скан": page range, progress, cancel and continue for scanned PDF / DjVu books.
// Pages are rendered one at a time (memory-friendly); the per-page processing (diagram search,
// OCR) is plugged in through ctx.processPage. Nothing leaves the device.
import { $, esc } from './util.js';
import { openModal, toast } from './dialogs.js';
import { loadJob, saveJob, stashImages, putPageText, putLinksText } from '../scan/scan-store.js';
import { ocrClose } from '../scan/ocr.js';
import { openScanSource, fileFingerprint } from '../scan/source.js';
import { createScanJob, newScanState, pendingPages } from '../scan/scan-job.js';
import { countLabel } from './plural.js';

export var SCAN_DPI = 200;
// the page text is read from a sharper picture (moves are small type)
export var TEXT_DPI = 300;

// ctx: { processPage(img, page, file) -> Promise<results[]>, onResults(state, file) }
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
    renderSetup();
    return m;

    function renderSetup() {
      var done = state.done.length;
      body.innerHTML =
        '<p class="hint-note">В книге ' + countLabel(source.pages, 'страница', 'страницы', 'страниц') + '. Страницы обрабатываются по одной прямо на этом устройстве; файл никуда не отправляется. ' +
        'Можно остановить и потом продолжить с того же места.</p>' +
        (done ? '<p class="status warn">Уже обработано: ' + countLabel(done, 'страница', 'страницы', 'страниц') + ', найдено: ' + state.results.length + '.' +
          (state.results.length ? ' <button class="btn" id="sc-review">Проверить найденное</button>' : '') + '</p>' : '') +
        '<div class="row2"><label class="fld">С страницы<input id="sc-from" type="number" min="1" max="' + source.pages + '" value="1"></label>' +
        '<label class="fld">По страницу<input id="sc-to" type="number" min="1" max="' + source.pages + '" value="' + source.pages + '"></label></div>' +
        '<label class="chk"><input type="checkbox" id="sc-ocr"' + (state.ocr === true ? ' checked' : '') + '> Читать текст: номера диаграмм и ходы партий между ними (медленнее; в первый раз загрузит около 10 МБ)</label>' +
        '<div class="modal-act">' + (done ? '<button class="btn" id="sc-reset">Начать заново</button>' : '') +
        '<button class="btn" data-close>Закрыть</button><button class="btn primary" id="sc-go">' + (done ? 'Продолжить' : 'Начать') + '</button></div>';
      body.querySelector('[data-close]').addEventListener('click', m.close);
      var reset = body.querySelector('#sc-reset');
      if (reset) reset.addEventListener('click', function () {
        if (state.results.some(function (r) { return r.status === 'confirmed'; }) && !confirm('Начать заново? Отметки проверки этого скана сбросятся (позиции, уже добавленные в книгу, останутся).')) return;
        state = newScanState(fp, file.name, source.pages); saveJob(state); renderSetup();
      });
      bindReview();
      body.querySelector('#sc-go').addEventListener('click', function () {
        var from = Math.max(1, Math.min(source.pages, parseInt(body.querySelector('#sc-from').value, 10) || 1));
        var to = Math.max(from, Math.min(source.pages, parseInt(body.querySelector('#sc-to').value, 10) || source.pages));
        state.ocr = body.querySelector('#sc-ocr').checked;
        runRange(from - 1, to - 1);
      });
    }

    async function runRange(from, to) {
      var total = pendingPages(state, from, to).length;
      body.innerHTML = '<div class="progress"><div class="pbar"><i id="sc-fill"></i></div><p id="sc-txt">Готовлю страницы…</p></div>' +
        '<div class="modal-act"><button class="btn" id="sc-stop">Остановить</button></div>';
      var fill = body.querySelector('#sc-fill'), txt = body.querySelector('#sc-txt');
      job = createScanJob({
        source: source, state: state, dpi: SCAN_DPI,
        textDpi: function () { return state.ocr === true ? TEXT_DPI : 0; },
        processPage: async function (img, page, text) { return stashImages(fp, ctx.processPage ? await ctx.processPage(img, page, file, { ocr: state.ocr === true, text: text, onText: function (p, t) { return putPageText(fp, p, t); }, onLinksText: function (p, t) { return putLinksText(fp, p, t); } }) : []); },
        save: function (st) { return saveJob(st); }
      });
      body.querySelector('#sc-stop').addEventListener('click', function () { job.cancel(); txt.textContent = 'Останавливаю после текущей страницы…'; });
      try {
        var r = await job.run(from, to, function (p) {
          fill.style.width = (total ? p.index / total * 100 : 100) + '%';
          txt.textContent = 'Страница ' + (p.page + 1) + ' (' + p.index + ' из ' + total + ') · найдено: ' + p.found;
        });
        job = null;
        renderDone(r.finished);
      } catch (e) {
        job = null;
        body.innerHTML = '<p class="status bad">Ошибка на странице: ' + esc(e.message || String(e)) + '. Обработанное сохранено — можно продолжить.</p>' +
          '<div class="modal-act"><button class="btn" data-close>Закрыть</button><button class="btn primary" id="sc-again">Продолжить</button></div>';
        body.querySelector('[data-close]').addEventListener('click', m.close);
        body.querySelector('#sc-again').addEventListener('click', renderSetup);
      }
    }

    function renderDone(finished) {
      body.innerHTML = '<p class="status ' + (finished ? 'good' : 'warn') + '">' + (finished ? 'Готово.' : 'Остановлено.') + ' Обработано ' +
        countLabel(state.done.length, 'страница', 'страницы', 'страниц') + ' из ' + source.pages + ', найдено: ' + state.results.length + '.</p>' +
        '<div class="modal-act"><button class="btn" id="sc-more">Другие страницы</button>' +
        (state.results.length ? '<button class="btn primary" id="sc-review">Проверить найденное</button>' : '') +
        '<button class="btn" data-close>Закрыть</button></div>';
      body.querySelector('[data-close]').addEventListener('click', m.close);
      body.querySelector('#sc-more').addEventListener('click', renderSetup);
      bindReview();
    }
    function bindReview() {
      var rv = body.querySelector('#sc-review');
      if (rv) rv.addEventListener('click', function () { if (ctx.onResults) ctx.onResults(state, file, m); else toast('Найдено: ' + state.results.length); });
    }
  }

  return { open: open };
}
