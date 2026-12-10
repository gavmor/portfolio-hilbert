# Projects as a treemap

Every public repo I own, drawn as one tile on a squarified treemap: area follows
recency, colour follows recency. The newest project takes about six times the
area of the oldest, the tiles fill the canvas exactly, and nothing is left
empty.

A static page built from generated data and deployed to GitHub Pages. Source of
truth for the build: issue #1.

![The treemap at 1280px](docs/verify/01-desktop-tiles.png)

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
| `pnpm test` | Unit tests: treemap geometry, derivations, data rules, README excerpts, the build gate |
| `pnpm test:e2e` | Playwright: renders, tooltip, drawer, keyboard, phone sheet, dark scheme |

`pnpm test:e2e` needs the browsers once per machine:
`pnpm exec playwright install chromium webkit`.

CI runs Node 24 with pnpm 12.19.0 pinned in the workflow (the lockfile is v9, so
the version that installs it has to be the version that wrote it). Node 24 is
also why `pnpm test` names its files explicitly — `node --test test/ scripts/`
resolves the directories as modules there, so the two globs are the portable
form.

## Deploying

Live at **<https://www.gavmor.com/portfolio-hilbert/>** — a GitHub Pages project site, which also answers on `gavmor.github.io`.

`.github/workflows/deploy.yml` runs on every push to `main`, on pull requests,
and by hand (`workflow_dispatch`):

| Job | What it does |
| --- | --- |
| **Unit tests and site build** | `pnpm install --frozen-lockfile`, `pnpm test` (82 cases), `pnpm build:site`, `pnpm artifact:check`, then uploads `dist/` as the Pages artifact |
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

- is missing a file the page needs (page, tokens, modules, vendored dependency,
  data, `.nojekyll`);
- holds anything outside the fixed allowlist — `docs/`, `test/`, `e2e/`,
  `data/overlay.json`, `node_modules/`, `.git/`, env files, keys, source maps,
  any dotfile other than `.nojekyll`;
- contains a private repo without the overlay's `showPrivate` opt-in, a fork, or
  a record that is out of `pushed_at` order;
- points a record outside `github.com/gavmor`;
- differs from the committed `data/repos.json`;
- contains something shaped like a credential (`ghp_…`, `github_pat_…`, an AWS
  key id, a PEM private key).

Ten cases in `test/check-artifact.test.mjs` cover it.

### One-time setup, already done

- **The repository is public.** GitHub Pages on a private repository needs a paid
  plan; the API refuses with *"Your current plan does not support GitHub Pages
  for this repository."* Nothing private was ever in the repo: no commit of
  `data/repos.json` has ever contained a private record.
- **Pages source is GitHub Actions** (`build_type: workflow`), created with
  `gh api -X POST repos/gavmor/<repo>/pages -f build_type=workflow`.
- **The site inherits the account's custom domain** (`www.gavmor.com`), so the
  canonical URL carries this repository's path on that domain, not on
  `gavmor.github.io`. To move it under its own hostname, set a custom domain in
  Settings → Pages and commit a `CNAME`; the workflow needs no change, since
  every asset reference in the page is relative.

## Data: what is excluded, by default

The page never sees a hand-written repo list. `scripts/fetch_repos.mjs` reads
`gh repo list gavmor` and applies issue #1's rules:

| Rule | Default | Opt-in |
| --- | --- | --- |
| **Private repos** | **excluded** — never named, described or linked | `overlay.repos[name].showPrivate = true`, and then only the overlay's blurb is used |
| **Forks** | **excluded** | `--include-forks` (tiles would render dimmed) |
| **Archived repos** | included only when `data/overlay.json` lists them | an overlay entry |

Today that yields 126 public, non-fork, non-archived repos out of 298 fetched
(90 private, 81 forks and 1 archived repo skipped). `data/repos.meta.json`
records the counts each run skipped, and the build gate
(`scripts/validate-data.mjs`, run by `pnpm build:site`) fails the build if a
private or forked record ever reaches `dist/`. `data/overlay.json` is the only
hand-edited data: screenshots, better blurbs, `featured`, `hidden`, live URLs.
Full contract: [docs/data.md](docs/data.md).

### This page is one of its own tiles

This repository is public, so the rule above selects it: the page draws itself
as a tile, and the drawer for it shows this README's opening paragraphs as its
excerpt. Its own metadata therefore changes with every push here, which is why
`pnpm data` is the only way to refresh the file — and why a data refresh is
committed alongside the change that made it stale.

## How the page works

No framework and no bundler. `pnpm build:site` copies the page into `dist/` and
vendors the one runtime dependency:

