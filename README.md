# Шахматная тетрадь

Chess notebook for a coach and students: games with variations, comments and arrows,
puzzles with spaced repetition, import of books (PDF, EPUB, DOCX, PGN), diagram recognition.
Installable PWA that works offline, with Stockfish 19 (lite, WASM) built in.

**Открыть приложение:** https://shakh-jpg.github.io/chess-tetrad/

| Компьютер | Телефон: задача | Телефон: меню |
|---|---|---|
| <img src="docs/img/desktop.png" alt="Партия с вариантами и движком на компьютере" width="420"> | <img src="docs/img/phone-puzzle.png" alt="Задача на телефоне" width="180"> | <img src="docs/img/phone-menu.png" alt="Меню на телефоне" width="180"> |

**Разделы.** Тренер: **Тетрадь** (книги, доска, ходы, движок), **Добавить** (книга, фото диаграммы,
расстановка, текст или PGN), **Ученики** (онлайн-урок, список учеников, страница каждого ученика, группы), **Профиль**
(аккаунт, прогресс, данные, тема, правила, установка). Ученик: **Задания** («Повторить N задач»,
наборы от тренера), **Тетрадь**, **Профиль**. Без входа — как у тренера, но без «Ученики». На телефоне
разделы — внизу экрана, на компьютере — вверху. У каждого раздела свой адрес (`#/tetrad`, `#/add`,
`#/students`, `#/profile`, `#/tasks`), кнопка «Назад» браузера работает.

**Записать партию:** «+ Новая партия» (вверху, в библиотеке или в «Добавить») — отдельный экран; ходы записываются, пока вы двигаете
фигуры, партия сохраняется после каждого хода в книгу «Мои партии», заголовки и результат — кнопкой
«Заголовки», экспорт — «Профиль → Данные → PGN». Движок при записи выключен (включается кнопкой).
Партии, которые записал **ученик** (вошедший в облако), сами уходят его тренеру: тренер видит их в
карточке ученика («Партии ученика», новые отмечены), открывает на доске и отмечает «разобрана».

**Онлайн-урок** (нужно облако): тренер — «Ученики → Начать онлайн-урок» → отмечает учеников; у ученика
поверх любого раздела появляется «Тренер начал урок → Присоединиться». Все видят доску тренера: ходы, варианты, стрелки,
переворот доски. Тренер переключает «Ходит только тренер / Тренер и ученики», «Движок ученикам» и
«Решение: скрыто / показано» (задача или партия открывается со скрытым решением; «Показать мне» —
только на экране тренера).
После урока ходы сохраняются у всех в книгу «Уроки». Настройка облака — `docs/supabase-setup.md`,
раздел «Обновление: онлайн-урок». Без облака всё работает на устройстве, кнопки урока нет.

**Наборы тренера:** пока ученик не решил задачу из набора, у него нет «Показать решение»,
свободного анализа и движка — только «Подсказка» и «Пропустить» (задача уходит в «не решено»).
Если при назначении отмечено «Разрешить показ решения», кнопки обычные.

**Тренеру** (нужно облако, раздел «Ученики»): статистика группы и каждого ученика (решено по наборам,
ошибки, «пора повторить», занятия по дням за 4 недели), «Отчёт для родителей» (готовый текст —
скопировать или поделиться самому), партии ученика, «Скачать / Открыть копию облака» («Профиль → Данные»), согласие родителя при добавлении
ученика, страница «Правила и данные» (`public/rules.html`, черновик для доработки), подсказки «Первые
шаги». Обновление облака — `docs/supabase-setup.md`, разделы «Обновление: этап 6» и «Обновление: партии учеников».

## Для ученика: как установить за 3 шага

**iPhone / iPad**
1. Откройте ссылку выше в **Safari** (именно Safari).
2. Нажмите кнопку **«Поделиться»** — квадрат со стрелкой вверх.
3. Выберите **«На экран „Домой“»** и нажмите **«Добавить»**.

