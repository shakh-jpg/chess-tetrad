// @ts-check
// A finished game as a library item (pure; no DOM). Played games are ordinary recorded games
// (ui/record.js format: headers, «Заголовки», PGN export, backups) with their origin in `source`:
// 'engine' | 'coach' | 'room'. Books: the player's «Сыгранные партии»; the coach's hall games go to
// «Партии зала <дата>».
import { Core } from '../core/index.js';
import { newGameItem, pgnDate } from '../ui/record.js';
import { movetextOf } from './rules.js';
import { LEVEL_NAMES } from './bot.js';

export var PLAY_BOOK = 'Сыгранные партии';

/** «Партии зала 26.11.2026». @param {number} t */
export function hallBookName(t) {
  var d = new Date(t);
  return 'Партии зала ' + ('0' + d.getDate()).slice(-2) + '.' + ('0' + (d.getMonth() + 1)).slice(-2) + '.' + d.getFullYear();
}

/**
 * @param {{ id: string, now: number, sans: string[], white: string, black: string, result: string,
 *   event: string, source: 'engine'|'coach'|'room', level?: number, startFen?: string }} o
 */
export function playedItem(o) {
  var fen = o.startFen || Core.START;
  var it = /** @type {any} */ (newGameItem({ id: o.id, now: o.now, fen: fen, headers: { White: o.white, Black: o.black, Event: o.event, Date: pgnDate(o.now), Result: o.result } }));
  var r = Core.parseMovetext(fen, movetextOf(o.sans));
  it.text = Core.toMovetext(r.root);
  it.plies = Core.mainLine(r.root).length;
  it.source = o.source;
  if (o.source === 'engine' && o.level) it.engineLevel = o.level;
  return it;
}

/** «Движок, уровень 3 (любитель)». @param {number} n */
export function engineName(n) { return 'Движок, уровень ' + n + (LEVEL_NAMES[n] ? ' (' + LEVEL_NAMES[n] + ')' : ''); }
