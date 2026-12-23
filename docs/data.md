# Data layer

The page loads `data/repos.json`: one record per project, ordered by last push, newest first.
That order is the Hilbert curve order — do not re-sort it at render time.

Source of the rules: [issue #1](https://github.com/gavmor/portfolio-hilbert/issues/1).

## Refresh

```sh
gh auth status            # the fetch shells out to the authenticated gh CLI
node scripts/fetch_repos.mjs
pnpm test                 # rules + the committed file
```

`pnpm data` regenerates the file, including each public repo's `commits` (one batched GraphQL call per 100 repos, via `gh api graphql`); `pnpm test` runs the suite (see `package.json`).

Flags: `--include-forks` (forks carry `fork: true` so the UI can dim them), `--include-archived`,
`--check` (exit 1 if the committed file no longer matches GitHub — useful in CI).

**`--check` and this repository's own record.** The page lists itself (it is a public repo of
Gavin's), so `data/repos.json` carries a `portfolio-hilbert` record whose `pushed_at`, `size` and
README excerpt change with every push. `--check` drops that record from both the committed file and
the fresh fetch before comparing: a push never makes the check red, while another repo's metadata, a
repo joining or leaving the emitted set, or a changed curve order still fails it. The record's
presence is still compared, so the check notices if the page stops (or starts) listing itself.
`pnpm data` writes the record's current values; only the comparison ignores it.

## Filters applied

Ordered defaults, applied by `scripts/fetch_repos.mjs`. The issue leaves the first two to Gavin;
these are the issue's own stated defaults:

| Rule | Default | Opt-in |
| --- | --- | --- |
| Private repos | excluded, always | `overlay.repos[name].showPrivate = true` — then only the overlay's blurb is emitted, never the API description **or the README excerpt** |
| Forks | excluded | `--include-forks` |
| Archived repos | included only when the overlay lists them | `--include-archived` |

`data/repos.meta.json` records the counts each run actually skipped, so a reviewer can check the
guarantee without re-deriving it. At the time of writing: fetched 298, of which 90 private, 82 forks
(81 of them public, 1 already excluded as private) and 2 archived. That leaves 127 public non-fork
repos, minus the one archived repo inside them (`traced-harness`) → **126 emitted**, 107 of them with
a README excerpt. The other 19 are honest nulls: 16 repos have no README at all, 2 have an empty one,
and 1 (`calibridge`) has a README that is nothing but a fenced CLI help dump — no prose to summarise.
Verified against the raw `gh repo list` output: the emitted set is exactly public ∧ ¬fork ∧ ¬archived,
with no duplicates.

## Record shape

| Field | Type | Meaning |
| --- | --- | --- |
| `name` | string | repo name, the overlay's merge key |
| `description` | string \| null | API description, replaced by the overlay blurb when curated |
| `readme_excerpt` | string \| null | plain-text README summary for the panel; `null` when the repo has no usable prose, and **always `null` for private repos** (see below) |
| `language` | string \| null | primary language |
| `stars` | number | stargazers |
| `commits` | number \| null | commits on the default branch (GraphQL `history.totalCount`, one batched `gh api graphql` call per 100 repos); `0` for an empty repo; non-negative integer on every public record, `null` for a private (`showPrivate`) record. Banded by `lib/commit-bands.mjs` (design §18) |
| `topics` | string[] | sorted topic names |
| `created_at`, `pushed_at` | string | ISO-8601 UTC; `pushed_at` drives order only (and the "pushed …" text); it does not affect size or colour |
| `html_url` | string | repo URL |
| `size` | number | kilobytes, GitHub's `diskUsage` |
| `homepage` | string \| null | GitHub's homepage field |
| `visibility` | `"public"` \| `"private"` | private only with `showPrivate` |
| `fork`, `archived` | boolean | always `false` in the default output |
| `live_url` | string \| null | overlay |
| `screenshots` | `{src, alt}[]` | overlay |
| `featured`, `hidden` | boolean | overlay; the renderer decides what to do with them |
| `curated` | boolean | true when the overlay touched this record |

Date-relative values (`days since push`, "pushed 3 months ago") are deliberately **not** in the data file:
they are a function of the build date and would make every refresh a noisy diff. Compute them at
render time from `pushed_at`.

## README excerpt

Issue #1 asks the click panel for a README summary. `readme_excerpt` is that summary, produced at
build time — the page never calls GitHub.

**How it is fetched.** `gh api repos/gavmor/<name>/readme` (build time only, authenticated `gh`). The
endpoint resolves whichever README the repo actually has (`README.md`, `README.rst`, …), which a
`HEAD:README.md` guess would miss. The base64 body is decoded; a 404 means the repo has no README and
yields `null`. The calls run eight at a time — `README_CONCURRENCY` overrides that — and a transient
network failure is retried twice (`README_RETRIES`) before the build fails loudly. Results are keyed
by repo name, so completion order cannot affect the output.

**How it is reduced** (`scripts/readme_excerpt.mjs`, pure and unit-tested):

1. Drop HTML comments and fenced code, then split into paragraph blocks on blank lines. An ATX or
   setext heading starts a new block even when the author left the blank line out, so
   `# title` glued to its intro does not take the intro with it.
2. Skip anything that is not prose: headings, lists, tables, horizontal rules, HTML blocks, indented
   code, caption lines under images, and lines whose prose is interleaved with raw HTML (`<p>`,
   `<img>`, `<div>`). Blockquoted paragraphs are prose and are kept, minus the `>` markers and GitHub
   alert labels. Markup that only *looks* like a tag — `fabric:<TAB>`, `<filename>`, `a < 75%` — is
   kept as text, because it is text.
3. Rewrite inline markdown: images and badges go entirely, links keep their text, inline code keeps
   its content verbatim, entities (`&nbsp;`, `&amp;`) are decoded, and hard-wrapped lines are joined.
4. Keep the first substantive paragraphs (at least three words each, which drops lone badges), up to
   **3 paragraphs and 90 words**. A cut is marked with a single ` …` and nothing else. A paragraph
   that is short and ends in `:` introduced a list or table the excerpt drops, so it is skipped when
   real prose follows and has its colon trimmed when it is all there is; a paragraph that starts
   lowercase — the tail of a sentence split by a code block — is skipped for the same reason.
5. Paragraphs are separated by a blank line, so the renderer can size them (`\n\n`).

`null` when the repo has no README, an empty one, or one with no prose in it. Determinism matters:
the reducer is a pure function of the README text, so `pnpm data:check` fails only when the repos
actually changed.

**Private repos never get one.** A public README inside a private repo is still private data, so the
rule that keeps a private repo's description out of the build covers the excerpt too: `withReadmes()`
only ever attaches text to `visibility: "public"` records, `validate()` throws if a private record
carries one, and `scripts/fetch_repos.test.mjs` asserts both.

The panel side is specced in [design.md](design.md) §9: render the README section only when
`readme_excerpt` is present, and link to the repo's README with `Read the README ↗`.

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
