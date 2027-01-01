// @ts-check
// «Играть», the home screen: the list of the ways to play (pure; no DOM). Every way has a small board that
// shows what the player will see: the same corner of a position with its pieces, in one colour, or empty.

/** @typedef {'engine'|'engine-blind'|'challenge'|'hall'|'hall-colour'|'hall-blind'|'teams'} ModeId */
/** @typedef {{id: ModeId, name: string, line: string, art: string}} ModeRow */

var SQ = 4; // the corner is 4×4 squares

/**
 * @param {Record<string, string>} pieces '<column 0..3><row 0..3 from the top>' -> 'wK'
 * @param {string} [extra] svg over the squares
 * @param {number} [x] @param {number} [y] @param {number} [size] one square
 */
function corner(pieces, extra, x, y, size) {
  var s = '', c, r, q = size || 25, x0 = x || 0, y0 = y || 0;
  for (r = 0; r < SQ; r++) for (c = 0; c < SQ; c++) s += '<rect x="' + (x0 + c * q) + '" y="' + (y0 + r * q) + '" width="' + q + '" height="' + q + '" class="' + ((c + r) % 2 ? 'sd' : 'sl') + '"/>';
  for (var k in pieces) s += '<use href="#pc-' + pieces[k] + '" x="' + (x0 + +k[0] * q) + '" y="' + (y0 + +k[1] * q) + '" width="' + q + '" height="' + q + '"/>';
  return s + (extra || '');
}
/** @param {string} inner */
function svg(inner) { return '<svg class="pm-art" viewBox="0 0 100 100" aria-hidden="true" focusable="false">' + inner + '</svg>'; }

var POSITION = { '10': 'bR', '20': 'bK', '11': 'bP', '31': 'bN', '12': 'wP', '22': 'wQ', '13': 'wK', '33': 'wR' };
/** @param {Record<string, string>} p */
function allWhite(p) { /** @type {Record<string, string>} */ var o = {}; for (var k in p) o[k] = 'w' + p[k][1]; return o; }
var DUEL = { '10': 'bK', '30': 'bR', '11': 'bP', '21': 'bB', '12': 'wN', '22': 'wP', '03': 'wR', '23': 'wK' };

var ART = {
  board: svg(corner(POSITION)),
  blind: svg(corner({}, '<rect x="14" y="30" width="72" height="40" rx="8" class="pm-plate"/><text x="50" y="60" text-anchor="middle" class="pm-move">Кf3</text>')),
  duel: svg(corner(DUEL)),
  // several boards at once
  hall: svg([[0, 0], [52, 0], [0, 52], [52, 52]].map(function (p, i) {
    return corner(i % 3 ? { '10': 'bK', '11': 'bP', '22': 'wQ', '23': 'wK' } : { '20': 'bK', '30': 'bR', '12': 'wN', '13': 'wK' }, '', p[0], p[1], 12);
  }).join('')),
  colour: svg(corner(allWhite(POSITION))),
  // team against team, and a move the team talks about
  teams: svg(corner({ '00': 'bP', '10': 'bP', '20': 'bP', '30': 'bP', '03': 'wP', '13': 'wP', '23': 'wP', '33': 'wP' }, '<path d="M62.5 80V46M53 55l9.5-11 9.5 11" class="pm-arrow"/>'))
};

/** The ways to play with people. @param {boolean} coach @returns {ModeRow[]} */
export function groupModes(coach) {
  return [
    coach ? { id: 'challenge', name: 'Партия с учеником', line: 'Вы играете с одним учеником', art: ART.duel }
      : { id: 'challenge', name: 'Партия с тренером', line: 'Тренер зовёт, вы принимаете', art: ART.duel },
    { id: 'hall', name: 'Игровой зал', line: 'Ученики играют парами', art: ART.hall },
    { id: 'teams', name: 'Консультационная игра', line: 'Команда против команды', art: ART.teams },
    { id: 'hall-colour', name: 'Одним цветом', line: 'Все фигуры белые или все чёрные', art: ART.colour },
    { id: 'hall-blind', name: 'Вслепую в парах', line: 'Фигур не видно, ход написан', art: ART.blind }
  ];
}
/** The ways to play against the engine. @returns {ModeRow[]} */
export function engineModes() {
  return [
    { id: 'engine', name: 'Обычная партия', line: 'Восемь уровней силы', art: ART.board },
    { id: 'engine-blind', name: 'Вслепую', line: 'Фигур не видно, ход написан', art: ART.blind }
  ];
}

/** What happens in the game: read before it starts. @param {ModeId} id @param {boolean} coach @returns {string[]} */
export function modeSteps(id, coach) {
  if (id === 'hall') return coach ? ['Ученики играют друг с другом, вы видите все доски сразу и можете открыть любую.']
    : ['Ученики группы играют друг с другом парами. Пары и часы выбирает тренер.'];
  if (id === 'hall-colour') return ['У обоих игроков все фигуры одного цвета. Нужно помнить, где чьи.', coach ? 'Вы видите обычные цвета.' : 'После партии цвета вернутся.'];
  if (id === 'hall-blind') return ['На доске нет фигур. Ход соперника написан словами, например «Кf3».', coach ? 'Вы видите фигуры.' : 'После партии фигуры появятся.'];
  if (id === 'teams') return ['Команда обсуждает ход на своей пробной доске. Соперники её не видят.', 'Ход на общей доске делает капитан.',
    'Когда у одной команды останется 5 минут, каждый продолжит партию сам, один на один.', 'Очки всех досок складываются в счёт команды.'];
  if (id === 'engine-blind') return ['На доске нет фигур. Ход движка написан над доской.', 'Чтобы пойти, нажмите поле фигуры, потом поле, куда она идёт.'];
  if (id === 'challenge' && !coach) return ['Тренер вызывает вас на партию. Вызов появится здесь, нажмите «Принять».'];
  return [];
}

/** @param {unknown} v @returns {ModeId} */
export function cleanModeId(v) {
  var all = groupModes(true).concat(engineModes()).map(function (m) { return m.id; });
  return all.indexOf(/** @type {any} */ (v)) >= 0 ? /** @type {ModeId} */ (v) : 'engine';
}
