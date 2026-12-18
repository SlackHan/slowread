# Slow Reading — Roadmap & Changelog

## Current Status: MVP Complete (v0.1.0)

### Completed in MVP
- **Core English-to-Chinese Translation Experience**
  - Warm Paper light & dark visual system with `Newsreader` 20px English and 17px Chinese typography.
  - Refined **Paper Lift** interaction: single-layer sunlit ivory elevation, unified single-slot zero-jump editing, fading ink hairline, zero-chrome input box, global depth-of-field spotlight dimming, and re-click collapse.
  - Dual layout (`自然段` / `分句流`) and visibility (`常驻` / `自动隐藏`) switches.
  - Full IME-safe keyboard flow (`Enter`, `Shift+Enter`, `Tab`, `Shift+Tab`, `Esc`).
- **Sentence Segmentation Engine**
  - `Intl.Segmenter('en', { granularity: 'sentence' })` + fallback regex splitter with protection for titles, abbreviations, multi-period acronyms, decimals, versions, and quoted speech.
  - Verified by 20 unit tests including the full 5-paragraph, 20-sentence built-in starter article.
- **Local File Persistence & Article Library**
  - Lightweight single-port Node REST API (`/api/articles`) integrated into Vite dev & standalone production server.
  - Atomic JSON writes under `data/articles/<id>.json` (gitignored, strictly local) with per-article write serialization, debounced auto-save, and `keepalive` unload flush.
  - Built-in starter document (`server/seed/sample.txt`) auto-seeded when local library is empty.
  - Native `<dialog>` library & import sheet supporting `.txt` / `.md` upload, window-wide drag-and-drop, and direct text paste.

---

## Explicitly Deferred (Not in MVP)
- Pure-Chinese reading view and Markdown/TXT export
- Manual sentence merge / split editing
- Cloud sync / multi-user accounts

---

## Candidate Future Milestones (Backlog)
Pick any item below in a new conversation when ready to iterate:
- [ ] **Lightweight In-Page Word Lookup**: Double-click or highlight an English word for a whisper-quiet dictionary popover without breaking translation flow.
- [ ] **Optional AI Translation Coach (Zero-Spoiler)**: Hidden by default; click after translating a sentence or paragraph to get error checks (omissions, idioms, nuance) and a reference rendering using user's own API key.
- [ ] **Sentence Merge / Split Micro-Control**: Quiet keyboard/menu option to merge two adjacent short sentences or split an edge-case sentence.
- [ ] **Reverse Translation / Review Mode (回译)**: Hide English originals for completed articles and practice translating back from your Chinese notes into English.
- [ ] **Desktop Packaging (Tauri)**: Wrap the existing web app + local file storage into a native lightweight Windows `.exe`.
