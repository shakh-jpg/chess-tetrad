// @ts-check
/**
 * The book of the record on the board. «Тетрадь» lets one look into another book (S.book is the one
 * chosen in the list) while the record stays on the board: its name, saving, results and the lock of
 * a coach's set go by the record's own book.
 * @param {{ book: any, books: any[], item: any }} S
 * @returns {any} the chosen book when nothing is open or the record is in no book (the lesson's board)
 */
export function itemBook(S) {
  var it = S.item;
  if (!it || (S.book && S.book.items.indexOf(it) >= 0)) return S.book;
  function find(same) { return S.books.filter(function (b) { return b.items.some(same); })[0]; }
  // by id: a set that came again from the cloud has new objects
  return find(function (x) { return x === it; }) || find(function (x) { return x.id === it.id; }) || S.book;
}