```
index.html                 the page: header, tile stage, legend, list, panel
src/app.mjs                loads data/repos.json, lays out the tiles, runs the interactions
src/derive.mjs             recency bands, relative dates, sizes — pure, unit-tested
src/app.css                styles, tokens only
tokens.css                 copy of docs/design-tokens.css (single source: the design spec)
lib/treemap-layout.mjs     the tested layout module, copied unchanged
vendor/d3-hierarchy.js     the ES build the import map points at
data/repos.json            the generated data the page fetches at runtime
```

The page is plain ESM: an import map maps `d3-hierarchy` to `./vendor/…`, so the
same `lib/treemap-layout.mjs` that runs under `node --test` runs in the browser
with no transform step. All geometry comes from
`layoutItems(projects, { width, height: width, gap: 4 })`, all colour from five
recency bands (`≤ 2 weeks`, `≤ 3 months`, `≤ 1 year`, `≤ 3 years`, `older`), and
`hidden` records are dropped before layout.

Tiles are variable, not a grid: the layout returns `{ item, index, x, y, w, h }`
and the renderer never assumes a uniform cell. The layout does not re-sort
either — cell `i` is always `projects[i]` — so "newest first" survives as the
reading and Prev/Next order.

Accessibility, per the design spec: the tile stage is a single tab stop with a
roving tabindex and arrow keys moving between tiles; every tile's accessible name
is `name, language, pushed <when>, public`; the list view is the screen-reader
path; the panel is a non-modal dialog that returns focus where it came from;
hover tooltips are `aria-hidden` and desktop-only; `prefers-reduced-motion`
removes the transitions and the loading shimmer.

### The build gate

`pnpm build:site` is not `cp`: `scripts/build.mjs` first runs
`validateSiteData(records, meta)` from `scripts/validate-data.mjs`, and refuses
to assemble anything if a private repo, a fork, an out-of-order or malformed
record, or a count that disagrees with `data/repos.meta.json` would reach the
page. Only after that gate does it copy the page, the modules, the data and the
vendored dependency, and write `.nojekyll`. `pnpm artifact:check` then audits the
resulting bytes (see "What `pnpm artifact:check` refuses").

### The vendored dependency

The one runtime dependency, `d3-hierarchy` 3.1.3, is not in git and not bundled.
`VENDORED` in `scripts/build.mjs` records the release (version and the registry
tarball URL), and every build copies
`node_modules/d3-hierarchy/dist/d3-hierarchy.mjs` byte for byte to
`dist/vendor/d3-hierarchy.js`, which is what the page's import map points at. The
build reads the installed package's `package.json` and fails if its version
disagrees with the table, so an unreviewed upgrade cannot reach the artifact
silently.

## Layout engine (`lib/treemap-layout.mjs`)

The pure geometry: no data fetching, no DOM, no rendering. Give it an ordered
list of items and it returns one rectangle per item, tiled as a squarified
treemap with area weighted by recency.

```js
import { layoutItems, recencyWeight, ageDaysOf } from './lib/treemap-layout.mjs';

// `projects` is already sorted newest-push-first; list position is index order.
const cells = layoutItems(projects, { width: 900, gap: 4 });

for (const cell of cells) {
  cell.item;  // the project you passed in, untouched
  cell.index; // 0-based position in the input list — always items[index]
  cell.x;     // top-left pixel corner
  cell.y;
  cell.w;     // width in px
  cell.h;     // height in px
}
```

### The weight model

Area is weighted by age:

```
w = BASE_WEIGHT + (NEWEST_WEIGHT - BASE_WEIGHT) · exp(-ageDays / RECENCY_DECAY_DAYS)
  = 1 + 5 · exp(-ageDays / 300)
```

so a project pushed today takes six times the area of one last touched years
ago, and 300 days is where a tile keeps `exp(-1) ≈ 37%` of the extra area
recency buys it. The three numbers are exported constants (`BASE_WEIGHT = 1`,
`NEWEST_WEIGHT = 6`, `RECENCY_DECAY_DAYS = 300`), and that is the entire tuning
surface. A record with no usable date is treated as the oldest (`1`), so a
missing date can never inflate a tile, and `layoutItems` takes an injectable
`now` so tests do not depend on the clock.

Exports:

