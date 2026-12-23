import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

import {
  DAY_MS,
  TOP_LANGUAGE_COUNT,
  UNKNOWN_LANGUAGE,
  OTHER_LANGUAGE,
  ageDays,
  relDate,
  absDate,
  formatSize,
  languageCategories,
  toProjects,
  commitBandCounts,
} from '../src/derive.mjs';
import * as derive from '../src/derive.mjs';
import { COMMIT_BANDS, COMMIT_BAND_EDGES } from '../lib/commit-bands.mjs';

const NOW = Date.parse('2026-12-10T12:00:00Z');
const iso = (daysAgo) => new Date(NOW - daysAgo * DAY_MS).toISOString();

test('the recency band API is gone: age is information, not an encoding', () => {
  for (const name of ['BAND_EDGES', 'BAND_LABELS', 'bandOf', 'bandCounts']) {
    assert.equal(name in derive, false, `${name} should not be exported`);
  }
  const [project] = toProjects([{ name: 'x', pushed_at: iso(3) }], NOW);
  assert.equal('band' in project, false, 'no recency band on the view model');
  assert.equal(project.ageDays, 3);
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

test('toProjects drops hidden records and derives age', () => {
  const records = [
    { name: 'fresh', pushed_at: iso(0), hidden: false },
    { name: 'secret', pushed_at: iso(3), hidden: true },
    { name: 'old', pushed_at: iso(400), hidden: false },
  ];
  const projects = toProjects(records, NOW);
  assert.deepEqual(projects.map((p) => p.name), ['fresh', 'old']);
  assert.deepEqual(projects.map((p) => p.ageDays), [0, 400]);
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
  assert.equal(projects.length, 137); // tracks data/repos.json; update with the data

  for (const project of projects) {
    assert.equal(project.visibility, 'public', `${project.name} is private`);
    assert.equal(project.fork, false, `${project.name} is a fork`);
    assert.equal(project.archived, false, `${project.name} is archived`);
    assert.ok(project.commitBandIndex >= 0 && project.commitBandIndex <= 4);
  }

  for (let index = 1; index < projects.length; index += 1) {
    const previous = Date.parse(projects[index - 1].pushed_at);
    const current = Date.parse(projects[index].pushed_at);
    assert.ok(previous >= current, `${projects[index - 1].name} should not precede ${projects[index].name}`);
  }

  const counts = commitBandCounts(projects);
  assert.equal(counts.length, COMMIT_BANDS.length);
  assert.equal(counts.reduce((a, b) => a + b, 0), projects.length);
});

test('commitBandCounts tallies projects per commit band, fewest commits first', () => {
  const projects = toProjects([rec('a', 'Go', 1), rec('b', 'Go', 2), rec('c', 'Go', 40), rec('d', 'Go', 6)], NOW);
  assert.deepEqual(commitBandCounts(projects), [2, 0, 1, 0, 1]);
});

/** A record with only the fields the derivations read. */
const rec = (name, language, commits, daysAgo = 1) => ({ name, language, commits, pushed_at: iso(daysAgo) });

test('toProjects derives the commit band at each edge, from commits alone', () => {
  const edges = [...COMMIT_BAND_EDGES];
  const cases = [
    [0, 0], [1, 0], [edges[0], 0],
    [edges[0] + 1, 1], [edges[1], 1],
    [edges[1] + 1, 2], [edges[2], 2],
    [edges[2] + 1, 3], [edges[3], 3],
    [edges[3] + 1, 4], [206, 4],
  ];
  const records = cases.map(([commits], i) => rec(`r${i}`, 'Go', commits, 1));
  const projects = toProjects(records, NOW);

  projects.forEach((project, i) => {
    const [commits, index] = cases[i];
    const band = COMMIT_BANDS[index];
    assert.equal(project.commitBandIndex, index, `${commits} commits -> index`);
    assert.equal(project.commitBand, band.id, `${commits} commits -> id`);
    assert.equal(project.commitBandLabel, band.label, `${commits} commits -> label`);
  });
});

test('the commit band ignores how recently the repo was pushed', () => {
  const projects = toProjects([rec('fresh', 'Go', 3, 0), rec('stale', 'Go', 3, 4000)], NOW);
  assert.equal(projects[0].commitBand, projects[1].commitBand);
  assert.notEqual(projects[0].ageDays, projects[1].ageDays, 'age is still reported, as information');
});

test('a null or missing commit count is the lowest band', () => {
  const projects = toProjects([rec('zero', 'Go', 0), rec('nul', 'Go', null), { name: 'absent', language: 'Go', pushed_at: iso(1) }], NOW);
  for (const project of projects) {
    assert.deepEqual(
      [project.commitBand, project.commitBandIndex, project.commitBandLabel],
      [COMMIT_BANDS[0].id, 0, COMMIT_BANDS[0].label],
      project.name,
    );
  }
});

test('toProjects rejects a malformed commit count instead of guessing', () => {
  assert.throws(() => toProjects([rec('bad', 'Go', -3)], NOW), RangeError);
  assert.throws(() => toProjects([rec('bad', 'Go', 2.5)], NOW), RangeError);
});

test('languageCategories: top N by count, then Other, then Unknown', () => {
  const records = [
    ...Array.from({ length: 5 }, (_, i) => rec(`ts${i}`, 'TypeScript', 1)),
    ...Array.from({ length: 3 }, (_, i) => rec(`py${i}`, 'Python', 1)),
    rec('go', 'Go', 1), rec('go2', 'Go', 1),
    rec('rb', 'Ruby', 1),
    rec('hs', 'Haskell', 1),
    rec('nul1', null, 1), rec('nul2', null, 1), rec('empty', '', 1),
  ];
  const categories = languageCategories(records, 2);
  assert.deepEqual(categories, [
    { name: 'TypeScript', kind: 'language', count: 5 },
    { name: 'Python', kind: 'language', count: 3 },
    { name: OTHER_LANGUAGE, kind: 'other', count: 4 }, // Go 2 + Ruby 1 + Haskell 1
    { name: UNKNOWN_LANGUAGE, kind: 'unknown', count: 3 }, // null, null, ''
  ]);
  assert.equal(categories.reduce((sum, category) => sum + category.count, 0), records.length);
});

test('languageCategories breaks count ties alphabetically, so the order is deterministic', () => {
  const records = [rec('z', 'Zig', 1), rec('a', 'Ada', 1), rec('m', 'Mojo', 1), rec('c', 'C', 1)];
  assert.deepEqual(languageCategories(records, 2).map((c) => c.name), ['Ada', 'C', OTHER_LANGUAGE]);
  assert.deepEqual(languageCategories([...records].reverse(), 2).map((c) => c.name), ['Ada', 'C', OTHER_LANGUAGE]);
});

test('languageCategories omits Other and Unknown when nothing falls in them', () => {
  assert.deepEqual(languageCategories([rec('a', 'Go', 1), rec('b', 'Rust', 1)]).map((c) => c.name), ['Go', 'Rust']);
  assert.deepEqual(languageCategories([]), []);
  assert.throws(() => languageCategories([], -1), RangeError);
  assert.equal(TOP_LANGUAGE_COUNT, 8);
});

test('toProjects assigns each project its language category: named, Other, or Unknown', () => {
  const records = [
    ...Array.from({ length: TOP_LANGUAGE_COUNT }, (_, i) => rec(`big${i}`, `Lang${i}`, 1)).flatMap((r) => [r, { ...r, name: `${r.name}b` }]),
    rec('tail', 'Tail', 1),
    rec('nul', null, 1),
    rec('blank', '', 1),
  ];
  const byName = Object.fromEntries(toProjects(records, NOW).map((p) => [p.name, p.languageCategory]));
  assert.equal(byName.big0, 'Lang0');
  assert.equal(byName[`big${TOP_LANGUAGE_COUNT - 1}b`], `Lang${TOP_LANGUAGE_COUNT - 1}`);
  assert.equal(byName.tail, OTHER_LANGUAGE, 'a language outside the top N is pooled');
  assert.equal(byName.nul, UNKNOWN_LANGUAGE);
  assert.equal(byName.blank, UNKNOWN_LANGUAGE);
});

test('hidden records do not count towards the top-N cutoff', () => {
  const records = [
    ...Array.from({ length: 10 }, (_, i) => ({ ...rec(`h${i}`, 'Secret', 1), hidden: true })),
    rec('visible', 'Go', 1),
  ];
  const [project] = toProjects(records, NOW);
  assert.equal(project.languageCategory, 'Go');
  assert.deepEqual(languageCategories(records.filter((r) => !r.hidden)).map((c) => c.name), ['Go']);
});

test('the language categories of the committed data: 8 named, Other, Unknown, covering every project', () => {
  const records = JSON.parse(readFileSync(new URL('../data/repos.json', import.meta.url), 'utf8'));
  const projects = toProjects(records, NOW);
  const categories = languageCategories(projects);

  const named = categories.filter((c) => c.kind === 'language');
  assert.equal(named.length, TOP_LANGUAGE_COUNT);
  assert.deepEqual(categories.slice(-2).map((c) => c.name), [OTHER_LANGUAGE, UNKNOWN_LANGUAGE]);
  assert.equal(categories.reduce((sum, c) => sum + c.count, 0), projects.length);

  // Counts fall off down the named list, and every named category outweighs the tail's members.
  for (let i = 1; i < named.length; i += 1) assert.ok(named[i - 1].count >= named[i].count);

  // Each project's own category agrees with the exported list, and with its raw language.
  const names = new Set(categories.map((c) => c.name));
  for (const project of projects) {
    assert.ok(names.has(project.languageCategory), `${project.name}: ${project.languageCategory}`);
    if (project.language === null) assert.equal(project.languageCategory, UNKNOWN_LANGUAGE);
    else if (project.languageCategory !== OTHER_LANGUAGE) assert.equal(project.languageCategory, project.language);
  }
  for (const category of categories) {
    assert.equal(projects.filter((p) => p.languageCategory === category.name).length, category.count, category.name);
  }
});

test('every committed project has a commit band, and the band follows its count', () => {
  const records = JSON.parse(readFileSync(new URL('../data/repos.json', import.meta.url), 'utf8'));
  for (const project of toProjects(records, NOW)) {
    const band = COMMIT_BANDS.find((b) => project.commits >= b.min && project.commits <= b.max);
    assert.equal(project.commitBand, band.id, project.name);
  }
});

test('toProjects keeps data order with the new fields: newest-first records stay newest first', () => {
  // Deliberately anti-correlated with every derived key: the busiest repo is the
  // oldest and the language order is not alphabetical.
  const records = [
    rec('newest', 'Zig', 0, 1),
    rec('middle', 'Go', 50, 100),
    rec('oldest', null, 500, 900),
  ];
  const projects = toProjects(records, NOW);
  assert.deepEqual(projects.map((p) => p.name), ['newest', 'middle', 'oldest']);
  for (let i = 1; i < projects.length; i += 1) {
    assert.ok(Date.parse(projects[i - 1].pushed_at) >= Date.parse(projects[i].pushed_at));
    assert.ok(projects[i - 1].ageDays <= projects[i].ageDays, 'ageDays rises down the list');
  }
});
