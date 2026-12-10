# Data layer

The page loads `data/repos.json`: one record per project, ordered by last push, newest first.
That order is the Hilbert curve order — do not re-sort it at render time.

Source of the rules: [issue #1](https://github.com/gavmor/portfolio-hilbert/issues/1).

## Refresh

```sh
gh auth status            # the fetch shells out to the authenticated gh CLI
node scripts/fetch_repos.mjs
node --test scripts/      # rules + committed file
```

`pnpm data` regenerates the file, `pnpm test` runs the suite (see `package.json`).

Flags: `--include-forks` (forks carry `fork: true` so the UI can dim them), `--include-archived`,
`--check` (exit 1 if the committed file no longer matches GitHub — useful in CI).

## Filters applied

Ordered defaults, applied by `scripts/fetch_repos.mjs`. The issue leaves the first two to Gavin;
these are the issue's own stated defaults:

| Rule | Default | Opt-in |
| --- | --- | --- |
| Private repos | excluded, always | `overlay.repos[name].showPrivate = true` — then only the overlay's blurb is emitted, never the API description |
| Forks | excluded | `--include-forks` |
| Archived repos | included only when the overlay lists them | `--include-archived` |

`data/repos.meta.json` records the counts each run actually skipped, so a reviewer can check the
guarantee without re-deriving it. At the time of writing: fetched 298, of which 91 private, 82 forks
(81 of them already excluded as private) and 2 archived. That leaves 126 public non-fork repos, minus
the one archived repo inside them (`traced-harness`) → **125 emitted**. Verified against the raw
`gh repo list` output: the emitted set is exactly public ∧ ¬fork ∧ ¬archived, with no duplicates.

## Record shape

| Field | Type | Meaning |
| --- | --- | --- |
| `name` | string | repo name, the overlay's merge key |
| `description` | string \| null | API description, replaced by the overlay blurb when curated |
| `language` | string \| null | primary language |
| `stars` | number | stargazers |
| `topics` | string[] | sorted topic names |
| `created_at`, `pushed_at` | string | ISO-8601 UTC; `pushed_at` drives order and colour |
| `html_url` | string | repo URL |
| `size` | number | kilobytes, GitHub's `diskUsage` |
| `homepage` | string \| null | GitHub's homepage field |
| `visibility` | `"public"` \| `"private"` | private only with `showPrivate` |
| `fork`, `archived` | boolean | always `false` in the default output |
| `live_url` | string \| null | overlay |
| `screenshots` | `{src, alt}[]` | overlay |
| `featured`, `hidden` | boolean | overlay; the renderer decides what to do with them |
| `curated` | boolean | true when the overlay touched this record |

Recency-based values (`days since push`, colour stops) are deliberately **not** in the data file:
they are a function of the build date and would make every refresh a noisy diff. Compute them at
render time from `pushed_at`.

## Overlay

`data/overlay.json` is the only hand-edited data, keyed by repo name:

```json
{
  "repos": {
    "traced-harness-teaser": {
      "blurb": "One better line than the API description.",
      "screenshots": [{ "src": "img/x.png", "alt": "..." }],
      "featured": true,
      "liveUrl": "https://example.com",
      "showPrivate": false
    }
  }
}
```

An entry also opts an archived repo back in, per issue #1. A **private** repo keyed with
`showPrivate: true` is emitted with the overlay blurb only; its API description never reaches the
data file.

## Open questions (Gavin's to answer)

1. **Private repos** — exclude (current default), or case-study tiles for a chosen few? A tile needs
   `showPrivate: true` plus a blurb that does not leak anything.
2. **Forks** — exclude (current default) or include dimmed? 82 of 298 repos are forks, so including
   them changes the curve's density a lot.
3. **Archived** — the issue says archived repos count only when the overlay lists them, which today
   drops `traced-harness` (archived Oct 2026, 779 KB, Python). Keep it out, or add an overlay entry?
4. **Scope of "every one of Gavin's projects"** — `gh repo list gavmor` returns only repos *owned*
   by the user account. Repos owned by an org where he is a member are not in this data set. Should
   they be?
5. **`hidden` / `featured`** — the data layer emits both; who filters `hidden` (build step or
   renderer) is a layout/integration decision.
