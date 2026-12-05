// Move list markup (main line, variations, NAGs, comments). Pure: tree in, HTML string out.
// Comments come from books/PGN/backups/the cloud, so every text value is escaped.
import { esc } from './util.js';

// root: tree root; cur: current node; limit: set of visible node ids (solve mode, or the
// lesson with the solution hidden) or null — only those nodes are shown, variations included;
// fmt: SAN formatter (figurine / Russian / English); marks: node id -> { k, label, title } — the
// diagrams of a book game on its moves (core/key-lines.js), a button that opens that position;
// { doubt: true } — a move read from the book text that needs checking («под вопросом»).
export function movesHTML(root, cur, limit, fmt, marks) {
  function mark(n) { var m = marks && marks[n.id]; return m && !m.doubt ? '<button type="button" class="kp" data-key="' + esc(String(m.k)) + '" title="' + esc(m.title) + '">◆ ' + esc(m.label) + '</button> ' : ''; }
  if (!root.kids.length) return '<p class="empty-note">Ходов пока нет. Сделайте ход на доске, он сохранится в этой записи.</p>';
  function shown(n) { return !limit || !!limit[n.id]; }
  function first(n) { for (var i = 0; i < n.kids.length; i++) if (shown(n.kids[i])) return n.kids[i]; return null; }
  if (limit && !first(root)) return '<p class="empty-note">Решение скрыто. Ваши ходы появятся здесь.</p>';
  function line(start) {
    var html = '', node = start, needNum = true;
    while (node) {
      if (limit && !limit[node.id]) break;
      var num = node.color === 'w' ? node.num + '.' : (needNum ? node.num + '…' : '');
      var dm = marks && marks[node.id];
      html += '<a class="mv' + (node === cur ? ' cur' : '') + (dm && dm.doubt ? ' doubt' : '') + '" data-id="' + esc(node.id) + '" href="#"' + (dm && dm.doubt ? ' title="Под вопросом: ход прочитан из книги неуверенно, проверьте"' : '') + '>' + (num ? '<i>' + esc(num) + '</i>' : '') +
        esc(fmt(node.san)) + (node.nag ? '<b class="nag">' + esc(node.nag) + '</b>' : '') + '</a> ' + mark(node);
      needNum = false;
      if (node.comment) { html += '<span class="cm">' + esc(node.comment) + '</span> '; needNum = true; }
      var par = node.parent;
      var sib = par ? par.kids.filter(shown) : [];
      if (par && sib[0] === node && sib.length > 1) {
        for (var i = 1; i < sib.length; i++) html += '<div class="var">' + line(sib[i]) + '</div>';
        needNum = true;
      }
      node = first(node);
    }
    return html;
  }
  return mark(root) + line(first(root));
}
