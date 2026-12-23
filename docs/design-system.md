# Slow Reading — Design System & Interaction Spec

This document captures the finalized **Warm Paper × Paper Lift** aesthetic agreed upon during prototyping. Read this before modifying `src/styles/*.css` or reader components.

## 0. Core Design Language: Strict Less is More (M3 × Apple)

Every future UI decision must pass this filter before a single pixel is added:
- **Prose is the protagonist; chrome must disappear**: Combine **Material Design 3**'s soft roundness and low-saturation tonal restraint with **Apple**'s typographic calm, generous whitespace, and tactile physics.
- **Self-evident over explained**: Never add instructional micro-copy, placeholders, badges, dividers, or action buttons where direct interaction already speaks for itself (e.g., inside the active translation card, keep only the blinking caret and fading ink rule—zero text, zero buttons).
- **Subtract before adding**: Prefer progressive disclosure (native `<dialog>`, hover-revealed secondary actions, auto-dimmed chrome during focus) over permanent toolbars. Never stack nested boxes ("box-in-box") or decorative cards.
- **Calm, quiet feedback**: Communicate state through subtle surface lift, depth-of-field opacity, and hairline cues—never flashing toasts, bright borders, or loud status banners unless an actual error needs attention.

## 1. Color Tokens (Warm Paper Light & Warm Twilight Dark)

Colors use `light-dark()` paired with `@media (prefers-color-scheme: dark)` fallbacks and `<meta name="color-scheme">` reflection on `:root`. Non-color theme tokens (`--canvas-glow`, `--grain-opacity`, `--pill-shadow`, `--input-inset-shadow`, `--elevation-hover`, `--elevation-lift`, `--elevation-dialog`) switch via `@media (prefers-color-scheme: dark)` and `:root:has(> head > meta[name="color-scheme"])`. Never transition `body` background-color across theme switches (prevents mismatched dark-text-on-dark-bg flashes).

Dark Mode uses a glare-free **Warm Twilight** charcoal & stone-parchment palette (primary contrast reduced from `15.20:1` to `9.71:1` on canvas and `8.75:1` on lifted cards to eliminate halation while maintaining AAA readability).

| Role | Light | Dark | Contrast (Light / Dark) |
| --- | --- | --- | --- |
| Page Canvas (`--bg`) | `#F7F5F0` | `#1D1B18` | Warm rag paper / calm warm charcoal |
| Lifted Paper (`--card-lift`) | `#FFFEFB` | `#262420` | Sunlit ivory / gentle warm lift (never cold `#FFF`) |
| Hover Pre-Lift (`--card-hover`) | `rgba(255,254,251,0.58)` | `rgba(255,250,240,0.032)` | Whisper-soft sheen before click |
| Segmented Trough (`--pill-trough`) | `#ECE9E1` | `#171613` | Recessed pill track (darker than canvas in dark mode) |
| Active Pill (`--pill-active`) | `#FFFEFB` | `#302D28` | Tactile sliding thumb surface |
| Translucent Dock (`--dock`) | `rgba(247,245,240,0.82)` | `rgba(29,27,24,0.78)` | Frosted topbar canvas |
| Primary Ink (`--ink`) | `#1D1B18` | `#C9C2B5` | bg `15.77 / 9.71:1`, card `17.04 / 8.75:1` |
| Muted Ink (`--ink-muted`) | `#646057` | `#9A9387` | bg `5.75 / 5.64:1`, card `6.21 / 5.09:1` |
| Subtle Ink (`--ink-subtle`) | `#736E64` | `#8C857A` | bg `4.65 / 4.71:1`, card `5.03 / 4.24:1` |
| Accent (`--accent`) | `#3D5C4B` | `#84A994` | bg `6.81 / 6.61:1`, card `7.36 / 5.96:1` |
| Accent Ink (`--accent-ink`) | `#FFFEFB` | `#1A1916` | on accent `7.36 / 6.77:1` |
| Danger (`--danger`) | `#9E3A2F` | `#D7867B` | bg `6.22 / 6.21:1`, card `6.72 / 5.60:1` |
| Danger Soft (`--danger-soft`) | `rgba(158,58,47,0.10)` | `rgba(215,134,123,0.12)` | `--danger` on soft over card `5.76 / 4.62:1` |
| Inline Select (`--inline-select`) | `rgba(61,92,75,0.105)` | `rgba(132,169,148,0.135)` | Continuous-paragraph active sentence wash |
| Translated Cue (`--translated-line`) | `rgba(61,92,75,0.28)` | `rgba(132,169,148,0.30)` | Subtle underline when translations are hidden |
| Rule Accent (`--rule-accent`) | `rgba(61,92,75,0.26)` | `rgba(132,169,148,0.26)` | Soft sage origin for the fading `.writing-rule` |
| Backdrop (`--backdrop`) | `rgba(29,27,23,0.22)` | `rgba(14,13,11,0.56)` | Warm deep umber sheet scrim (never stark `#000`) |
| Focus Ring (`--focus-ring`) | `rgba(61,92,75,0.28)` | `rgba(132,169,148,0.32)` | Soft translucent accent halo for `:focus-visible` |
| Paper Grain (`--grain-opacity`) | `0.022` | `0.028` | Subtle fixed rag-paper grain (suppressed in forced-colors/print) |
| Scrollbar Thumb (`--scrollbar-thumb`) | `rgba(29,27,23,0.16)` | `rgba(201,194,181,0.16)` | Thin warm scrollbars (`0.28` alpha on hover) |

