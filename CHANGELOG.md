# Changelog

All notable changes to this project are documented here.
The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/),
and the project uses [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [Unreleased]

### Changed
- «Играть»: every way to play stands on its own with a small board that shows it (ordinary, blind, one colour, hall,
  consultation game, a game with a student); the settings of the chosen way are next to the list, on a phone they open
  instead of it. A student sees which games the coach starts and how they go.

### Added
- «Играть»: «Консультационная игра», two teams on one common board. The coach sets the teams and the captains; a captain
  makes the move, the team talks over its own trial board, which the other team cannot read. When one team has 5 minutes
  left, every pair goes on alone from the same position with the same clocks; a student without a pair plays the engine
  (the coach chooses the level) or the coach. The score is the sum of all boards. A common game that ends earlier is given
  to every member. Needs the SQL `20270102000001_consult.sql`; without it the rest of «Играть» works as before.
- «Играть»: «вслепую» (against the engine and in the hall: no pieces on the board, the last move is written above it) and
  «одним цветом» (in the hall: all pieces white or all black). The player's board does not tell whose piece it is or where
  it can go; the coach sees the usual board, and so do the players after the game. The hall modes need the SQL
  `20270101000001_play_modes.sql`; before it an ordinary hall works as it did.
- Scan: when a scan ends, the games it found go into the book by themselves («собрана сама, не проверена»; doubtful moves
  are «?», a game whose moves break off says «не хватает ходов»). «Партия верна» on the review screen confirms one.
  Diagrams confirmed earlier and the students' progress stay next to the game; a deleted game does not come back.
- A scanned book with games has two parts: «Партии» and «Позиции». A game known from move 1 opens at the start position,
  a fragment at its first diagram.
- Scan: «Перечитать текст» in the scan window. A book scanned earlier gets the players' names and the moves by the newer
  rules without a new scan: only the text of the pages is read again. Confirmed diagrams, titles and moves the coach
  changed stay; it can be stopped and goes on later; a page that is not read keeps its old text.

### Changed
- Scan: the games of a book are put together in the background, several at once on a computer. The screen no longer stands
  still, the line under a finished scan says the step, how many are ready and how long is left, and an app closed on the
  way goes on from what was read. The moves next to the diagrams of a page are read in the background too.

### Fixed
- «Тетрадь»: with another book chosen in the list, the open record keeps the name of its own book, its moves and results
  are saved there (they could be lost), and a coach's set stays locked. After a book is loaded its first record is on the
  board, so a lesson does not start with the old game.
- «Аккаунт»: a coach who came by an invitation sees «Я тренер» first; a student has «Открыть «Задания»». On a phone a
  message no longer covers the buttons at the end of a dialog.
- Phones and tablets: a message no longer covers the pieces in the scan review; the student's menu is one row on a tablet;
  the board is in the middle of its card when the engine is off; the page fields of the scan window are 44 px high.
- Scan: a page with a diagram whose king could be taken (its side to move was guessed wrong) was not read at all.
- Scan: pieces of photographs and drawings are no longer offered as positions. A frame that may be a drawing is kept with
  a note and is never counted as confident. Scans made earlier need a new scan for this.
- Scan: where a row of a table of moves was lost, the game is put back together by the next diagram, the moves put back are
  «?»; the moves after one doubtful move are no longer «?» when the text leaves no other move there.
- Scan: headers with two names over the columns of moves, without a dash, are read («Перечитать текст» or a new scan);
  «СССР» and «США» in the place of a game stay in capitals.
- «Данные»: a copy of the library keeps the marks of games put together by the app, the list of deleted games, and the «?»
  of games without diagrams and of single positions.
- Scan: games no longer fall apart in books that print the main line as a table in full notation. Castling printed with
  a long dash («0—0») is read, with White's move beside it; rows the OCR lost are put back from the rows after them and
  are «?». Scans saved earlier are read again by the new rules when their review is opened; the lost castling comes back
  only when the pages are scanned again.

### Security
- «Играть»: the server checks every move by the rules of chess (E3-1, audit item M1). An impossible move is refused; the
  notation, the position, mate and draws are the server's own, so a false «mate» from the browser console no longer wins
  a game. Needs the SQL `20261227000001_move_check.sql`; before it the games work as they did.

### Changed
- Games of a scanned book are listed by the players' surnames («White-Black»), or by their number in the book when the
  names were not read; pages, moves and «не проверено» stand under the name. A book of games opens on its games.
- Scan: names in capitals, under a line with the game's number, are read. Books scanned earlier need a new scan.
- «Ученики» is one thing per page instead of one long page. The main page: who needs attention (new games, a missing
  consent), all students with one short line each, «Общая статистика», «+ Добавить ученика»; the tab «Группы». A student
  has a page of its own with two actions («Назначить набор», «Вызвать на партию») and five parts: «Задания», «Партии»,
  «Статистика», «Отчёт для родителей», «Данные и вход» (`#/students/<id>/<part>`). «Новые партии» of all students are
  together. A coach without students sees three steps and one button; the first steps are shown until a student has a
  set. On a computer the list no longer stands beside the student. Old addresses work. No new SQL.

### Added
- Leaderboard of a group (E12-3), off until the coach turns it on. The coach's tab «Лидеры»: points of everybody for the
  week and the month. A student sees in «Задания» only the nicks of the first three, without numbers, and the own points
  against the last period; in a group of fewer than 4 only the own points. Points are for effort: 2 for a new solved
  puzzle, 1 for a repeat on another day, 5 for a day with 3 solved. Needs the SQL `20261226000001_leaders.sql`; before
  it nothing changes.
- Scan: books of exercises (E1-6). The answers printed at the end of the book («№ 3 A – B, place, year», then the
  solution) go to their diagrams by the number of the test and of the diagram; the players come into the title of the
  record. A move that cannot be read for sure is «?» as everywhere. Scan the pages with the answers too.
- Readable names (AG-5): an imported or scanned file gives «Praktikum po taktike (2015)» instead of
  «2015-praktikum_po_taktike»; scans made before are still found. «✎» renames an own book, and the coach can rename an
  assigned set (a group's «Задания», «По наборам» in the student's card): the students get the new name with the next
  sync. The app's own books («Мои партии», «Уроки», «Партии учеников» …) keep their names. No new SQL.
- Groups of students for the coach (E12-1). «Ученики» has a switch «Группы | Все ученики»: cards of the groups, a page
  for every group (numbers, students, «+ Добавить учеников», «Переименовать», «Удалить группу»); a student may be in
  several groups. Students of no group are in «Индивидуально» (computed, not a group in the cloud). Groups can be
  changed in the student's card and chosen when a student is added. Deleting a group keeps the students, their sets
  and progress. Only the coach sees groups. They come with the coach's data on every device and are in the cloud copy.
  Needs the SQL `20261223000001_groups.sql`; before it the section looks as before.
- A group's page, part 2 (E12-2): «Назначить набор» for the whole group (one set in the cloud, students can be unticked,
  the same set is never assigned to a student twice, after a lost connection it says who has it and the retry sends the
  rest); the tab «Задания» with the sets of the present students and the progress of each; «Начать урок» with the group
  ticked. A student added later gets only the next sets. More than 30 students for a lesson is said at once. The common
  «Начать онлайн-урок» is hidden on such a page. No new SQL.
