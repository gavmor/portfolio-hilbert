import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

import {
  DAY_MS,
  BAND_EDGES,
  BAND_LABELS,
  ageDays,
  bandOf,
  relDate,
  absDate,
  formatSize,
  toProjects,
  bandCounts,
} from '../src/derive.mjs';

const NOW = Date.parse('2026-12-10T12:00:00Z');
const iso = (daysAgo) => new Date(NOW - daysAgo * DAY_MS).toISOString();

test('band edges are the five human boundaries from the design spec', () => {
  assert.deepEqual([...BAND_EDGES], [14, 90, 365, 1095]);
  assert.equal(BAND_LABELS.length, 5);
});

test('bandOf sits exactly on the documented edges', () => {
  const cases = [
    [0, 1], [1, 1], [14, 1], [15, 2], [90, 2], [91, 3],
    [365, 3], [366, 4], [1095, 4], [1096, 5], [4791, 5],
  ];
  for (const [days, expected] of cases) {
    assert.equal(bandOf(days), expected, `bandOf(${days})`);
  }
});

test('bandOf rejects nonsense input', () => {
  assert.throws(() => bandOf(-1), RangeError);
  assert.throws(() => bandOf(1.5), RangeError);
  assert.throws(() => bandOf('30'), RangeError);
});

test('ageDays floors whole days and clamps future timestamps to zero', () => {
  assert.equal(ageDays(iso(0), NOW), 0);
  assert.equal(ageDays(iso(1), NOW), 1);
  assert.equal(ageDays(new Date(NOW - DAY_MS + 1).toISOString(), NOW), 0);
  assert.equal(ageDays(new Date(NOW + 5 * DAY_MS).toISOString(), NOW), 0);
  assert.throws(() => ageDays('not a date', NOW), RangeError);
});

test('relDate uses only the wordings the spec allows', () => {
  const table = [
    [0, 'today'],
    [1, 'yesterday'],
    [2, '2 days ago'],
    [29, '29 days ago'],
    [30, '1 month ago'],
    [31, '1 month ago'],
    [45, '2 months ago'],       // round(45 / 30) = 2 (banker's rounding gives 2 as well)
    [198, '7 months ago'],
    [364, '12 months ago'],
    [365, '1 year ago'],        // trailing .0 dropped
    [400, '1.1 years ago'],
    [474, '1.3 years ago'],
    [729, '2 years ago'],       // 729 / 365 = 1.997 -> 2.0
    [730, '2 years ago'],
    [1460, '4 years ago'],
    [4791, '13 years ago'],
  ];
  for (const [days, expected] of table) {
    assert.equal(relDate(days), expected, `relDate(${days})`);
  }
  assert.throws(() => relDate(-1), RangeError);
});

test('relDate never emits the old mock bugs (1 months, 1.0 years)', () => {
  for (let days = 0; days <= 5000; days += 1) {
    const text = relDate(days);
    assert.doesNotMatch(text, /^1 months ago$/, `days=${days}`);
    assert.doesNotMatch(text, /\.0 years/, `days=${days}`);
    assert.doesNotMatch(text, /^0 days ago$/, `days=${days}`);
  }
});

test('absDate is unambiguous and zone-independent', () => {
  assert.equal(absDate('2026-12-09T17:59:39Z'), '9 Dec 2026');
  assert.equal(absDate('2013-10-27T04:45:29Z'), '27 Oct 2013');
  assert.equal(absDate(new Date('2026-01-01T23:59:59Z')), '1 Jan 2026');
  assert.throws(() => absDate('nope'), RangeError);
});

test('formatSize reads GitHub kilobytes', () => {
  assert.equal(formatSize(0), '0 KB');
  assert.equal(formatSize(779), '779 KB');
  assert.equal(formatSize(1024), '1 MB');
  assert.equal(formatSize(1100), '1.1 MB');
  assert.equal(formatSize(23755), '23 MB');
  assert.equal(formatSize(5 * 1024 * 1024), '5 GB');
  assert.throws(() => formatSize(-1), RangeError);
});

test('toProjects drops hidden records and derives age and band', () => {
  const records = [
    { name: 'fresh', pushed_at: iso(0), hidden: false },
    { name: 'secret', pushed_at: iso(3), hidden: true },
    { name: 'old', pushed_at: iso(400), hidden: false },
  ];
  const projects = toProjects(records, NOW);
  assert.deepEqual(projects.map((p) => p.name), ['fresh', 'old']);
  assert.deepEqual(projects.map((p) => p.ageDays), [0, 400]);
  assert.deepEqual(projects.map((p) => p.band), [1, 4]);
  assert.equal(projects[0].pushed_at, records[0].pushed_at, 'record fields pass through untouched');
});

test('toProjects never re-sorts: treemap order is the data order', () => {
  const records = [
    { name: 'c', pushed_at: iso(300) },
    { name: 'a', pushed_at: iso(1) },
    { name: 'b', pushed_at: iso(100) },
  ];
  assert.deepEqual(toProjects(records, NOW).map((p) => p.name), ['c', 'a', 'b']);
});

test('toProjects rejects a non-array payload', () => {
  assert.throws(() => toProjects({}, NOW), TypeError);
});

test('toProjects over the committed data file: every public non-fork record, newest first', () => {
  const records = JSON.parse(readFileSync(new URL('../data/repos.json', import.meta.url), 'utf8'));
  const projects = toProjects(records, NOW);
  assert.equal(projects.length, 127); // tracks data/repos.json; update with the data

  for (const project of projects) {
    assert.equal(project.visibility, 'public', `${project.name} is private`);
    assert.equal(project.fork, false, `${project.name} is a fork`);
    assert.equal(project.archived, false, `${project.name} is archived`);
    assert.ok(project.band >= 1 && project.band <= 5);
  }

  for (let index = 1; index < projects.length; index += 1) {
    const previous = Date.parse(projects[index - 1].pushed_at);
    const current = Date.parse(projects[index].pushed_at);
    assert.ok(previous >= current, `${projects[index - 1].name} should not precede ${projects[index].name}`);
  }

  const counts = bandCounts(projects);
  assert.equal(counts.reduce((a, b) => a + b, 0), projects.length);
});
