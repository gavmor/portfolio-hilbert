// Tests for the portfolio data layer. Run with: node --test scripts/
//
// Two kinds of assertion, per issue #1's acceptance criteria:
//   1. rules proven on synthetic GitHub records (private/forks/archived/overlay/order);
//   2. the committed data/repos.json actually satisfies them.

import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

import {
  commitCountQuery,
  dataDrift,
  normalizeRepo,
  parseCommitCounts,
  selectRepos,
  sortRepos,
  validate,
  withCommits,
  withReadmes,
} from './fetch_repos.mjs';
import { countWords, MAX_WORDS } from './readme_excerpt.mjs';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');

/** Minimal `gh repo list --json` record. */
function raw(name, overrides = {}) {
  return {
    name,
    description: `${name} description`,
    primaryLanguage: { name: 'Python' },
    stargazerCount: 3,
    repositoryTopics: [{ name: 'b' }, { name: 'a' }],
    createdAt: '2020-01-01T00:00:00Z',
    pushedAt: '2024-01-01T00:00:00Z',
    url: `https://github.com/gavmor/${name}`,
    diskUsage: 128,
    isPrivate: false,
    isFork: false,
    isArchived: false,
    visibility: 'PUBLIC',
    homepageUrl: '',
    ...overrides,
  };
}

test('normalizeRepo maps GitHub fields to the portfolio record shape', () => {
  const record = normalizeRepo(raw('alpha'));
  assert.deepEqual(record, {
    name: 'alpha',
    description: 'alpha description',
    readme_excerpt: null,
    language: 'Python',
    stars: 3,
    commits: null,
    topics: ['a', 'b'],
    created_at: '2020-01-01T00:00:00Z',
    pushed_at: '2024-01-01T00:00:00Z',
    html_url: 'https://github.com/gavmor/alpha',
    size: 128,
    homepage: null,
    visibility: 'public',
    fork: false,
    archived: false,
    live_url: null,
    screenshots: [],
    featured: false,
    hidden: false,
    curated: false,
  });
});

test('normalizeRepo tolerates a repo with no description, language or topics', () => {
  const record = normalizeRepo(
    raw('bare', { description: '', primaryLanguage: null, repositoryTopics: null, homepageUrl: '' }),
  );
  assert.equal(record.description, null);
  assert.equal(record.language, null);
  assert.deepEqual(record.topics, []);
  assert.equal(record.homepage, null);
});

test('private repos are excluded by default', () => {
  const repos = selectRepos([raw('public-one'), raw('secret', { isPrivate: true, visibility: 'PRIVATE' })]);
  assert.deepEqual(repos.map((r) => r.name), ['public-one']);
});

test('a private repo without showPrivate never reaches the output', () => {
  const overlay = { repos: { secret: { blurb: 'curated', featured: true } } };
  const repos = selectRepos([raw('secret', { isPrivate: true, visibility: 'PRIVATE' })], { overlay });
  assert.deepEqual(repos, []);
});

test('showPrivate emits the overlay blurb, never the API description', () => {
  const overlay = { repos: { secret: { blurb: 'A case study.', showPrivate: true } } };
  const [repo] = selectRepos(
    [raw('secret', { isPrivate: true, visibility: 'PRIVATE', description: 'internal secrets' })],
    { overlay },
  );
  assert.equal(repo.name, 'secret');
  assert.equal(repo.visibility, 'private');
  assert.equal(repo.description, 'A case study.');
  assert.equal(repo.curated, true);
});

test('a private repo never carries a README excerpt, even when its README is readable', () => {
  const overlay = { repos: { secret: { blurb: 'A case study.', showPrivate: true } } };
  const selected = selectRepos([raw('secret', { isPrivate: true, visibility: 'PRIVATE' })], { overlay });
  // Even if the README text is handed to the attach step, it must not land on a
  // private record: a public README of a private repo is still not public data.
  const attached = withReadmes(selected, { secret: '# secret\n\nInternal architecture notes that must not ship.' });
  const [repo] = attached;
  assert.equal(repo.name, 'secret');
  assert.equal(repo.visibility, 'private');
  assert.equal(repo.readme_excerpt, null);
  assert.doesNotThrow(() => validate(attached));
});

test('validate refuses a private record that somehow carries README text', () => {
  const overlay = { repos: { secret: { blurb: 'A case study.', showPrivate: true } } };
  const [repo] = selectRepos([raw('secret', { isPrivate: true, visibility: 'PRIVATE' })], { overlay });
  assert.throws(
    () => validate([{ ...repo, readme_excerpt: 'leaked prose' }]),
    /private repo carries a README excerpt/,
  );
});

