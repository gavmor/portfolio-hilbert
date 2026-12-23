# portfolio-hilbert

Every project as a tile on a squarified treemap: area is the project's
commit-count band (five steps), colour is its primary language. A static page
rendered from generated data, deployed to GitHub Pages.

Source of truth for the build: [issue #1](https://github.com/gavmor/portfolio-hilbert/issues/1).

![The portfolio at 1280px](docs/verify/01-desktop-tiles.png)

## What the page encodes

| Channel | Meaning | Where it comes from |
| --- | --- | --- |
| **Size** (tile area) | The project's **commit-count band**: `≤ 2`, `3–5`, `6–13`, `14–37`, `38+` commits, area weights 1–5 | `commits` in `data/repos.json`, banded by `lib/commit-bands.mjs` |
| **Colour** | The project's **primary language**: the 8 most common languages get a colour each, the long tail is `Other`, a repo with no language is `Unknown` | `language` in `data/repos.json`, categorised by `languageCategories()` in `src/derive.mjs` |
| **Order** | Newest push first (`pushed_at` descending). Prev/Next, the arrow keys and the list view all follow it | `data/repos.json` is written already sorted and never re-sorted |

Colour is never the only carrier: every tile and list row has the accessible
name `name, language, commit band, pushed <when>, visibility`, and the same
words appear in the tooltip, the panel, the live-region announcements and the
two legends (a language key and a five-step size key). The push date is shown as
information only; it no longer drives size or colour.

The data file carries `commits` on every public record: the commit count of the
default branch (one batched `gh api graphql` call per 100 repos), `null` for an
opted-in private record. To refresh it, with `gh` authenticated:

```sh
pnpm data           # re-fetch repos, README excerpts and commit counts
pnpm test           # the rules and the committed file
pnpm build:site && pnpm test:e2e
```

The band edges are frozen quantiles (`lib/commit-bands.mjs`), so a refresh
moves a project between bands only when its own count crosses an edge. Language
colours are rank-based (`--lang-1` is the most common language), so a refresh
can re-colour a language if the ranking changes; the legend always states the
mapping. Field details: [docs/data.md](docs/data.md).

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
| `pnpm test` | Unit tests: treemap geometry, derivations, data rules, the build gate |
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

`.github/workflows/deploy.yml` runs on every push to `main`, nightly at 10:00 UTC, on pull requests,
and by hand (`workflow_dispatch`):

| Job | What it does |
| --- | --- |
| **Unit tests and site build** | `pnpm install --frozen-lockfile`, `pnpm test`, `pnpm build:site`, `pnpm artifact:check`, then uploads `dist/` as the Pages artifact |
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
or leaving the set, a re-ordering of the grid — still fails it. `pnpm data`
still writes the self record's current values: the exception is in the check,
not in the data.

## How the page works

No framework and no bundler. `pnpm build:site` copies the page into `dist/` and
vendors the one runtime dependency:

```
index.html                 the page: header, tile stage, legend, list, panel
favicon.ico, favicon.svg   the site icon (a 2×2 treemap on ink)
src/app.mjs                loads data/repos.json, lays out the tiles, runs the interactions
src/derive.mjs             commit bands, language categories, relative dates, sizes — pure, unit-tested
src/app.css                styles, tokens only
tokens.css                 copy of docs/design-tokens.css (single source: the design spec)
lib/treemap-layout.mjs     the tested layout module, copied unchanged
lib/commit-bands.mjs       the five commit bands (edges, labels, area weights), copied unchanged
vendor/d3-hierarchy.js     the ES build the import map points at
data/repos.json            the generated data the page fetches at runtime
```

The page is plain ESM: an import map maps `d3-hierarchy` to `./vendor/…`, so the
same `lib/treemap-layout.mjs` that runs under `node --test` runs in the browser
with no transform step. All geometry comes from `layoutItems(projects, { width,
gap: 4 })`, all colour from the language palette in the design tokens
(`--lang-1…8`, `--lang-other`, `--lang-unknown`, keyed by
`languageCategories()` in `src/derive.mjs`), and `hidden` records are dropped
before layout.

The palette is not typed by hand: `scripts/palette.mjs` derives it from d3's
`schemeTableau10` (d3-scale-chromatic, a dev dependency), fits each hue's
lightness so labels read at 4.5:1 and tiles stand off the page at 3:1 in both
schemes, and splices the result into `docs/design-tokens.css`.

```sh
pnpm palette         # print the generated blocks
pnpm palette:write   # rewrite the marked blocks in docs/design-tokens.css
```

Accessibility, per the design spec: the grid is a single tab stop with a roving
tabindex and arrow keys moving between tiles; every tile's accessible name is
`name, language, commit band, pushed <when>, visibility`; the list view is the screen-reader path;
the panel is a non-modal dialog that returns focus where it came from; hover
tooltips are `aria-hidden` and desktop-only; `prefers-reduced-motion` removes the
transitions and the loading shimmer.

## Layout engine (`lib/treemap-layout.mjs`)

The pure geometry: no data fetching, no DOM, no rendering. Give it an ordered
list of items and it returns one rectangle per item, tiled as a squarified
treemap with area set by each item's commit-count band (five quantised steps,
`lib/commit-bands.mjs`, docs/design.md §18).