- A group's «Задания» say for every student how the set goes: solved, at once, with mistakes, not solved, or «не
  начинал» (SCRUM-38).
- «Назначить набор» marks the records with unchecked «?» moves and warns that the student will see them as right, with
  «Снять записи с «?»» beside it; assigning is still possible (SCRUM-43).
- The same set is not assigned to a student twice from the student's card and from «Темы» too, as in a group; after a
  lost connection the next press goes on with the same set (SCRUM-38).
- Scan: games are read from books of every type, not only from books with a bold main line (SCRUM-37, stage 2). The text
  itself tells how the book prints its moves: bold type, full notation («e2—e4») with comments in the short one, two
  columns, or only brackets and move numbers. Read now too: short games one after another without diagrams, endings and
  exercises numbered from «1.» at their diagram, a pawn capture written «cd», a move broken over a line or with a wrong
  sign. The review screen has a block «Партии без диаграмм» with «Добавить в книгу»: such games come as unchecked
  records. A position printed with its moves keeps the variations. Scans made earlier get this when their review is
  opened again; the order of moves printed on one line (next entry) needs a new scan of the page.

### Fixed
- Scan and PDF import: Russian text layers with the wrong encoding («Øàõ» for «Шах») and the piece signs of figurine
  fonts («¥:c3» for «♗:c3») are read (E1-6). Numbers of the diagrams at the corner of the board are taken as printed.
  When a position is impossible with White to move and no side is printed, it is Black's move.