Additional surface & elevation tokens: `--canvas-glow` (soft sunlit top-center radial wash in light; faint warm desk-lamp glow in dark), `--surface-recessed` (debossed paper surface for import inputs and `.kbd-key` keycaps), `--rail-track` (ultra-faint hairline track behind `.progress-rail`), `--pill-shadow` (tactile soft shadow for the sliding segmented thumb), `--input-inset-shadow` (inner top contact shadow for debossed inputs and troughs), `--elevation-hover` (whisper-soft pre-lift shadow on hovered inactive blocks), `--elevation-dialog` (deeper framed elevation for `<dialog>` and `[popover]`), `--ring-track` (`rgba(29,27,23,0.16)` / `rgba(201,194,181,0.22)` for `ProgressRing` tracks), `--dashed-rule` (`rgba(29,27,23,0.15)` / `rgba(232,224,210,0.17)` for `.file-dropzone` borders), and `--drop-veil` (frosted drag-and-drop overlay). `@media (forced-colors: active)` overrides `:root` and `:root:has(> head > meta[name="color-scheme"][content="dark"|"light"])` to reset `--canvas-glow`, `--grain-opacity`, `--pill-shadow`, `--input-inset-shadow`, `--elevation-hover`, `--elevation-lift`, and `--elevation-dialog` cleanly. `public/favicon.svg` mirrors the Light & Dark palette via `@media (prefers-color-scheme: dark)` with subtle rim and card contact shadow.

### Paired Reading Themes (`data-theme` on `:root`)

In addition to the default **Warm Paper / Warm Twilight** pair (`paper`), `src/styles/tokens.css` defines 4 Apple-inspired paired Light/Dark reading palettes selected via a native `[popover="auto"]` swatch tray in `TopBar` (`localStorage` key `ep-theme`, restored in `index.html` before first paint to prevent FOUC):

| Theme ID | Label | Light Pair (`--bg` / `--card-lift` / `--accent`) | Dark Pair (`--bg` / `--card-lift` / `--accent`) |
| --- | --- | --- | --- |
| `paper` (default) | 暖纸 | Warm Paper (`#F7F5F0` / `#FFFEFB` / `#3D5C4B`) | Warm Twilight (`#1D1B18` / `#262420` / `#84A994`) |
| `quiet` | 静谧 | Apple Quiet Light (`#EBEBEF` / `#F7F7FA` / `#3D6286`) | Apple Books Quiet (`#2B2B2D` / `#363639` / `#88AED0`) |
| `graphite` | 石墨 | Apple Books Original (`#FBFBFD` / `#FFFFFF` / `#0066CC`) | macOS Dark Graphite (`#1C1C1E` / `#28282B` / `#64A2F0`) |
| `notes` | 备忘录 | Apple Notes Ivory (`#F7F6F2` / `#FFFFFF` / `#9A670A`) | Apple Notes Dark (`#1E1E1E` / `#2A2A2C` / `#DFAD3C`) |
| `starlight` | 星夜 | Apple Starlight (`#EFECE6` / `#FAF8F4` / `#4A5D6F`) | Apple Midnight (`#1B1F27` / `#252A35` / `#7FA7D6`) |

