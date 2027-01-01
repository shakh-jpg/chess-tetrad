// @ts-check
// How the players see the pieces while the game goes on (pure; no DOM). Only the drawing changes: the
// moves, the rules and the record are ordinary. Stored with the game: play_games.mode in the cloud
// (migration 20270101000001), state.mode in a game against the engine.
//   'white' | 'black'  all pieces are drawn in one colour
//   'blind'            no pieces; the last move is written above the board
// In these modes the board does not say whose piece it is and where it can go (no dots, no premoves):
// otherwise one tap would give away what has to be remembered.

/** @typedef {'normal'|'white'|'black'|'blind'} PlayMode */

/** @param {unknown} v @returns {PlayMode} */
export function cleanMode(v) { return v === 'white' || v === 'black' || v === 'blind' ? v : 'normal'; }

/** The pieces as drawn. @param {Record<string, string>} pieces @param {PlayMode} mode @returns {Record<string, string>} */
export function shownPieces(pieces, mode) {
  if (mode === 'normal') return pieces;
  /** @type {Record<string, string>} */ var out = {};
  if (mode === 'blind') return out;
  for (var k in pieces) out[k] = (mode === 'white' ? 'w' : 'b') + pieces[k][1];
  return out;
}

/** What the player reads next to the game. @param {PlayMode} mode */
export function modeHint(mode) {
  return mode === 'blind' ? 'Игра вслепую: фигур на доске нет, ход соперника написан над доской. Чтобы пойти, нажмите поле фигуры, потом поле, куда она идёт. После партии фигуры появятся.'
    : mode === 'normal' ? '' : 'Шахматы одним цветом: все фигуры нарисованы ' + (mode === 'white' ? 'белыми' : 'чёрными') + '. Запоминайте, где чьи. После партии цвета вернутся.';
}

/** «12… Nf3» -> the number and the move. @param {string[]} sans */
export function lastMoveText(sans) {
  var n = sans.length;
  return n ? Math.ceil(n / 2) + (n % 2 ? '. ' : '… ') + sans[n - 1] : '';
}