```js
import { layoutItems, weightOf } from './lib/treemap-layout.mjs';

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

Exports:

| Function | Purpose |
| --- | --- |
| `layoutItems(items, { width = 1000, height = width, gap = 0 })` | Items → `{ item, index, x, y, w, h }` cells, in input order |
| `weightOf(item)` | Area weight `1`–`5` of `item.commits`'s band; `0`, `null` or a missing count is weight `1` |
| `commitsOf(item)` | `item.commits` if it is a non-negative integer, else `null` |
| `BASE_WEIGHT` / `MAX_WEIGHT` | The lightest and busiest band weights: `1`, `5` |
| `DEFAULT_WIDTH` / `DEFAULT_GAP` | `1000` / `0` |

Notes:

- Area is quantised, order is not: tiles come in five areas (weights 1–5 for
  the bands in `lib/commit-bands.mjs`; exactly five distinct areas at `gap: 0`),
  but cell `i` is always `items[i]`, so Prev/Next keep walking newest to
  oldest. The layout never re-sorts, and push date does not affect size.
- `gap` is a real gutter. It is split evenly between the two tiles that meet, so
  neighbours sit exactly `gap` apart and the canvas edge stays flush. With
  `gap: 0` the cells tile the canvas exactly (no empty cells, no dead region).
- Degenerate inputs are answers, not errors: an empty list returns `[]`, a
  zero-width canvas returns zero-size cells at the origin, and one or two items
  lay out without a NaN. A non-list, a negative size or a negative gap throws
  instead of returning plausible garbage.
- Geometry is delegated to [`d3-hierarchy`](https://www.npmjs.com/package/d3-hierarchy)
  3.1.3's `treemap` + `treemapSquarify`, not hand-rolled (issue #1). It replaced
  the earlier Hilbert-curve tiling, which needed `4^4 = 256` cells for 126
  projects and left 49% of the canvas empty; the comparison is in
  [docs/treemap-spike.md](docs/treemap-spike.md).

## Tests

```sh
pnpm test         # node --test test/*.test.mjs scripts/*.test.mjs — no test dependencies
pnpm test:e2e     # Playwright, needs `pnpm build:site` first
```

Unit coverage: the treemap geometry (fill, overlap, order, commit-band
weighting, degenerate counts), the derivations (commit bands, language
categories, date wording), the language palette (the committed tokens equal what
`scripts/palette.mjs` derives; every fill reads its label at 4.5:1 and the page
at 3:1 in both schemes; fills are told apart; `Other` and `Unknown` differ), the
data-layer
rules, the `data:check` staleness rule (this repo's own record is ignored,
everything else must match), the build gate (a private, forked or out-of-order
record fails the build), the vendored dependency (import map, pin and ESM build
agree) and the artifact allowlist.

`pnpm test:e2e` checks the things a browser has to answer: every project has a
tile in data order, tile rects match `layoutItems` for the rendered width, the
legend counts add up and the legend, tiles, list rows and panel all state the
language and commit band in text, tile paint matches the legend in light and
dark with label and page contrast asserted from computed styles, no tile is
private or a fork, hover shows the tooltip,
a click opens the drawer without moving a tile, `Esc` closes it and restores
focus, the steppers walk the data order (`pushed_at` descending, checked against the raw data file), the grid is one tab stop with arrow-key
travel, the list view keeps the order, the phone layout has no horizontal
scroll, a near-miss tap opens the bottom sheet, and the dark scheme paints.
The four acceptance screenshots — desktop, hover, drawer, phone — plus a light
and a dark full-page shot of the language colours are committed in
[docs/verify](docs/verify).

## Design

- [docs/design.md](docs/design.md) — the visual and interaction spec: language colour palette, typography,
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
6. **In list view the size key is hidden** (there is no canvas) while the
   language key stays, because the row swatches are coloured by it. The
   "137 projects · tile area is …" caption stays too.
7. **Palette slots are rank-based.** `--lang-N` is the N-th most common language
   in the current data, so a language's colour can change when a refresh moves
   the ranking; the legend always states the mapping. Eight named languages is
   the cap (`TOP_LANGUAGE_COUNT`, asserted against the palette's slot count).
8. **Playwright was a dev dependency but not a CI gate in that change.** Resolved
   by the deploy workflow: the browser suite now gates publishing (job "Browser
   verification" in `.github/workflows/deploy.yml`). Metered minutes are no
   longer a constraint — standard runners are unmetered for public repositories.

Open for Gavin (unchanged by this work): whether any private repos get described
case-study tiles, whether the 82 forks should appear dimmed, whether the archived
`traced-harness` gets an overlay entry, whether org-owned repos belong in scope,
and whether this page replaces or links from gavmor.github.io.
