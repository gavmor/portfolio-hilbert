# portfolio-hilbert

Every project as a tile on a Hilbert curve: order follows recency, colour follows
recency. A static page rendered from generated data, deployed to GitHub Pages.

Source of truth for the build: [issue #1](https://github.com/gavmor/portfolio-hilbert/issues/1).

![The portfolio at 1280px](docs/verify/01-desktop-tiles.png)

## Run it

```sh
pnpm install
pnpm build        # fetch the repo data from GitHub, then assemble dist/
pnpm serve        # http://localhost:4173
```

`pnpm build` needs an authenticated [GitHub CLI](https://cli.github.com/):
`gh auth status` should already work, because the data step shells out to
`gh repo list gavmor`.

No `gh`, no network, or a build that must not touch the API? Use the committed
data instead:

```sh
pnpm install
pnpm build:site   # assemble dist/ from the committed data/repos.json
pnpm serve
```

## Commands

| Command | What it does |
| --- | --- |
| `pnpm data` | Regenerate `data/repos.json` + `data/repos.meta.json` from `gh repo list gavmor` |
| `pnpm data:check` | Exit 1 if the committed data no longer matches GitHub (CI-friendly) |
| `pnpm build` | `pnpm data` then `pnpm build:site`: the issue's "no manual steps" build |
| `pnpm build:site` | Assemble `dist/` from the committed data, offline |
| `pnpm serve` | Serve `dist/` on `http://localhost:4173` (`PORT=8080 pnpm serve` to change) |
| `pnpm test` | Unit tests: Hilbert geometry, derivations, data rules, the build gate |
| `pnpm test:e2e` | Playwright: renders, tooltip, drawer, keyboard, phone sheet, dark scheme |

`pnpm test:e2e` needs the browsers once per machine:
`pnpm exec playwright install chromium webkit`.

## Data: what is excluded, by default

The page never sees a hand-written repo list. `scripts/fetch_repos.mjs` reads
`gh repo list gavmor` and applies issue #1's rules:

| Rule | Default | Opt-in |
| --- | --- | --- |
| **Private repos** | **excluded** — never named, described or linked | `overlay.repos[name].showPrivate = true`, and then only the overlay's blurb is used |
| **Forks** | **excluded** | `--include-forks` (tiles would render dimmed) |
| **Archived repos** | included only when `data/overlay.json` lists them | an overlay entry |

Today that yields 125 public, non-fork, non-archived repos out of 298 fetched.
`data/repos.meta.json` records the counts each run skipped, and the build gate
(`scripts/validate-data.mjs`, run by `pnpm build:site`) fails the build if a
private or forked record ever reaches `dist/`. `data/overlay.json` is the only
hand-edited data: screenshots, better blurbs, `featured`, `hidden`, live URLs.
Full contract: [docs/data.md](docs/data.md).

## How the page works

No framework and no bundler. `pnpm build:site` copies the page into `dist/` and
vendors the one runtime dependency:

```
index.html                 the page: header, curve canvas, legend, list, panel
src/app.mjs                loads data/repos.json, lays out the curve, runs the interactions
src/derive.mjs             recency bands, relative dates, sizes — pure, unit-tested
src/app.css                styles, tokens only
tokens.css                 copy of docs/design-tokens.css (single source: the design spec)
lib/hilbert-layout.mjs     the tested layout module, copied unchanged
vendor/hilbert-curve.esm.js the ES build the import map points at
data/repos.json            the generated data the page fetches at runtime
```

The page is plain ESM: an import map maps `hilbert-curve` to `./vendor/…`, so the
same `lib/hilbert-layout.mjs` that runs under `node --test` runs in the browser
with no transform step. All geometry comes from `layoutItems(projects, { width,
gap: 4 })`, all colour from five recency bands, and `hidden` records are dropped
before layout.

Accessibility, per the design spec: the grid is a single tab stop with a roving
tabindex and arrow keys travelling the curve; every tile's accessible name is
`name, language, pushed <when>, public`; the list view is the screen-reader path;
the panel is a non-modal dialog that returns focus where it came from; hover
tooltips are `aria-hidden` and desktop-only; `prefers-reduced-motion` removes the
transitions and the loading shimmer.

## Layout engine (`lib/hilbert-layout.mjs`)

The pure geometry: no data fetching, no DOM, no rendering. Give it an ordered
list of items and it returns grid cells sitting on a Hilbert curve with the pixel
geometry needed to draw them.

```js
import { layoutItems, d2xy, xy2d, orderForCount, curveCells } from './lib/hilbert-layout.mjs';

// `repos` is already sorted newest-push-first; position in the list is curve order.
const layout = layoutItems(repos, { width: 900, gap: 4 });

layout.order;      // 2 — smallest order whose 4^n cells hold the items
layout.side;       // 4 — cells per side
layout.cellCount;  // 16 — cells on the curve; trailing ones stay empty
layout.size;       // cell side in px

for (const cell of layout.cells) {
  cell.item;     // the repo you passed in, untouched
  cell.index;    // 0-based position in the input list
  cell.distance; // distance along the curve (same as index)
  cell.col;      // grid column, 0 .. side-1
  cell.row;      // grid row, 0 .. side-1
  cell.x;        // top-left pixel corner
  cell.y;
  cell.size;     // cell side in px
}
```

Exports:

| Function | Purpose |
| --- | --- |
| `layoutItems(items, { width = 1000, gap = 0 })` | Items → cells with pixel geometry (`x`, `y`, `size`) plus curve metadata |
| `orderForCount(count)` | Smallest curve order `n` such that `4^n >= count` |
| `d2xy(distance, order)` | Distance along the curve → `{ x, y }` grid cell |
| `xy2d({ x, y }, order)` | Grid cell → distance along the curve |
| `curveCells(order)` | All `4^order` cells in curve order, for drawing the faint path through empty cells |
| `cellCount(order)` / `sideLength(order)` | `4^order` / `2^order` |
| `MAX_ORDER` / `DEFAULT_WIDTH` | `26` (largest exactly representable cell count) / `1000` |

Notes:

- `orderForCount(0)` and `orderForCount(1)` are both `0` — a single cell. Exact
  powers of four fit tightly (`orderForCount(4) === 1`), one item past bumps the
  order (`orderForCount(5) === 2`).
- Items are placed at curve distances `0 .. items.length - 1`, so the first item
  sits at the start of the curve and trailing cells are left deliberately empty
  rather than squeezed. Drawing the curve faintly through them is a design
  decision to make visible, not hide.
- Out-of-range distances, coordinates and orders throw `RangeError` instead of
  returning plausible garbage; `layoutItems` throws `RangeError` when the gap
  leaves no room for cells.
- Geometry is delegated to [`hilbert-curve`](https://www.npmjs.com/package/hilbert-curve)
  2.0.5, not hand-rolled (issue #1). The comparison against `d3-hilbert` that led
  to that choice is in [docs/hilbert-spike.md](docs/hilbert-spike.md).

## Tests

```sh
pnpm test         # node --test test/ scripts/  — 56 cases, no test dependencies
pnpm test:e2e     # Playwright, needs `pnpm build:site` first
```

Unit coverage: Hilbert round-trips over every cell of orders 0–5, adjacency,
coverage without revisits, order selection, cell geometry, the derived recency
bands and date wording, the data-layer rules, and the build gate (a private,
forked or out-of-order record fails the build).

`pnpm test:e2e` checks the things a browser has to answer: every project has a
tile in data order, tile rects match `layoutItems` for the rendered width, the
legend counts add up, no tile is private or a fork, hover shows the tooltip,
a click opens the drawer without moving a tile, `Esc` closes it and restores
focus, the steppers walk the curve, the grid is one tab stop with arrow-key
travel, the list view keeps the order, the phone layout has no horizontal
scroll, a near-miss tap opens the bottom sheet, and the dark scheme paints.
Screenshots of each state are committed in [docs/verify](docs/verify).

## Design

- [docs/design.md](docs/design.md) — the visual and interaction spec: colour bands, typography,
  tile states, tooltip, panel, keyboard model, responsive rules, empty/loading states, assumptions.
- [docs/design-tokens.css](docs/design-tokens.css) — the CSS variables the page uses (copied into `dist/tokens.css`).
- [docs/design-mock.html](docs/design-mock.html) — the static mock the page was built from.

## Deviations from the issue and the design spec

Everything in the issue is implemented. Where it was silent or wrong for this
repo, the choice is recorded here:

1. **`pnpm build` shells out to `gh`.** Issue #1 asks the build to generate the
   data from GitHub; that needs an authenticated CLI and network. `pnpm build:site`
   (offline, committed data) exists so CI and clean-checkout checks do not depend
   on Gavin's token.
2. **Header nav is `blog · projects · github`, not `blog · projects · résumé`.**
   `https://gavmor.com/resume` and `/projects` return 404, so the spec's third
   link had no honest target; the GitHub profile replaces it.
3. **No README section in the panel yet.** The spec gates it on a
   `readme_excerpt` field that the data layer does not emit yet (follow-up card
   `t_5ca4cbcb`); the section simply does not render until the field exists.
4. **No screenshot gallery yet.** `data/overlay.json` carries no screenshots, and
   the spec says to omit the section when the array is empty.
5. **Nearest-centre tap resolution applies to coarse pointers only.** The spec's
   §11.1 rule exists because a 16–34px tile is hard to hit *with a finger*; a
   mouse click in an empty cell is left inert rather than opening a random
   project.
6. **In list view the legend swatches are hidden** (the rows carry their own
   swatches) while the "125 projects · data as of" caption stays.
7. **The two palest bands sit below 3:1 against the page** (2.67 and 1.88:1).
   That is the design spec's documented, mitigated deviation (§5, §17.13), not
   something this implementation introduced.
8. **Playwright is a dev dependency, not a CI gate in this change.** The specs
   and their screenshots are in the repo; wiring them into the deploy workflow
   belongs to the deployment task, and GitHub-hosted runners should run the
   browser suite only if the metered minutes allow it.

Open for Gavin (unchanged by this work): whether any private repos get described
case-study tiles, whether the 82 forks should appear dimmed, whether the archived
`traced-harness` gets an overlay entry, whether org-owned repos belong in scope,
and whether this page replaces or links from gavmor.github.io.
