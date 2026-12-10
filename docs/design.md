# Design spec — the Hilbert portfolio

Status: **ready to implement**. Source of truth for requirements: [issue #1](https://github.com/gavmor/portfolio-hilbert/issues/1).
Companion files: [`design-tokens.css`](./design-tokens.css) (drop-in variables), [`design-mock.html`](./design-mock.html)
(working static mock of the grid, tooltip, drawer, mobile sheet and legend — open it in a browser; append
`?hover=1` to force the hover tooltip, which screenshot tools and touch devices otherwise suppress).

This document answers every question a developer would otherwise have to ask. Where the issue is silent the
choice is made here and listed under [Assumptions](#17-assumptions-where-the-issue-is-silent).

---

## 1. What the page is

A single page. One tile per project, laid along a Hilbert curve whose order **is** the sort order: index 0 is the
most recently pushed project, index N−1 the oldest. Colour is a second, redundant encoding of the same fact
(how long since the last push). Nothing else on the page claims attention.

Three rules that resolve most design arguments:

1. **The curve is structure, not decoration.** Tiles sit on a space-filling curve, so the page never draws a
   row/column grid — no headers, no sorting controls, no axes. Position *is* the sort.
2. **Recency is the only colour channel.** Language, stars, forks and visibility are text, never hue. Two colour
   legends on one page is one too many.
3. **Quiet chrome, loud data.** Paper, ink and one green. No cards, shadows or gradients behind the data; the
   only elevated surfaces are the tooltip and the detail panel.

House style is inherited from gavmor.com: warm off-white paper, near-black green-grey ink, one forest-green
accent, serif prose, system sans for chrome. The portfolio should read as the same site as the blog.

---

## 2. Page anatomy

```
header   : wordmark · nav · [Tiles / List]          height 56px, 1px --rule bottom
intro    : h1 (serif) + one-line dek                max-width 44rem
data     : the curve canvas (square)                max-width 60rem, centred, left-aligned in its column
caption  : legend + "as of" build date              under the canvas, 1rem gap
footer   : gavmor.com · source · issue              muted, 0.8125rem
```

Vertical rhythm: `--sp-7` (48px) above the intro, `--sp-6` (32px) between dek and canvas, `--sp-5` (24px)
between canvas and legend, `--sp-7` (48px) before the footer. Page gutter: `--sp-5` (24px) desktop, `--sp-4`
(16px) below 640px.

Copy (final, use verbatim):

| Slot | Text |
| --- | --- |
| h1 | `Projects` |
| dek | `Every public repo I own, newest first, on one Hilbert curve. Colour is how long since I last pushed.` |
| legend heading | `Last push` |
| legend ticks | `≤ 2 weeks` · `≤ 3 months` · `≤ 1 year` · `≤ 3 years` · `older` |
| caption tail | `125 projects · data as of 10 Dec 2026` (counts and date come from the data; see §3) |

---

## 3. Data contract

The renderer consumes `data/repos.json` **exactly as committed** (documented in [`docs/data.md`](./data.md)):
an array already sorted by `pushed_at` descending — *do not re-sort*. Fields used by the UI:

| Field | Use |
| --- | --- |
| `name` | tile monogram, tooltip, panel title, list row |
| `description` | tooltip and panel body; `null` → fallback copy |
| `language` | meta chip; `null` → `Unknown` |
| `pushed_at` | order (given) + recency band + all dates |
| `created_at`, `size`, `topics`, `stars` | panel meta only |
| `html_url`, `homepage`, `live_url` | panel links |
| `screenshots[]` (`{src, alt}`) | panel gallery; section absent when empty |
| `visibility`, `archived`, `fork` | badges |
| `featured` | tile marker + list badge |
| `hidden` | **renderer drops these records before layout** (see assumptions) |

Derived at render time (never stored): `ageDays = max(0, floor((now − pushed_at) / 86400000))`, `band`
(1–5, §5), and the relative date string. The count in the dek is `records.length` after `hidden` is dropped.

Authoring shape for the renderer's view model (same keys, so no mapping is needed; keep the names):

```ts
type Project = {
  name: string; description: string | null; language: string | null;
  pushed_at: string; created_at: string; size: number; stars: number;
  topics: string[]; html_url: string; homepage: string | null; live_url: string | null;
  screenshots: { src: string; alt: string }[];
  visibility: 'public' | 'private'; archived: boolean; fork: boolean;
  featured: boolean; hidden: boolean;
  // derived
  ageDays: number; band: 1 | 2 | 3 | 4 | 5;
};
```

---

## 4. Geometry — how the curve and cells are drawn

**Order.** `orderForCount(N)` from [`lib/hilbert-layout.mjs`](../lib/hilbert-layout.mjs) — the smallest order
whose `4^n` cells hold N records (`0` and `1` records both give order 0). For today's 125 records `n = 4`: a
16 × 16 lattice of **256 cells, 131 of them empty**. That ratio is a design decision, not a bug: the empty tail
is drawn, faintly, so the lattice and the curve's unused end are legible (§4.2).

**Canvas.** Square, `side = min(column width, 960px)`, `aspect-ratio: 1 / 1`. Square cells only; never letterbox.
The canvas is centred in the content column on ≥1024px, full-bleed-minus-gutter below that.

**Geometry comes from the layout module, not from this document.** Call it once per render:

```js
import { layoutItems, curveCells } from '../lib/hilbert-layout.mjs';

const layout = layoutItems(projects, { width: canvasSide, gap: 4 }); // 4px gutter
// layout.cells[i] -> { item, index, distance, col, row, x, y, size }
// x, y = top-left corner of the tile; size = tile side (960 / 16 with gap 4 -> 56.25)
```

`cell.x`, `cell.y`, `cell.size` are the tile's rect — apply them directly as `left` / `top` / `width` /
`height`. Do not re-derive pitch in CSS. The gutter is the module's `gap` (4px), which is what keeps a dense
grid from turning into a blob and what the focus ring lives in. Cell centres, for the curve path, are
`col * (size + gap) + size / 2` and `row * (size + gap) + size / 2`.

**Positioning.** Absolutely positioned tiles inside a `position: relative` canvas. Do **not** use CSS grid or
flex — Hilbert order is not row-major. Coordinate sense: `col` grows left→right, `row` grows top→bottom, and
index 0 is the curve's first cell at the top-left, so "newest first" reads from the top-left corner outward.

| Viewport | canvas side | tile side (order 4) | monogram |
| --- | --- | --- | --- |
| ≥1200px | 960 | 56.25 | yes (13px) |
| 900–1199px | 640–880 | 36–51 | ≥44px tile only |
| 640–899px | 600–899 | 33–52 | ≥44px tile only |
| <640px | 100% − 32px (328–607) | 16–34 | no |


Monogram = first character of `name`, uppercased, `--font-mono`, `font-size: clamp(10px, tile·0.23, 13px)`,
centred, colour `--cell-ink-{band}`. It is decorative echo, not information — the accessible name is the full
repo name, so hide it from AT (`aria-hidden="true"`).

Tile radius: `3px`; `2px` when the tile is under 26px wide. Empty cells: radius `2px`, no monogram, not focusable.

### 4.1 The curve line

One `<svg viewBox="0 0 side side">` under the tiles (`z-index: 0`; tiles `1`), a single `<path>` whose `d` walks
**every** cell centre in curve order, `M cx cy L cx cy …`. The cells come from `curveCells(layout.order)` (all
`4^order`, not just the ones with a project); centre = `col * (size + gap) + size / 2`,
`row * (size + gap) + size / 2`:

- `stroke: var(--curve)`, `stroke-width: 1.25`, `fill: none`, `stroke-linejoin: round`, `stroke-linecap: round`,
  `vector-effect: non-scaling-stroke`.
- Because the path runs under the tiles, it appears only in the gutters and across empty cells — a thread
  weaving *between* projects, not a line drawn over them.
- Never draw it over tiles, never animate it on hover, never thicken it. It is 1.6:1 against paper on purpose:
  present when you look for it, invisible when you don't.
- When `n ≥ 4` the line is visually dense; do not reduce its opacity with order, it already carries the shape.

### 4.2 Empty cells

Empty cells are the tail of the same list: `curveCells(layout.order).slice(projects.length)`. Each gets a
2px-radius rect: **1px `--empty-edge` outline, no fill** (`fill: none; stroke: var(--empty-edge)`). An outline,
not a filled slab — filling 131 cells would put a pale block over half the canvas and out-shout the projects.
The trailing cells are contiguous along a Hilbert curve, so they read as one outlined region that curves around
the newest projects — that shape is the point: it says "this curve had room for more".


`--cell-empty` is the filled variant, used only by the loading skeleton (§12), where a slab is the honest
picture of "cells exist, data hasn't arrived".

### 4.3 Featured / archived / fork

- `featured` → 1px `--accent` inset stroke (`box-shadow: inset 0 0 0 1px var(--accent)`), no size or position
  change. Zero records are featured today; the rule exists so the flag is not ignored.
- `fork: true` (only when built with `--include-forks`) → `opacity: .45` and `--cell-5` fill overridden by a
  neutral `--cell-muted`; tooltip and panel carry a `Fork` badge. Today's data has none.
- `archived: true` → `Archived` badge in tooltip/panel only, no tile change.

### 4.4 Legend

Under the canvas, one row, wrapping on narrow screens:

```
Last push   ▪▪▪▪▪▪   ▪▪▪▪▪▪   ▪▪▪▪▪▪   ▪▪▪▪▪▪   ▪▪▪▪▪▪
            ≤2 wks    ≤3 mos    ≤1 yr     ≤3 yrs   older
             13        29        38        23       22
```

12 × 12px swatch, radius 2px, band fill; label `--text-xs` `--muted`; count on a second line, `--text-xs`
`--ink`. The whole caption is a `<ul>` of five `<li>`s, each an `sr-only`-friendly sentence
(`"≤ 2 weeks: 13 projects"`) with the visual label `aria-hidden`. Legend is the only place band→colour is
explained, so it never scrolls away from the page top — keep it in flow directly under the canvas.

---

## 5. Colour

Single-hue green ladder, harmonised with gavmor.com's accent. Five quantised bands, not a continuous ramp: with
125 tiles a continuous gradient hides differences the eye cannot integrate, whereas five steps can be compared
against five labelled swatches.

| Band | Age | Light fill | Contrast vs paper | Dark fill | Contrast vs paper |
| --- | --- | --- | --- | --- | --- |
| 1 | ≤ 14 days | `#14523a` | 8.68 | `#b7dcc4` | 11.05 |
| 2 | ≤ 90 days | `#2c6d50` | 5.84 | `#9ac6ad` | 8.70 |
| 3 | ≤ 1 year | `#4b8a6a` | 3.88 | `#7aa98f` | 6.22 |
| 4 | ≤ 3 years | `#79a488` | 2.67 | `#5d8a71` | 4.20 |
| 5 | > 3 years | `#b0bcaa` | 1.88 | `#4a6154` | 2.46 |

- Band edges are **human dates**, not quantiles: the median project is 198 days old and the oldest is 13 years,
  so equal-width age bins would collapse into one colour. 14/90/365/1095 days splits today's data 13 / 29 / 38 /
  23 / 22 — even enough to read, round enough to label.
- Luminance decreases monotonically band 1 → 5 (steps of 1.42–1.51:1 in light, 1.27–1.71:1 in dark). Monotone
  luminance means the scale survives every form of colour blindness; hue never carries alone.
- Dark scheme reverses the direction (fresh = brightest) because on a dark field "brighter" reads as "more".
- **Text on tiles** (`--cell-ink-1..5`). The monogram is `aria-hidden` echo, but it is visible text, so AA text
  applies: **4.5:1**, not the 3:1 large-text/non-text floor — at `clamp(10px, tile·0.23, 13px)` / 600 it is never
  large text (18.66px bold / 24px regular). Measured on the shipped tokens with WCAG 2.1 relative luminance:

  | Band | Light ink on fill | Ratio | Dark ink on fill | Ratio |
  | --- | --- | --- | --- | --- |
  | 1 | `#faf9f5` on `#14523a` | 8.68 | `#1b201d` on `#b7dcc4` | 11.05 |
  | 2 | `#faf9f5` on `#2c6d50` | 5.84 | `#1b201d` on `#9ac6ad` | 8.70 |
  | 3 | `#080f0b` on `#4b8a6a` | 4.75 | `#1b201d` on `#7aa98f` | 6.22 |
  | 4 | `#1b201d` on `#79a488` | 5.88 | `#080f0b` on `#5d8a71` | 4.93 |
  | 5 | `#1b201d` on `#b0bcaa` | 8.36 | `#faf9f5` on `#4a6154` | 6.37 |

  Hover and selection put `filter: brightness(1.06)` on the whole tile; that gains contrast on the dark-ink bands
  and loses a little on the paper-ink bands, so the worst pair is 4.75:1 at rest and ≈5.2:1 hovered — no state
  drops under 4.5:1.
- **Ink schedule.** The ink follows the fill's luminance, not the band number: light bands 4–5 and dark bands 1–3
  carry `--ink`, light bands 1–2 and dark band 5 carry `--paper`. The two mid-tone fills carry neither — on light
  band 3 (`#4b8a6a`) paper is 3.88 and ink 4.05, on dark band 4 (`#5d8a71`) paper is 3.73 and ink 4.20 — so
  those two tokens are the shade ink `#080f0b` (4.75 / 4.93). Against `#4b8a6a` even pure white tops out at
  4.08:1, so a deeper ink is the only fix that leaves the ladder alone; darkening the fill far enough to host ink
  would close the band 2 ↔ band 3 step from 1.45:1 to 1.24:1, and the ladder's even steps are the encoding. The
  renderer reads `--cell-ink-{band}` and never computes a colour. (An earlier revision of this section claimed
  13px/600 monograms "still pass AA at ≥3:1"; that is the large-text/non-text threshold and was wrong. This table
  supersedes it.)
- **Contrast policy.** Bands 1–3 clear 3:1 against the page in both schemes; bands 4–5 do not (2.67 / 1.88).
  This is deliberate: forcing the pale end to 3:1 compresses the ladder into three visually identical dark
  greens and destroys the "fades as it ages" reading that the issue asks for. The information is never
  colour-only — every tile carries its date in the tooltip, the accessible name, the list view and the panel, and
  every tile keeps a 1px `--tile-edge` boundary. Treat this as a documented, mitigated deviation, not an
  oversight (§16 checklist has the verification items).
- No red/green pairing anywhere, no colour for language, no colour for stars.

---

## 6. Typography

No webfonts: zero third-party requests, no FOIT, matches gavmor.com.

| Token | Stack / size | Use |
| --- | --- | --- |
| `--font-serif` | `Georgia, 'Iowan Old Style', 'Times New Roman', serif` | h1, dek, panel description |
| `--font-sans` | `system-ui, -apple-system, 'Segoe UI', Roboto, sans-serif` | chrome, labels, legend, buttons |
| `--font-mono` | `ui-monospace, SFMono-Regular, Menlo, Consolas, monospace` | repo names, dates, counts, monograms |
| `--text-xs` | 0.75rem / 1.45 | legend ticks, footer |
| `--text-sm` | 0.8125rem / 1.5 | legend heading, chips, tooltip meta |
| `--text-base` | 0.9375rem / 1.6 | UI body, list rows, panel meta |
| `--text-md` | 1.0625rem / 1.65 | tooltip description, panel body (serif) |
| `--text-lg` | 1.25rem / 1.35 | panel title (mono), list row title |
| `--text-xl` | `clamp(1.75rem, 3.4vw, 2.25rem)` | h1 |

Rules: h1 `--font-serif` 700, `letter-spacing: -.03em`, `text-wrap: balance`. Repo names are always mono 500 so
`real-fake-product-generator` reads as an identifier, never as prose. Dates are mono, `--muted`; never
abbreviate the month in the panel (use `9 Dec 2026`), always relative in the tooltip (`3 days ago`) with the
absolute date in `title`.

Relative dates are computed once per render, from `ageDays`, and worded exactly like this — no other variants:

| `ageDays` | String |
| --- | --- |
| 0 | `today` |
| 1 | `yesterday` |
| 2–29 | `12 days ago` |
| 30–364 | `1 month ago`, `5 months ago` (`round(days / 30)`, singular at 1) |
| 365–729 | `1.3 years ago` (one decimal, trailing `.0` dropped) |
| 730+ | `4 years ago` (`round(days / 365)`) |

Same string in tooltip, list row, panel and the live-region announcement.


---

## 7. Tile states

| State | Trigger | Visual |
| --- | --- | --- |
| default | — | band fill, radius 3px, monogram |
| hover | `@media (hover: hover)` only | fill lightened 1 step toward `--accent` (`filter: brightness(1.06)`), ring `0 0 0 1px var(--focus-ring-gap), 0 0 0 3px var(--accent)`, cursor `pointer` |
| active | pointer down | `filter: brightness(0.96)` |
| focus-visible | keyboard | same ring pair with `--focus-ring` (ink), plus 2px paper gap so it is visible on any fill |
| selected | its panel is open | ring pair with `--accent` **and** `filter: brightness(1.06)`; persists until another tile is chosen or the panel closes |
| dimmed | `fork: true` | `opacity: .45` |
| empty | no project | `--cell-empty` fill, not a button, not focusable |

The ring is two box-shadows so it can never disappear into a dark tile: `0 0 0 1px var(--focus-ring-gap)`
(paper), then `0 0 0 3px var(--ring-colour)`. 3px total fits the 4px gutter. No tile ever moves, scales or
lifts on hover — a 16×16 lattice of 56px tiles must not jitter.

---

## 8. Tooltip (hover, fine pointer only)

Appears after a 120ms hover-intent delay; disappears immediately on pointer-out, on scroll, on `Esc`, and on
`focusout`. Never on touch, never for keyboard focus (the accessible name already carries the text).

```
┌─────────────────────────────────────┐
│ us-cartograms                       │  mono 0.8125rem/600, --ink
│ US cartograms in Vega-Lite: ZIP-code│  serif 0.9375rem, --muted-ink, 2-line clamp
│ dot map, states Demers / tile-grid… │
│ HTML · pushed 1 day ago · Public    │  0.75rem sans, --muted, · separators
└─────────────────────────────────────┘
```

- Anchor: tile centre, 8px offset above; flip below when the top would clip; clamp horizontally to the canvas
  with an 8px margin. Arrow: none (a 16-cell lattice does not need a pointer).
- Surface: `--surface-raised`, 1px `--rule`, radius 6px, `--shadow-panel`, padding 10px 12px, `max-width: 19rem`,
  `pointer-events: none`, `z-index: 40`.
- `aria-hidden="true"` — the button's accessible name already reads `name, language, pushed 3 days ago,
  public`, so the tooltip must not be announced twice.
- Empty description → italic `No description yet.` Never an empty tooltip line.

---

## 9. Detail panel

Two forms, one DOM (a single `<dialog>`-free section, `role="dialog" aria-modal="false"`) repositioned by CSS.
Opening never reflows the canvas, so tiles never move under the pointer.

- **≥900px — right drawer.** Fixed to the right edge, `--rail-w` (400px), full height minus the 16px inset,
  `translateX(0)` from `translateX(calc(100% + 24px))`. No scrim: the canvas stays interactive and clicking
  another tile swaps content in place. Shadow left only.
- **<900px — bottom sheet.** `position: fixed; inset: auto 0 0 0; max-height: 85vh;` radius 16px top, drag
  handle 36×4px `--rule` centred 8px from the top, `--scrim` behind (`rgba(20,24,21,.4)`), body scroll locked
  while open, `overscroll-behavior: contain`. Dismiss: handle drag down >96px, tap scrim, `Esc`, close button.

Panel content, in order (sections that have no data are omitted, never rendered empty):

```
┌──────────────────────────────────────┐
│ us-cartograms                    [×] │  h2 mono 1.25rem/500, wrap-break-word; × = 40×40 target
│ HTML · Public · ★ 4                  │  chips 0.75rem: language, visibility badge (private only),
│ pushed 1 day ago · 9 Dec 2026        │  stars (only when >0), Archived/Fork badges
│ ──────────────────────────────────── │  1px --rule
│ US cartograms in Vega-Lite: ZIP-code │  description, serif --text-md, --ink
│ dot map, states Demers / tile-grid … │
│                                      │
│ [ Repository ↗ ]  [ Live site ↗ ]    │  ≤2 buttons, 44px tall, 1px rule, radius 4px;
│                                      │  live site only when live_url or homepage
│ ──────────────────────────────────── │
│ Topics  cartography · vega-lite      │  chips, newest-first order as given, max 5
│ Created 8 Nov 2026 · 23 MB           │  0.8125rem --muted, mono numbers
└──────────────────────────────────────┘
                          ▼ prev / next
```

- **Prev / next.** Two 44×44 icon buttons pinned to the panel footer: step along the curve (`index − 1`,
  `index + 1`), disabled at the ends, `aria-label="Previous project: <name>"`. This is what makes the panel
  usable on a phone, where a tile is 18px wide. Relative date and screenshots update in place.
- **Screenshots.** Only when `screenshots.length > 0`: 16:9 frames, `border-radius: 4px`, 1px `--rule`,
  `object-fit: cover`, 12px apart, `loading="lazy"`, `alt` from the overlay (an image without `alt` is dropped,
  not shipped). No placeholder box when the array is empty.
- **README excerpt.** The panel reserves a `README` section between the description and the links, rendered only
  when the record carries `readme_excerpt` (see [Assumptions](#17-assumptions-where-the-issue-is-silent)); while
  the field is absent the section does not appear. Copy when present: 3 paragraphs max, 90 words max, serif,
  `--muted-ink`, with a `Read the README ↗` link.
- **Long names** (up to 40 chars, e.g. `gamecard-layout-via-html-label-templates`) must wrap, not ellipsis, and
  must not push the close button: title `min-width: 0`, `overflow-wrap: anywhere`, close button `flex: 0 0 40px`.
- **Focus.** On open, focus the panel `h2` (`tabindex="-1"`); on close (`Esc` or ×), return focus to the tile
  that opened it — or to the list row, if the panel was opened from the list.

---

## 10. Keyboard, focus and screen readers

The grid is **one tab stop**. 125 tab stops would trap keyboard users between the intro and the footer.

| Key | Action |
| --- | --- |
| `Tab` | enters the grid on the current cursor tile (initially index 0, the newest) |
| `→` / `↓` | next project along the curve (index + 1) |
| `←` / `↑` | previous project along the curve (index − 1) |
| `Home` / `End` | first (newest) / last (oldest) |
| `Enter` / `Space` | open the detail panel |
| `Esc` | close the panel, or leave the grid back to the header |

Markup: `<ul class="curve" role="list">` → `<li>` per project, absolutely positioned → `<button class="tile">`.
Roving tabindex: exactly one tile has `tabindex="0"` (the cursor), all others `-1`; moving the cursor updates
both `tabindex` and DOM focus. `aria-label="us-cartograms, HTML, pushed 1 day ago, public"` on each button —
never rely on the monogram. `aria-posinset` / `aria-setsize` on each `<li>` so a screen reader can say
"item 12 of 125".

A visually hidden `aria-live="polite"` region announces cursor moves:
`"Project 12 of 125, us-cartograms, HTML, pushed 1 day ago"`. Same region carries loading and error messages.

The list view (§next) is the reliable path for screen-reader and switch users and stays one keystroke away.

### 10.1 List view

A `Tiles · List` segmented toggle in the header, right-aligned, 32px tall, `aria-pressed`. Both views list the
same projects in the same order; the panel behaves identically.

```
   swatch  name                                   language   last push
   ▪       us-cartograms                          HTML       1 day ago
           US cartograms in Vega-Lite: ZIP-code dot map…      (1 line, --muted)
   ▪       humanitarian-needs-report              Python     1 day ago
```

One `<ol>`; each row a 44px-min-height `<button>` spanning the full width, band swatch 12×12 at the left margin
(so the colour legend still applies), name mono `--text-base`, description `--text-sm` muted, language and date
right-aligned mono. Rows are focusable in DOM order (no roving tabindex here); Tab moves row to row. This view is
plain HTML — it is also what renders when the grid cannot (no JS, `<noscript>` fallback links to
`data/repos.json`).

Row grid: `grid-template-columns: 12px minmax(0, 1fr) auto` — the middle column **must** be `minmax(0, 1fr)`
(or `min-width: 0` on the wrapper) or a 268-character description pushes the language/date column off the right
edge. The description is `white-space: nowrap; overflow: hidden; text-overflow: ellipsis` — one line, always.


---

## 11. Responsive behaviour

| Range | Canvas | Panel | Notes |
| --- | --- | --- | --- |
| ≥1200px | 960px | right drawer 400px | monograms on; tooltip on |
| 1024–1199px | up to 880px | right drawer 400px | dek wraps to 2 lines |
| 900–1023px | up to 880px | right drawer 380px | tooltip on, monograms ≥44px tile |
| 640–899px | 100% − 48px | bottom sheet | tooltip off (`hover: none` or tile < 28px) |
| <640px | 100% − 32px | bottom sheet, 85vh | monograms off, legend wraps to 2 rows, dek 3 lines max, header nav hidden |

The drawer overlays the lattice rather than resizing it, so opening a project never moves a tile. The cost, by
viewport: at 1280px it covers ~3 of the 16 columns; at 1024px, ~5. That is accepted — the panel is dismissible
with `Esc` or ×, the tiles underneath stay interactive, and a reflow that relocates every tile on open would be
worse than a covered column.

Below 640px the header shows the wordmark and the `Tiles · List` toggle only; the three nav links move into the
footer (`gavmor.com · blog · projects · résumé`) so the wordmark never wraps to two lines.


Phone specifics (<640px), because "works on a phone" is the requirement that most often fails:

1. The grid **stays** (the issue asks for it) but a 16px–34px tile cannot be hit reliably. Taps are resolved by
   **nearest cell centre**: one `pointerup` handler on the canvas maps the touch point to the closest tile
   centre and opens it. Every tap lands somewhere; nothing is a dead zone. (`jug#139` is the cautionary tale —
   no interaction that depends on pixel-accurate tapping.)
2. The sheet's prev/next stepper (§9) is the primary way to move along the curve on a phone; tapping tiles is
   browsing, stepping is reading.
3. The `Tiles · List` toggle is always visible in the header; opening the panel does not hide it.
4. No horizontal scrolling anywhere: `overflow-x: clip` on the page, `touch-action: manipulation` on tiles.
5. Safe areas: sheet padding-bottom `max(16px, env(safe-area-inset-bottom))`.

---

## 12. Loading, empty and error states

*(the grid skeleton reserves the exact canvas box, so nothing shifts when data lands — CLS must stay 0)*

**Loading** (before `repos.json` resolves)

```
┌──────────────────────────────────────────────┐
│ Projects                                     │
│ Every public repo I own, newest first…       │
│                                              │
│  ░░░░░░░░░░░░░░░░░  16×16 lattice of         │
│  ░░░░░░░░░░░░░░░░░  --cell-empty cells,      │
│  ░░░░░░░░░░░░░░░░░  1px curve path,          │
│  ░░░░░░░░░░░░░░░░░  slow shimmer sweep       │
│                                              │
│ Loading projects…                            │  role="status", --muted
└──────────────────────────────────────────────┘
```

The skeleton is the lattice itself (empty cells + curve), never a spinner and never blank boxes of a different
size. Shimmer = 1.6s sweep of `--surface` at 8% opacity, `@media (prefers-reduced-motion: reduce)` → static.

**Empty (0 projects after filtering)**

```
┌──────────────────────────────────────────────┐
│ ⌐¬                                           │  48px decorative curve glyph, --rule
│  ╰┘                                          │
│ No projects yet                              │  h2 serif 1.25rem
│ This page reads data/repos.json, which is    │  0.9375rem --muted, max 32rem
│ generated from GitHub. Nothing public was     │
│ found this time.                              │
│ [ See the data pipeline ↗ ]                  │  link to docs/data.md on GitHub
└──────────────────────────────────────────────┘
```

Legend, caption and canvas are **not** rendered. No "0 projects" tile grid.

**Error (`fetch` fails or JSON is malformed)**

Same block, different copy: h2 `The project list didn't load`, body `The data file is generated at build time.
Run pnpm data and rebuild.`, plus a `Try again` button (`--accent` text, 1px rule, 44px) that re-fetches.
Never print a stack trace into the page; `console.error` only.

**One project.** `orderForCount(1)` returns order 0 — a single cell. Render that one tile filling the canvas
(the canvas itself caps at 240px in that case, `side = min(column, 240)`), so a one-project page is a 240px tile
rather than a 960px square of colour. Not reachable with today's 125 records; do not build a special screen for it.


---

## 13. Motion

| Element | Motion |
| --- | --- |
| tiles | none (fill change only, no transform, no delay) |
| tooltip | opacity 90ms `--ease-out`, no movement |
| drawer | `translateX` 200ms `--ease-out`; content opacity 140ms |
| sheet | `translateY` 240ms `--ease-out`; scrim opacity 200ms |
| legend swatches | none |
| loading shimmer | 1.6s linear infinite (off under reduced motion) |

`@media (prefers-reduced-motion: reduce)`: all transitions drop to `60ms` opacity, transforms are replaced by
instant show/hide (no slide), shimmer off, no hover brightness change. Nothing on this page is decorative
animation, so nothing is lost.

---

## 14. Design tokens

Full drop-in file: [`design-tokens.css`](./design-tokens.css). Copy it, do not re-type it. Core set:

```css
:root {
  --paper: #faf9f5;  --ink: #292c29;  --muted: #656d65;  --rule: #d8ddd4;
  --accent: #355e4c; --accent-ink: #faf9f5; --surface: #f3f1e9; --surface-raised: #fffefb;
  --cell-1: #14523a; --cell-2: #2c6d50; --cell-3: #4b8a6a; --cell-4: #79a488; --cell-5: #b0bcaa;
  --cell-ink-1: #faf9f5; --cell-ink-2: #faf9f5; --cell-ink-3: #080f0b;
  --cell-ink-4: #1b201d; --cell-ink-5: #1b201d;
  --cell-empty: #eeecdf; --empty-edge: #dedbcd; --cell-muted: #c6c8c0; --curve: #c2c9bb; --tile-edge: rgba(27,32,29,.14);
  --focus-ring: #292c29; --focus-ring-gap: #faf9f5;
  --font-serif: Georgia, 'Iowan Old Style', 'Times New Roman', serif;
  --font-sans: system-ui, -apple-system, 'Segoe UI', Roboto, sans-serif;
  --font-mono: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
  --sp-1: 4px; --sp-2: 8px; --sp-3: 12px; --sp-4: 16px; --sp-5: 24px; --sp-6: 32px; --sp-7: 48px;
  --radius-tile: 3px; --radius-chip: 2px; --radius-panel: 6px;
  --canvas-max: 60rem; --rail-w: 25rem; --sheet-max-h: 85vh;
  --dur-instant: 60ms; --dur-fast: 120ms; --dur-base: 200ms; --dur-sheet: 240ms;
  --ease-out: cubic-bezier(.2, 0, 0, 1);
  --shadow-panel: 0 1px 2px rgba(27,32,29,.06), 0 12px 32px rgba(27,32,29,.14);
  --z-tile: 1; --z-tooltip: 40; --z-scrim: 45; --z-rail: 50;
}
@media (prefers-color-scheme: dark) {
  :root {
    --paper: #1b201d; --ink: #e8ebe5; --muted: #adb8ac; --rule: #424b43;
    --accent: #a9d0b8; --accent-ink: #1b201d; --surface: #212723; --surface-raised: #262d28;
    --cell-1: #b7dcc4; --cell-2: #9ac6ad; --cell-3: #7aa98f; --cell-4: #5d8a71; --cell-5: #4a6154;
    --cell-ink-1: #1b201d; --cell-ink-2: #1b201d; --cell-ink-3: #1b201d;
    --cell-ink-4: #080f0b; --cell-ink-5: #faf9f5;
    --cell-empty: #242b26; --cell-muted: #3a413b; --curve: #4a564d; --tile-edge: rgba(250,249,245,.12);
    --focus-ring: #e8ebe5; --focus-ring-gap: #1b201d;
    --shadow-panel: 0 1px 2px rgba(0,0,0,.4), 0 16px 40px rgba(0,0,0,.45);
  }
}
```

Tokens are the contract: components reference tokens only, never raw hex outside this block. Do not add a manual
theme toggle in v1 — `prefers-color-scheme` matches the blog.

---

## 15. Wireframes

**Desktop, default (≥1200px)**

```
┌────────────────────────────────────────────────────────────────────────┐
│ Gavin Morgan          blog  projects  résumé          [ Tiles | List ] │ 56
├────────────────────────────────────────────────────────────────────────┤
│                                                                        │
│  Projects                                                              │ 48
│  Every public repo I own, newest first, on one Hilbert curve.          │
│  Colour is how long since I last pushed.                               │
│                                                                        │
│   ▛▀▀▜ ▛▀▀▜ ▛▀▀▜ ▛▀▀▜ ▛▀▀▜ ▛▀▀▜ ▛▀▀▜ ▛▀▀▜ ▛▀▀▜ ▛▀▀▜ ▛▀▀▜ ▛▀▀▜ ▛▀▀▜    │
│   ▙▄▄▟ ▙▄▄▟ ▙▄▄▟ ▙▄▄▟ ▙▄▄▟ ▙▄▄▟ ▙▄▄▟ ▙▄▄▟ ▙▄▄▟ ▙▄▄▟ ▙▄▄▟ ▙▄▄▟ ▙▄▄▟    │
│   ░  ░ ░  ░ ░  ░ ░  ░ ░  ░ ░  ░ ░  ░ ░  ░ ░  ░ ░  ░ ░  ░ ░  ░ ░  ░    │ 960²
│   ░  ░ ░  ░ ░  ░ ░  ░ ░  ░ ░  ░ ░  ░ ░  ░ ░  ░ ░  ░ ░  ░ ░  ░ ░  ░    │ 16×16
│   ░  ░ ░  ░ ░  ░ ░  ░ ░  ░ ░  ░ ░  ░ ░  ░ ░  ░  ░ ░  ░ ░  ░ ░  ░      │ tiles
│   ░  ░ ░  ░ ░  ░ ░  ░ ░  ░ ░  ░ ░  ░ ░  ░ ░  ░  ░ ░  ░ ░  ░ ░  ░      │ fade
│   ░  ░ ░  ░ ░  ░ ░  ░ ░  ░ ░  ░ ░  ░ ░  ░ ░  ░  ░ ░  ░ ░  ░ ░  ░      │ ▓→░
│   ░  ░ ░  ░ ░  ░ ░  ░ ░  ░ ░  ░  ░  ░  ░  ░  ░  ░ ░  ░ ░  ░ ░  ░      │
│   ░  ░ ░  ░ ░  ░ ░  ░ ░  ░  ░  ░  ░  ░  ░  ░  ░ ░  ░ ░  ░ ░  ░  ░     │
│   ░  ░ ░  ░ ░  ░ ░  ░ ░  ░  ░  ░  ░  ░  ░  ░  ░ ░  ·  ·  ·  ·  ·  ·    │ tail =
│   ░  ░ ░  ░ ░  ░ ░  ░ ░  ░  ░  ░  ░  ░  ░  ░  ░  ·  ·  ·  ·  ·  ·      │ empty
│   ░  ░ ░  ░ ░  ░ ░  ░ ░  ░  ░  ░  ░  ░  ░  ░  ░  ·  ·  ·  ·  ·  ·      │ cells
│   ░  ░ ░  ░ ░  ░ ░  ░ ░  ░  ░  ░  ░  ░  ░  ░  ░  ·  ·  ·  ·  ·  ·      │
│   ░  ░ ░  ░ ░  ░ ░  ░ ░  ░  ░  ░  ░  ░  ░  ░  ░  ·  ·  ·  ·  ·  ·      │
│   ░  ░ ░  ░ ░  ░ ░  ░ ░  ░  ░  ░  ░  ░  ░  ░  ░  ·  ·  ·  ·  ·  ·      │
│   ▓▓▓ dark = fresh  ▒▒▒ mid  ░░░ pale = old                           │
│                                                                        │ 24
│  Last push  ▪ ≤2wks 13   ▪ ≤3mos 29   ▪ ≤1yr 38   ▪ ≤3yrs 23   ▪ older│22
│  125 projects · data as of 10 Dec 2026                                 │
│                                                                        │
│ gavmor.com · source · issue #1                                         │ 48
└────────────────────────────────────────────────────────────────────────┘
   (tiles: index 0 is the first cell the curve enters — top-left; the empty
    tail is one contiguous region because Hilbert indices are contiguous)
```

**Desktop, drawer open (≥900px)**

```
┌───────────────────────────────────────────────────────┬────────────────┐
│  Projects                                             │ us-cartograms ×│
│  Every public repo I own, newest first…               │ HTML · Public  │
│                                                       ├────────────────┤
│   ▛▀▀▜ ▛▀▀▜ ▛▀▀▜ ▛▀▀▜ ▛▀▀▜ ▛▀▀▜ ▛▀▀▜ ▛▀▀▜ ▛▀▀▜     │ US cartograms  │
│   ▙▄▄▟ ▙▄▄▟ ▙▄▄▟ ▙▄▄▟ ▙▄▄▟ ▙▄▄▟ ▙▄▄▟ ▙▄▄▟ ▙▄▄▟     │ in Vega-Lite…  │
│   ░  ░ ░  ░ ░  ░ ░  ░ ░  ░ ░  ░ ░  ░ ░  ░ ░  ░       │                │
│   ░  ░ ▒  ▒ ▒  ▒ ░  ░ ░  ░ ░  ░ ░  ░ ░  ░ ░  ░       │ [Repo ↗][Live] │
│   ░  ░ ▒  ▓ ▒  ░ ░  ░ ░  ░ ░  ░ ░  ░ ░  ░ ░  ░       │                │
│   ░  ░ ░  ░ ░  ░ ░  ░ ░  ░ ░  ░ ░  ░ ░  ░ ░  ░       │ Topics …       │
│   ░  ░ ░  ░ ░  ░ ░  ░ ░  ░  ░  ░  ░  ░  ░  ░  ░       │ Created …      │
│   ░  ░ ░  ░ ░  ░ ░  ░ ░  ░  ░  ░  ░  ░  ░  ░  ░       ├────────────────┤
│   ░  ░ ░  ░ ░  ░ ░  ░ ░  ░  ░  ░  ░  ░  ░  ░  ░       │  ‹ 1 of 125 ›  │
│  Last push ▪▪▪▪▪▪                                     │                │
└───────────────────────────────────────────────────────┴────────────────┘
   canvas keeps its size and position — the drawer overlays it, so no tile
   moves when a panel opens. Selected tile keeps its accent ring.
```

**Phone, grid view (<640px) and the sheet**

```
┌──────────────────────┐     ┌──────────────────────┐
│ Gavin M.   [▦|☰]     │     │                      │  scrim
│                      │     │   (grid behind)      │
│ Projects             │     ├──────────────────────┤
│ Every public repo I  │     │        ▬▬▬           │  drag handle
│ own, newest first…   │     │ us-cartograms     ×  │
│                      │     │ HTML · Public        │
│ ▛▜▛▜▛▜▛▜▛▜▛▜▛▜▛▜▛▜   │     │ US cartograms in     │
│ ▛▜▛▜▛▜▛▜▛▜▛▜▛▜▛▜▛▜   │     │ Vega-Lite…           │
│ ▛▜▛▜▛▜▛▜▛▜▛▜▛▜▛▜▛▜   │     │ [Repository ↗]       │
│ ▛▜▛▜▛▜▛▜▛▜▛▜▛▜▛▜▛▜   │     │                      │
│ ░░░░░░░░░░░░░░░░░░   │     │ 85vh, scrolls        │
│ ░░░░░░░░░░░░░░░░░░   │     │                      │
│ Last push            │     ├──────────────────────┤
│ ▪≤2w ▪≤3m ▪≤1y ▪>3y  │     │  ‹ 1 of 125 ›        │  44px targets
│                      │     └──────────────────────┘
└──────────────────────┘      taps resolve to nearest
                               cell centre; ▦/☰ swaps
                               grid ⇄ list
```

**Loading skeleton**

```
┌──────────────────────────────────────┐
│ Projects                             │
│ Every public repo I own, newest first│
│                                      │
│  ░░░░░░░░░░░░░░░░░░░░░  16×16 empty  │
│  ░░░░░░░░░░░░░░░░░░░░░  cells + the  │
│  ░░░░░░░░░░░░░░░░░░░░░  1px curve,   │
│  ░░░░░░░░░░░░░░░░░░░░░  shimmer      │
│                                      │
│ Loading projects…                    │
└──────────────────────────────────────┘
```

---

## 16. Implementation checklist (what "done" means)

Layout & drawing

- [ ] Tiles are positioned from `layoutItems(projects, { width, gap: 4 }).cells` — `x`/`y`/`size` applied directly;
      no CSS grid, no flex rows, no re-derived pitch.
- [ ] `orderForCount(N)` decides the lattice; 125 records → 16 × 16, 131 empty cells drawn via
      `curveCells(order).slice(N)`.
- [ ] Single `<path>` under the tiles through all `4^order` cell centres, `stroke-width: 1.25`, `fill: none`.
- [ ] Gutter 4px (the module's `gap`); tile radius 3px; monogram only when tile ≥ 44px.
- [ ] Square canvas, `aspect-ratio: 1/1`, max 960px.


Colour & type

- [ ] Fill = band 1–5 from `ageDays` with edges 14 / 90 / 365 / 1095 days; legend shows all five with counts.
- [ ] Monogram ink is read per band from `--cell-ink-*`, never computed in JS: paper at the pale end, ink at the
      dark end, and the cross-over band (3 light / 4 dark) on the shade `#080f0b` so every pair clears 4.5:1.
- [ ] Light and dark schemes both correct under `prefers-color-scheme`; no manual toggle.
- [ ] Serif prose, mono names/dates, no webfont requests in the network panel.

Interaction

- [ ] Hover: ring + 6% brightness, 120ms tooltip delay, tooltip flips at the top edge, `aria-hidden`.
- [ ] Click/tap opens panel without moving tiles; Esc, ×, scrim (mobile) and same-tile-again all close it.
- [ ] Prev/next steppers move along curve order and update in place; disabled at the ends.
- [ ] Phone: near-miss taps still open the nearest tile; no horizontal scroll; sheet ≤85vh and scroll-locked.

Accessibility

- [ ] Grid is one tab stop; arrows/Home/End move along the curve; live region announces position.
- [ ] Focus returns to the originating tile/row on close.
- [ ] List view toggles without losing order, and works with JS disabled via the `<noscript>` path.
- [ ] `prefers-reduced-motion` removes transforms and the shimmer.
- [ ] Contrast: body text ≥ 4.5:1; monogram ink ≥ 4.5:1 on all five bands in both schemes (`pnpm test` measures
       the token pairs); band 1–3 fills ≥ 3:1; bands 4–5 documented as the mitigated deviation in §5.
- [ ] Every tile's accessible name = name, language, relative date, visibility.

States

- [ ] Skeleton reuses the lattice and reserves the exact box (no CLS when data lands).
- [ ] Empty and error states use the copy in §12; error has a working retry; no stack traces on the page.

---

## 17. Assumptions where the issue is silent

1. **Palette source.** Derived from gavmor.com's existing tokens (`--paper #faf9f5`, `--ink #292c29`,
   `--accent #355e4c`) so the portfolio reads as the same site as the blog.
2. **Theme.** System light/dark only; no in-page toggle in v1 (matches the blog).
3. **Fill = recency, always.** The issue says colour follows recency, so language is never a colour channel. A
   language-colour mode is explicitly out of scope; adding it would require a second legend.
4. **Five quantised bands, not a continuous ramp** — the data spans 13 years with a 198-day median; equal-width
   age bins would be one colour, quantiles would shift on every rebuild. Band edges are fixed dates.
5. **Empty cells are drawn.** The issue leaves "empty vs faint curve through them" to design: the lattice plus
   the faint tail is the choice, because hiding 51% of the canvas would lie about the encoding.
6. **Order 4 for 125 records → 256 cells, 131 empty.** No attempt to pack projects into a smaller curve.
7. **`hidden` is filtered by the renderer, `featured` gets an inset accent ring.** The data layer emits both and
   documents the filter as an open decision; the renderer owns it so the build stays data-only.
8. **Panel is an overlay drawer / bottom sheet, never in-flow.** In-flow would resize the canvas and move every
   tile when a project is opened.
9. **README excerpt is required by the issue but absent from `data/repos.json`.** The panel spec includes the
   section gated on a `readme_excerpt` field; a follow-up data task adds the field at build time (no runtime
   GitHub API calls — rate limits and request-per-open would be worse than a rebuild).
10. **Screenshots come only from the overlay**, with required `alt`; images without `alt` are dropped.
11. **No runtime GitHub API calls, no webfonts, no analytics.** One committed JSON, three system font stacks.
12. **Touch model** = nearest-centre hit testing plus panel steppers; the grid is not made tappable by enlarging
    cells, because that would change the curve's order for phones.
13. **Accessibility target** — WCAG 2.2 AA for text, controls and focus; the two palest bands sit below 3:1
    against the page by design, mitigated by the tooltip/list/panel text alternatives, the 1px tile edge and the
    legend. If an auditor requires 3:1 on every band, raise `--cell-4`/`--cell-5` toward `--cell-3` — the
    ladder narrows but nothing else in this spec changes.

### Open for Gavin (not blocking)

- Featured projects: `featured` exists in the data but nothing is flagged; pick 3–5 and the ring appears.
- Private case-study tiles (`showPrivate`) and forks (`--include-forks`) — both are data decisions, but they
  change the canvas: forks would push the lattice to order 5 (1 024 cells, 900+ empty).
- Whether the page replaces or links from gavmor.github.io.
