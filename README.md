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
| `pnpm artifact:check` | Fail if `dist/` is not safe to publish (README, "What `pnpm artifact:check` refuses") |
| `pnpm serve` | Serve `dist/` on `http://localhost:4173` (`PORT=8080 pnpm serve` to change) |
| `pnpm test` | Unit tests: Hilbert geometry, derivations, data rules, the build gate |
| `pnpm test:e2e` | Playwright: renders, tooltip, drawer, keyboard, phone sheet, dark scheme |

`pnpm test:e2e` needs the browsers once per machine:
`pnpm exec playwright install chromium webkit`.

CI runs Node 24 with pnpm 12.19.0 pinned in the workflow (the lockfile is v9, so
the version that installs it has to be the version that wrote it). Node 24 is
also why `pnpm test` names its files explicitly — `node --test test/ scripts/`
resolves the directories as modules there, so the two globs are the portable
form.

## Deploying

Live at **<https://www.gavmor.com/portfolio-hilbert/>** — a GitHub Pages project
site, which also answers at <https://gavmor.github.io/portfolio-hilbert/>.

`.github/workflows/deploy.yml` runs on every push to `main`, on pull requests,
and by hand (`workflow_dispatch`):

| Job | What it does |
| --- | --- |
| **Unit tests and site build** | `pnpm install --frozen-lockfile`, `pnpm test` (100 cases), `pnpm build:site`, `pnpm artifact:check`, then uploads `dist/` as the Pages artifact |
| **Browser verification** | Playwright on desktop 1280px and iPhone 13 against `dist/` served the way Pages serves it; the report is kept when it fails |
| **Publish to GitHub Pages** | `actions/deploy-pages`, `main` only, after both jobs are green |

