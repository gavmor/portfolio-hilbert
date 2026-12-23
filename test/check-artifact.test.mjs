import test from 'node:test';
import assert from 'node:assert/strict';

import { checkArtifact, REQUIRED } from '../scripts/check-artifact.mjs';

/** A minimal, passing artifact. */
const files = [...REQUIRED];

const record = (overrides = {}) => ({
  name: 'demo',
  description: 'a demo repo',
  language: 'JavaScript',
  commits: 12,
  pushed_at: '2026-12-09T00:00:00Z',
  created_at: '2026-01-01T00:00:00Z',
  html_url: 'https://github.com/gavmor/demo',
  visibility: 'public',
  fork: false,
  archived: false,
  screenshots: [],
  curated: false,
  ...overrides,
});

const check = (overrides = {}) => checkArtifact({ files, records: [record()], texts: {}, ...overrides });

test('a clean artifact passes', () => {
  const verdict = check();
  assert.deepEqual(verdict.problems, []);
  assert.equal(verdict.ok, true);
  assert.equal(verdict.count, 1);
});

test('a missing required file fails', () => {
  const verdict = check({ files: files.filter((file) => file !== 'data/repos.json') });
  assert.equal(verdict.ok, false);
  assert.match(verdict.problems.join('\n'), /missing from the artifact: data\/repos.json/);
});

test('an entry outside the allowlist fails (docs, tests, the overlay)', () => {
  for (const extra of ['docs/data.md', 'test/derive.test.mjs', 'e2e/portfolio.spec.mjs', 'data/overlay.json', 'node_modules/d3-hierarchy/index.js']) {
    const verdict = check({ files: [...files, extra] });
    assert.equal(verdict.ok, false, `${extra} should be refused`);
  }
});

test('dotfiles are refused except .nojekyll', () => {
  assert.equal(check({ files: [...files, '.env'] }).ok, false);
  assert.equal(check({ files: [...files, 'src/.env.local'] }).ok, false);
  assert.equal(check({ files: [...files, '.github/workflows/deploy.yml'] }).ok, false);
  // .nojekyll is required, so it is already in `files` and must not trip the rule.
  assert.equal(check().ok, true);
});

test('a private record without the overlay opt-in fails', () => {
  const verdict = check({ records: [record({ visibility: 'private' })] });
  assert.equal(verdict.ok, false);
  assert.match(verdict.problems.join('\n'), /private repo/);
});

test('a record pointing outside github.com/gavmor fails', () => {
  const verdict = check({ records: [record({ html_url: 'https://example.com/demo' })] });
  assert.equal(verdict.ok, false);
  assert.match(verdict.problems.join('\n'), /not a github\.com\/gavmor repo/);
});

test('a forked record fails', () => {
  const verdict = check({ records: [record({ fork: true })] });
  assert.equal(verdict.ok, false);
  assert.match(verdict.problems.join('\n'), /forked repo/);
});

test('records out of pushed_at order fail', () => {
  const older = record({ name: 'older', pushed_at: '2026-01-01T00:00:00Z' });
  const newer = record({ name: 'newer', pushed_at: '2026-12-01T00:00:00Z' });
  const verdict = check({ records: [older, newer] });
  assert.equal(verdict.ok, false);
  assert.match(verdict.problems.join('\n'), /order broken/);
});

test('a credential-shaped string in a published file fails', () => {
  const token = `ghp_${'A'.repeat(24)}`;
  const verdict = check({ texts: { 'src/app.mjs': `const token = '${token}';` } });
  assert.equal(verdict.ok, false);
  assert.match(verdict.problems.join('\n'), /leaked credential/);
});

test('an empty data set fails (the page would have nothing to draw)', () => {
  const verdict = check({ records: [] });
  assert.equal(verdict.ok, false);
});

test('a missing favicon fails', () => {
  for (const icon of ['favicon.ico', 'favicon.svg']) {
    const verdict = check({ files: files.filter((file) => file !== icon) });
    assert.equal(verdict.ok, false, `${icon} should be required`);
    assert.match(verdict.problems.join('\n'), /missing from the artifact: favicon\.(ico|svg)/);
  }
});
