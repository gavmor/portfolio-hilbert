# Design spec — the portfolio treemap

Status: **shipped**. Source of truth for requirements: [issue #1](https://github.com/gavmor/portfolio-hilbert/issues/1),
amended once. The issue asked for a Hilbert-curve tiling; that was built, measured and dropped in favour of a
weighted squarified treemap, because the curve needed 256 cells for 126 projects and left 49% of the canvas
empty ([`treemap-spike.md`](./treemap-spike.md) has the numbers). **This document describes the treemap page that
ships.** [`hilbert-spike.md`](./hilbert-spike.md) is the historical library comparison from the abandoned approach
and does not describe current behaviour.

Companion files: [`design-tokens.css`](./design-tokens.css) (drop-in variables), [`design-mock.html`](./design-mock.html)
(working static mock of the stage, tooltip, drawer, mobile sheet and legend — open it in a browser; append
`?hover=1` to force the hover tooltip, which screenshot tools and touch devices otherwise suppress).

This document answers every question a developer would otherwise have to ask. Where the issue is silent the
choice is made here and listed under [Assumptions](#17-assumptions-where-the-issue-is-silent).

---

## 1. What the page is

A single page. One tile per project, tiled as a squarified treemap that fills the stage edge to edge. Two facts are
encoded, each once: **area** is the project's commit-count band (five steps, §18) and **colour** is its primary
language (§5). List order is newest push first; the push date is information, shown in text, not an encoding.

Three rules that resolve most design arguments:

1. **Area is structure, not decoration.** The mosaic fills the stage: no row/column grid, no headers, no sorting
   controls, no axes, and no region held in reserve for cells that do not exist. A busier repo visibly buys more
   room, so the page has no need for a scale or a sort control.
2. **One fact per channel.** Area carries commit volume and hue carries language; stars, forks, visibility and
   push date are text, never size and never hue. A third encoded fact would need a second legend. Neither channel
   is ever the only carrier: both facts are always also in words (§5).
3. **Quiet chrome, loud data.** Paper, ink and one green. No cards, shadows or gradients behind the data; the
   only elevated surfaces are the tooltip and the detail panel.

House style is inherited from gavmor.com: warm off-white paper, near-black green-grey ink, one forest-green
accent, serif prose, system sans for chrome. The portfolio should read as the same site as the blog.

---

## 2. Page anatomy

```
header   : wordmark · nav · [Tiles / List]          height 56px, 1px --rule bottom
intro    : h1 (serif) + one-line dek                max-width 44rem
data     : the tile stage (square)                  max-width 60rem, centred, left-aligned in its column
caption  : legend + "as of" build date              under the stage, 1rem gap
footer   : gavmor.com · source · issue              muted, 0.8125rem
```

Vertical rhythm: `--sp-7` (48px) above the intro, `--sp-6` (32px) between dek and stage, `--sp-5` (24px)
between stage and legend, `--sp-7` (48px) before the footer. Page gutter: `--sp-5` (24px) desktop, `--sp-4`
(16px) below 640px.

Copy (final, use verbatim — this is what ships in `index.html` and `src/app.mjs`):

| Slot | Text |
| --- | --- |
| h1 | `Projects, newest first` |
| dek | `A treemap of every public repo I own. Area steps up with commit count, in five bands; the busiest tiles are five times the area of the lightest. Colour is the primary language. Order is still newest push first.` |
| legend headings | `Colour: primary language` · `Area: commits` |
| legend entries | each language category (`TypeScript 40`, …, `Other 9`, `Unknown 12`) · the five bands `≤ 2 commits` · `3–5 commits` · `6–13 commits` · `14–37 commits` · `38+ commits`, each with its count |
| caption | `137 projects · tile area is the commit-count band · colour is the primary language · data as of 23 Dec 2026` (count and date come from the data; see §3) |
| tile / row accessible name | `name, language, commit band, pushed <relative>, visibility` — e.g. `cljn-cosmo, C, 38+ commits, pushed today, public` (`unknown language` when there is none) |
| tooltip meta | `C · 38+ commits · pushed today · Public` |

---

## 3. Data contract

The renderer consumes `data/repos.json` **exactly as committed** (documented in [`docs/data.md`](./data.md)):
an array already sorted by `pushed_at` descending — *do not re-sort*. Fields used by the UI:

| Field | Use |
| --- | --- |
| `name` | tile monogram, tooltip, panel title, list row |
| `description` | tooltip and panel body; `null` → fallback copy |
| `language` | meta chip; `null` → `Unknown` |
| `pushed_at` | order (given) + all dates (information only; neither area nor colour) |
| `created_at`, `size`, `topics`, `stars` | panel meta only |
| `commits` | commit band (§18): area weight and legend; panel meta |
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

## 4. Geometry — how the tiles are laid out

**Layout.** One cell per project, from [`lib/treemap-layout.mjs`](../lib/treemap-layout.mjs). Call it once per
render, and on resize:

```js
import { layoutItems } from '../lib/treemap-layout.mjs';

const cells = layoutItems(projects, { width: stageWidth, height: stageWidth, gap: 4 });
// cells[i] -> { item, index, x, y, w, h }   one cell per project, in input order
// x, y = top-left corner of the tile; w, h = its size in pixels
```

The tiling is **delegated, not hand-rolled** (issue #1): the module calls `d3-hierarchy` 3.1.3's `treemap` with
`treemapSquarify` and adds the weight model, stable indexing, gutters and the degenerate cases. Nothing in this
document re-derives geometry — if the page and this text ever disagree, the module is right.

**Area is the commit band.** Weight is `commitWeightOf(commits)`, 1–5 by the five bands of §18, so the busiest tile
is 5× the area of the lightest. Push date is not an input: it orders the tiles and appears as text. (The earlier
`1 + 5·exp(−ageDays / 300)` age curve was retired; `RECENCY_DECAY_DAYS` no longer exists.)

**The mosaic fills the stage.** There is no empty tail, no reserved region and no dead corner: `gap` is a gutter
*between* neighbours only, so the outer edge sits flush against the stage (§4.1). Squares are the target, not the
rule — `treemapSquarify` keeps aspect ratios near 1 by construction. Measured on the committed 126 records with
`gap: 4`:

| Stage width | Smallest side | Largest side | Worst aspect | Tiles with a monogram |
| --- | --- | --- | --- | --- |
| 960px | 29.7px | 90.5px | 2.16:1 | 113 / 126 |
| 880px | 26.9px | 82.6px | 2.17:1 | 103 / 126 |
| 600px | 17.1px | 55.2px | 2.26:1 | 78 / 126 |
| 390px | 9.8px | 34.6px | 2.44:1 | 3 / 126 |

Sizes are data-dependent: they move as records are added and as ages change. Treat the table as a sanity check on
the shipped geometry, not a contract. The 4px gutter costs about 8% of the stage at 960px; the rest is tile.

**Order.** `cell.index` is the position in the input list — cell `i` is always `items[i]`, wherever the squarifier
put it. `data/repos.json` arrives sorted by `pushed_at` descending and is never re-sorted (§3), so index order is
push-date order: index 0 is the newest push, index N−1 the oldest. **Visual neighbours are not sequence neighbours**
in a treemap, which is why Prev/Next and the arrow keys step by index, and why the live region names the position
(§10).

**Stage.** Square, `width: min(100%, 60rem)`, `aspect-ratio: 1 / 1`, capped at 880px between 900 and 1199px so
the 400px drawer covers less of it. A one-project page caps at 240px (`.stage.is-single`, §12).

**Placement.** One `<li>` per project, absolutely positioned inside the `position: relative` stage and sized from
its own cell: `left: x`, `top: y`, `width: w`, `height: h`; the `<button class="tile">` fills the `<li>`. Do not
use CSS grid or flex, and do not re-derive pitch in CSS. `x` grows rightwards and `y` downwards from the stage's
top-left corner.

**Per-tile type is a function of the tile, never a global size.** The renderer reads each cell's shorter side and
area once per paint:

| Rule | Value | Where |
| --- | --- | --- |
| radius | `3px`, `2px` when the shorter side is < 26px | `--radius-tile`, `SMALL_TILE_SIDE` |
| monogram | shown when shorter side ≥ 34px **and** area ≥ 1400px² | `MONOGRAM_MIN_SIDE`, `MONOGRAM_MIN_AREA` |
| monogram size | `clamp(11px, shorter side × 0.22, 18px)` | `FONT_MIN`, `FONT_SCALE`, `FONT_MAX` |
| edge | 1px inset `--tile-edge` on every tile | `.tile` |

Monogram = first character of `name`, uppercased, `--font-mono`, centred, colour `--lang-ink` (`--lang-unknown-ink` on an
`Unknown` tile). It is
decorative echo, not information — the accessible name is the full repo name, so hide it from AT
(`aria-hidden="true"`). A tile that drops below the thresholds on resize loses its monogram; nothing is rebuilt
for a resize.

### 4.1 Gutters and edges

The stage holds exactly two things: the `.shimmer` overlay used while loading (§12), and the `<ul>` of tiles
(`position: absolute; inset: 0`). **Nothing is drawn behind, under or between the tiles** — no `<path>`, no
z-indexed layer, no decorative thread. The space between tiles is the layout's gutter and nothing else.

- The gutter is the module's `gap` (4px, `GAP` in `src/app.mjs`), split evenly between the two tiles that meet:
  `paddingInner(gap)` with `paddingOuter(0)` in the module's d3 call. Neighbours sit exactly 4px apart and the
  outer edge stays flush. `gap: 0` would tile the canvas exactly.
- The gutter is what stops a dense mosaic from reading as one block, and it is where the focus ring lives: the
  ring pair is `0 0 0 1px var(--focus-ring-gap)` then `0 0 0 3px var(--focus-ring)`, i.e. 3px outside the tile,
  which fits inside the 4px gutter without touching the neighbour.
- Every tile keeps a 1px inset `--tile-edge`, so two adjacent pale bands (4 and 5) stay separable where the
  gutter is all that divides them. That edge is the tile's boundary, in the place the old 1px cell outline used
  to be.
- **Retired with the curve:** `--curve`, `--empty-edge` and `--cell-empty` are no longer used by the page (the
  tokens stay in `design-tokens.css` so the historical mock still renders). Do not reintroduce a path, an
  empty-cell outline, or a lattice under the tiles.

### 4.2 Degenerate counts

The layout answers the awkward cases instead of drawing holes:

- **0 records** → the empty state block (§12). No stage, no legend, no "0 projects" mosaic.
- **1 record** → one tile filling a 240px stage (`.stage.is-single`), not a 960px square of colour.
- **2 records** → two tiles side by side; nothing is special-cased.
- **An unplaced item** → the module throws rather than render a mosaic with a hole in it, so a geometry bug is a
  red build, not a silent gap.

### 4.3 Featured / archived / fork

- `featured` → 1px `--accent` inset stroke (`box-shadow: inset 0 0 0 1px var(--accent)`), no size or position
  change. Zero records are featured today; the rule exists so the flag is not ignored.
- `fork: true` (only when built with `--include-forks`) → `opacity: .45` and the language fill overridden by a
  neutral `--cell-muted`; tooltip and panel carry a `Fork` badge. Today's data has none.
- `archived: true` → `Archived` badge in tooltip/panel only, no tile change.

### 4.4 Legend

Under the stage, two keys and the caption, each key wrapping on narrow screens:

```
Colour: primary language
  ▪ TypeScript 40   ▪ Python 30   ▪ JavaScript 15   ▪ Go 10   …   ▪ Other 9   ┆ Unknown 12
Area: commits
  ▪ ≤ 2 commits 32   ▪ 3–5 commits 28   ▪ 6–13 commits 24   ■ 14–37 commits 26   ■ 38+ commits 27
137 projects · tile area is the commit-count band · colour is the primary language · data as of 23 Dec 2026
```

**Colour key:** one entry per `languageCategories(projects)` category, in that order; 12 × 12px swatch, radius 2px,
the category's fill (a dashed outline for `Unknown`); label `--text-xs` `--muted`; count `--text-xs` `--ink`.
**Size key:** the five commit bands, smallest first, each swatch a neutral square drawn at that band's area
(side ∝ √weight), with its count. Each key is a `<ul>` labelled by its heading; each `<li>` carries a spoken
sentence (`"TypeScript: 40 projects"`, `"Other (languages outside the most common): 9 projects"`,
`"38+ commits: 27 projects, 5 times the smallest tile's area"`) with the visual label `aria-hidden`. Counts add up
to the record count by construction (`languageCategories`, `commitBandCounts`). In list view the colour key stays
(the row swatches need it) and the size key is hidden with the canvas. The keys sit in flow directly under the stage.

---

## 5. Colour

Colour is the **primary language**, a categorical channel. Area is the commit band (§18); the two never encode the
same field. `src/derive.mjs` exports the categories (`languageCategories`): the top 8 named languages, then `Other`
(the long tail pooled) and `Unknown` (no language detected). The palette is keyed to those, in legend order.

| Key | Category | Token (light / dark) | How it reads |
| --- | --- | --- | --- |
| `1`…`8` | the 8 most common languages | `--lang-1`…`--lang-8` | one hue each, from d3's `schemeTableau10` |
| `other` | `Other` | `--lang-other` | solid neutral grey (chroma 0) |
| `unknown` | `Unknown` | `--lang-unknown`, `--lang-unknown-edge` | **outlined**, not filled: quiet surface colour with a 2px dashed edge |

- **Where the values come from.** `scripts/palette.mjs` takes eight hues of d3-scale-chromatic's `schemeTableau10`
  (pink is dropped, it sits ΔE 24–30 from red; the grey is `Other`'s job) and moves each hue's HCL lightness the
  shortest distance that makes it legible. `pnpm palette:write` splices the result into `design-tokens.css` between
  its BEGIN/END markers, so nobody types a hex. `test/palette.test.mjs` fails if the file drifts from the derivation.
- **Light scheme:** the hues are darkened until paper-coloured ink reads on them at ≥ 4.75:1. **Dark scheme:** they
  are lightened until page-coloured ink reads on them at ≥ 4.75:1. In each theme the page colour *is* the label ink,
  so that one condition buys both bars that matter: label on tile (≥ 4.5:1) and tile against the page (≥ 3:1, since
  the page is the ink). Every filled tile clears both in both schemes (asserted in the unit and e2e suites).
- **Text on tiles** is `--lang-ink` for every filled tile (paper in light, page-dark in dark): one token, never
  computed in JS. `Unknown` takes `--lang-unknown-ink` on its surface fill.
- **`Other` vs `Unknown`** differ by *form*, not just shade: a solid grey tile against a hollow dashed one stay
  distinct in greyscale, for colour-blind readers and in print. Their fills are also ΔE ≥ 20 apart.
- **Distinctness.** Every pair of the nine fills is ΔE ≥ 20 (CIE76) in both schemes. Eight hues is the ceiling for
  a legend that can be matched by eye; the long tail is why `Other` exists.
- **Slots are rank-based:** `--lang-N` is the N-th most common language *in the current data*, so a language's
  colour can change when the data refreshes and the ranking moves. The legend always states the mapping.
- **Never colour alone.** Language and commit band are in words wherever a tile appears: the tile's accessible
  name, the tooltip, the list row, the panel chips, and the legend (swatch `aria-hidden`, a spoken sentence beside
  it). The size key lists the five bands with counts.
- No red/green pairing carries meaning on its own, and stars and visibility are text, not colour.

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

The ring is two box-shadows so it can never disappear into a dark tile: `0 0 0 1px var(--focus-ring-gap)`
(paper), then `0 0 0 3px var(--focus-ring)`. 3px total fits the 4px gutter. No tile ever moves, scales or
lifts on hover — a mosaic of 30–90px tiles must not jitter.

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

- Anchor: tile centre, 8px offset above; flip below when the top would clip; clamp horizontally to the stage
  with an 8px margin. Arrow: none (a mosaic of 126 tiles does not need a pointer).
- Surface: `--surface-raised`, 1px `--rule`, radius 6px, `--shadow-panel`, padding 10px 12px, `max-width: 19rem`,
  `pointer-events: none`, `z-index: 40`.
- `aria-hidden="true"` — the button's accessible name already reads `name, language, pushed 3 days ago,
  public`, so the tooltip must not be announced twice.
- Empty description → italic `No description yet.` Never an empty tooltip line.

---

## 9. Detail panel

Two forms, one DOM (a single `<dialog>`-free section, `role="dialog" aria-modal="false"`) repositioned by CSS.
Opening never reflows the stage, so tiles never move under the pointer.

- **≥900px — right drawer.** Fixed to the right edge, `--rail-w` (400px), full height minus the 16px inset,
  `translateX(0)` from `translateX(calc(100% + 24px))`. No scrim: the mosaic stays interactive and clicking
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

- **Prev / next.** Two 44×44 icon buttons pinned to the panel footer: step in push-date order (newest first) (`index − 1`,
  `index + 1`) wherever those tiles sit in the mosaic, disabled at the ends, `aria-label="Previous project: <name>"`. This is what makes the panel
  usable on a phone, where a tile can be 10px wide. Relative date and screenshots update in place.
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

The grid is **one tab stop**. 126 tab stops would trap keyboard users between the intro and the footer.

| Key | Action |
| --- | --- |
| `Tab` | enters the grid on the current cursor tile (initially index 0, the newest) |
| `→` / `↓` | next project in push-date order (newest first) (index + 1) |
| `←` / `↑` | previous project in push-date order (newest first) (index − 1) |
| `Home` / `End` | first (newest) / last (oldest) |
| `Enter` / `Space` | open the detail panel |
| `Esc` | close the panel, or leave the grid back to the header |

The arrows move through **index order, not across the picture**: in a treemap the tile next to a project is
usually not the next project in time, so the keys step newest→oldest and the live region says where you are.
Do not add spatial (nearest-neighbour) movement: it would need a hit-test that changes whenever the weights do.

Markup: `<ul class="tiles" role="list">` → `<li>` per project, absolutely positioned from its cell →
`<button class="tile">`.
Roving tabindex: exactly one tile has `tabindex="0"` (the cursor), all others `-1`; moving the cursor updates
both `tabindex` and DOM focus. `aria-label="us-cartograms, HTML, pushed 1 day ago, public"` on each button —
never rely on the monogram. `aria-posinset` / `aria-setsize` on each `<li>` so a screen reader can say
"item 12 of 126".

A visually hidden `aria-live="polite"` region announces cursor moves:
`"Project 12 of 126, us-cartograms, HTML, pushed 1 day ago"`. Same region carries loading and error messages.

The list view (§next) is the reliable path for screen-reader and switch users and stays one keystroke away.

### 10.1 List view

A `Tiles · List` segmented toggle in the header, right-aligned, 32px tall, `aria-pressed`. Both views list the
same projects in the same order; the panel behaves identically.

```
   swatch  name                                   language        commit band · last push
   ▪       us-cartograms                          HTML            6–13 commits · 1 day ago
           US cartograms in Vega-Lite: ZIP-code dot map…      (1 line, --muted)
   ▪       humanitarian-needs-report              Python          38+ commits · 1 day ago
```

One `<ol>`; each row a 44px-min-height `<button>` spanning the full width, language swatch 12×12 at the left margin
(so the colour key still applies), name mono `--text-base`, description `--text-sm` muted, language, commit band and
date right-aligned mono (language on the first line, `band · date` on the second). The row's accessible name is the
tile's (`name, language, commit band, pushed …, visibility`). Rows are focusable in DOM order (no roving tabindex here); Tab moves row to row. This view is
plain HTML — it is also what renders when the grid cannot (no JS, `<noscript>` fallback links to
`data/repos.json`).

Row grid: `grid-template-columns: 12px minmax(0, 1fr) auto` — the middle column **must** be `minmax(0, 1fr)`
(or `min-width: 0` on the wrapper) or a 268-character description pushes the language/date column off the right
edge. The description is `white-space: nowrap; overflow: hidden; text-overflow: ellipsis` — one line, always.


---

## 11. Responsive behaviour

| Range | Stage | Panel | Notes |
| --- | --- | --- | --- |
| ≥1200px | up to 60rem (960px) | right drawer 400px | tooltip on (tiles ≥ 28px side); monograms where the tile allows |
| 1024–1199px | up to 880px | right drawer 400px | dek wraps to 2 lines |
| 900–1023px | up to 880px | right drawer 400px | header nav hidden; tooltip on |
| 640–899px | 100% − 48px | bottom sheet | tooltip off (`hover: none`, or tile < 28px side) |
| <640px | 100% − 32px | bottom sheet, 85vh | legend wraps to 2 rows, dek 3 lines max, header nav hidden, footer nav shown |

The drawer overlays the mosaic rather than resizing it, so opening a project never moves a tile. The cost is that
a 400px rail hides the right-hand part of the mosaic; how much of it depends on the viewport, and that is
accepted — the panel is dismissible with `Esc` or ×, the tiles underneath stay interactive, and a reflow that
relaid out every tile on open would be worse than a covered corner.

Since the mosaic is 126 tiles between 30 and 90px wide at desktop size, no viewport makes every tile a
comfortable target. The `Tiles · List` toggle and the sheet's Prev/Next stepper carry the interaction; the mosaic
is for scanning and for pointer users (§11.1).

Below 640px the header shows the wordmark and the `Tiles · List` toggle only, and the footer carries
`projects · blog · github` so the wordmark never wraps to two lines.

**Documented deviation (lives in the page source, not in this spec).** `src/app.css` hides the header nav below
1024px — this spec first said 640px — and shows the footer nav only below 640px, so between 640 and 1023px the
three nav links are not reachable from the page. Recorded here so the code and the record cannot drift further
apart; fixing it is a page-source change, not a docs change.


Phone specifics (<640px), because "works on a phone" is the requirement that most often fails:

1. The mosaic **stays** (the issue asks for it) but a 10–35px tile cannot be hit reliably. Taps are resolved by
   **nearest cell centre**: one `pointerup` handler on the stage maps the touch point to the closest cell centre
   (`x + w/2`, `y + h/2`, because cells are no longer uniform) and opens it. Every tap lands somewhere; nothing is
   a dead zone. (`jug#139` is the cautionary tale — no interaction that depends on pixel-accurate tapping.)
2. The sheet's prev/next stepper (§9) is the primary way to move through the projects on a phone; tapping tiles
   is browsing, stepping is reading.
3. The `Tiles · List` toggle is always visible in the header; opening the panel does not hide it.
4. No horizontal scrolling anywhere: `overflow-x: clip` on the page, `touch-action: manipulation` on tiles.
5. Safe areas: sheet padding-bottom `max(16px, env(safe-area-inset-bottom))`.

---

## 12. Loading, empty and error states

*(the skeleton reserves the exact stage box, so nothing shifts when data lands — CLS must stay 0)*

**Loading** (before `repos.json` resolves)

```
┌──────────────────────────────────────────────┐
│ Projects, newest first                       │
│ A treemap of every public repo I own…        │
│                                              │
│  ░░░░░░░░░░░░░░░░░░░░░░░░░░░░░░░░░░░░       │  the reserved square
│  ░░░░░░░░░░░░░░░░░░░░░░░░░░░░░░░░░░░░       │  stage, empty: no
│  ░░░░░░░░░░░░░░░░░░░░░░░░░░░░░░░░░░░░       │  guessed tile sizes,
│  ░░░░░░░░░░░░░░░░░░░░░░░░░░░░░░░░░░░░       │  just a shimmer sweep
│                                              │
│ Loading projects…                            │  role="status", --muted
└──────────────────────────────────────────────┘
```

The skeleton is the stage itself — the square box with its `aspect-ratio` already applied and one `.shimmer`
overlay sweeping it. It is never a spinner and never blank boxes of a different size, and it does not fake a
mosaic: the tile sizes depend on the data, so drawing placeholders would promise a shape the page cannot keep.
Shimmer = 1.6s sweep of `--surface` at 8% opacity, `@media (prefers-reduced-motion: reduce)` → static.

**Empty (0 projects after filtering)**

```
┌──────────────────────────────────────────────┐
│ ⌐¬                                           │  48px decorative mosaic glyph, --rule
│  ╰┘                                          │
│ No projects yet                              │  h2 serif 1.25rem
│ This page reads data/repos.json, which is    │  0.9375rem --muted, max 32rem
│ generated from GitHub. Nothing public was     │
│ found this time.                              │
│ [ See the data pipeline ↗ ]                  │  link to docs/data.md on GitHub
└──────────────────────────────────────────────┘
```

Legend, caption and stage are **not** rendered. No "0 projects" tile mosaic.

**Error (`fetch` fails or JSON is malformed)**

Same block, different copy: h2 `The project list didn't load`, body `The data file is generated at build time.
Run pnpm data and rebuild.`, plus a `Try again` button (`--accent` text, 1px rule, 44px) that re-fetches.
Never print a stack trace into the page; `console.error` only.

**One project.** `layoutItems` with a single item returns a single cell, and the renderer fills it: the stage
itself caps at 240px in that case (`.stage.is-single`), so a one-project page is a 240px tile rather than a
960px square of colour. Not reachable with today's 126 records; do not build a special screen for it.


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
  --lang-1…8, --lang-other, --lang-unknown, --lang-unknown-edge, --lang-ink, --lang-unknown-ink: generated by
  `scripts/palette.mjs` into design-tokens.css (light and dark); see §5 and the file for the values.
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
    --lang-1…8, --lang-other, … as above, refitted for the dark page (lightened until the dark ink reads on them).
    --cell-empty: #242b26; --cell-muted: #3a413b; --curve: #4a564d; --tile-edge: rgba(250,249,245,.12);
    --focus-ring: #e8ebe5; --focus-ring-gap: #1b201d;
    --shadow-panel: 0 1px 2px rgba(0,0,0,.4), 0 16px 40px rgba(0,0,0,.45);
  }
}
```

Tokens are the contract: components reference tokens only, never raw hex outside this block. Do not add a manual
theme toggle in v1 — `prefers-color-scheme` matches the blog.

`--curve`, `--empty-edge` and `--cell-empty` belong to the retired curve tiling: the shipping page does not
reference them (`--cell-empty` survives only in the historical mock). Leave them in the file so `design-mock.html`
still renders; do not use them for the mosaic.

---

## 15. Wireframes

**Desktop, default (≥1200px)**

```
┌──────────────────────────────────────────────────────────────────────┐
│ Gavin Morgan   blog  projects  github  [ Tiles | List ]         56   │
├──────────────────────────────────────────────────────────────────────┤
│                                                                      │
│  Projects, newest first                                         48   │
│  A treemap of every public repo I own. Area steps up with            │
│  commit count, in five bands. Colour is the primary language.        │
│  Order is still newest push first.                                   │
│                                                                      │
│   ████████████████████ ███████████ █████████ ██████████       960²   │
│   ████████████████████ ███████████ █████████ ██████████     mosaic   │
│   ████████████████████ ███████████ █████████ ██████████   126 tiles  │
│   ████████████████████ ███████████ █████████ ██████████    30–90px   │
│   ████████████████████ ███████████ █████████ ██████████      sides   │
│   ████████████████████ █████████ █████████ ████████████              │
│   ████████████████████ █████████ █████████ ████████████              │
│   ████████████████████ █████████ █████████ ████████████              │
│   ████████████████████ █████████ █████████ ████████████              │
│   ████████████████████ █████████ █████████ ████████████              │
│                                                                      │
│  Colour: primary language                                       24   │
│  ▪ TypeScript 40  ▪ Python 30  ▪ JavaScript 15  ▪ Go 10  ▪ …         │
│  Area: commits                                                       │
│  ▪ ≤ 2 commits 32  ▪ 3–5 commits 28  ■ 6–13 24  ■ 14–37 26  ■ 38+ 27 │
│  137 projects · tile area is the commit-count band · colour is       │
│  the primary language · data as of 23 Dec 2026                       │
│                                                                      │
│ gavmor.com · source · issue #1                                  48   │
└──────────────────────────────────────────────────────────────────────┘

   (sketch, not to scale. The shipped mosaic has 126 tiles of ~10 distinct
    sizes between 30 and 90px, gapped by 4px, filling the whole square:
    there is no empty region and no row/column grid to align to.)
```

**Desktop, drawer open (≥900px)**

```
┌──────────────────────────────────────────────────┬───────────────────┐
│  Projects, newest first                          │ us-cartograms ×   │
│  A treemap of every public repo I own…           │ HTML · Public     │
│                                                  ├───────────────────┤
│   █████████████████ ██████████ ██████ ████████   │                   │
│   █████████████████ ██████████ ██████ ████████   │ US cartograms in  │
│   █████████████████ ██████████ ██████ ████████   │ Vega-Lite…        │
│   █████████████████ ████████ ███████ ██████████  │                   │
│   █████████████████ ████████ ███████ ██████████  │ [Repository ↗]    │
│   █████████████████ ████████ ███████ ██████████  │ [Live site ↗]     │
│                                                  │                   │
│                                                  │ Topics …          │
│                                                  │ Created …         │
│                                                  │                   │
│                                                  │ ‹ 1 of 126 ›      │
│  Colour: primary language                        │                   │
└──────────────────────────────────────────────────┴───────────────────┘

   the stage keeps its size and position — the drawer overlays it, so no
   tile moves when a panel opens. The selected tile keeps its ring.
```

**Phone, mosaic (<640px) and the sheet**

```
┌────────────────────┐   ┌────────────────────┐
│Gavin M.   [▦|☰]    │   │      scrim         │
│                    │   │  (mosaic behind)   │
│Projects, newest    │   │                    │
│first               │   │                    │
│A treemap of        │   │       ▬▬▬          │
│every public        │   │us-cartograms    ×  │
│repo I own…         │   │HTML · Public       │
│██████ █████ █████  │   │US cartograms in    │
│██████ █████ █████  │   │Vega-Lite…          │
│██████ ███ ███████  │   │[Repository ↗]      │
│██████ ███ ██ ████  │   │                    │
│██████ ███ ██ ████  │   │85vh, scrolls       │
│██████ ███ ██ ████  │   │                    │
│                    │   │                    │
│Colour: language    │   │  ‹ 1 of 126 ›      │
│▪TS ▪Py ▪JS ▪Go …   │   │  44px targets      │
└────────────────────┘   └────────────────────┘

  a tap resolves to the nearest cell centre; ▦ / ☰ swaps mosaic ⇄ list
```

**Loading skeleton**

```
┌──────────────────────────────────────────────┐
│Projects, newest first                        │
│A treemap of every public repo I own…         │
│                                              │
│░░░░░░░░░░░░░░░░░░░░░░  the reserved square   │
│░░░░░░░░░░░░░░░░░░░░░░  stage, empty: one     │
│░░░░░░░░░░░░░░░░░░░░░░  shimmer sweep, no     │
│░░░░░░░░░░░░░░░░░░░░░░  guessed tile sizes    │
│                                              │
│Loading projects…                             │
└──────────────────────────────────────────────┘
```

---

## 16. Implementation checklist (what "done" means)

Layout & drawing

- [ ] Tiles are positioned from `layoutItems(projects, { width: stageWidth, height: stageWidth, gap: 4 })` —
      `x`/`y`/`w`/`h` applied directly; no CSS grid, no flex, no re-derived pitch.
- [ ] The mosaic fills the stage: 126 records → 126 tiles, no empty tail, no drawn path, no lattice under them.
- [ ] Gutter 4px (the module's `gap`), split between neighbours; the outer edge sits flush.
- [ ] Radius 3px (2px under a 26px shorter side); monogram only when the shorter side ≥ 34px **and** area
      ≥ 1400px², `clamp(11px, side × 0.22, 18px)`.
- [ ] Square stage, `aspect-ratio: 1/1`, max 60rem (880px between 900 and 1199px), 240px for a single project.


Colour & type

- [ ] Fill = the project's language category (`languageCategories`: top 8, `Other`, `Unknown`) via `--lang-N`,
      `--lang-other`, `--lang-unknown`; the colour key lists every category with its count, the size key the five
      commit bands.
- [ ] Label ink is one token (`--lang-ink`), never computed in JS; every filled tile is ≥ 4.5:1 against it and ≥ 3:1
      against the page, in both schemes (`pnpm test` and the e2e suite assert it).
- [ ] `Other` is a solid neutral grey and `Unknown` a dashed outline: distinct, and distinct in greyscale.
- [ ] Light and dark schemes both correct under `prefers-color-scheme`; no manual toggle.
- [ ] Serif prose, mono names/dates, no webfont requests in the network panel.

Interaction

- [ ] Hover: ring + 6% brightness, 120ms tooltip delay, tooltip flips at the top edge, `aria-hidden`.
- [ ] Click/tap opens panel without moving tiles; Esc, ×, scrim (mobile) and same-tile-again all close it.
- [ ] Prev/next steppers move in push-date order (newest first) and update in place; disabled at the ends.
- [ ] Phone: near-miss taps still open the nearest tile (nearest cell centre); no horizontal scroll; sheet ≤85vh
      and scroll-locked.

Accessibility

- [ ] Grid is one tab stop; arrows/Home/End move in index (push-date) order; live region announces position.
- [ ] Focus returns to the originating tile/row on close.
- [ ] List view toggles without losing order, and works with JS disabled via the `<noscript>` path.
- [ ] `prefers-reduced-motion` removes transforms and the shimmer.
- [ ] Contrast: body text ≥ 4.5:1; every filled tile ≥ 3:1 against the page and ≥ 4.5:1 against its label (§5).
- [ ] Every tile's and list row's accessible name = name, language, commit band, relative date, visibility; the
      tooltip, panel chips and both legends say language and commit band in text.

States

- [ ] Skeleton reserves the exact stage box and sweeps it with the shimmer (no CLS when data lands).
- [ ] Empty and error states use the copy in §12; error has a working retry; no stack traces on the page.

---

## 17. Assumptions where the issue is silent

1. **Palette source.** Derived from gavmor.com's existing tokens (`--paper #faf9f5`, `--ink #292c29`,
   `--accent #355e4c`) so the portfolio reads as the same site as the blog.
2. **Theme.** System light/dark only; no in-page toggle in v1 (matches the blog).
3. **Fill = primary language.** Colour is categorical (top 8 languages, `Other`, `Unknown`); area is the commit
   band (§18). Age-based colour bands were retired: push date stays in the tooltip, list, panel and accessible name
   as information only.
4. **Five commit bands, not a continuous ramp** — see §18 for the edges and why they are frozen quantiles.
5. **Area is the commit band.** The issue asked for a space-filling-curve tiling, which gave every project the
   same cell and therefore no visual weight; Gavin replaced it with a weighted treemap. Area first followed
   push age and now follows commit volume (§18); colour is the primary language. The comparison that justified
   the swap is in [`treemap-spike.md`](./treemap-spike.md).
6. **Every cell is a project.** With the curve went the lattice and its empty tail: 126 records fill the stage,
   and the 4px gutter is the only space that is not a tile.
7. **`hidden` is filtered by the renderer, `featured` gets an inset accent ring.** The data layer emits both and
   documents the filter as an open decision; the renderer owns it so the build stays data-only.
8. **Panel is an overlay drawer / bottom sheet, never in-flow.** In-flow would resize the stage and relayout every
   tile when a project is opened.
9. **README excerpt is generated at build time.** `scripts/readme_excerpt.mjs` distils each repo's README into
   ≤3 paragraphs / ≤90 words, so the panel section renders whenever `readme_excerpt` is present (107 of 126
   records today) and stays absent otherwise. No runtime GitHub API calls — rate limits and request-per-open
   would be worse than a rebuild.
10. **Screenshots come only from the overlay**, with required `alt`; images without `alt` are dropped.
11. **No runtime GitHub API calls, no webfonts, no analytics.** One committed JSON, three system font stacks.
12. **Touch model** = nearest-centre hit testing plus panel steppers; the mosaic is not made tappable by enlarging
    cells, because that would relayout the treemap for phones.
13. **Accessibility target** — WCAG 2.2 AA for text, controls and focus. Every filled tile clears 4.5:1 against its
    label and 3:1 against the page in both schemes (§5), and language and commit band are always in text too.
    `Unknown` is an outline, so its 3:1 is carried by its 2px dashed edge rather than a fill.

### Open for Gavin (not blocking)

- Featured projects: `featured` exists in the data but nothing is flagged; pick 3–5 and the ring appears.
- Private case-study tiles (`showPrivate`) and forks (`--include-forks`) — both are data decisions, but they
  change the mosaic: extra tiles take area from every existing tile rather than occupying spare cells, and a
  fork's neutral fill would sit next to the language colours.
- Whether the page replaces or links from gavmor.github.io.

---

## 18. Commit-band encoding

`data/repos.json` carries `commits` on every public record: the number of commits on the repo's default branch
(`scripts/fetch_repos.mjs`, one batched `gh api graphql` call per 100 repos; an empty repo is `0`; a private
`showPrivate` tile carries `null`). This section fixes how that count is quantised and weighted. The bands live in
one module, [`lib/commit-bands.mjs`](../lib/commit-bands.mjs); layout, UI and tests import it and **nothing else
restates an edge, label or weight**. It exports `COMMIT_BANDS` (`{ id, index, label, min, max, weight }` × 5),
`COMMIT_BAND_EDGES`, `COMMIT_BAND_WEIGHTS`, `commitBandOf(commits)` and `commitWeightOf(commits)`.

**Scheme: equal-count (quantile) bands, then frozen.** Not log-spaced, not human round numbers (contrast §5, where
age gets human dates because dates mean something to a reader).

- The distribution of the 137 public records (2026-12-23) is a long right tail: min 1, median 7, 90th percentile 81,
  max 206; 15 repos have exactly 1 commit, 32 have ≤ 2, 53 have ≤ 4.
- Log-spaced edges (×3: ≤3, 4–9, 10–27, 28–81, 82+) were the alternative. On this data they give 41 / 34 / 29 / 20 / 13
  repos, so the legend is bottom-heavy and the top band is a handful of tiles. Quantile edges read the *same* data
  directly and give five bands of nearly equal size, which is what a five-step colour ladder needs to be readable.
- Edges are the 20th/40th/60th/80th percentiles (upper-inclusive), **frozen as constants**. They are deliberately
  not recomputed on every build: that would re-colour tiles on a nightly refresh with no change to the repo.
  Re-cut them by hand (and update this section and `test/commit-bands.test.mjs`) if the distribution drifts enough
  that a band falls outside 60–140% of a fair share (27.4 repos) — the test enforces exactly that.

| id | label | commits | weight | repos today |
| --- | --- | --- | --- | --- |
| `c1` | ≤ 2 commits | 0–2 | 1 | 32 |
| `c2` | 3–5 commits | 3–5 | 2 | 28 |
| `c3` | 6–13 commits | 6–13 | 3 | 24 |
| `c4` | 14–37 commits | 14–37 | 4 | 26 |
| `c5` | 38+ commits | 38+ | 5 | 27 |

Edges `[2, 5, 13, 37]`. Ties make a perfect 27.4 per band impossible (a repo with 2 commits cannot be split from
another with 2), hence 32 / 28 / 24 / 26 / 27.

**Weights: 1, 2, 3, 4, 5 — linear in band rank.** Area is the band's *rank*, not the raw count: the raw count spans
200×, and weighting by it would let two tiles swallow the stage while 100 become specks (the same reason §4 uses
`1 + 5·exp(−age/300)` rather than age itself). Because the bands hold about the same number of repos, the weights
are also the share of total area each band gets: 8% / 14% / 18% / 26% / 34% on today's counts (32/28/24/26/27 repos
× weights 1–5). The busiest tile is 5× the area of the lightest, a little under the retired age-based model's 6×. A record
with no count (`null`) is weighted as `c1` rather than guessed.

**Wiring.** `lib/treemap-layout.mjs` weights each tile by `commitWeightOf(commits)` (no recency term; a `0`, `null`,
missing or malformed count is weight 1, so every tile keeps area), and `src/derive.mjs` derives `commitBand`
(`c1`…`c5`), `commitBandIndex` and `commitBandLabel` per project from the same module. At `gap: 0` the tiles take
exactly five distinct areas; with a gutter they stay ordered by band. The build copies `lib/commit-bands.mjs` into
`dist/`. Data order stays newest push first, so Prev/Next are unchanged.

**Language categories** (colour key, `src/derive.mjs`). `languageCategories(projects)` returns the ordered legend
list: the top 8 languages by project count (ties alphabetical), then `Other` (the long tail, pooled), then
`Unknown` (`language` null or empty). `TOP_LANGUAGE_COUNT = 8` because on today's data (17 languages + 12 unknown)
the 8th language has 2 repos and the 9th has 1, so the cut falls on a gap rather than splitting a tie: 116 repos get
their own colour, 9 are `Other`, 12 `Unknown`. Each project carries its `languageCategory`. The old age `band`
and `BAND_*` exports are gone from `derive.mjs`; colour is keyed to these categories (§5), and `commitBandCounts`
feeds the size key.
