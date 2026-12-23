# Slow Reading — Roadmap & Changelog

## Current Status: MVP Complete (v0.1.0)

### Completed in MVP
- **Core English-to-Chinese Translation Experience**
  - 5 paired Light/Dark reading color themes — default **Warm Paper / Warm Twilight** plus 4 Apple-inspired pairs (**Quiet 静谧**, **Graphite 石墨**, **Notes 备忘录**, **Starlight/Midnight 星夜**) — selectable via a native `[popover="auto"]` WYSIWYG swatch tray in `TopBar` with FOUC-free persistence, matching dark-mode `favicon.svg`, `Newsreader` 20px English, and 17px Chinese typography.
  - Refined **Paper Lift** interaction: single-layer warm-ivory elevation, unified single-slot zero-jump editing, fading ink hairline, zero-chrome input box, global depth-of-field spotlight dimming, and re-click collapse.
  - Dual layout (`自然段` / `分句流`) and visibility (`常驻` / `自动隐藏`) switches via sliding-thumb `SegmentedControl` with physics `linear()` springs and View Transitions (circular theme wipe & prose cross-fade).
  - Full IME-safe keyboard flow (`Enter`, `Shift+Enter`, `Tab`, `Shift+Tab`, `Esc`, and `Ctrl/Cmd+K` library toggle).
  - Quiet live save status (`本地自动保存` / `正在保存…` / `已保存 HH:MM`), article completion state (`全文已译完`, accented progress rail, and `ProgressRing` checkmarks in Library), and `ErrorBoundary` recovery (`纸面暂歇`).
- **Sentence Segmentation Engine**
  - `Intl.Segmenter('en', { granularity: 'sentence' })` + fallback regex splitter with protection for titles, abbreviations, multi-period acronyms, decimals, versions, URLs/emails, and quoted speech.
  - Strips UTF-8 BOM, YAML frontmatter, CommonMark thematic breaks, and Markdown heading prefixes (`#`–`######`) on import.
  - Verified by unit & integration tests across `segmenter`, `sentenceEdit`, `themes`, `storage`, `apiHandler`, and `dictionary`.
- **Offline In-Page Word Lookup**
  - Local read-only ECDICT SQLite index (`data/dict/ecdict.db`, ~730k entries, built via `npm run setup:dict` using Node 24's built-in `node:sqlite`, zero extra npm dependencies).
  - `GET /api/dict?q=<word>` with punctuation/smart-quote normalization, `exchange` lemma resolution, rule-based suffix stripping, Cyrillic schwa normalization, and concise POS gloss trimming (max 4 lines × 4 senses).
  - Whisper-quiet `WordPopover` slip triggered by `Alt/Option+Click` or 1-3 word drag selection in both `分句流` and `自然段` modes (keeping `0ms` symmetric sentence lift/collapse with zero timers), with LRU cache, zero-flash loading delay, viewport edge clamping, and layered `Esc` dismissal.
- **Local File Persistence & Article Library**
  - Lightweight single-port Node REST API (`/api/articles`) integrated into Vite dev & standalone production server (with `SlowReading.vbs` / `scripts/launch.mjs` zero-console desktop launcher and `/api/session` SSE auto-exit).
  - Atomic JSON writes under `data/articles/<id>.json` (gitignored, strictly local) with per-article write lock, Windows `renameWithRetry`, corrupt-JSON resilience (list skipping + typed `500` on single read), per-article serialized frontend save queue, debounced auto-save, and `keepalive` unload flush.
  - Built-in starter document (`server/seed/sample.txt`) auto-seeded when local library is empty.
  - Native `<dialog>` library & import sheet with `ProgressRing` indicators, supporting `.txt` / `.md` / `.markdown` upload (5 MB guard), window-wide drag-and-drop, and direct text paste.
- **GitHub Article Library Import (只读)**
  - Optional read-only import from a configurable GitHub repo (default `SlackHan/slowread-library`) via the local Node proxy. Fine-grained PAT with Contents read-only is stored only in gitignored `data/github-library.json`; the browser never receives the raw token.
  - Library `文库` tab fetches `index.json`, groups 考研真题 / 外刊, skips already-imported remote IDs, and flags newer `updated_at` values for confirmed in-place updates that preserve compatible `backTranslations`.
  - Imported articles store pre-translated Chinese in read-only `referenceTranslations` (leaving `translations` empty so progress starts honestly at `0 / N`). Users can translate blindly and toggle `参考` (`Alt+T`), read passively in `常驻` mode, or enter Review Mode (`回译`) immediately using reference Chinese as fallback prompts. Remote updates preserve matching user `translations` and `backTranslations`.
- **Sentence Merge / Split Micro-Control**
  - Same-paragraph adjacent merge and interior split, with translation remapping, atomic persistence via `POST /api/articles/:id/sentences`, and quiet active-sentence controls (`合并` / `拆分`, `Alt/Option+M`, `Alt/Option+S`).
- **Reverse Translation / Review Mode (回译)**
  - Quiet TopBar `回译` toggle appears once an article has at least one Chinese translation. Review Mode hides English originals, shows Chinese prompts, and lets the user type English back-translations into the same Paper Lift zero-chrome slot.
  - Untranslated sentences stay dimmed and are skipped in `Tab` / `Enter` navigation. `对照原文` / `Alt/Option+R` reveals the original English for comparison; dictionary lookup still works on revealed English.
  - Back-translations persist atomically via `PATCH /api/articles/:id/back-translations` without touching `translations`. Merge/split remaps `backTranslations` alongside sentence IDs.

---

## Explicitly Deferred (Not in MVP)
- Pure-Chinese reading view and Markdown/TXT export
- Cloud sync / multi-user accounts

---

## Candidate Future Milestones (Backlog)
Pick any item below in a new conversation when ready to iterate:
- [x] **Lightweight In-Page Word Lookup**: Double-click or highlight an English word for a whisper-quiet dictionary popover without breaking translation flow.
- [ ] **Optional AI Translation Coach (Zero-Spoiler)**: Hidden by default; click after translating a sentence or paragraph to get error checks (omissions, idioms, nuance) and a reference rendering using user's own API key.
- [x] **Sentence Merge / Split Micro-Control**: Quiet keyboard/menu option to merge two adjacent short sentences or split an edge-case sentence.
- [x] **Reverse Translation / Review Mode (回译)**: Hide English originals for completed articles and practice translating back from your Chinese notes into English.
- [ ] **Desktop Packaging (Tauri)**: Wrap the existing web app + local file storage into a native lightweight Windows `.exe`.
