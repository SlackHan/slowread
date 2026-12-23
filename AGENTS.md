# Slow Reading — Project Agent Guide

## 1. Product Identity & Scope
- **What it is**: A personal, desktop-first web app for strengthening English reading comprehension through sentence-by-sentence human translation (English to Chinese).
- **Design philosophy**: Strict **Less is More** — Material Design 3 roundness & tonal restraint fused with Apple's typographic calm and tactile micro-motion. The interface must stay quiet so the prose is the protagonist.
- **Current non-goals** (do NOT add unless the user explicitly asks):
  - No accounts, auth, cloud sync, or multi-user backend.
  - No pure-Chinese reading mode or Markdown/TXT export toolbar.
  - No AI translation/grading unless requested in a future milestone.

## 2. Architecture & File Map
- **Stack**: Vite 6 + React 19 + TypeScript 5.8 + native modular CSS with Design Tokens (no Tailwind, no UI component library) + Vitest 3.
- **Single-port local server**: The local REST API (`/api/*`) runs directly as Vite middleware in dev (`npm run dev`, `http://127.0.0.1:5173`) and in a lightweight Node HTTP server for production (`npm start`).
- **Directory map**:
  - `src/styles/tokens.css`, `src/styles/global.css`, `src/styles/topbar.css`, `src/styles/reader.css`, `src/styles/library.css`, `src/styles/word-popover.css` — Modular stylesheets covering Warm Paper optical tokens (5 paired Light/Dark palettes), shared canvas/footer/skeleton primitives, TopBar/SegmentedControl/Theme popover, Paper Lift editorial & magazine reader, native Library `<dialog>`, and whisper-quiet word lookup popover.
  - `src/lib/segmenter.ts` (+ `.test.ts`) — Pure English sentence segmentation (`Intl.Segmenter` + abbreviation/acronym/decimal/quote/URL protection, plus BOM, YAML frontmatter, thematic break, and Markdown heading stripping).
  - `src/lib/sentenceEdit.ts` (+ `.test.ts`) — Pure same-paragraph merge / interior split helpers with translation and back-translation remapping plus `p<pIdx>-s<sIdx>` reindexing.
  - `src/lib/reviewMode.ts` (+ `.test.ts`) — Pure Review Mode helpers for reviewable-sentence filtering, progress counts, and review navigation.
  - `src/lib/githubLibrary.ts` (+ `.test.ts`) — Pure GitHub article-library helpers for repo/id validation, `index.json` parsing, exam/press grouping, import deduplication, `updated_at` comparison, and remote-to-local article conversion.
  - `src/types/article.ts`, `src/types/dict.ts`, `src/types/githubLibrary.ts` — Shared frontend/backend types (`p<pIdx>-s<sIdx>` sentence IDs, compact dictionary lookup entries, and GitHub library config/index payloads).
  - `src/api/client.ts`, `src/api/dictClient.ts`, `src/api/githubLibraryClient.ts` — Typed REST clients (`keepalive` unload flush, 15s timeout, empty/content-type handling; LRU-cached dictionary lookup client; GitHub library config/index/import/update client).
  - `src/components/TopBar.tsx` — Minimal single-line header, compositor `scaleX` progress rail, `SegmentedControl` pills, quiet `回译` Review Mode toggle, radial View Transition Light/Dark toggle, and Library trigger.
  - `src/components/SegmentedControl.tsx` — Reusable native radio pill with subpixel-measured sliding spring thumb.
  - `src/components/ArticleReader.tsx` — Persistent-DOM reader implementing both Editorial (`分句流`) and Continuous Magazine (`自然段`) modes, Review Mode (`回译`) with hidden English originals and `Alt/Option+R` reveal, plus `Alt/Option+Click` & short-selection word lookup integration, and quiet same-paragraph merge/split micro-controls.
  - `src/components/WordPopover.tsx` — Zero-chrome floating Paper Lift slip displaying headword, phonetic, optional `→ lemma`, and up to 4 concise Chinese definitions.
  - `src/components/LibrarySheet.tsx` — Native `<dialog>` with `ProgressRing` indicators for switching/deleting articles and importing `.txt`/`.md`/`.markdown` or pasted text.
  - `src/components/GithubLibraryPanel.tsx` — Quiet Library `文库` tab for local GitHub repo/token settings, grouped remote article lists, batch import, and confirmed remote updates.
  - `src/components/ErrorBoundary.tsx` — Top-level calm crash recovery screen (`纸面暂歇`).
  - `server/storage.ts` (+ `.test.ts`) — Atomic JSON persistence (`data/articles/<id>.json`), strict ID regex validation, per-article write lock, Windows `renameWithRetry`, corrupt-JSON resilience, and first-run seeding from `server/seed/sample.txt`.
  - `server/dictionary.ts` (+ `.test.ts`) — Read-only offline ECDICT SQLite lookup (`node:sqlite`, `data/dict/ecdict.db`) with `exchange` lemma resolution, rule-based suffix stripping, Cyrillic schwa normalization, and concise POS gloss formatting.
  - `server/githubLibrary.ts` (+ `.test.ts`) — Local GitHub article-library proxy: gitignored `data/github-library.json` (`0600`), Node `fetch` to `raw.githubusercontent.com`, token never returned to the browser, and typed Chinese error mapping.
  - `server/apiHandler.ts` (+ `.test.ts`) — REST handler (`GET/POST /api/articles`, `GET/DELETE /api/articles/:id`, `PATCH /api/articles/:id/translations`, `PATCH /api/articles/:id/back-translations`, `POST /api/articles/:id/sentences`, `GET /api/dict?q=<word>`, `GET/PUT /api/github-library/config`, `GET /api/github-library/index`, `POST /api/github-library/import`, `POST /api/github-library/update`).
  - `scripts/setup-dict.mjs` — One-command downloader & SQLite builder for the local offline ECDICT database (`data/dict/ecdict.db`).
  - `server/seed/sample.txt` — Built-in starter article shipped with the app.
  - `data/articles/*.json`, `data/dict/ecdict.db`, `data/github-library.json` — Local-only user translation archives, offline dictionary, and GitHub library settings/token (**gitignored**; never commit local data).

