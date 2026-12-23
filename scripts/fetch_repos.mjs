#!/usr/bin/env node
// Generates the portfolio data file from GitHub.
//
// Source of truth for the rules: gavmor/portfolio-hilbert#1 ("Data" section).
//   1. Fetch every repo owned by the user via `gh repo list`.
//   2. Drop private repos             (default; re-included only by overlay showPrivate)
//   3. Drop forks                     (default; --include-forks renders them dimmed)
//   4. Drop archived repos            (default; re-included only when the overlay lists them)
//   5. Merge the hand-curated overlay by repo name.
//   6. Sort by last push, newest first; ties broken by name. The treemap order IS this order.
//   7. Attach a plain-text README excerpt (`readme_excerpt`) for public repos only.
//   8. Attach `commits`, the commit count of the default branch, for public repos only
//      (private records carry null; an empty repo is 0). One batched GraphQL call per chunk.
//
// Usage:
//   node scripts/fetch_repos.mjs                  # write data/repos.json + data/repos.meta.json
//   node scripts/fetch_repos.mjs --check          # exit 1 if the committed data file is stale
//                                                 # (this repo's own record is not compared: it moves on every push)
//   node scripts/fetch_repos.mjs --include-forks  # include forks (flagged fork: true)
//   node scripts/fetch_repos.mjs --include-archived
//
// Needs the GitHub CLI (`gh`) authenticated as the owner: `gh auth login`.

