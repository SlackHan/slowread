# Slow Reading — Design System & Interaction Spec

This document captures the finalized **Warm Paper × Paper Lift** aesthetic agreed upon during prototyping. Read this before modifying `src/styles/tokens.css`, `src/styles/global.css`, or reader components.

## 0. Core Design Language: Strict Less is More (M3 × Apple)

Every future UI decision must pass this filter before a single pixel is added:
- **Prose is the protagonist; chrome must disappear**: Combine **Material Design 3**'s soft roundness and low-saturation tonal restraint with **Apple**'s typographic calm, generous whitespace, and tactile physics.
- **Self-evident over explained**: Never add instructional micro-copy, placeholders, badges, dividers, or action buttons where direct interaction already speaks for itself (e.g., inside the active translation card, keep only the blinking caret and fading ink rule—zero text, zero buttons).
- **Subtract before adding**: Prefer progressive disclosure (native `<dialog>`, hover-revealed secondary actions, auto-dimmed chrome during focus) over permanent toolbars. Never stack nested boxes ("box-in-box") or decorative cards.
- **Calm, quiet feedback**: Communicate state through subtle surface lift, depth-of-field opacity, and hairline cues—never flashing toasts, bright borders, or loud status banners unless an actual error needs attention.

## 1. Color Tokens (Warm Paper, Light & Dark)

Colors use `light-dark()` paired with `@media (prefers-color-scheme: dark)` fallbacks and `<meta name="color-scheme">` reflection on `:root`. Never transition `body` background-color across theme switches (prevents mismatched dark-text-on-dark-bg flashes).

| Role | Light | Dark | Notes |
| --- | --- | --- | --- |
| Page Canvas (`--bg`) | `#F7F5F0` | `#141311` | Warm rag paper / deep charcoal |
| Lifted Paper (`--card-lift`) | `#FFFEFB` | `#211F1C` | Sunlit ivory (warm-matched, never cold `#FFF`) |
| Hover Pre-Lift (`--card-hover`) | `rgba(255,254,251,0.58)` | `rgba(255,252,245,0.035)` | Whisper-soft sheen before click |
| Segmented Trough (`--pill-trough`) | `#ECE9E1` | `#1F1E1B` | Recessed pill track (darker than active pill in dark mode) |
| Active Pill (`--pill-active`) | `#FFFEFB` | `#302E29` | Tactile elevated pill |
| Primary Ink (`--ink`) | `#1D1B18` | `#ECE8E0` | Warm espresso charcoal / soft parchment |
| Muted Ink (`--ink-muted`) | `#646057` | `#9D978C` | Resting Chinese translations & secondary labels |
| Subtle Ink (`--ink-subtle`) | `#908A7F` | `#726D64` | Footer hints & quiet metadata |
| Accent (`--accent`) | `#3D5C4B` | `#95BDA6` | Quiet sage (caret, progress hairline, primary CTA) |
| Inline Select (`--inline-select`) | `rgba(61,92,75,0.105)` | `rgba(149,189,166,0.15)` | Continuous-paragraph active sentence wash |
| Translated Cue (`--translated-line`) | `rgba(61,92,75,0.28)` | `rgba(149,189,166,0.34)` | Subtle underline when translations are hidden |

## 2. Typography Scale

At most 2 font families (`Newsreader` + `Inter` with system CJK fallbacks) and 3 body size steps:
- **Article Title (`<h1>`)**: `Newsreader`, `clamp(1.9rem, 3.2vw, 2.25rem)`, weight `500`, line-height `1.18`, tracking `-0.025em`.
- **English Prose (`--text-en`)**: `Newsreader`, `1.25rem` (`20px`), line-height `1.72` (Editorial) / `1.84` (Magazine).
- **Chinese Translation (`--text-zh`)**: `Inter` + PingFang / YaHei, `1.0625rem` (`17px`), line-height `1.62`, letter-spacing `0.01em`, `min-block-size: 1lh` (strictly `1lh`, never `>1lh`, to guarantee symmetric 15px top/bottom card padding).
- **UI Controls (`--text-ui`)**: `0.8125rem` (`13px`), `font-variant-numeric: tabular-nums` for progress counters.
- **Reading Measure**: Centered single sheet, `max-width: 736px` (`padding-inline: 32px`).

## 3. Paper Lift Elevation & Micro-Motion

- **3-Layer Elevation (`--elevation-lift`)**:
  - Top specular rim (`inset 0 1px 0 rgba(255,255,255,0.94)` light / `0.065` dark)
  - Delicate contact ring (`0 0 0 1px rgba(...)` + `0 2px 6px -2px`)
  - Suspended ambient diffusion (`0 10px 28px -12px rgba(29,27,23,0.085)` light / `0 14px 32px -12px rgba(0,0,0,0.52)` dark) — kept light and close so the bottom never looks heavy.
- **Asymmetric Apple Easing**:
  - Open / Lift: `300ms cubic-bezier(0.22, 1, 0.36, 1)` (`translateY(-2px)`).
  - Close / Settle: `220ms cubic-bezier(0.32, 0.04, 0.24, 1)`.
  - Micro press detent on click: `scale(0.996)` for `90ms`.
- **Zero Horizontal Shift**: `.sentence-block` locks `padding-inline: 22px; margin-inline: -22px;` across rest, hover, and active states so English line breaks never jitter.
- **Fading Ink Hairline (`.writing-rule`)**: `1px` left-to-right fading gradient (`9px` symmetric vertical margins) that appears only while a sentence is lifted, subtly separating English from the writing zone without visual weight.
- **Global Depth-of-Field Dimming**: When any sentence is active (`body.is-focusing`), surrounding sentences dim to `0.34` (lifting to `0.78` on hover), title dims to `0.42`, topbar dims to `0.72` (`1` on hover), and footer dims to `0.34`.

## 4. Layout Modes & State Rules

| Mode Combination | Rendering Behavior |
| --- | --- |
| `分句流` + `常驻` | Stacked sentence blocks with unified single-slot `<textarea>`. Translated sentences stay visible in muted ink; clicking lifts card in-place with `0px` jump. |
| `分句流` + `自动隐藏` | Inactive slots collapse smoothly (`grid-template-rows: 0fr`); translated sentences show subtle `--translated-line` underline. |
| `自然段` + `自动隐藏` | Authentic continuous `<p>` flow with `box-decoration-break: clone` rounded sentence spotlight and a smooth lifted paper-slip drawer below the paragraph. |
| `自然段` + `常驻` | Automatically expands to bilingual sentence-by-sentence view so Chinese translations never tear mid-line English flow; switching back to `自然段` from `常驻` auto-selects `自动隐藏`. |

## 5. Keyboard & Pointer Interactions

- **Click sentence**: Lift & focus; clicking the already-active English sentence collapses it cleanly.
- **Click visible Chinese text (inactive)**: Lifts that sentence and places cursor without forcing jump to end.
- **Click outside / `Esc`**: Collapses active sentence and restores full page brightness.
- **`Enter`** (IME-safe, without `Shift`): Advances to next sentence. `Shift+Enter` inserts newline.
- **`Tab` / `Shift+Tab`**: Advances / retreats one sentence (global `Tab`/`Enter` when idle jumps to first untranslated sentence).
- **Library Sheet (`<dialog>`)**: Native `showModal()` with `closedby="any"` + coordinate fallback, frosted backdrop, `overscroll-behavior: contain`, and smooth top-layer entry/exit.
