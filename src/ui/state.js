// App state (single object) and SAN formatting for the chosen notation.
// Moved from ui/app.js (review fixes); the code inside is unchanged, app functions come through ctx.
import { lsGet } from './util.js';

  // ================= состояние =================
export var S = {
    books: [], book: null, item: null, root: null, cur: null, flipped: false,
    notation: lsGet('st.notation', 'fig'), mode: 'analyse', solve: null,
    sel: null, dots: [], drag: null, engineOn: false, engineLines: {}, engineKind: null,
    filter: 'all', q: '', pane: 'board', hint: null, delArm: null, msg: null, nodes: {},
    keyIdx: 0, // a game of several book diagrams: the key position on the board (ui/key-positions.js)
    keyLine: -1 // and the line of moves loaded (core/key-lines.js; -1 = the item's own)
  };

  // ================= вспомогательное: позиции =================
  var FIGS = { K: '♔', Q: '♕', R: '♖', B: '♗', N: '♘' };
  var RUS = { K: 'Кр', Q: 'Ф', R: 'Л', B: 'С', N: 'К' };
export function fmt(san) {
    if (!san || S.notation === 'en') return san || '';
    var M = S.notation === 'fig' ? FIGS : RUS;
    return san.replace(/^[KQRBN]/, function (c) { return M[c]; }).replace(/=([QRBN])/, function (_, c) { return '=' + M[c]; });
  }
  /** Always with letters (Фb3, or Qb3 in the English notation), for reading a move without the board. */
  export function fmtLetters(san) {
    if (!san || S.notation === 'en') return san || '';
    return san.replace(/[KQRBN]/g, function (c) { return RUS[c]; });
  }