- The coach's password: the hint asks for what the server asks for (10 characters, Latin letters and digits). Signing in
  with an older password works as before.
- Scan: «e» and «c» misread for each other in the first moves («1. e4 e5» as «1. c4 c5») no longer lose the whole game
  (E1-9). When the printed first moves soon lead nowhere and with the other letter many more words read on, the other
  letter is taken; such a move is «?» until a diagram confirms it. Scans saved earlier are read again once.
- The engine: on a slow first visit Stockfish that is not ready in 15 s is no longer thrown away (E4-8). The simple
  engine works meanwhile, and Stockfish takes its place when it has loaded, in «Тетрадь» and in «Играть».
- Scan: a diagram kept as a record of its own gets the moves printed after it (E1-8). When the book does not print whose
  move it is, the scan took White; the right reading of the text was then thrown away, and the diagram kept moves put
  together from the game before it, without «?». Now the printed moves tell the side; moves the text does not confirm
  all carry «?». A diagram confirmed earlier with another game's moves is put right in the book when its review is
  opened, the coach's own changes stay. «Подтвердить все» shows the boards only, so it no longer removes «?».
- Scan: texts with clean letters are put together as well as the spoiled ones the rules were made on (SCRUM-37). A
  variation printed without brackets stays a variation when the game could go on with its next number too; the number of
  a game is told by the numbers after it when its «№» is lost, so short games no longer run together; two squares beside
  a full move are a capture that lost its «:»; a diagram with one misread piece no longer breaks the game (the coach is
  still asked about it). A game that misses a diagram is read once more without the guess about variations, and the
  reading that reaches more diagrams stays. Scans made earlier get this when their review is opened again: the parts of
  the book whose words had not changed used to keep the reading made by the old rules. The coach's own edits stay.
- Scan: a rare text on which no reading of a game could go on stopped the reading of the whole book with an error.
- Scan: closing the scan while a page is being read no longer now and then leaves an error in the console (E4-6).
- Scan: after an update of the site the new model that reads the moves is taken at once; a visitor who had scanned just
  before the update could stay on the old one.
- Scan: moves printed on one line could change places in the page text (a letter with a tail made the line look lower),
  and the rest of the game was lost.
- Scan review: putting a wrong piece right on a diagram no longer fixes the side to move the scan had only guessed; the
  diagram is found in the moves of the game again.
- Scan review: two unread moves in a row can be put in one after the other; the second one was refused.
- Scan: a move is «?» when the move printed before it was lost («8... 9.»), and a «)» lost by the OCR no longer turns
  the rest of a game into a variation.
- Scan: many more variations of a game are read from the text of a book (SCRUM-37). One word spoiled by the OCR, one lost
  move, two moves or numbers run together, «12.» for «12...» or a variation printed before the one it goes on from no
  longer end the variation. Whatever is guessed or cannot be placed for sure is «?», and more doubtful places get it:
  text outside the brackets that goes on from a move inside them, a variation off a doubtful move of the game, a few bare
  moves after the game went on. After a gap of several moves the rest is no longer put at a wrong move number. The way
  the moves of the game itself are read is unchanged. A scan saved earlier gets this when its review is opened again.
- The first scan on slow internet reads moves with our own model again: the OCR files load one after another.
- A copy of the library («Данные») keeps the «?» of doubtful moves and the diagrams inside variations of a game read
  from a book. Before, a loaded copy showed such moves as checked. Copies made earlier hold the marks too: load them again.
- A wrong move in a puzzle is easy to see: the banner turns red. On a laptop the puzzle board and its buttons fit
  the screen; on a phone the scan review board fits, and moves, filters and search are at least 44 px to tap (SCRUM-33).
- Messages on a phone stay at the top, off the board; over a dialog they sit above its buttons.
- Laptop: the board takes all the free height, so it is bigger (up to a fifth) and the buttons under it stay on the screen;
  its size does not change after a wrong move.
