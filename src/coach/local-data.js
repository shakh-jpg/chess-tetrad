// @ts-check
// The students' data a coach keeps on this device besides the cloud statistics: the games opened from
// a student's card (book «Партии учеников») and the games of the playing hall («Партии зала ДД.ММ.ГГГГ»).
// On sign-out the coach is asked whether to delete them (user's decision, audit A7).

export var STUDENT_GAMES_BOOK = 'Партии учеников';
var HALL_RE = /^Партии зала \d{2}\.\d{2}\.\d{4}$/;

/** @param {any} name */
export function isStudentDataName(name) { return typeof name === 'string' && (name === STUDENT_GAMES_BOOK || HALL_RE.test(name)); }

/** @param {any} book */
export function isStudentDataBook(book) {
  return !!book && !book.remote && isStudentDataName(book.name);
}

/** @param {any[]} books */
export function studentDataBooks(books) { return (books || []).filter(isStudentDataBook); }
