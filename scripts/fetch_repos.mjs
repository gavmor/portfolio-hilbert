#!/usr/bin/env node
// Generates the portfolio data file from GitHub.
//
// Source of truth for the rules: gavmor/portfolio-hilbert#1 ("Data" section).
//   1. Fetch every repo owned by the user via `gh repo list`.
//   2. Drop private repos             (default; re-included only by overlay showPrivate)
//   3. Drop forks                     (default; --include-forks renders them dimmed)
//   4. Drop archived repos            (default; re-included only when the overlay lists them)
//   5. Merge the hand-curated overlay by repo name.
//   6. Sort by last push, newest first; ties broken by name. The curve order IS this order.
//
// Usage:
//   node scripts/fetch_repos.mjs                  # write data/repos.json + data/repos.meta.json
//   node scripts/fetch_repos.mjs --check          # exit 1 if the committed data file is stale
//   node scripts/fetch_repos.mjs --include-forks  # include forks (flagged fork: true)
//   node scripts/fetch_repos.mjs --include-archived
//
// Needs the GitHub CLI (`gh`) authenticated as the owner: `gh auth login`.

import { execFileSync } from 'node:child_process';
import { mkdirSync, readFileSync, writeFileSync, existsSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const OWNER = process.env.GITHUB_OWNER || 'gavmor';
const LIMIT = Number(process.env.REPO_LIMIT || 1000);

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
    language: raw.primaryLanguage?.name ?? null,
    stars: raw.stargazerCount ?? 0,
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

/** Newest push first, ties broken by name — deterministic, and it is the curve order. */
export function sortRepos(records) {
  return records.slice().sort((a, b) => {
    if (a.pushed_at !== b.pushed_at) return a.pushed_at < b.pushed_at ? 1 : -1;
    if (a.name !== b.name) return a.name < b.name ? -1 : 1;
    return 0;
  });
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

// ------------------------------------------------------------------- plumbing

function readJsonIfExists(path, fallback) {
  if (!existsSync(path)) return fallback;
  return JSON.parse(readFileSync(path, 'utf8'));
}

function serialize(value) {
  return `${JSON.stringify(value, null, 2)}\n`;
}

function main(argv) {
  const includeForks = argv.includes('--include-forks');
  const includeArchived = argv.includes('--include-archived');
  const check = argv.includes('--check');

  const overlayPath = join(ROOT, 'data', 'overlay.json');
  const overlay = readJsonIfExists(overlayPath, { repos: {} });
  const rawRepos = fetchRepos();

  const repos = validate(
    selectRepos(rawRepos, { overlay, includeForks, includeArchived }),
  );

  const counts = {
    fetched: rawRepos.length,
    private_skipped: rawRepos.filter((repo) => repo.isPrivate).length,
    forks_skipped: rawRepos.filter((repo) => !repo.isPrivate && repo.isFork && !includeForks).length,
    archived_skipped: rawRepos.filter(
      (repo) => !repo.isPrivate && !repo.isFork && repo.isArchived && !includeArchived && !overlay.repos?.[repo.name],
    ).length,
    emitted: repos.length,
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
    counts,
  });

  if (check) {
    const current = existsSync(reposPath) ? readFileSync(reposPath, 'utf8') : '';
    if (current !== reposJson) {
      console.error('data/repos.json is stale — run `node scripts/fetch_repos.mjs`');
      process.exit(1);
    }
    console.log(`data/repos.json is up to date (${repos.length} repos)`);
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
      `${counts.forks_skipped} forks, ${counts.archived_skipped} archived)`,
  );
  console.log(`wrote data/repos.meta.json`);
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  main(process.argv.slice(2));
}