**Android**
1. Откройте ссылку выше в **Chrome**.
2. Нажмите **«Установить»**: в приложении (**Профиль → Установить**) или в меню Chrome (⋮ → «Установить приложение»).
3. Подтвердите. Значок «Тетрадь» появится на главном экране.

После первого открытия приложение работает **без интернета**: задачи, партии и движок.
Ваши книги и прогресс хранятся только на этом устройстве — время от времени делайте копию
в «Профиль → Данные».

## Исходный код и лицензия (GPL)

Приложение — свободная программа под лицензией **GNU GPL версии 3 или новее** (файл `LICENSE`).
В нём работает шахматный движок Stockfish, который тоже распространяется под GPL-3.0, поэтому
весь исходный код приложения открыт: https://github.com/shakh-jpg/chess-tetrad

Вы можете изучать, изменять и распространять программу на условиях GPL. Если вы распространяете
изменённую версию, её исходный код тоже должен быть открыт под GPL.
Лицензии всех встроенных компонентов (Stockfish, chess.js, pdf.js, шрифты, фигуры cburnett) —
в `LICENSES.md`. Книги и данные пользователей в репозитории не хранятся.

## Commands

```
npm install
npm run dev       # local dev server on http://127.0.0.1:5173 (no service worker in dev)
npm test          # unit tests (Vitest)
npm run build     # production build into dist/ (copies the engine, writes dist/sw.js)
npm run preview   # serve dist/ on http://127.0.0.1:4173
npm run icons     # re-render public/icons/*.png (only when the icon design changes)
npm run lint      # ESLint
npm run typecheck # tsc --noEmit for files marked // @ts-check
npm run e2e       # Playwright end-to-end tests on the build (locally: installed Edge)
npm run screenshots # re-render docs/img/*.png
```

## Layout

| Folder | What is inside |
|---|---|
| `src/core` | vendored chess.js, move tree (`tree.js`), `Core` facade |
| `src/pgn` | tokenizer and book/PGN parser |
| `src/board` | SVG board, cburnett piece set, FEN helpers |
| `src/pdf-import` | file readers (PDF, EPUB, DOCX, FB2, HTML) and the PDF puzzle-book parser |
| `src/recognition` | diagram recognition and user samples |
| `src/engine` | engine adapter (Stockfish worker / fallback worker), UCI parsing |
| `src/storage` | IndexedDB store (persistence request, write-error reporting) |
| `src/srs` | spaced repetition (pure functions) |
| `src/live` | online lesson over Supabase Realtime (test backend for e2e) |
| `src/coach` | coach's statistics, parents' report, cloud copy (pure functions) |
| `src/sync` | Supabase API, sync queue, invite codes, optional CAPTCHA |
| `supabase/migrations` | SQL for the cloud (run by hand, see `docs/supabase-setup.md`); tested on PGlite in `tests/sql` |
| `src/pwa` | service worker registration, install button, iOS hint |
| `src/ui` | `app.js` (moves, solving, navigation, rendering, events), `state.js`, `dialogs.js`, `*-dialog.js` (import, editor/diagram, progress, data), `library.js` / `moves-view.js` (escaped markup), `backup.js`, `account.js`, phone menu |
| `scripts` | engine copy, service-worker template and Vite plugin, icon renderer |
| `public` | manifest, icons, `rules.html` (rules and data, draft); `public/engine/` is generated (git-ignored) |
| `e2e` | Playwright end-to-end tests and README screenshots |
| `tests` | Vitest tests; `equivalence.test.js` compares the parser with the original prototype |

## Offline

`dist/sw.js` precaches every built file (about 4 MB: app, Stockfish, pdf.js, fonts, icons).
The engine is single-threaded, so no special server headers are needed (works on GitHub Pages).

License: GPL-3.0-or-later, see `LICENSE` and `LICENSES.md`.