| Function | Purpose |
| --- | --- |
| `layoutItems(items, { width = 1000, height = width, gap = 0, now })` | Items → `{ item, index, x, y, w, h }` cells, in input order |
| `recencyWeight(ageDays)` | Area weight: `1 + 5·exp(-ageDays / 300)`; `null` age → `1` |
| `ageDaysOf(item, now)` | Whole days from `item.ageDays`, else `item.pushed_at`; `null` if neither is usable |
| `weightOf` | Alias of `recencyWeight` |
| `BASE_WEIGHT` / `NEWEST_WEIGHT` / `RECENCY_DECAY_DAYS` | `1` / `6` / `300` |
| `DEFAULT_WIDTH` / `DEFAULT_GAP` | `1000` / `0` |

Notes:

- Area is weighted, order is not: the newest project takes ≈6× the area of the
  oldest, but cell `i` is always `items[i]`, so Prev/Next keep walking newest to
  oldest.
- `gap` is a real gutter. It is split evenly between the two tiles that meet, so
  neighbours sit exactly `gap` apart and the canvas edge stays flush. With
  `gap: 0` the cells tile the canvas exactly — no dead region anywhere.
- Coordinates are pixels from the top-left corner of a `width` × `height`
  canvas (square unless `height` is given), `x` right and `y` down. d3 can land
  a hair past an edge through floating point, so the module clamps before
  returning geometry.
- Degenerate inputs are answers, not errors: an empty list returns `[]`, a
  zero-size canvas returns zero-size cells at the origin, and one or two items
  lay out without a NaN. A non-list, a negative size, a negative gap or an
  invalid age throws instead of returning plausible garbage.
- The tiling itself is delegated to `d3-hierarchy`'s `treemap` +
  `treemapSquarify`, which keeps tiles near square by construction and fills the
  canvas exactly. What this module adds is the weight model, stable indexing,
  gutter handling and the degenerate cases the raw library answers with NaN or
  off-canvas coordinates. The comparison that led here is in
  [docs/treemap-spike.md](docs/treemap-spike.md).

## Tests

```sh
pnpm test         # node --test test/*.test.mjs scripts/*.test.mjs — 82 cases, no test dependencies
pnpm test:e2e     # Playwright, needs `pnpm build:site` first
```

Unit coverage: the treemap layout (every item placed once, input order preserved,
recency driving area, weight bounds, injectable clock, degenerate inputs, no
input mutation, documented defaults), the derived recency bands and date
wording, the data-layer rules and the README excerpt reducer, and the build gate
(a private, forked or out-of-order record fails the build).

`pnpm test:e2e` checks the things a browser has to answer: every project has a
tile in data order, tile rects match `layoutItems` for the rendered width, the
legend counts add up, no tile is private or a fork, hover shows the tooltip,
a click opens the drawer without moving a tile, `Esc` closes it and restores
focus, the steppers walk the data order, the stage is one tab stop with
arrow-key travel, the list view keeps the order, the phone layout has no
horizontal scroll, a near-miss tap opens the bottom sheet, and the dark scheme
paints. Screenshots of each state are committed in [docs/verify](docs/verify).

## Design

- [docs/design.md](docs/design.md) — the visual and interaction spec: colour bands, typography,
  tile states, tooltip, panel, keyboard model, responsive rules, empty/loading states, assumptions.
- [docs/design-tokens.css](docs/design-tokens.css) — the CSS variables the page uses (copied into `dist/tokens.css`).
- [docs/design-mock.html](docs/design-mock.html) — the static mock the page was built from.

## History

History: the page used to tile along a Hilbert curve; [docs/hilbert-spike.md](docs/hilbert-spike.md)
is the record of that, and [docs/treemap-spike.md](docs/treemap-spike.md) has the
measurements that replaced it. Both are historical records of why the curve was
dropped, not descriptions of the shipped page.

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
   §11.1 rule exists because a small tile is hard to hit *with a finger*; a
   mouse click in an empty area is left inert rather than opening a random
   project. Hover tooltips are likewise gated on a fine pointer.
6. **In list view the legend swatches are hidden** (the rows carry their own
   swatches) while the caption — count, the weighting sentence, "data as of" —
   stays.
7. **The two palest bands sit below 3:1 against the page** (2.67 and 1.88:1).
   That is the design spec's documented, mitigated deviation (§5, §17.13), not
   something this implementation introduced.
8. **Playwright gates publishing.** The browser suite is a job in
   `.github/workflows/deploy.yml`, so a page that renders but breaks the
   tooltip, the drawer or the phone sheet does not go live.

Open for Gavin (unchanged by this work): whether any private repos get described
case-study tiles, whether the 81 forks should appear dimmed, whether the archived
`traced-harness` gets an overlay entry, whether org-owned repos belong in scope,
whether the repository should be renamed now that the layout is a treemap, and
whether this page replaces or links from gavmor.github.io.