- Tablet (`>= 768 px`): all six sections of the coach's menu stay on one row (with or without the back button), and toasts over an open dialog sit at the top, clear of its buttons (SCRUM-42).
- Scan review: a diagram where the reading of the text had to start again was counted as met («2 из 2»), so
  «Сверить связи диаграмм» was not offered in that game.
- Scan review: a game of the book that a new reading took apart was replaced with separate records without a word;
  now it stays until the coach answers. The refusal to merge survives a reading that found no game there.

### Changed
- Scan: a better model reads the moves in the pictures of the pages (our Tesseract model, trained further on made-up
  lines only). It mistakes fewer letters and piece signs. Pages scanned before keep their text until they are scanned again.
- Scanned books are read several times faster (E1-7), with the same result. On a computer three pages are read at
  once, each with its own OCR workers (one page on phones, tablets and small computers); results stay in page order.
  Most of the time went not to OCR but to the search for the moves after a diagram: SAN no longer generates all legal
  moves again for every move, and a run of moves already read on the page is not read again. Pictures go to Tesseract
  as raw pixels (PGM) instead of PNG, and a page is decoded once for both resolutions.
- The scan says how much time is left («Осталось ≈ 25 мин») by the pace of the last pages.
- A page of a scan that fails, hangs or breaks its OCR worker no longer stops the scan or turns the text off for the
  whole book: the others are read, and the page is offered again. Closing the window drops only the pages in work.
  The OCR workers are closed when the scan ends (they stayed until the window was closed) and after «Сверить связи».
- A PDF scan goes on when its tab is hidden (pdf.js waited for animation frames, which stop there).
- Scanned books, reading of moves: a move the first OCR pass garbled at the edge of a line («Ehel» for «♖hc1»)
  is read again with its stretch instead of being lost; bold type is measured on letters and digits only (thin
  figurines made bold lines look regular), and a stretch far from prose is compared with the prose of the page;
  a stray figurine before another one or before a move number is dropped.
- Scanned books: in a variation, up to three sure moves in a row that no diagram confirms (often just named in a
  comment) are «?»: a whole short variation, or a short tail after its diagram.
- Scanned books, the better of two readings: when both reach as many diagrams, the diagram links win only if they
  have no fewer sure moves (they end at the last diagram, so the end of the game was lost).
- Scanned books: a game whose every diagram met the moves read from the book is merged without the question
  «Объединить?»; it goes to the book once a position of it is confirmed. The question stays where a diagram was not
  reached, where the group has no moves, and where the diagrams are in the book already as separate records.
  «Не объединять», «Разъединить» and «Отделить отсюда» always win, also after the text is read again.
- Scanned books: a game read by the diagram links marks its doubtful moves with «?» on the board, like a game read
  from the text.
- Scanned books: a figurine the OCR put before a Russian piece letter («♘Сg5») is dropped, the letter counts.
- Rules page: with the service worker in control, «Правила и данные» (rules.html) opened the app; the worker
  gave index.html to every navigation. Now only the app itself gets the cached shell (QA SCRUM-31 #1).
- Library, import review and the game header count moves, not half-moves: «23 хода» instead of «45 п/х»
  (decision of the user). Typo in the scan toast: «Добавлено в книгу».
- Book import, PDF with text but positions as diagram pictures (a book of puzzles: page numbers and «1. ?»
  are text): the import offers «Распознать диаграммы», which opens the scan for that PDF, and says when it
  found little for a book of that size. Before, such a PDF counted as a text book and its diagrams were
  never looked at.
- Scanned books, game assembly: a game holds together when the OCR misreads type, results and numbers. A game
  whose opening the OCR marked regular type starts from move 1 (after a header or a result), and after the result
  of a game a game from «1.» without a header starts there too. A result in regular type or closed by «)» ends a
  variation, not the game. Main-line moves marked regular type are read when their move numbers go on with the
  game, and a diagram after regular type that the reading reaches confirms it (missing it costs nothing). A
  variation printed without brackets (regular type whose number goes back) is skipped as a variation and its
  diagram no longer restarts the game. A diagram without □/■ is met with either side to move. «15…h6» and
  «a613.» are split into number and move. Moves read from regular type stay «под вопросом» unless a diagram
  confirms them.
