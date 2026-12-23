import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

import {
  COMMIT_BAND_EDGES,
  COMMIT_BAND_WEIGHTS,
  COMMIT_BANDS,
  commitBandOf,
  commitWeightOf,
} from '../lib/commit-bands.mjs';

const records = JSON.parse(readFileSync(new URL('../data/repos.json', import.meta.url), 'utf8'));
const publicRecords = records.filter((record) => record.visibility === 'public');

test('there are five bands with stable ids, labels and increasing weights', () => {
  assert.equal(COMMIT_BANDS.length, 5);
  assert.deepEqual(COMMIT_BANDS.map((band) => band.id), ['c1', 'c2', 'c3', 'c4', 'c5']);
  assert.deepEqual(COMMIT_BANDS.map((band) => band.label), [
    '≤ 2 commits',
    '3–5 commits',
    '6–13 commits',
    '14–37 commits',
    '38+ commits',
  ]);
  assert.deepEqual([...COMMIT_BAND_EDGES], [2, 5, 13, 37]);
  assert.deepEqual([...COMMIT_BAND_WEIGHTS], [1, 2, 3, 4, 5]);
  assert.deepEqual(COMMIT_BANDS.map((band) => band.weight), [...COMMIT_BAND_WEIGHTS]);
});

test('bands tile the non-negative integers with no gap or overlap', () => {
  assert.equal(COMMIT_BANDS[0].min, 0);
  assert.equal(COMMIT_BANDS.at(-1).max, Infinity);
  for (let index = 1; index < COMMIT_BANDS.length; index += 1) {
    assert.equal(COMMIT_BANDS[index].min, COMMIT_BANDS[index - 1].max + 1);
  }
});

test('commitBandOf sits exactly on the edges', () => {
  const cases = [[0, 'c1'], [1, 'c1'], [2, 'c1'], [3, 'c2'], [5, 'c2'], [6, 'c3'], [13, 'c3'], [14, 'c4'], [37, 'c4'], [38, 'c5'], [206, 'c5']];
  for (const [commits, id] of cases) assert.equal(commitBandOf(commits).id, id, `commitBandOf(${commits})`);
});

test('commitBandOf rejects nonsense input', () => {
  assert.throws(() => commitBandOf(-1), RangeError);
  assert.throws(() => commitBandOf(1.5), RangeError);
  assert.throws(() => commitBandOf('3'), RangeError);
  assert.throws(() => commitBandOf(null), RangeError);
});

test('commitWeightOf follows the band, and a missing count is the lightest weight', () => {
  assert.equal(commitWeightOf(1), 1);
  assert.equal(commitWeightOf(100), 5);
  assert.equal(commitWeightOf(null), 1);
  assert.equal(commitWeightOf(undefined), 1);
});

test('the committed data fills every band, roughly evenly (quantile bands)', () => {
  const tally = Object.fromEntries(COMMIT_BANDS.map((band) => [band.id, 0]));
  for (const record of publicRecords) tally[commitBandOf(record.commits).id] += 1;
  assert.equal(Object.values(tally).reduce((a, b) => a + b, 0), publicRecords.length);
  const fair = publicRecords.length / COMMIT_BANDS.length;
  for (const [id, count] of Object.entries(tally)) {
    assert.ok(count >= fair * 0.6 && count <= fair * 1.4, `${id} holds ${count} of ${publicRecords.length}`);
  }
});
