// @ts-check
// Unchecked scan moves («?», item.doubt) in the «Назначить набор» dialog (SCRUM-43).
// Pure helpers so Russian plural forms and markup are easy to test without a browser.
import { esc } from './util.js';
import { plural, countLabel } from './plural.js';

/** Number of unchecked («?») moves in a library record. @param {any} item */
export function itemDoubtCount(item) {
  return item && Array.isArray(item.doubt) ? item.doubt.length : 0;
}

/** Compact «? N» badge with screen-reader text, or '' when the record has no «?» moves. @param {number} n */
export function doubtBadgeHTML(n) {
  if (!(n > 0)) return '';
  var tip = 'Не проверено: ' + countLabel(n, 'ход', 'хода', 'ходов');
  return ' <span class="as-doubt-tag" title="' + esc(tip) + '"><span aria-hidden="true">? ' + n +
    '</span><span class="sr-only">, ' + esc(tip.toLowerCase()) + '</span></span>';
}

/** Counts selected records with «?» and total «?» moves across them. @param {any[]} items */
export function doubtSummary(items) {
  var records = 0, moves = 0;
  (items || []).forEach(function (it) {
    var n = itemDoubtCount(it);
    if (n > 0) { records++; moves += n; }
  });
  return { records: records, moves: moves };
}

/** Warning sentence shown above «Назначить» when doubtful records are selected ('' if none). @param {number} records @param {number} moves */
export function doubtWarningText(records, moves) {
  if (!(records > 0) || !(moves > 0)) return '';
  var inRec = records + ' ' + plural(records, 'выбранной записи', 'выбранных записях', 'выбранных записях');
  var verb = plural(moves, 'не проверен', 'не проверено', 'не проверено');
  var marked = plural(moves, 'помечен', 'помечены', 'помечены');
  var them = plural(moves, 'его как верный', 'их как верные', 'их как верные');
  return 'В ' + inRec + ' ' + verb + ' ' + countLabel(moves, 'ход', 'хода', 'ходов') +
    ' (' + marked + ' «?»). Ученик увидит ' + them + '.';
}