test('withReadmes attaches excerpts to public repos and null where there is no README', () => {
  const selected = selectRepos([raw('alpha'), raw('beta')]);
  const attached = withReadmes(selected, {
    alpha: '# alpha\n\nThe first paragraph that explains what alpha is for.',
    beta: null,
  });
  const byName = Object.fromEntries(attached.map((r) => [r.name, r]));
  assert.equal(byName.alpha.readme_excerpt, 'The first paragraph that explains what alpha is for.');
  assert.equal(byName.beta.readme_excerpt, null);
  // The input records are not mutated: selectRepos output stays reusable.
  assert.equal(selected[0].readme_excerpt, null);
});

test('validate refuses an excerpt over the word cap', () => {
  const [repo] = selectRepos([raw('alpha')]);
  const tooLong = Array.from({ length: MAX_WORDS + 1 }, () => 'word').join(' ');
  assert.throws(() => validate([{ ...repo, readme_excerpt: tooLong }]), /max 90/);
});

test('commitCountQuery aliases one repository() per name with the history totalCount selection', () => {
  const query = commitCountQuery(['alpha', 'we"ird'], 'gavmor');
  assert.match(query, /r0: repository\(owner: "gavmor", name: "alpha"\)/);
  assert.match(query, /r1: repository\(owner: "gavmor", name: "we\\"ird"\)/);
  assert.equal((query.match(/defaultBranchRef \{ target \{ \.\.\. on Commit \{ history \{ totalCount \} \} \} \}/g) || []).length, 2);
});

test('parseCommitCounts reads totals back by alias, and an empty repo (null defaultBranchRef) is 0', () => {
  const counts = parseCommitCounts(['alpha', 'empty', 'beta'], {
    data: {
      r0: { defaultBranchRef: { target: { history: { totalCount: 42 } } } },
      r1: { defaultBranchRef: null },
      r2: { defaultBranchRef: { target: { history: { totalCount: 1 } } } },
    },
  });
  assert.deepEqual(counts, { alpha: 42, empty: 0, beta: 1 });
});

test('parseCommitCounts refuses a missing repository or a malformed count', () => {
  assert.throws(() => parseCommitCounts(['gone'], { data: { r0: null } }), /no repository for gone/);
  assert.throws(() => parseCommitCounts(['x'], { data: {} }), /no repository for x/);
  assert.throws(
    () => parseCommitCounts(['x'], { data: { r0: { defaultBranchRef: { target: { history: { totalCount: -2 } } } } } }),
    /bad commit count for x/,
  );
});

test('withCommits attaches counts to public repos, null to private, and keeps the order', () => {
  const overlay = { repos: { secret: { blurb: 'A case study.', showPrivate: true } } };
  const selected = selectRepos(
    [
      raw('older', { pushedAt: '2023-01-01T00:00:00Z' }),
      raw('newer', { pushedAt: '2025-01-01T00:00:00Z' }),
      raw('secret', { isPrivate: true, visibility: 'PRIVATE', pushedAt: '2024-01-01T00:00:00Z' }),
    ],
    { overlay },
  );
  const attached = withCommits(selected, { older: 7, newer: 0, secret: 999 });
  assert.deepEqual(attached.map((r) => r.name), selected.map((r) => r.name));
  assert.deepEqual(attached.map((r) => r.name), ['newer', 'secret', 'older']);
  const byName = Object.fromEntries(attached.map((r) => [r.name, r]));
  assert.equal(byName.older.commits, 7);
  assert.equal(byName.newer.commits, 0);
  assert.equal(byName.secret.commits, null, 'a private record never gets a count');
  assert.equal(selected[0].commits, null, 'the input records are not mutated');
  assert.doesNotThrow(() => validate(attached));
});

test('withCommits refuses a public repo with no count rather than inventing one', () => {
  assert.throws(() => withCommits(selectRepos([raw('alpha')]), {}), /no commit count for public repo alpha/);
});

test('validate refuses a public record whose commits is missing, negative or fractional', () => {
  const [repo] = withCommits(selectRepos([raw('alpha')]), { alpha: 3 });
  assert.doesNotThrow(() => validate([repo]));
  for (const commits of [null, undefined, -1, 2.5, '3']) {
    assert.throws(() => validate([{ ...repo, commits }]), /commits must be a non-negative integer/, String(commits));
  }
});

test('forks are excluded by default and flagged when included', () => {
  const forked = raw('a-fork', { isFork: true });
  assert.deepEqual(selectRepos([raw('mine'), forked]).map((r) => r.name), ['mine']);
  const included = selectRepos([raw('mine'), forked], { includeForks: true });
  assert.deepEqual(included.map((r) => r.name).sort(), ['a-fork', 'mine']);
  assert.equal(included.find((r) => r.name === 'a-fork').fork, true);
});

test('archived repos need an overlay entry', () => {
  const archived = raw('old', { isArchived: true });
  assert.deepEqual(selectRepos([archived]), []);
  const [kept] = selectRepos([archived], { overlay: { repos: { old: { featured: true } } } });
  assert.equal(kept.name, 'old');
  assert.equal(kept.archived, true);
  assert.deepEqual(selectRepos([archived], { includeArchived: true }).map((r) => r.name), ['old']);
});

test('overlay curation adds screenshots, live URL, featured and hidden', () => {
  const overlay = {
    repos: {
      alpha: {
        blurb: 'Better blurb.',
        liveUrl: 'https://alpha.example',
        screenshots: [{ src: 'img/alpha.png', alt: 'Alpha' }],
        featured: true,
        hidden: true,
      },
    },
  };
  const [repo] = selectRepos([raw('alpha')], { overlay });
  assert.equal(repo.description, 'Better blurb.');
  assert.equal(repo.live_url, 'https://alpha.example');
  assert.deepEqual(repo.screenshots, [{ src: 'img/alpha.png', alt: 'Alpha' }]);
  assert.equal(repo.featured, true);
  assert.equal(repo.hidden, true);
  assert.equal(repo.curated, true);
});

test('output is ordered by pushed_at descending, ties by name ascending', () => {
  const repos = selectRepos([
    raw('b', { pushedAt: '2024-05-01T00:00:00Z' }),
    raw('a', { pushedAt: '2024-05-01T00:00:00Z' }),
    raw('newest', { pushedAt: '2025-01-01T00:00:00Z' }),
    raw('oldest', { pushedAt: '2013-10-27T04:45:29Z' }),
  ]);
  assert.deepEqual(repos.map((r) => r.name), ['newest', 'a', 'b', 'oldest']);
});

test('sortRepos is stable and does not depend on input order', () => {
  const records = ['x', 'y', 'z'].map((name, index) => ({
    name,
    pushed_at: `2024-01-0${index + 1}T00:00:00Z`,
  }));
  const forward = sortRepos(records).map((r) => r.name);
  const backward = sortRepos(records.slice().reverse()).map((r) => r.name);
  assert.deepEqual(forward, ['z', 'y', 'x']);
  assert.deepEqual(backward, forward);
});

test('validate rejects duplicate names and misordered output', () => {
  const ok = withCommits(selectRepos([raw('a'), raw('b')]), { a: 1, b: 2 });
  assert.doesNotThrow(() => validate(ok));
  assert.throws(() => validate([ok[1], ok[0]]), /not ordered/);
  assert.throws(() => validate([ok[0], { ...ok[0] }]), /duplicate/);
});

test('committed data/repos.json holds only public, non-fork repos, newest push first', () => {
  const repos = JSON.parse(readFileSync(join(ROOT, 'data', 'repos.json'), 'utf8'));
  assert.ok(Array.isArray(repos), 'data/repos.json must be a JSON array');
  assert.ok(repos.length > 0, 'data/repos.json is empty');

  for (const repo of repos) {
    assert.equal(repo.visibility, 'public', `${repo.name} is not public`);
    assert.equal(repo.fork, false, `${repo.name} is a fork`);
    assert.equal(repo.archived, false, `${repo.name} is archived without an overlay entry`);
    assert.deepEqual(
      Object.keys(repo).sort(),
      [
        'archived',
        'commits',
        'created_at',
        'curated',
        'description',
        'featured',
        'fork',
        'hidden',
        'homepage',
        'html_url',
        'language',
        'live_url',
        'name',
        'pushed_at',
        'readme_excerpt',
        'screenshots',
        'size',
        'stars',
        'topics',
        'visibility',
      ].sort(),
      `${repo.name} has an unexpected field set`,
    );
    // readme_excerpt: null when the repo has no README, otherwise plain prose.
    if (repo.readme_excerpt !== null) {
      const excerpt = repo.readme_excerpt;
      assert.equal(typeof excerpt, 'string', `${repo.name} readme_excerpt is not a string`);
      assert.ok(countWords(excerpt) > 0, `${repo.name} has an empty readme_excerpt`);
      assert.ok(
        countWords(excerpt) <= MAX_WORDS,
        `${repo.name} readme_excerpt is ${countWords(excerpt)} words (max ${MAX_WORDS})`,
      );
      assert.doesNotMatch(
        excerpt,
        /\]\(|`|```|&nbsp;|<\/?(?:p|div|img|a|br|span|code|pre|table|ul|ol|li|h[1-6]|blockquote)\b|^#/im,
        `${repo.name} readme_excerpt leaked markup`,
      );
      assert.doesNotMatch(excerpt, /[ \t]{2,}|\n{3,}/, `${repo.name} readme_excerpt has un-collapsed whitespace`);
      assert.ok(excerpt.split('\n\n').length <= 3, `${repo.name} readme_excerpt has more than 3 paragraphs`);
      assert.ok((excerpt.match(/…/g) || []).length <= 1, `${repo.name} readme_excerpt has more than one ellipsis`);
    }
    assert.equal(repo.html_url, `https://github.com/gavmor/${repo.name}`);
    assert.ok(!Number.isNaN(Date.parse(repo.pushed_at)), `${repo.name} has a bad pushed_at`);
    assert.ok(!Number.isNaN(Date.parse(repo.created_at)), `${repo.name} has a bad created_at`);
  }

  // The ordering the treemap layout depends on.
  for (let i = 1; i < repos.length; i += 1) {
    const previous = repos[i - 1];
    const current = repos[i];
    const ordered =
      previous.pushed_at > current.pushed_at ||
      (previous.pushed_at === current.pushed_at && previous.name < current.name);
    assert.ok(ordered, `tiles are not ordered by pushed_at desc: ${previous.name} -> ${current.name}`);
  }
});

// ------------------------------------------------- data:check and the self record
//
// The page lists its own repo (the rule is "every public repo I own"), and a
// push to this repo moves that record's pushed_at, size and README excerpt.
// `--check` must stay green after a push, so those changes are ignored while
// every other difference still fails.

const SELF = 'portfolio-hilbert';

const committedData = () => JSON.parse(readFileSync(join(ROOT, 'data', 'repos.json'), 'utf8'));

const copyOf = (records) => JSON.parse(JSON.stringify(records));

test("data:check is green when only this repo's own record moved", () => {
  const current = committedData();
  const self = current.find((record) => record.name === SELF);
  assert.ok(self, `data/repos.json should list ${SELF}: the rule is every public repo`);

  // A push moves exactly these fields, on exactly this record.
  const fresh = copyOf(current);
  const moved = fresh.find((record) => record.name === SELF);
  moved.pushed_at = new Date(Date.parse(self.pushed_at) + 180_000).toISOString();
  moved.size = self.size + 2669;
  moved.readme_excerpt = 'A shorter README, as it would be after an edit to this file.';

  assert.deepEqual(dataDrift(current, fresh), []);
});

test('data:check still fails on real drift in another repo', () => {
  const current = committedData();
  const other = current.find((record) => record.name !== SELF);
  const fresh = copyOf(current);
  fresh.find((record) => record.name === other.name).stars += 1;
  assert.deepEqual(dataDrift(current, fresh), [`${other.name}: stars changed`]);
});

test('data:check fails when a repo leaves or joins the emitted set', () => {
  const current = committedData();
  const other = current.find((record) => record.name !== SELF);

  const gone = copyOf(current).filter((record) => record.name !== other.name);
  assert.deepEqual(dataDrift(current, gone), [`${other.name}: no longer in the emitted set`]);

  const joined = copyOf(current);
  joined.push({ ...other, name: 'brand-new-repo', html_url: 'https://github.com/gavmor/brand-new-repo' });
  assert.deepEqual(dataDrift(current, joined), ['brand-new-repo: new repo in the emitted set']);
});

test('data:check treats a pure re-sort as drift: the array order IS the curve order', () => {
  const current = committedData();
  assert.deepEqual(dataDrift(current, copyOf(current).reverse()), ['the curve order changed']);
});

test("data:check notices when the page's own repo appears or disappears", () => {
  const current = committedData();
  const withoutSelf = current.filter((record) => record.name !== SELF);
  const problems = dataDrift(current, withoutSelf);
  assert.equal(problems.length, 1);
  assert.match(problems[0], /presence differs/);
  // The other direction must fail too.
  assert.match(dataDrift(withoutSelf, current).join('\n'), /presence differs/);
});