## 3. Non-Negotiable Visual & Interaction Laws
Before editing any UI or CSS, read `docs/design-system.md`. Never violate these core decisions:
1. **Warm Paper + Newsreader**: Light canvas `#F7F5F0` / Dark `#1D1B18` (Warm Twilight); lifted card `#FFFEFB` / `#262420` (never cold `#FFFFFF` on warm paper). English in `Newsreader` `20px`; Chinese in clean sans `17px` (`line-height: 1.62`, `min-block-size: 1lh`).
2. **Paper Lift (Single Layer Only)**: Never use nested "box-in-box" cards or thick outer borders. Active sentence + writing area lift together as one unified ivory sheet with 3-layer diffused elevation and a subtle fading ink hairline (`.writing-rule`).
3. **Zero-Chrome Translation Input**: Inside the active translation card, keep **zero** placeholder text, **zero** hint text, **zero** visible buttons, and **zero** bottom toolbar. Actions are self-evident.
4. **Unified Single Slot & Zero Layout Jump**: Keep sentence DOM persistent (never tear down DOM on click) so `grid-template-rows: 0fr <-> 1fr` glides smoothly. In `分句流`, the same `<textarea>` serves resting muted text and focused editing (`0px` vertical jump).
5. **Dual Layout + Visibility Modes**: Always preserve both `自然段 | 分句流` and `常驻 | 自动隐藏` switches, plus re-click active sentence to collapse and global spotlight dimming.
6. **IME-Safe Keyboard Flow**: Always guard `Enter`, `Tab`, and `Escape` handlers (before `preventDefault()`) with `e.nativeEvent.isComposing || e.keyCode === 229` so Chinese Pinyin confirmation never jumps or collapses sentences.
7. **CSS Discipline**: Never use `transition: all`; honor `prefers-reduced-motion: reduce`; keep `<meta name="color-scheme" content="light dark">` synced via `:root:has(...)` and `light-dark()` with `prefers-color-scheme` fallbacks.

## 4. Deep-Dive Docs (Read On Demand)
- `docs/design-system.md` — Exact color tokens, shadow layers, motion curves, and mode state machine.
- `docs/roadmap.md` — Completed MVP scope, deferred ideas, and iteration log.

## 5. Development & Verification Workflow
- **Collaboration style**: Keep high-level requirements, architecture, and visual review in the main conversation; delegate self-contained module coding or test authoring to same-model subagents (`Model: "inherit"`) when helpful to keep main context clean.
- **Commands**:
  - `SlowReading.vbs` / `npm run app` — Zero-console one-click desktop launcher (`http://127.0.0.1:4173`, frameless `--app` window, auto-exits 8s after window closes via `/api/session` SSE).
  - `npm run setup:dict` — Download & build local offline ECDICT SQLite database (`data/dict/ecdict.db`).
  - `npm run dev` — Start Vite + local API on `http://127.0.0.1:5173`.
  - `npm run lint` — Run ESLint (TypeScript + React Hooks) across the repo.
  - `npm run typecheck` — Run TypeScript project check (`tsc -b`) without Vite bundling.
  - `npm test` — Run all Vitest unit & HTTP integration tests.
  - `npm run build` — TypeScript project check (`tsc -b`) + Vite production bundle.
  - `npm start` — Serve built `dist/` + `/api/*` via standalone Node server.
- **Done criteria**:
  - Every code change must pass `npm run lint`, `npm run typecheck`, `npm test`, and `npm run build` with zero errors.
  - Any UI/CSS change must be visually inspected in a real browser across Light & Dark modes (and desktop + mobile viewports) to confirm zero regressions in Paper Lift symmetry, contrast, or overflow.
- **Documentation Sync Triggers** (keep docs accurate without bloat):
  - Visual/interaction token or layout-mode changes → update `docs/design-system.md`.
  - New features landed or scope/non-goals changed → update `docs/roadmap.md`.
  - Core directories, API routes, or run commands added/changed → update `AGENTS.md` (and `README.md` if user-facing).
  - Routine bug fixes, internal refactors, or test additions → do **not** touch docs.
