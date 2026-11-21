// "Отчёт для родителей": ready text for one student's week + the coach's comment.
// Copy / share (Web Share API) / Telegram / WhatsApp links. Nothing is sent or stored by the app.
import { parentReport, shareLinks } from '../coach/report.js';

// panel: element to render into; s: studentStats(); opts: { coachName, noAttempts, toast, appUrl }
export function renderParentReport(panel, s, opts) {
  opts = opts || {};
  var canShare = typeof navigator !== 'undefined' && typeof navigator.share === 'function';
  panel.innerHTML = '<div class="acc-card cv-report"><h4>Отчёт для родителей</h4>' +
    '<p class="hint-note">Готовый текст за последние 7 дней. Допишите комментарий и отправьте родителям сами: скопируйте или поделитесь. Приложение ничего не отправляет и не хранит контакты родителей.</p>' +
    '<label class="fld">Комментарий тренера (необязательно)<textarea id="rp-comment" rows="3" maxlength="1000" placeholder="Например: хорошо считает варианты, на следующей неделе — повторяем вилки."></textarea></label>' +
    '<pre id="rp-text" class="cv-report-text" aria-live="polite"></pre>' +
    '<div class="seg wrap"><button class="btn primary" id="rp-copy">Скопировать</button>' +
    (canShare ? '<button class="btn" id="rp-share">Поделиться</button>' : '') +
    '<a class="btn" id="rp-tg" target="_blank" rel="noopener noreferrer">Telegram</a>' +
    '<a class="btn" id="rp-wa" target="_blank" rel="noopener noreferrer">WhatsApp</a>' +
    '<button class="btn" id="rp-close">Закрыть</button></div>' +
    '<p class="hint-note">Кнопки Telegram и WhatsApp открывают выбор чата с этим текстом; перед отправкой его можно поправить.</p></div>';
  var ta = panel.querySelector('#rp-comment'), pre = panel.querySelector('#rp-text');
  function text() { return parentReport(s, { comment: ta.value, coachName: opts.coachName, noAttempts: opts.noAttempts, now: opts.now }); }
  function update() {
    var t = text(), l = shareLinks(t, opts.appUrl);
    pre.textContent = t;
    panel.querySelector('#rp-tg').href = l.telegram;
    panel.querySelector('#rp-wa').href = l.whatsapp;
  }
  ta.addEventListener('input', update);
  update();
  var toast = opts.toast || function () {};
  panel.querySelector('#rp-copy').addEventListener('click', function () {
    var t = text();
    try {
      navigator.clipboard.writeText(t).then(function () { toast('Отчёт скопирован. Вставьте его в сообщение родителям.'); }, function () { selectPre(); toast('Не удалось скопировать: выделите текст и скопируйте вручную.'); });
    } catch (e) { selectPre(); toast('Не удалось скопировать: выделите текст и скопируйте вручную.'); }
  });
  function selectPre() { try { var r = document.createRange(); r.selectNodeContents(pre); var sel = getSelection(); sel.removeAllRanges(); sel.addRange(r); } catch (e) {} }
  var sh = panel.querySelector('#rp-share');
  if (sh) sh.addEventListener('click', function () {
    navigator.share({ title: 'Отчёт: ' + s.nick, text: text() }).catch(function (e) { if (!e || e.name !== 'AbortError') toast('Не удалось поделиться: ' + ((e && e.message) || 'ошибка')); });
  });
  panel.querySelector('#rp-close').addEventListener('click', function () { panel.innerHTML = ''; });
  return { text: text };
}
