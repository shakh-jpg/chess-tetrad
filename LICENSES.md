# Licenses

The application itself is licensed under **GPL-3.0-or-later** (see `LICENSE`).
It ships the Stockfish chess engine (GPL-3.0), so the whole app is open source.

## Third-party code and assets shipped with the app

| Component | Version | License | How it is used |
|---|---|---|---|
| Stockfish (stockfish.js by Nathan Rugg, lite single-threaded WASM build with its built-in NNUE network) | 19.0.1 | GPL-3.0 | Bundled: copied from the npm package `stockfish` into `engine/` by `scripts/copy-engine.mjs`; the license text is shipped as `engine/COPYING-stockfish.txt`. Source: https://github.com/nmrugg/stockfish.js and https://github.com/official-stockfish/Stockfish |
| chess.js (Jeff Hlywa) | 0.10.x, vendored in `src/core/chess.js` | BSD-2-Clause | Bundled (also inside the fallback engine worker). Copied from the prototype; changed: the module export lines and two added methods `moves_raw` / `play_raw` (fast legal moves for reading book moves, marked in the file); the copyright notice is kept in the file. |
| Chess pieces "cburnett" (Colin M.L. Burnett) | — | GPL-2.0-or-later / BSD / GFDL (triple-licensed); used under the GPL | `src/board/pieces.js`, extracted from `@lichess-org/chessground` 10.5.0 (`assets/chessground.cburnett.css`, GPL-3.0-or-later). The app icons in `public/icons/` use the cburnett white knight. |
| djvu-rs (Lev Matyushkin) — DjVu decoder, pure Rust compiled to WASM | 0.45.0 | MIT (its Rust dependencies: MIT / Apache-2.0, listed in the package's THIRD_PARTY_NOTICES) | Bundled as a lazily loaded worker + `.wasm` (scanned-book import, coach's tool; cached on first use). Chosen because DjVu.js is GPL-2.0-only, which is not compatible with GPL-3.0. |
| tesseract.js (+ tesseract.js-core: Tesseract OCR compiled to WASM, LSTM builds) | 7.0.0 / 6.1.2 | Apache-2.0 | Copied into `ocr/` by `scripts/copy-engine.mjs` (worker, cores, license files); loaded only when a scanned book is read with "Читать текст"; cached on first use, not in the first offline download. Tesseract itself: Apache-2.0. |
| Tesseract language data `rus`, `eng` (tessdata, 4.0.0_best_int) via @tesseract.js-data/rus, /eng | 1.0.0 | data: Apache-2.0 (tessdata); npm packaging: MIT | Copied into `ocr/lang/` (gzip), same loading as above. |
| Moves model `chess` (`src/scan/model/chess.traineddata.gz`, copied into `ocr/lang/`) | trained 2026-12-23 (first version: 2026-12-13) | Apache-2.0 (derived from tessdata_best `rus`, Apache-2.0) | Our fine-tune of Tesseract `rus` (tessdata_best, float) with tesstrain, integer model, 1.4 MB gzip. The version of 2026-12-23 is the first one (2026-12-13) trained on for 2000 steps. Both were trained only on made-up chess lines (random legal games; from 2026-12-23 also games the app's engine played against itself), with variations, comments, figurines and Russian/English piece letters, rendered with free fonts: DejaVu Sans/Serif/Mono (Bitstream Vera / DejaVu licence), PT Serif and Old Standard TT and EB Garamond and Noto Sans Symbols 2 (SIL OFL 1.1), GNU FreeFont FreeSerif/FreeSans (GPL-3.0 with font exception); from 2026-12-23 some figurines are drawn with the piece sets merida and cburnett (GPL-2.0-or-later) and celtic (MIT). Held-out checks also used Literata (OFL), Ubuntu Sans and the piece set mpchess. No text or images of real books. Used for the second OCR pass over moves; if it fails to load, the stock `eng`/`rus` data are used. Training images are not shipped. |
| pdfjs-dist (Mozilla pdf.js), legacy build | 6.5.438 | Apache-2.0 | Bundled, loaded lazily when a PDF is opened. Updated from 3.11.174 because of CVE-2024-4367 (GHSA-wgrm-67xf-hhpq); every document is opened with `isEvalSupported: false`. |
| pdf.js image decoders (`pdfjs/wasm/`): JBIG2 (PDFium, BSD-3-Clause), OpenJPEG (BSD-2-Clause), qcms (MIT); pdf.js glue Apache-2.0 | from pdfjs-dist 6.5.438 | see the LICENSE_* files shipped next to them | Copied by `scripts/copy-engine.mjs`; used only for scanned PDFs, cached on first use. |
| JSZip | 3.10.1 | MIT OR GPL-3.0-or-later (used under MIT) | Bundled, loaded lazily for EPUB/DOCX. Pulls in pako (MIT AND Zlib), lie (MIT), immediate (MIT), readable-stream (MIT), setimmediate (MIT) and small MIT helpers. |
| @supabase/supabase-js (+ auth-js, postgrest-js, realtime-js, storage-js, functions-js, phoenix, iceberg-js) | 2.119.0 | MIT | Bundled as a lazy chunk; loaded only when the cloud is configured (stage 4). |
| IBM Plex Sans, IBM Plex Mono (via @fontsource) | 5.3.0 | SIL Open Font License 1.1 | Bundled font files (no Google Fonts requests). |
| Literata (via @fontsource) | 5.3.0 | SIL Open Font License 1.1 | Bundled font files. |
| Noto Sans Symbols 2, "symbols" subset (via @fontsource) | 5.3.0 | SIL Open Font License 1.1 | Bundled; chess glyphs for figurine notation and diagram recognition. |
| onnxruntime-web (Microsoft) — WASM build, `onnxruntime-web/wasm` | 1.31.1 | MIT | Runs the square classifier network. Bundled as a lazy chunk + `.wasm` (~15 MB, coach's tool: diagram and scan recognition); loaded on the first recognition and cached then, not in the first offline download. |
| SquareNet square classifier (`src/recognition/model/squarenet.onnx`, v4) | trained 2026-12-01 (v1: 2026-11-21) | GPL-3.0-or-later (part of this app) | Our own small CNN (see `ml/README.md`). v1 was trained only on synthetic boards drawn by `ml/synth.py`; v4 is v1 fine-tuned on the same synthetic set, on synthetic "old scans" and on about 70 labelled diagrams of public-domain books (list and status in `ml/data_sources.md`). Training images are not shipped. `squarenet-v1.onnx` next to it is the previous model, kept for a rollback; it is not bundled. |

Nothing is loaded from a CDN any more (stage 2): engine, fonts, pdf.js and JSZip are all served by the app and cached for offline use.

## Development tools (not shipped)

| Tool | License |
|---|---|
| Vite | MIT |
| Vitest | MIT |
| fake-indexeddb (storage tests) | Apache-2.0 |
| @electric-sql/pglite (runs the SQL migration and RLS tests in Postgres/WASM) | Apache-2.0 (Postgres itself: PostgreSQL License) |
| @resvg/resvg-js (renders the PNG icons once, `npm run icons`) | MPL-2.0 |
| PyTorch (CPU build), onnx, onnxruntime (Python) — training and export of SquareNet in `ml/` | BSD-3-Clause, Apache-2.0, MIT |
| python-chess (random legal games for the synthetic positions) | GPL-3.0-or-later |
| NumPy, Pillow, Matplotlib (training data and the tutorial notebook) | BSD-3-Clause, MIT-CMU (HPND), Matplotlib License (PSF-style) |
| @napi-rs/canvas (renders the Noto chess glyphs and coordinate glyphs for training, `ml/tools/render_assets.mjs`; already a dependency of pdfjs-dist) | MIT |

## Training data of the square classifier (not shipped, not in the repository)

`python -I ml/tools/fetch_pieces.py` downloads piece sets from the official Lichess repository
(github.com/lichess-org/lila, `public/piece/*`) into `ml/data/` (ignored by git). Only sets that
lila's `COPYING.md` lists under **"Exceptions (free)"** with a free licence are used:

| Set | Author | License (lila COPYING.md) |
|---|---|---|
| cburnett | Colin M.L. Burnett | GPL-2.0-or-later |
| merida | Armando Hernandez Marroquin | GPL-2.0-or-later |
| chessnut | Alexis Luengas | Apache-2.0 |
| fantasy, spatial, celtic | Maurizio Monge | MIT |
| pirouetti | pirouetti | AGPL-3.0-or-later |
| mpchess | Maxime Chupin | GPL-3.0-or-later |
| firi | James Faure | CC BY 4.0 |
| rhosgfx | RhosGFX | CC0 1.0 |

Not used: sets under non-commercial licences (CC BY-NC-SA: horsey, california, maestro, staunty, …), sets listed as
non-free (alpha, leipzig, companion, chess7, …), `mono` (one colour for both sides), and the novelty sets letter / pixel / shapes / kiwen-suwi.
Also used: the chess glyphs of Noto Sans Symbols 2 and the coordinate glyphs of IBM Plex Sans and Literata (all SIL OFL 1.1, already bundled),
and (model v4) the chess glyphs of DejaVu Sans (Bitstream Vera licence, DejaVu changes public domain; the font file of matplotlib, not shipped).
The rendered training pictures are used only to train the network and are not distributed.
Model v4 is also trained on squares cut from diagrams of public-domain books (published 1881-1926, archive.org; see `ml/data_sources.md`);
the books, pages and squares are kept locally and not distributed. Diagrams from the coach's own (modern) books are used only to
measure the quality, locally (`local-e2e/`, not committed), never for training.

## Content

User books (PDF, EPUB, DOCX, FB2, …) are never stored in this repository. Only positions (FEN), moves and the coach's own comments
may be shared with students; the source (book, author) is recorded automatically.
