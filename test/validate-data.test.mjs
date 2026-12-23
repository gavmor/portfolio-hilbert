import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

import { validateSiteData } from '../scripts/validate-data.mjs';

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

test('the committed data passes the build gate', () => {
  const records = JSON.parse(readFileSync(new URL('../data/repos.json', import.meta.url), 'utf8'));
  const meta = JSON.parse(readFileSync(new URL('../data/repos.meta.json', import.meta.url), 'utf8'));
  const verdict = validateSiteData(records, meta);
  assert.deepEqual(verdict.problems, []);
  assert.equal(verdict.ok, true);
  assert.equal(verdict.count, 137); // tracks data/repos.json; update with the data
});

test('every public record in the committed data carries a non-negative integer commits', () => {
  const records = JSON.parse(readFileSync(new URL('../data/repos.json', import.meta.url), 'utf8'));
  const publicRecords = records.filter((entry) => entry.visibility === 'public');
  assert.ok(publicRecords.length > 0);
  for (const entry of publicRecords) {
    assert.ok(Number.isInteger(entry.commits) && entry.commits >= 0, `${entry.name}: ${entry.commits}`);
  }
});

test('a public record with a missing, negative, fractional or non-numeric commits fails the build', () => {
  for (const commits of [undefined, null, -1, 1.5, '12', NaN]) {
    const verdict = validateSiteData([record({ commits })]);
    assert.equal(verdict.ok, false, `commits=${String(commits)}`);
    assert.match(verdict.problems.join('\n'), /commits must be a non-negative integer/);
  }
});

test('commits of zero (an empty repo) is valid', () => {
  assert.equal(validateSiteData([record({ commits: 0 })]).ok, true);
});

test('a private opt-in tile needs no commit count, but a malformed one still fails', () => {
  assert.equal(validateSiteData([record({ visibility: 'private', curated: true, commits: null })]).ok, true);
  assert.equal(validateSiteData([record({ visibility: 'private', curated: true, commits: -3 })]).ok, false);
});

test('a private repo without an overlay opt-in fails the build', () => {
  const verdict = validateSiteData([record({ visibility: 'private' })]);
  assert.equal(verdict.ok, false);
  assert.match(verdict.problems.join('\n'), /private repo without an overlay opt-in/);
});

test('a private repo the overlay opted in is allowed (showPrivate path)', () => {
  const verdict = validateSiteData([record({ visibility: 'private', curated: true })]);
  assert.equal(verdict.ok, true);
});

test('a fork fails the build', () => {
  const verdict = validateSiteData([record({ fork: true })]);
  assert.equal(verdict.ok, false);
  assert.match(verdict.problems.join('\n'), /forked repo/);
});

test('an archived repo fails the build unless the overlay opted it in', () => {
  // The archived rule is enforced by the data layer; the build gate is blunt on
  // purpose, because shipping an archived repo to the page is never intended here.
  const verdict = validateSiteData([record({ archived: true })]);
  assert.equal(verdict.ok, false);
  assert.match(verdict.problems.join('\n'), /archived repo/);
});

test('records out of pushed_at order fail the build', () => {
  const verdict = validateSiteData([
    record({ name: 'older', pushed_at: '2020-01-01T00:00:00Z' }),
    record({ name: 'newer', pushed_at: '2026-01-01T00:00:00Z' }),
  ]);
  assert.equal(verdict.ok, false);
  assert.match(verdict.problems.join('\n'), /order broken at older → newer/);
});

test('missing or mistyped fields fail the build', () => {
  const verdict = validateSiteData([record({ html_url: undefined, fork: 'false' })]);
  assert.equal(verdict.ok, false);
  assert.equal(verdict.problems.filter((problem) => problem.includes('must be a')).length, 2);
});

test('an empty or non-array file fails the build', () => {
  assert.equal(validateSiteData({}).ok, false);
  assert.equal(validateSiteData([]).ok, false);
});

test('a count mismatch against repos.meta.json fails the build', () => {
  const verdict = validateSiteData([record()], { counts: { emitted: 125 } });
  assert.equal(verdict.ok, false);
  assert.match(verdict.problems.join('\n'), /holds 1 records but .* says 125/);
});