import { execFile, execFileSync } from 'node:child_process';
import { mkdirSync, readFileSync, writeFileSync, existsSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';

import { excerptFromMarkdown, decodeReadme, countWords, MAX_WORDS } from './readme_excerpt.mjs';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');

const OWNER = process.env.GITHUB_OWNER || 'gavmor';

const LIMIT = Number(process.env.REPO_LIMIT || 1000);

/**
 * This repository: the page is a tile on its own curve, because the rule is
 * "every public repo I own". Its `pushed_at`, `size` and README excerpt move
 * with every push, which is why `--check` treats it as the one record that
 * cannot be compared (see dataDrift()).
 */
export const SELF_REPO = JSON.parse(readFileSync(join(ROOT, 'package.json'), 'utf8')).name;

const GH_FIELDS = [
  'name',
  'description',
  'primaryLanguage',
  'stargazerCount',
  'repositoryTopics',
  'createdAt',
  'pushedAt',
  'url',
  'diskUsage',
  'isPrivate',
  'isFork',
  'isArchived',
  'visibility',
  'homepageUrl',
];

// ---------------------------------------------------------------- GitHub fetch

/** Fetch every repo owned by OWNER through the GitHub CLI. */
export function fetchRepos(owner = OWNER, limit = LIMIT) {
  const out = execFileSync(
    'gh',
    ['repo', 'list', owner, '--limit', String(limit), '--json', GH_FIELDS.join(',')],
    { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 },
  );
  const repos = JSON.parse(out);
  if (repos.length >= limit) {
    throw new Error(
      `gh returned ${repos.length} repos, the requested limit. Raise REPO_LIMIT; the list may be truncated.`,
    );
  }
  return repos;
}

// ------------------------------------------------------------ pure transforms

const trimOrNull = (value) => {
  if (typeof value !== 'string') return null;
  const trimmed = value.trim();
  return trimmed === '' ? null : trimmed;
};

/** Map one `gh repo list --json` record to the portfolio record shape. */
export function normalizeRepo(raw) {
  const topics = (raw.repositoryTopics || [])
    .map((topic) => (typeof topic === 'string' ? topic : topic.name))
    .filter(Boolean)
    .sort();
  return {
    name: raw.name,
    description: trimOrNull(raw.description),
    readme_excerpt: null, // attached later by withReadmes(), public repos only
    language: raw.primaryLanguage?.name ?? null,
    stars: raw.stargazerCount ?? 0,
    commits: null, // attached later by withCommits(), public repos only
    topics,
    created_at: raw.createdAt,
    pushed_at: raw.pushedAt,
    html_url: raw.url,
    size: raw.diskUsage ?? 0, // kilobytes, as reported by GitHub
    homepage: trimOrNull(raw.homepageUrl),
    visibility: (raw.visibility || (raw.isPrivate ? 'private' : 'public')).toLowerCase(),
    fork: Boolean(raw.isFork),
    archived: Boolean(raw.isArchived),
    live_url: null,
    screenshots: [],
    featured: false,
    hidden: false,
    curated: false,
  };
}

/** Apply overlay curation to one normalized record. */
function applyOverlay(record, curated) {
  if (!curated) return record;
  return {
    ...record,
    // The overlay's own blurb wins; the API description is the fallback for public repos.
    description: trimOrNull(curated.blurb) ?? record.description,
    live_url: trimOrNull(curated.liveUrl) ?? record.live_url,
    screenshots: Array.isArray(curated.screenshots) ? curated.screenshots.slice() : record.screenshots,
    featured: Boolean(curated.featured),
    hidden: Boolean(curated.hidden),
    curated: true,
  };
}

/**
 * Select and normalize the repos that belong in the public portfolio.
 *
 * @param {object[]} rawRepos   records straight from `gh repo list --json`
 * @param {object}   options
 * @param {object}   [options.overlay]          { repos: { <name>: {...} } }
 * @param {boolean}  [options.includeForks]     forks are off by default (issue #1)
 * @param {boolean}  [options.includeArchived]  archived repos need an overlay entry by default
 */
export function selectRepos(rawRepos, { overlay = {}, includeForks = false, includeArchived = false } = {}) {
  const curatedByName = overlay.repos || {};
  const selected = [];

  for (const raw of rawRepos) {
    const curated = curatedByName[raw.name];

    // Private: never emitted unless the overlay explicitly opts in, and then only with
    // the overlay's blurb — a private repo's own description never reaches the data file.
    if (raw.isPrivate) {
      if (!curated?.showPrivate) continue;
      const record = normalizeRepo(raw);
      record.description = trimOrNull(curated.blurb);
      selected.push(applyOverlay({ ...record, visibility: 'private' }, curated));
      continue;
    }

    // Forks: off by default; when included they carry fork: true so the UI can dim them.
    if (raw.isFork && !includeForks) continue;

    // Archived: included only when the issue's rule is satisfied (overlay entry) or forced.
    if (raw.isArchived && !includeArchived && !curated) continue;

    selected.push(applyOverlay(normalizeRepo(raw), curated));
  }

  return sortRepos(selected);
}

/** Newest push first, ties broken by name — deterministic, and it is the treemap order. */
export function sortRepos(records) {
  return records.slice().sort((a, b) => {
    if (a.pushed_at !== b.pushed_at) return a.pushed_at < b.pushed_at ? 1 : -1;
    if (a.name !== b.name) return a.name < b.name ? -1 : 1;
    return 0;
  });
}

// ------------------------------------------------------------------ staleness

/** True for the record of this repository itself. */
export function isSelfRecord(record) {
  if (!record || typeof record !== 'object') return false;
  if (record.name === SELF_REPO) return true;
  return record.html_url === `https://github.com/${OWNER}/${SELF_REPO}`;
}

/** @returns {object[]} the records a fresh generation and the committed file can be compared on */
export function comparableRecords(records) {
  return (Array.isArray(records) ? records : []).filter((record) => !isSelfRecord(record));
}

/** Field names whose values differ between two records, sorted. */
function changedFields(before, after) {
  const fields = new Set([...Object.keys(before), ...Object.keys(after)]);
  return [...fields].filter((field) => serialize(before[field]) !== serialize(after[field])).sort();
}

/**
 * Compare the committed data file with a freshly generated one.
 *
 * The page's own record is dropped from both sides before comparing: its
 * `pushed_at`, `size` and README excerpt change with every push to this
 * repository, so a check that included it could never be green after a push.
 * Everything else — fields, values and the array order, which IS the curve
 * order — must match exactly.
 *
 * @param {object[]} current  parsed data/repos.json as committed
 * @param {object[]} fresh    records a fetch just produced
 * @returns {string[]} human-readable differences; empty when the data matches
 */
export function dataDrift(current, fresh) {
  const problems = [];
  const committed = Array.isArray(current) ? current : [];
  const generated = Array.isArray(fresh) ? fresh : [];

  // Presence is the one thing the exception cannot excuse: if it appeared or
  // disappeared in the emitted set, the committed file is stale about that.
  if (committed.some(isSelfRecord) !== generated.some(isSelfRecord)) {
    problems.push(`${SELF_REPO}: presence differs between the committed file and a fresh fetch`);
  }

  const before = comparableRecords(committed);
  const after = comparableRecords(generated);
  if (serialize(before) === serialize(after)) return problems;

  const afterByName = new Map(after.map((record) => [record.name, record]));
  for (const record of before) {
    const now = afterByName.get(record.name);
    if (!now) problems.push(`${record.name}: no longer in the emitted set`);
    else {
      const fields = changedFields(record, now);
      if (fields.length > 0) problems.push(`${record.name}: ${fields.join(', ')} changed`);
    }
  }
  const beforeNames = new Set(before.map((record) => record.name));
  for (const name of afterByName.keys()) {
    if (!beforeNames.has(name)) problems.push(`${name}: new repo in the emitted set`);
  }

  // Order is data: the curve order is the array order, so a pure re-sort is drift.
  if (problems.length === 0) problems.push('the curve order changed');
  return problems;
}

/** Fail loudly rather than emit a data file that breaks the issue's guarantees. */
export function validate(records) {
  const names = new Set();
  for (const [index, record] of records.entries()) {
    if (names.has(record.name)) throw new Error(`duplicate repo in output: ${record.name}`);
    names.add(record.name);
    if (record.visibility === 'private' && !record.curated) {
      throw new Error(`private repo without an overlay entry: ${record.name}`);
    }
    // A private repo's README is not public data, curated tile or not.
    if (record.visibility === 'private' && record.readme_excerpt != null) {
      throw new Error(`private repo carries a README excerpt: ${record.name}`);
    }
    if (record.readme_excerpt != null) {
      if (typeof record.readme_excerpt !== 'string' || record.readme_excerpt.trim() === '') {
        throw new Error(`repo ${record.name} has an empty README excerpt`);
      }
      const words = countWords(record.readme_excerpt);
      if (words > MAX_WORDS) {
        throw new Error(`repo ${record.name} README excerpt is ${words} words (max ${MAX_WORDS})`);
      }
    }
    if (record.visibility === 'public' || record.commits != null) {
      if (!Number.isInteger(record.commits) || record.commits < 0) {
        throw new Error(`repo ${record.name} commits must be a non-negative integer, got ${String(record.commits)}`);
      }
    }
    if (index > 0) {
      const previous = records[index - 1];
      const ordered =
        previous.pushed_at > record.pushed_at ||
        (previous.pushed_at === record.pushed_at && previous.name < record.name);
      if (!ordered) throw new Error(`output is not ordered by pushed_at desc: ${previous.name} -> ${record.name}`);
    }
    for (const field of ['name', 'created_at', 'pushed_at', 'html_url', 'visibility']) {
      if (!record[field]) throw new Error(`repo ${record.name} is missing ${field}`);
    }
  }
  return records;
}

// ------------------------------------------------------------------- readmes
//
// The click panel shows a README summary (issue #1). GitHub's REST readme
// endpoint resolves whichever README the repo actually has, so it is the only
// reliable way to fetch it; `gh` supplies the auth. Build time only — the page
// itself stays a static file load.

const README_CONCURRENCY = Number(process.env.README_CONCURRENCY || 8);

const README_RETRIES = Number(process.env.README_RETRIES || 2);

/** Network hiccups that are worth another attempt; a real failure is not. */
const TRANSIENT =
  /TLS handshake timeout|connection reset|error connecting|connection refused|dial tcp|no such host|i\/o timeout|unexpected EOF|net\/http|HTTP 50[234]|rate limit/i;

const execFileAsync = promisify(execFile);

/** `gh api repos/<owner>/<name>/readme` -> markdown text, or null when there is none. */
async function fetchReadmeText(owner, name) {
  const args = ['api', `repos/${owner}/${name}/readme`];
  for (let attempt = 0; ; attempt += 1) {
    try {
      const { stdout } = await execFileAsync('gh', args, { encoding: 'utf8', maxBuffer: 32 * 1024 * 1024 });
      return decodeReadme(JSON.parse(stdout));
    } catch (error) {
      const stderr = String(error.stderr || '').trim();
      // 404 = the repo has no README. That is a null excerpt, not a failure.
      if (/HTTP 404|Not Found/.test(stderr)) return null;
      const message = stderr || String(error.message || '').trim();
      if (attempt < README_RETRIES && TRANSIENT.test(message)) {
        await new Promise((resolve) => setTimeout(resolve, 300 * (attempt + 1)));
        continue;
      }
      throw new Error(`gh api repos/${owner}/${name}/readme failed: ${message}`);
    }
  }
}

/**
 * Fetch the raw README text for each repo name, a few at a time.
 * Results are keyed by name, so completion order cannot affect the output.
 *
 * @param {string[]} names
 * @returns {Promise<Record<string, string|null>>}
 */
export async function fetchReadmes(names, owner = OWNER, concurrency = README_CONCURRENCY) {
  const readmes = {};
  let cursor = 0;
  const worker = async () => {
    while (cursor < names.length) {
      const name = names[cursor];
      cursor += 1;
      readmes[name] = await fetchReadmeText(owner, name);
    }
  };
  await Promise.all(Array.from({ length: Math.min(concurrency, names.length) }, worker));
  return readmes;
}

/**
 * Attach `readme_excerpt` from a {name: markdown} map.
 *
 * Only public records ever receive text: a private repo's README is private
 * data even when the file itself would be readable, and `showPrivate` opts a
 * private repo in as a case-study tile, not as a source of public prose.
 *
 * @param {object[]} records  output of selectRepos()
 * @param {Record<string, string|null>} readmes
 */
export function withReadmes(records, readmes = {}) {
  return records.map((record) => {
    if (record.visibility !== 'public') return { ...record, readme_excerpt: null };
    return { ...record, readme_excerpt: excerptFromMarkdown(readmes[record.name]) };
  });
}

// ------------------------------------------------------------------- commits
//
// `commits` is the number of commits on the default branch; docs/design.md
// §18 bands it. `gh repo list` cannot report it, so it comes from GraphQL: one
// aliased `repository(...)` per repo, batched into a single `gh api graphql`
// call per chunk. An empty repo has a null `defaultBranchRef`, which is 0.

const COMMIT_CHUNK = Number(process.env.COMMIT_CHUNK || 100);

/**
 * The GraphQL document that counts commits for a chunk of repos.
 * Alias `r<i>` maps back to `names[i]`. Names are emitted as JSON string
 * literals, which are valid GraphQL string literals, so nothing is escaped by hand.
 *
 * @param {string[]} names
 * @param {string} [owner]
 * @returns {string}
 */
export function commitCountQuery(names, owner = OWNER) {
  const fields = names.map(
    (name, index) =>
      `r${index}: repository(owner: ${JSON.stringify(owner)}, name: ${JSON.stringify(name)}) ` +
      '{ defaultBranchRef { target { ... on Commit { history { totalCount } } } } }',
  );
  return `query {\n  ${fields.join('\n  ')}\n}`;
}

/**
 * Read a `commitCountQuery` response back into {name: count}.
 * A null `defaultBranchRef` (empty repo) is 0; a null repository (renamed or
 * deleted between the list and the count) is an error, never a silent 0.
 *
 * @param {string[]} names  the names the query was built from, same order
 * @param {{data?: Record<string, any>}} response
 * @returns {Record<string, number>}
 */
export function parseCommitCounts(names, response) {
  const counts = {};
  names.forEach((name, index) => {
    const repository = response?.data?.[`r${index}`];
    if (!repository) throw new Error(`GraphQL returned no repository for ${name}`);
    const total = repository.defaultBranchRef?.target?.history?.totalCount ?? 0;
    if (!Number.isInteger(total) || total < 0) {
      throw new Error(`GraphQL returned a bad commit count for ${name}: ${String(total)}`);
    }
    counts[name] = total;
  });
  return counts;
}

/**
 * Commit counts for the given repo names, chunked so no single query gets huge.
 *
 * @param {string[]} names
 * @returns {Record<string, number>}
 */
export function fetchCommitCounts(names, owner = OWNER, chunkSize = COMMIT_CHUNK) {
  const counts = {};
  for (let start = 0; start < names.length; start += chunkSize) {
    const chunk = names.slice(start, start + chunkSize);
    const out = execFileSync('gh', ['api', 'graphql', '-f', `query=${commitCountQuery(chunk, owner)}`], {
      encoding: 'utf8',
      maxBuffer: 32 * 1024 * 1024,
    });
    Object.assign(counts, parseCommitCounts(chunk, JSON.parse(out)));
  }
  return counts;
}

/**
 * Attach `commits` from a {name: count} map. Public records get a number (a
 * name missing from the map is an error, not 0); everything else gets null.
 * Array order is untouched: it is the curve order.
 *
 * @param {object[]} records  output of selectRepos()
 * @param {Record<string, number>} counts
 */
export function withCommits(records, counts = {}) {
  return records.map((record) => {
    if (record.visibility !== 'public') return { ...record, commits: null };
    if (!Object.hasOwn(counts, record.name)) throw new Error(`no commit count for public repo ${record.name}`);
    return { ...record, commits: counts[record.name] };
  });
}

// ------------------------------------------------------------------- plumbing

function readJsonIfExists(path, fallback) {
  if (!existsSync(path)) return fallback;
  return JSON.parse(readFileSync(path, 'utf8'));
}

function serialize(value) {
  return `${JSON.stringify(value, null, 2)}\n`;
}

async function main(argv) {
  const includeForks = argv.includes('--include-forks');
  const includeArchived = argv.includes('--include-archived');
  const check = argv.includes('--check');

  const overlayPath = join(ROOT, 'data', 'overlay.json');
  const overlay = readJsonIfExists(overlayPath, { repos: {} });
  const rawRepos = fetchRepos();

  // Readmes are fetched for public records only, so a private README is never
  // even read, let alone written.
  const selected = selectRepos(rawRepos, { overlay, includeForks, includeArchived });
  const publicNames = selected.filter((record) => record.visibility === 'public').map((record) => record.name);
  const readmes = await fetchReadmes(publicNames);
  const commits = fetchCommitCounts(publicNames);
  const repos = validate(withCommits(withReadmes(selected, readmes), commits));

  const counts = {
    fetched: rawRepos.length,
    private_skipped: rawRepos.filter((repo) => repo.isPrivate).length,
    forks_skipped: rawRepos.filter((repo) => !repo.isPrivate && repo.isFork && !includeForks).length,
    archived_skipped: rawRepos.filter(
      (repo) => !repo.isPrivate && !repo.isFork && repo.isArchived && !includeArchived && !overlay.repos?.[repo.name],
    ).length,
    emitted: repos.length,
    readme_excerpts: repos.filter((repo) => repo.readme_excerpt != null).length,
    readmes_missing: repos.filter((repo) => repo.readme_excerpt == null).length,
    commits_counted: repos.filter((repo) => repo.commits != null).length,
  };

  const reposPath = join(ROOT, 'data', 'repos.json');
  const metaPath = join(ROOT, 'data', 'repos.meta.json');
  const reposJson = serialize(repos);
  const metaJson = serialize({
    source: `gh repo list ${OWNER}`,
    generated_at: new Date().toISOString(),
    ordering: 'pushed_at descending, ties by name ascending',
    filters: {
      private: 'excluded (shown only when the overlay sets showPrivate: true)',
      forks: includeForks ? 'included' : 'excluded',
      archived: includeArchived ? 'included' : 'included only when the overlay lists the repo',
    },
    readme_excerpt:
      'first substantive README paragraphs, plain text, 90 words / 3 paragraphs max; public repos only',
    commits:
      'commit count of the default branch (GraphQL history.totalCount; empty repo = 0); public repos only, null otherwise',
    counts,
  });

  if (check) {
    if (!existsSync(reposPath)) {
      console.error('data/repos.json is missing — run `pnpm data`');
      process.exit(1);
    }
    let current;
    try {
      current = JSON.parse(readFileSync(reposPath, 'utf8'));
    } catch (error) {
      console.error(`data/repos.json is not valid JSON (${error.message}) — run \`pnpm data\``);
      process.exit(1);
    }
    // The self record is excluded on both sides: it moves with every push.
    const problems = dataDrift(current, repos);
    if (problems.length > 0) {
      console.error(`data/repos.json is stale — ${problems.length} difference(s) from a fresh fetch, run \`pnpm data\`:`);
      for (const problem of problems.slice(0, 10)) console.error(`  ✗ ${problem}`);
      if (problems.length > 10) console.error(`  … and ${problems.length - 10} more`);
      process.exit(1);
    }
    console.log(
      `data/repos.json is up to date (${repos.length} repos, ${counts.readme_excerpts} README excerpts; ` +
        `${SELF_REPO}'s own record is not compared — it changes with every push)`,
    );
    return;
  }

  mkdirSync(dirname(reposPath), { recursive: true });
  writeFileSync(reposPath, reposJson);
  writeFileSync(metaPath, metaJson);

  // Read the emitted file back: the summary below must describe bytes on disk.
  const written = JSON.parse(readFileSync(reposPath, 'utf8'));
  console.log(
    `wrote data/repos.json: ${written.length} repos ` +
      `(fetched ${counts.fetched}, skipped ${counts.private_skipped} private, ` +
      `${counts.forks_skipped} forks, ${counts.archived_skipped} archived), ` +
      `${written.filter((repo) => repo.readme_excerpt != null).length} with a README excerpt`,
  );
  console.log(`wrote data/repos.meta.json`);
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  main(process.argv.slice(2)).catch((error) => {
    console.error(error.message);
    process.exit(1);
  });
}