A pull request runs the first two jobs and stops there. Only `main` publishes:
merge, and if it is green it is live (Gavin's standing rule).

No secrets are stored in the repository and none are needed. The workflow uses
only the token GitHub issues it, with `contents: read`, `pages: write` and
`id-token: write`.

### Why the data is not fetched in CI

`pnpm build` shells out to `gh repo list gavmor`, and a workflow's `GITHUB_TOKEN`
can only see its own repository — a fetch step in CI would need a personal access
token in repository secrets, which this repo does not have. So the site is built
from the committed `data/repos.json`, and the workflow proves the two agree:
`pnpm artifact:check` fails if `dist/data/repos.json` differs from the committed
file. Refreshing the data is still one command:

```sh
pnpm build                                    # regenerate data/, assemble dist/
git commit -am "Refresh the repo data" && git push   # → green run → live
```

A weekly refresh would need that token: add a `PORTFOLIO_DATA_TOKEN` secret (a
token that can read your public repos) and a scheduled workflow that runs
`pnpm build` and commits. Deliberately not automated here — an unattended bot
commit is a new failure mode, and the committed data is the single source of
truth the deploy is checked against.

### What `pnpm artifact:check` refuses

`scripts/check-artifact.mjs` guards the bytes that go public, one step after the
build gate in `scripts/validate-data.mjs`. It fails when `dist/`:

- is missing a file the page needs (page, favicon, tokens, modules, vendored
  dependency, data, `.nojekyll`);
- holds anything outside the fixed allowlist — `docs/`, `test/`, `e2e/`,
  `data/overlay.json`, `node_modules/`, `.git/`, env files, keys, source maps,
  any dotfile other than `.nojekyll`;
- contains a private repo without the overlay's `showPrivate` opt-in, a fork, or
  a record that is out of `pushed_at` order;
- points a record outside `github.com/gavmor`;
- differs from the committed `data/repos.json`;
- contains something shaped like a credential (`ghp_…`, `github_pat_…`, an AWS
  key id, a PEM private key).

Eleven cases in `test/check-artifact.test.mjs` cover it.

### One-time setup, already done

- **The repository is public.** GitHub Pages on a private repository needs a paid
  plan; the API refuses with *"Your current plan does not support GitHub Pages
  for this repository."* Nothing private was ever in the repo: no commit of
  `data/repos.json` has ever contained a private record.
- **Pages source is GitHub Actions** (`build_type: workflow`), created with
  `gh api -X POST repos/gavmor/portfolio-hilbert/pages -f build_type=workflow`.
- **The site inherits the account's custom domain** (`www.gavmor.com`), so the
  canonical URL is `www.gavmor.com/portfolio-hilbert/`, not
  `gavmor.github.io/portfolio-hilbert/`. To move it under its own hostname, set a
  custom domain in Settings → Pages and commit a `CNAME`; the workflow needs no
  change, since every asset reference in the page is relative.

## Data: what is excluded, by default

The page never sees a hand-written repo list. `scripts/fetch_repos.mjs` reads
`gh repo list gavmor` and applies issue #1's rules:

| Rule | Default | Opt-in |
| --- | --- | --- |
| **Private repos** | **excluded** — never named, described or linked | `overlay.repos[name].showPrivate = true`, and then only the overlay's blurb is used |
| **Forks** | **excluded** | `--include-forks` (tiles would render dimmed) |
| **Archived repos** | included only when `data/overlay.json` lists them | an overlay entry |

Today that yields 126 public, non-fork, non-archived repos out of 298 fetched.
`data/repos.meta.json` records the counts each run skipped, and the build gate
(`scripts/validate-data.mjs`, run by `pnpm build:site`) fails the build if a
private or forked record ever reaches `dist/`. `data/overlay.json` is the only
hand-edited data: screenshots, better blurbs, `featured`, `hidden`, live URLs.
Full contract: [docs/data.md](docs/data.md).

### This page is one of its own tiles

`gavmor/portfolio-hilbert` is public, so the rule above selects it: the page
draws itself as a tile. Its `pushed_at`, `size` and README excerpt change with
every push to this repository, so `pnpm data:check` compares the committed file
with a fresh fetch **except for that one record**. A push therefore cannot turn
the check red, while any real drift — another repo's metadata, a repo joining
or leaving the set, a re-ordering of the curve — still fails it. `pnpm data`
still writes the self record's current values: the exception is in the check,
not in the data.

## How the page works

No framework and no bundler. `pnpm build:site` copies the page into `dist/` and
vendors the one runtime dependency:

```
index.html                 the page: header, curve canvas, legend, list, panel
favicon.ico, favicon.svg   the site icon (an order-2 Hilbert curve on ink)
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
pnpm test         # node --test test/*.test.mjs scripts/*.test.mjs — 100 cases, no test dependencies
pnpm test:e2e     # Playwright, needs `pnpm build:site` first
```

Unit coverage: Hilbert round-trips over every cell of orders 0–5, adjacency,
coverage without revisits, order selection, cell geometry, the derived recency
bands and date wording, the data-layer rules, the `data:check` staleness rule
(this repo's own record is ignored, everything else must match), and the build
gate (a private, forked or out-of-order record fails the build).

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
3. **The panel's README section is generated; a repo with no usable README has
   none.** `readme_excerpt` is built from each public repo's README (at most 3
   paragraphs / 90 words of plain prose) and the panel renders it above the
   repo link. 107 of the 126 records carry one; the other 19 have no README, an
   empty one, or nothing but a fenced CLI dump, so the section legitimately does
   not render for those.
4. **No screenshot gallery yet.** `data/overlay.json` carries no screenshots, and
   the spec says to omit the section when the array is empty.
5. **Nearest-centre tap resolution applies to coarse pointers only.** The spec's
   §11.1 rule exists because a 16–34px tile is hard to hit *with a finger*; a
   mouse click in an empty cell is left inert rather than opening a random
   project.
6. **In list view the legend swatches are hidden** (the rows carry their own
   swatches) while the "126 projects · data as of" caption stays.
7. **The two palest bands sit below 3:1 against the page** (2.67 and 1.88:1).
   That is the design spec's documented, mitigated deviation (§5, §17.13), not
   something this implementation introduced.
8. **Playwright was a dev dependency but not a CI gate in that change.** Resolved
   by the deploy workflow: the browser suite now gates publishing (job "Browser
   verification" in `.github/workflows/deploy.yml`). Metered minutes are no
   longer a constraint — standard runners are unmetered for public repositories.

Open for Gavin (unchanged by this work): whether any private repos get described
case-study tiles, whether the 82 forks should appear dimmed, whether the archived
`traced-harness` gets an overlay entry, whether org-owned repos belong in scope,
and whether this page replaces or links from gavmor.github.io.