- Scanned books, lost half-moves: when the OCR dropped one or two half-moves of a game, the reading makes
  them up by the rules where the next word does not read (or the move number shows the gap) and the words
  after it read again, steered toward the next diagram. A made-up move is always «под вопросом»; it is kept
  only if the next three words read as moves or the next diagram is reached (then the moves up to it are
  confirmed), never more than two made-up half-moves at a time; three lost half-moves still break the line.
- Scanned books, game headers: a header «Player – Player / place year» (centred or set apart, also over two
  lines with an event line) starts a game and gives the saved game its PGN tags White, Black, Site, Date (year),
  Event; the review screen shows the players, the game's title starts with them. A reference to another game
  inside the author's text (a full line of a paragraph, in parentheses, or followed by moves of the game being
  read) no longer starts a new game, and in a book with headers an example «1.…» in a comment is not a game of
  its own. The «1.» right after a header is taken even when its bold type was misread as regular.
- Scanned books: the page text (diagram numbers, the moves of the games) is always read; the «Читать текст» box is
  gone. Pages processed earlier without text are read later («Дочитать текст», or «Продолжить» over them) instead
  of a silent «Готово». When the OCR files cannot load (offline on the first scan) the scan goes on without text
  with a warning; the diagrams are kept. The review screen offers «Сверить связи диаграмм» in each game whose
  diagrams did not all meet its moves.
- Diagram recognition: SquareNet v4 (same size, 0.52 MB). Fine-tuned v1 on old-scan synthetic boards and on
  diagrams of public-domain books (1881-1926). Blind test on 10 such books: pieces 84.7% -> 98.2%, boards without
  an error 18 -> 63 of 89; every older check is the same or better. The previous model stays in
  `src/recognition/model/squarenet-v1.onnx` for a rollback (not bundled).

### Added
- «Играть»: premove (a move made in advance while the opponent or the engine is to move; played by
  itself when its turn comes if still legal, otherwise dropped; a click on the board or a right click
  takes it back; the two squares are highlighted). Games only: none in puzzle solving.
- «Играть → С движком»: «Попросить вернуть ход». It is a request: in an online lesson the coach gets
  a window «Принять» / «Отклонить» and the student waits (button off, moves locked, status shown);
  a student with no coach on line cannot ask (button off, «Тренера нет на связи — вернуть ход нельзя»);
  a coach or a person without an account plays for himself: no request, only the limit chosen before
  the game (a student has 3); the number of takebacks goes to the coach in the game's title.
- «Играть»: «Попросить вернуть ход» in live games between people (student - student, hall, coach -
  student). Only the player who has just moved can ask; the opponent gets «Принять» / «Отклонить»; the
  server takes the move back for both in one statement after «Принять» (function `play_takeback`,
  migration `20261130000001_takeback.sql`, run by hand in the Supabase SQL Editor, idempotent). Nobody
  moves while a request is open (60 s), 10 s pause after a refusal, 3 takebacks per player and game. Until
  the migration is run the button is simply absent. A premove is played only when the opponent made
  exactly one move (a takeback drops it).
- «Назначить набор»: a small board with who is to move for every task (hover, keyboard focus, a tap on
  the eye, a long press on a phone).
- Book import: the number of the page of every diagram is kept, a picture of that page is saved on the
  device (scans and text PDFs, DjVu scans too), and the panel «Страница книги» shows it to the right
  of the board. For books loaded earlier: «Указать файл книги» renders the pages again.
- The student can sign out («Профиль → Аккаунт → Выйти из аккаунта»): unsent results are sent first or
  named; the coach's sets and the send queues leave the device; own books and games stay.
- The coach's «Выйти» asks whether to delete the students' games on this device («Партии учеников»,
  «Партии зала …»).
- «Играть»: a new game while a game against the engine is on asks «Прервать текущую партию?».
- «Новая партия»: «Мои фигуры: белые / чёрные» instead of «Я играл белыми / чёрными».
- Removed the unused phone header menu (`src/ui/menu.js`) and its CSS.
- «Играть» (new tab for everyone): against the bundled Stockfish (levels 1–8 via Skill Level, depth
  and time limits; random moves on the two weakest levels; built-in search as a fallback), colour,
  optional clock; the game survives a reload; a student's game goes to the coach (`source: engine`,
  level). The coach challenges a student (colour, time control) and runs a playing hall (manual pairs,
  bye: rest or engine, time controls 3+2 … 25+10 or no clock) and watches every board live.
  Online games: server-side clock and flag (`play_move`, `play_flag`), draw offers, resignation,
  reconnection, private Realtime channel `play:<id>` (`play_topic_ok`). Finished games are stored for
  both sides and in `student_games` (`source: coach | room`). No evaluation, lines or hints during a
  game; own arrows/marks stay local; the analysis engine of «Тетрадь» is off while a game is on (also
  in other tabs); leaving a game asks first. Migration `20261126000001_play.sql` with PGlite tests;
  docs «Обновление: Играть»; rules page updated.