Each `:root[data-theme="..."]` block overrides only `--*-light` and `--*-dark` base tokens so `light-dark()`, `@media (prefers-color-scheme: dark)`, `<meta name="color-scheme">`, and `@media (forced-colors: active)` remain unified with zero duplication. Switching themes or toggling Light/Dark shares the same circular View Transition radial wipe (`data-vt="theme"`). The swatch popover displays a miniature Paper Lift preview card (`--sw-bg` canvas, lifted `--sw-card` sheet, `Newsreader` `Aa`, and `--sw-accent` rule) paired with the active or hovered theme name.

## 2. Typography Scale

At most 2 font families (`Newsreader` + `Inter` with system CJK fallbacks) and 3 body size steps:
- **Article Title (`<h1>`)**: `Newsreader`, `clamp(1.9rem, 3.2vw, 2.25rem)`, weight `500`, line-height `1.18`, tracking `-0.025em`.
- **English Prose (`--text-en`)**: `Newsreader`, `1.25rem` (`20px`), line-height `1.72` (Editorial) / `1.84` (Magazine).
- **Chinese Translation (`--text-zh`)**: `Inter` + PingFang / YaHei, `1.0625rem` (`17px`), line-height `1.62`, letter-spacing `0.01em`, `min-block-size: 1lh` (strictly `1lh`, never `>1lh`, to guarantee symmetric 15px top/bottom card padding).
- **UI Controls (`--text-ui`)**: `0.8125rem` (`13px`), `font-variant-numeric: tabular-nums` for progress counters.
- **Reading Measure**: Centered single sheet, `max-width: 736px` (`padding-inline: 32px`).

## 3. Paper Lift Elevation & Micro-Motion

- **3-Layer Elevation (`--elevation-lift`)**:
  - Top specular rim (`inset 0 1px 0 rgba(255,254,250,0.94)` light / `rgba(255,250,240,0.05)` dark)
  - Delicate contact ring (`0 0 0 1px rgba(...)` + `0 2px 6px -2px` light / `0 2px 8px -2px` dark)
  - Suspended ambient diffusion (`0 12px 30px -14px rgba(29,27,23,0.08)` light / `0 14px 32px -12px rgba(10,9,7,0.46)` dark — warm umber shadows, never stark `#000`).
- **Physics Springs & Asymmetric Apple Curves**:
  - `--ease-open: cubic-bezier(0.22, 1, 0.36, 1)` (`--dur-open: 300ms`) — lifting / opening.
  - `--ease-close: cubic-bezier(0.32, 0.04, 0.24, 1)` (`--dur-close: 220ms`) — settling / collapsing.
  - `--ease-spring`: damped harmonic oscillator via CSS `linear()` (stiffness `340`, damping `28`, mass `1`, ~`2.5%` overshoot; `cubic-bezier(0.22, 1.08, 0.36, 1)` fallback inside `@supports`) paired with `--dur-thumb: 360ms` for the sliding segmented thumb.
  - `--ease-spring-soft`: critically damped `linear()` (`0%` overshoot; `cubic-bezier(0.22, 1, 0.36, 1)` fallback) for cards and dialogs.
  - `--ease-snap: cubic-bezier(0.2, 0.8, 0.2, 1)` (`--dur-detent: 90ms`) — crisp press detent (`scale(0.996)` on sentence blocks, `scale(0.97)` / `0.93` on controls).
  - `--dur-micro: 160ms` for micro-interactions.