- «Диаграмма» from a phone photo: the board is found by itself (the largest 8×8 board, not the
  previews of other boards; the field without the frame and coordinates; perspective straightened).
  The grid is drawn over the picture, 4 corner handles (44 px) can be dragged, with a magnifier;
  a frame drawn by hand snaps to the cells. On a phone: «Сфотографировать» (camera) and a tip how
  to shoot. A square without the contrast of a piece (wood texture, glare, moire) is read as empty.
- `ml/synth.py`: photo look behind the `PHOTO` flag (`train.py --photo`). The model trained with it
  (v3) was not better on real boards, so the app keeps SquareNet v1.
- Sections from the approved prototype: «Тетрадь», «Добавить», «Ученики», «Профиль» for a coach;
  «Задания», «Тетрадь», «Профиль» for a student (no coach tools); without an account — no «Ученики»
  tab (its address explains how to connect the cloud). Tabs on top on a computer, a bottom bar with
  icons and labels on a phone. Hash addresses (`#/tetrad`, `#/add`, `#/students`, `#/students/<id>`,
  `#/profile`, `#/tasks`, `#/new`), the browser's Back works; old links open the default section.
- «Новая партия» is its own screen with a Back button. A signed-in student records with «Соперник»,
  «Турнир или где играли», «Я играл белыми / чёрными» and is told that the coach will see the game.
- Student games → coach: migration `20261123000001_student_games.sql` (RLS, `push_student_games`,
  `mark_game_reviewed`, limits, cascade; PGlite tests). The student's recorded games are queued and
  synced; the coach sees «Партии ученика» in the student's card (new ones marked), opens a game on the
  board (book «Партии учеников») and marks it «разобрана». The cloud copy includes the games.
- «Задания»: «Повторить N задач», the coach's sets with progress, an empty state; «Пора повторить: N»
  above the library for everyone.
- «Ученики»: «Начать онлайн-урок», group summary, students list, a card per student (statistics,
  games, assign a set to this student, parents' report, code and password, consent, delete).

- "Новая партия": record a game over the board into the "Мои партии" book (created automatically).
  Moves are written as the pieces are moved (analysis mode: going back and playing another move makes
  a variation, "Удалить ход" removes the last move), the game is saved after every move, headers
  (White, Black, Event, Date, Result) are edited in a small dialog and form the title, PGN export
  uses them. Optionally starts from the current position. The engine is off while recording until
  switched on. On phones "Назад / Удалить ход / Заголовки" sit in one row at the bottom of the board.
- The recorded-game format (`headers`, `source: 'record' | 'live'`) is ready for live games (stage 5).
- Online lesson over Supabase Realtime (stage 5), replacing the claude.ai-only room: the coach starts a
  lesson for chosen students, students see "Тренер начал урок → Присоединиться". Moves, variations, the
  current move, arrows and board side are mirrored; "Ходит только тренер / Тренер и ученики" and
  "Движок ученикам" are the coach's switches (by default only the coach moves and students have no
  engine). Students' moves are requests that the coach's app checks with chess.js. Reconnection asks
  for the full state again. At the end every record of the lesson is saved to «Уроки» on every device
  (headers, `source: 'live'`, participants by nick). Book comments are never sent to students.
- Migration `20261118000001_live_lessons.sql`: `lessons` table, private Realtime channels with policies
  on `realtime.messages` (only the lesson's coach writes the board; only invited students read it),
  `sets.allow_solution`. Tested on PGlite (`tests/sql/lessons.test.js`).
- Coach's sets hide the solution until the puzzle is solved (no "Показать решение", free analysis,
  engine, "edit moves" or PGN export); "Пропустить" records it as not solved. The coach can tick
  "Разрешить показ решения" when assigning.