- **Zero Horizontal Shift & Vertical Jump**: `.sentence-block` locks `padding-inline: 22px; margin-inline: -22px;` across rest, hover, and active states so English line breaks never jitter.
- **Fading Ink Hairline (`.writing-rule` & `.article-header::after`)**: `1px` left-to-right fading gradient starting from `--rule-accent` (left-aligned `56px` motif under the article title, full width with constant `margin: 7px 0` inside lifted sentence cards) animating solely via `transform: scaleX(...)` and `opacity` for a true `0px` vertical jump.
- **Scroll-Reactive Dock & Micro ProgressRing (`TopBar`)**: At scroll top the header melts seamlessly into the canvas; once scrolled (`> 12px`, `.topbar.is-scrolled`) a live translucent frosted dock and hairline emerge without relying on cached scroll-timeline keyframes. Beside the brand title, a `14px` SVG micro `ProgressRing` tracks article progress and switches to a quiet sage checkmark at 100%. To preserve a serene single-line header across desktop and mobile, the lower-frequency `自然段 | 分句流` and `常驻 | 自动隐藏` switches live inside a native `[popover="auto"]` view-preferences menu (sliders icon) alongside the theme swatch popover and Light/Dark toggle, leaving only the high-frequency `回译` toggle directly on the bar when reviewable.
- **Sliding Pill (`SegmentedControl`)**: Native radio group with a shared `.segmented-thumb` measured via `getBoundingClientRect()` (`ResizeObserver` + `document.fonts.ready`) that glides with `--ease-spring` after first paint without sliding in on load or dialog open.
- **View Transitions & Reduced Motion**: Theme toggles run a circular clip-path wipe (`data-vt="theme"`); layout/visibility switches run a quick prose cross-fade (`data-vt="mode"`) separating `.topbar` / `.progress-rail`. All spatial springs, wipes, loading pulse, `ProgressRing` arc transitions, and smooth scrolling respect `prefers-reduced-motion: reduce` without blanket `transition: none !important`.
- **Global Depth-of-Field Dimming**: When any sentence is active (`body.is-focusing`), surrounding sentences dim to `0.34` (lifting to `0.78` on hover), title dims to `0.42`, topbar dims to `0.72` (`1` on hover), and footer dims to `0.34`.

## 4. Layout Modes & State Rules

| Mode Combination | Rendering Behavior |
| --- | --- |
| `分句流` + `常驻` | Stacked sentence blocks with unified single-slot `<textarea>`. Translated sentences stay visible in muted ink; clicking lifts card in-place with `0px` jump. |
| `分句流` + `自动隐藏` | Inactive slots collapse smoothly (`grid-template-rows: 0fr`); translated sentences show subtle `--translated-line` underline. |
| `自然段` + `自动隐藏` | Authentic continuous `<p>` flow with `box-decoration-break: clone` rounded sentence spotlight and a smooth lifted paper-slip drawer below the paragraph. |
| `自然段` + `常驻` | Switching to `常驻` from `自然段` auto-selects `分句流`, and switching back to `自然段` from `常驻` auto-selects `自动隐藏`, so Chinese translations never tear mid-line English flow. |
| `回译` Review Mode | Entered from the quiet TopBar `回译` toggle after at least one sentence is translated. English originals stay hidden; each reviewable sentence shows the Chinese translation as the prompt (`17px` sans). The lifted Paper Lift card keeps the same single-layer sheet, fading `.writing-rule`, and zero-chrome English `<textarea>` (`Newsreader` `20px`). Untranslated sentences stay dimmed and are skipped in keyboard navigation. Exiting Review Mode restores the previous `layoutMode` / `visibilityMode`. |

## 5. Keyboard & Pointer Interactions

- **Click sentence**: Lift & focus; clicking the already-active English sentence collapses it cleanly.
- **Click visible Chinese text (inactive)**: Lifts that sentence and places cursor without forcing jump to end.
- **Click outside / `Esc`**: Closes an open word lookup popover first; if sentence-split mode is armed, the next `Esc` cancels split mode; pressing `Esc` again (or clicking outside when no popover is open) collapses the active sentence and restores full page brightness.
- **Merge / split micro-control**: Only the active sentence reveals quiet `参考` (when a read-only reference translation exists), `合并`, and `拆分` actions (floating outside the lifted card's bottom-right edge with a `padding-top: 6px` hover bridge so the active Paper Lift sheet preserves exact `15px` / `15px` vertical symmetry; hover/focus on desktop, always visible on coarse pointers). `Alt/Option+T` toggles a recessed reference slip (`.reference-slip`, `--surface-recessed`, inset `14px` left/right with bottom-only `16px` radius, no double hairline) that slides smoothly out from underneath the main lifted card so the primary Paper Lift sheet always keeps a single hairline and `15px` / `15px` symmetry; floating actions track the bottom edge of the visible stack (card or slip). in `常驻` + `分句流`, untranslated sentences with references display the muted reference copy directly beneath the prose without polluting editable `translations`. Merge joins the current sentence with its next same-paragraph neighbor, or with the previous neighbor when the current sentence is last. `Alt/Option+M` merges; `Alt/Option+S` (or clicking `拆分`, which toggles to `取消`) arms split mode, hovering over the active English sentence displays a snapped `1.5px` dashed `--accent` vertical cut guide with a minimal `12px` monochrome scissors glyph anchored at its top, snapped strictly to valid word or punctuation boundaries (never cutting inside a word). Clicking cuts at the previewed boundary with a brief snip pulse and disarms split mode; invalid cuts are rejected. After a merge or split, a quiet `撤销` control (and `Alt/Option+Z`, leaving native `Ctrl/Cmd+Z` intact inside `<textarea>`) restores the exact pre-edit snapshot—including separate Chinese translations, reference translations, and back-translations—via atomic `POST /api/articles/:id/sentences` (`action: 'restore'`). These actions stay outside the zero-chrome translation slot and are disabled while Review Mode is active. Once an article reaches 100% completion, full-page green underline cues retire automatically (re-appearing only on hover) to preserve calm book typography.
- **Review Mode (`回译`)**: The TopBar `回译` toggle is hidden until the current article has at least one Chinese translation. Switching in or out flushes pending saves first and uses the existing `data-vt="mode"` prose cross-fade. In Review Mode, TopBar progress and the footer report `reviewed / reviewable` counts. Clicking a reviewable sentence lifts the same Paper Lift card; the user types an English back-translation with zero placeholder, hint, button, or toolbar inside the slot. A quiet `对照原文` / `收起原文` control sits outside that slot (hover/focus reveal on desktop, always visible on coarse pointers). `Alt/Option+R` toggles the original (`e.code === 'KeyR'` or `e.key.toLowerCase() === 'r'`). Revealed English slides out in the same recessed `.reference-slip` beneath the active Paper Lift sheet—never a double-hairline split or nested card. `Alt/Option+Click` and 1–3 word selection lookup still work on revealed English. `Enter` / `Tab` move among reviewable sentences only. Layered `Esc` closes `WordPopover` first, then hides a revealed original, then collapses the active sentence.
- **`Alt/Option + Click` / short selection (1-3 words)**: Opens a whisper-quiet floating paper slip (`WordPopover`, `--card-lift` + `--elevation-dialog`) above or below the clicked/selected word with headword (`Newsreader`), phonetic, optional `→ lemma` cue for inflected forms, fading hairline rule, and up to 4 concise Chinese gloss lines—zero buttons or extra chrome. Dismisses automatically on typing, scroll (`> 24px`), resize, sentence/mode/article change, clicking any sentence or blank area, or `Esc`—always closing the popover first without expanding or collapsing any sentence. Because lookup uses orthogonal `Alt/Option + Click` (`caretPositionFromPoint` / `caretRangeFromPoint`, preserving `<textarea>` focus via `mousedown` `preventDefault()`) or drag selection, single-clicking any sentence when no popover is open lifts and collapses symmetrically at `0ms` with zero timers.
- **`Enter`** (IME-safe, without `Shift`): Advances to next sentence. `Shift+Enter` inserts newline.
- **`Tab` / `Shift+Tab`**: Advances / retreats one sentence (global `Tab`/`Enter` when idle jumps to first untranslated sentence).
- **`Ctrl/Cmd + K`**: Toggles the Library `<dialog>` (IME-safe and `e.repeat`-guarded; flushes pending saves before opening).
- **Library Sheet (`<dialog>`)**: Native `showModal()` with `closedby="any"` + pointer-origin backdrop fallback, frosted backdrop, `overscroll-behavior: contain`, per-article `ProgressRing` (0% / partial / completed checkmark), smooth top-layer entry/exit, and quiet delete confirmation with keyboard focus handoff. The `文库` tab keeps the same recessed inputs, muted helper copy, hairline article rows, and inline `确认更新` confirmation used by delete—no nested cards or loud status banners.
- **Quiet State Feedback**: Loading renders a serene editorial paper skeleton (`.sheet-skeleton`) with reduced-motion-safe shimmer; empty/error colophons share a muted folio line-art emblem (`.sheet-state-emblem`). Footer uses recessed `<kbd class="kbd-key">` keycaps and a subtle `5px` status dot (`.sync-status::before`: breathing on `.is-saving`, steady sage on `.is-saved`, terracotta on `.is-error`) beside `本地自动保存` / `正在保存…` / `已保存 HH:MM`, switching to a checkmark + `全文已译完 · N 句` at 100% completion. Top-level `ErrorBoundary` renders a calm `纸面暂歇` recovery screen without touching local archives.