- Lesson: "Решение: скрыто / показано" switch of the coach. A record with moves ahead opens hidden:
  everyone sees only the moves up to the current one plus the moves made in the lesson; the hidden part
  is not sent to students at all (new message `view`). "Показать мне" shows it on the coach's screen only.
- Optional Playwright project `webkit` (Safari's engine), non-blocking CI job.
- Coach tools (stage 6):
  - Statistics: group summary and per-student screen (solved / total by sets, not solved, "пора
    повторить" from spaced repetition, mistakes and active days over 4 weeks, average time, hardest
    puzzles), SVG bars without a chart library; offline from the last download.
  - Attempts log `20261122000001_attempts.sql`: one row per finished attempt (puzzle, result,
    wrong moves, hints, seconds, time), uploaded from the students' devices after progress.
  - "Отчёт для родителей": the week's text with the coach's comment; copy, Web Share, Telegram /
    WhatsApp share links. No bot, no stored contacts.
  - "Скачать копию облака" (JSON without device ids, codes, logins or password hashes) and
    "Открыть копию облака" (view, sets into the local library; also from "Данные").
  - Parent's consent `20261122000002_parent_consent.sql`: a student is created only with the tick
    "Согласие родителя получено" (date stored; enforced by the cloud); "Отметить согласие" for earlier
    students. `public/rules.html`: DRAFT template of the rules and data page.
  - First-steps tips for a new coach (closable, "Показать подсказки снова").
  - `20261122000003_cleanup.sql`: `cleanup_abandoned()` for anonymous accounts of long-inactive
    students (180 days) and never-bound ones (7 days), old sign-in tries and attempts; dry run; not
    scheduled (pg_cron instructions in docs).
  - Optional CAPTCHA (Cloudflare Turnstile / hCaptcha) for Supabase sign-in, off by default
    (`VITE_CAPTCHA_PROVIDER`, `VITE_CAPTCHA_SITE_KEY`).
  - The coach's overview is read page by page (PostgREST returns at most 1000 rows per request).

### Changed
- Online lesson, the student's screen: no controls that change the coach's board, the move tree or
  the library — «Сделать основным», «Удалить ход», move marks, the comment field, «Рисовать»,
  «Стереть», «+» at engine lines, «×» and ✎ in the library, «Повторить», «+ Новая партия» (its
  address explains to leave the lesson first). The coach's mark and comment of the current move
  are shown as read-only text. «Включить» (engine) appears only when the coach allows the engine.
  «Перевернуть», notation and «Скопировать FEN» stay. Everything comes back after leaving the lesson.
- Design review fixes: every dialog has «×» and keeps the keyboard focus inside (and returns it);
  «Загрузить книгу» can be closed on a phone; deleting a record shows «Вернуть»; the coach's puzzles
  cannot be deleted from a student's set; fields are 16 px and tap targets 44 px on touch screens;
  dark-theme contrast (text on blue / green / amber uses ink tokens), a darker amber in the light
  theme; placeholders and e-mail / password fields styled; empty status lines hidden; the evaluation
  bar is hidden while the engine is off; puzzles show their status instead of half-moves; «Сбросить
  прогресс» is red and apart from «Закрыть»; «Назначить набор» does not tick every student by default;
  the cyrillic-ext fonts (Kazakh letters) are in the offline cache.
- The coach UI moved from the «Аккаунт» dialog to «Ученики»; the cloud copy to «Профиль → Данные».

### Fixed
- Online lesson with puzzles: the boards no longer drift apart after «Решать». The solving mode was
  local to each device; now the coach's solving state goes with every board update and the students'
  boards follow it. During the lesson a student has no «Решать», «Подсказка», «Ещё раз», «Следующая
  задача», «Пропустить», «Показать решение», «Свободный анализ»; a student's move while solving
  (with «Тренер и ученики») is an attempt checked on the coach's board. Lesson solving is not
  recorded in anyone's spaced repetition. «Следующая задача» in the lesson opens the next puzzle for
  solving.
- Online lesson: the coach's arrows and marked squares (right mouse button or «Рисовать») reach the
  students reliably: drawn, removed or erased with «Стереть» — the students' boards change at once
  (strokes in quick succession go as one small message). The drawing belongs to its move, as on the
  coach's board, and comes with the board to a student who joins late or reconnects. It is also shown
  with «Решение: скрыто» (only squares travel, never moves of the solution). A student's «Стереть» no
  longer wipes the coach's drawing from the student's own board. Incoming drawings are checked: real
  squares only, no zero-length arrows or repeats, at most 30 arrows and 64 marks.
- Internal audit 2026-11-26 (report `reports/2026-11-26_internal_audit.md`): «Играть → С движком»
  ends the engine worker of a closed game (every new game used to leave one more Stockfish running);
  a double tap creates one student / assigns one set; in an online game a late answer of the server
  no longer takes the player's move back; the coach's statistics count only puzzles of a set (as the
  student sees it); the service worker keeps OCR and pdf.js decoder files per version and drops files
  of older builds; a puzzle's header has no «полуход»; a deleted book does not come back from a
  waiting save; the hall setup waits for the cloud and says when the students cannot be loaded; the
  student's code is shown when the clipboard is not allowed.

### Security
- Content-Security-Policy in the built `index.html` (`<meta http-equiv>`, `scripts/csp-plugin.mjs`):
  scripts only from the app (no inline scripts, no eval; WebAssembly allowed), connections only to the
  app and its own Supabase project, no plugins, no foreign frames (CAPTCHA hosts only when it is on).

## [0.2.0] - 2026-11-15

### Security
- pdf.js updated from 3.11.174 to 6.5.438: fixes CVE-2024-4367 (GHSA-wgrm-67xf-hhpq), where a
  malicious PDF could run arbitrary JavaScript. Every PDF is opened with `isEvalSupported: false`.
  `npm audit`: 0 vulnerabilities.
- Untrusted text (books, PGN, backup files, cloud sets) is escaped everywhere it becomes HTML:
  library ids/types, move-list comments and NAGs, SVG board squares and piece codes.
- Backup files are validated before import: types checked, fields clipped, items with an invalid
  position or id are skipped and reported.

### Added
- Accounts and sync (optional, stage 4 part A): coach signs in with e-mail, students join with a
  one-time code from the coach (no e-mail), sets of puzzles are assigned to students, progress is
  synced offline-first. Supabase schema with Row Level Security on every table. Disabled until the
  cloud is configured (`VITE_SUPABASE_URL`, `VITE_SUPABASE_ANON_KEY`).
- Reminder to download a backup every 14 days when the library lives only in this browser.
- End-to-end tests (Playwright, Chromium) and README screenshots.
- ESLint and type checking (`// @ts-check` + JSDoc) for the pure modules.
- CI on every pull request and push: lint, type check, unit tests, build, end-to-end tests.
- Keep-alive workflow for the free Supabase project.

### Changed
- `src/ui/app.js` split into modules (state, dialogs, import, position editor/diagram, progress,
  data, library and move-list markup); behaviour unchanged.
- Deployment to GitHub Pages runs only after a green CI run on `main`.
- The "Урок" button is hidden outside claude.ai (online lessons are planned).
- Pieces take 88% of a square; board coordinates are smaller and sit in the corners.

### Fixed
- File letters a–h no longer overlap first-rank pieces on phones.
- The evaluation bar is neutral (50/50) while there is no evaluation for the current position.
- The opponent's delayed reply and the "Показать решение" animation no longer move the board of
  another item opened in the meantime.
- Engine score text no longer shows "NaN" for a line without a score.

## [0.1.0] - 2026-11-14

First public version: https://shakh-jpg.github.io/chess-tetrad/

### Added
- The single-file prototype split into ES modules (Vite), with unit tests.
- Installable PWA that works offline; Stockfish 19 lite (WASM) built in; local fonts; SVG pieces.
- Deployment to GitHub Pages; install guide for students.

### Fixed
- Repeating a puzzle before it is due no longer grows its review interval.
- A puzzle with a `[FEN]` tag no longer takes the previous game's tag as its title.
- Russian plural forms ("1 полуход", "3 полухода", "45 полуходов").

### Removed
- Sample puzzle 4 (its solution ended with a check, not a mate).

[Unreleased]: https://github.com/shakh-jpg/chess-tetrad/compare/v0.2.0...HEAD
[0.2.0]: https://github.com/shakh-jpg/chess-tetrad/compare/v0.1.0...v0.2.0
[0.1.0]: https://github.com/shakh-jpg/chess-tetrad/releases/tag/v0.1.0
