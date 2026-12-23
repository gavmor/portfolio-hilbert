import test from 'node:test';
import assert from 'node:assert/strict';

import { readFileSync } from 'node:fs';

import {
  BASE_WEIGHT,
  MAX_WEIGHT,
  DEFAULT_WIDTH,
  commitsOf,
  weightOf,
  layoutItems,
} from '../lib/treemap-layout.mjs';
import { COMMIT_BANDS, COMMIT_BAND_EDGES } from '../lib/commit-bands.mjs';

/**
 * Nothing in the layout reads a clock, so no fixture needs a reference date:
 * the same items and canvas give the same geometry in 2031 as today.
 */
const DAY_MS = 86_400_000;
const T0 = Date.parse('2026-12-10T12:00:00Z');
const iso = (daysAgo) => new Date(T0 - daysAgo * DAY_MS).toISOString();

/** Floating-point slack for area sums and edge comparisons, in px / px². */
const EPS = 1e-6;

/**
 * A commit count on each side of every band edge, the zero and missing cases,
 * and a far outlier, so a portfolio built from it visits all five bands.
 */
const COMMIT_CYCLE = [0, 1, 2, 3, 5, 6, 13, 14, 37, 38, 206, null];

/**
 * A realistic portfolio: 126 repos (the count the page actually ships), each
 * pushed a week after the previous one, with commit counts cycling through all
 * five bands so the weights vary enough for squarifying to be non-trivial.
 */
const portfolio = Array.from({ length: 126 }, (_, i) => ({
  name: `repo-${String(i).padStart(3, '0')}`,
  label: `L${i}`,
  pushed_at: iso(i * 7),
  commits: COMMIT_CYCLE[i % COMMIT_CYCLE.length],
}));

const area = (cell) => cell.w * cell.h;
const totalArea = (cells) => cells.reduce((sum, cell) => sum + area(cell), 0);

/** The bounding box the cells cover, as `{ x0, y0, x1, y1 }`. */
function unionBounds(cells) {
  return {
    x0: Math.min(...cells.map((cell) => cell.x)),
    y0: Math.min(...cells.map((cell) => cell.y)),
    x1: Math.max(...cells.map((cell) => cell.x + cell.w)),
    y1: Math.max(...cells.map((cell) => cell.y + cell.h)),
  };
}

/** Do the interiors of two cells share any area? Touching edges do not count. */
function overlaps(a, b, eps = EPS) {
  const dx = Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x);
  const dy = Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y);
  return dx > eps && dy > eps;
}

/**
 * Distance from a point to a rect along the axes it is separated on (Chebyshev,
 * not Euclidean), which is the right metric for gutters: the middle of a
 * gap × gap hole is exactly `gap / 2` away from the corner of each adjoining
 * cell, but `gap / √2` away in Euclidean terms.
 */
function distanceToCell(px, py, cell) {
  const dx = Math.max(cell.x - px, px - (cell.x + cell.w), 0);
  const dy = Math.max(cell.y - py, py - (cell.y + cell.h), 0);
  return Math.max(dx, dy);
}

/** Is the point inside the cell, edge inclusive? */
const covers = (px, py, cell) => px >= cell.x && px <= cell.x + cell.w && py >= cell.y && py <= cell.y + cell.h;

/**
 * Walk a grid of sample points over the canvas and classify each one: inside a
 * cell, or in a gutter (within `gap / 2` of the nearest cell), or in a hole that
 * belongs to neither. Holes mean the layout failed to fill the canvas.
 */
function scanCanvas(cells, { width, height, gap }) {
  const SAMPLES = 64;
  const result = { inside: 0, gutter: 0, holes: [] };
  for (let iy = 0; iy < SAMPLES; iy += 1) {
    const py = ((iy + 0.5) * height) / SAMPLES;
    for (let ix = 0; ix < SAMPLES; ix += 1) {
      const px = ((ix + 0.5) * width) / SAMPLES;
      let nearest = Infinity;
      let isInside = false;
      for (const cell of cells) {
        if (covers(px, py, cell)) {
          isInside = true;
          break;
        }
        nearest = Math.min(nearest, distanceToCell(px, py, cell));
      }
      if (isInside) result.inside += 1;
      else if (nearest <= gap / 2 + EPS) result.gutter += 1;
      else if (result.holes.length < 5) result.holes.push({ px, py, nearest });
    }
  }
  return result;
}

test('the layout fills the canvas: cell areas sum to width × height at gap 0', () => {
  for (const [width, height] of [[1000, 1000], [640, 480], [1920, 1080]]) {
    const cells = layoutItems(portfolio, { width, height, gap: 0 });
    const expected = width * height;
    const actual = totalArea(cells);

    assert.ok(
      Math.abs(actual - expected) <= expected * 1e-9,
      `areas sum to ${actual}, expected ${expected} (${width}x${height})`,
    );

    const bounds = unionBounds(cells);
    assert.ok(Math.abs(bounds.x0) <= EPS, `left edge ${bounds.x0} should be flush with 0`);
    assert.ok(Math.abs(bounds.y0) <= EPS, `top edge ${bounds.y0} should be flush with 0`);
    assert.ok(Math.abs(bounds.x1 - width) <= EPS, `right edge ${bounds.x1} should touch ${width}`);
    assert.ok(Math.abs(bounds.y1 - height) <= EPS, `bottom edge ${bounds.y1} should touch ${height}`);
  }
});

test('the layout fills the canvas at gap > 0: gutters only, never holes', () => {
  const width = 1000;
  const height = 1000;
  for (const gap of [1.5, 4, 12]) {
    const cells = layoutItems(portfolio, { width, height, gap });

    // The outer edge stays flush (paddingOuter is 0), so the canvas is spanned
    // by the cells themselves even though their interiors are pulled apart.
    const bounds = unionBounds(cells);
    assert.ok(Math.abs(bounds.x0) <= EPS && Math.abs(bounds.y0) <= EPS, `gap ${gap}: cells start at 0,0`);
    assert.ok(Math.abs(bounds.x1 - width) <= EPS, `gap ${gap}: right edge ${bounds.x1} should touch ${width}`);
    assert.ok(Math.abs(bounds.y1 - height) <= EPS, `gap ${gap}: bottom edge ${bounds.y1} should touch ${height}`);

    // Gutters cost area, so the cells sum to something less than the canvas. The
    // loss cannot exceed half a gap on each inset side: with `paddingOuter(0)`
    // the outer edges stay flush, so every pixel missing from the cells is a
    // gutter between two of them, never unlaid canvas.
    const covered = totalArea(cells);
    const emptiable = (gap / 2) * cells.reduce((sum, cell) => sum + 2 * (cell.w + cell.h), 0);
    assert.ok(covered < width * height, `gap ${gap}: gutters must remove area (got ${covered})`);
    assert.ok(
      width * height - covered <= emptiable + EPS,
      `gap ${gap}: ${width * height - covered} px² empty, more than the ${emptiable} px² the gutters can account for`,
    );

    // ...and every sample point is either painted or inside a gutter, never a hole.
    const scan = scanCanvas(cells, { width, height, gap });
    assert.deepEqual(scan.holes, [], `gap ${gap}: canvas has holes the treemap never covered`);
    assert.equal(scan.inside + scan.gutter, 64 * 64, `gap ${gap}: every sample is accounted for`);
    assert.ok(scan.gutter > 0, `gap ${gap}: sampling should land in some gutters, else the gutter test is vacuous`);
  }
});

test('no two cells overlap, and neighbours are exactly gap apart', () => {
  const width = 1000;
  for (const gap of [0, 1.5, 4]) {
    const cells = layoutItems(portfolio, { width, gap });

    for (let i = 0; i < cells.length; i += 1) {
      for (let j = i + 1; j < cells.length; j += 1) {
        assert.ok(
          !overlaps(cells[i], cells[j]),
          `gap ${gap}: cells ${cells[i].index} and ${cells[j].index} overlap`,
        );
      }
    }

    // Width of the gutter actually used, measured between cells that share a
    // band: it must be the requested `gap`, no more (wasted space) and no less
    // (tiles touching, or overlapping).
    let narrowest = Infinity;
    for (let i = 0; i < cells.length; i += 1) {
      for (let j = i + 1; j < cells.length; j += 1) {
        const a = cells[i];
        const b = cells[j];
        const yOverlap = Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y);
        const xOverlap = Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x);
        if (yOverlap > EPS) narrowest = Math.min(narrowest, Math.abs(a.x - (b.x + b.w)), Math.abs(b.x - (a.x + a.w)));
        if (xOverlap > EPS) narrowest = Math.min(narrowest, Math.abs(a.y - (b.y + b.h)), Math.abs(b.y - (a.y + a.h)));
      }
    }
    assert.ok(
      Math.abs(narrowest - gap) <= EPS,
      `gap ${gap}: narrowest gutter between neighbours was ${narrowest}`,
    );
  }
});

test('every item is placed exactly once', () => {
  const cells = layoutItems(portfolio, { width: 1000, gap: 2 });

  assert.equal(cells.length, portfolio.length);
  assert.deepEqual(
    cells.map((cell) => cell.index),
    [...portfolio.keys()],
    'indices must be 0..n-1, one per item',
  );
  assert.equal(new Set(cells.map((cell) => cell.index)).size, portfolio.length, 'no duplicated index');

  // Distinct rects: "placed once" is also a geometric claim, not just bookkeeping.
  assert.equal(
    new Set(cells.map((cell) => `${cell.x},${cell.y},${cell.w},${cell.h}`)).size,
    portfolio.length,
    'two items were given the same rectangle',
  );
});

test('cells come back in input order, whatever the squarifier did spatially', () => {
  // A shuffled fixture: data order is deliberately unrelated to age, size and
  // position, so anything that reorders — by area, by recency, by where the
  // squarifier put the tile — mismatches here. (d3 keeps children in the order
  // it is given, so a leaf-order walk happens to agree with input order; this
  // test pins down that ordering comes from the input index, not from geometry.)
  // 37 is coprime with 126, so `(i * 37) mod 126` is a permutation.
  const shuffled = portfolio
    .map((item, i) => ({ item, key: (i * 37) % portfolio.length }))
    .sort((a, b) => a.key - b.key)
    .map(({ item }) => item);

  const cells = layoutItems(shuffled, { width: 1000, gap: 3 });

  assert.equal(cells.length, shuffled.length);
  cells.forEach((cell, i) => {
    assert.equal(cell.index, i, `cell ${i} carries index ${cell.index}`);
    assert.equal(cell.item, shuffled[i], `cell ${i} should hold the ${i}th input item`);
  });

  // The fixture is genuinely scrambled on both axes the layout could sort by.
  assert.notDeepEqual(shuffled.map((item) => item.label), portfolio.map((item) => item.label));
  const counts = shuffled.map((item) => item.commits ?? 0);
  assert.notDeepEqual(counts, [...counts].sort((a, b) => b - a), 'input order should not be commit order');
  const pushed = shuffled.map((item) => Date.parse(item.pushed_at));
  assert.notDeepEqual(pushed, [...pushed].sort((a, b) => b - a), 'input order should not be push order');
  const areas = cells.map(area);
  assert.notDeepEqual(areas, [...areas].sort((a, b) => b - a), 'input order should not be area order');

  // The layout is not the identity function on positions either: consecutive
  // items are scattered over the canvas.
  const spatial = [...cells].sort((a, b) => (a.y - b.y) || (a.x - b.x));
  assert.notDeepEqual(spatial.map((cell) => cell.index), [...cells.keys()], 'fixture should be spatially shuffled');
});

test('commit band drives area: the busier of two otherwise identical items wins', () => {
  const busy = { name: 'busy', pushed_at: iso(600), commits: 100 };
  const quiet = { name: 'quiet', pushed_at: iso(0), commits: 1 };

  const cells = layoutItems([busy, quiet], { width: 100, height: 100, gap: 0 });
  assert.ok(area(cells[0]) > area(cells[1]), `busy area ${area(cells[0])} should exceed quiet area ${area(cells[1])}`);

  // The split is exactly the band weights (5 : 1), not merely ordered by them.
  const expectedRatio = MAX_WEIGHT / BASE_WEIGHT;
  assert.ok(
    Math.abs(area(cells[0]) / area(cells[1]) - expectedRatio) <= expectedRatio * 1e-9,
    `area ratio ${area(cells[0]) / area(cells[1])} should be ${expectedRatio}`,
  );

  // Same result listed the other way round: size follows the commits, not the
  // position in the list and not the push date (the quiet repo is the newest).
  const flipped = layoutItems([quiet, busy], { width: 100, height: 100, gap: 0 });
  assert.ok(area(flipped[1]) > area(flipped[0]), 'the busy item must stay larger when listed second');
});

test('recency has no say in area: only commits do', () => {
  const same = (pushedAt) => layoutItems(
    [{ commits: 10, pushed_at: pushedAt }, { commits: 10, pushed_at: iso(5) }, { commits: 40, pushed_at: iso(5) }],
    { width: 300, height: 300, gap: 0 },
  ).map(({ x, y, w, h }) => ({ x, y, w, h }));
  assert.deepEqual(same(iso(0)), same(iso(4000)), 'changing a push date must not move or resize any tile');
});

test('band assignment: weight steps exactly at each edge', () => {
  const weights = COMMIT_BANDS.map((band) => band.weight);
  assert.deepEqual(weights, [1, 2, 3, 4, 5]);
  assert.equal(BASE_WEIGHT, 1);
  assert.equal(MAX_WEIGHT, 5);

  // Each edge is the last commit count of its band; one more is the next band.
  COMMIT_BAND_EDGES.forEach((edge, index) => {
    assert.equal(weightOf({ commits: edge }), weights[index], `${edge} commits is band ${index + 1}`);
    assert.equal(weightOf({ commits: edge + 1 }), weights[index + 1], `${edge + 1} commits is band ${index + 2}`);
  });
  assert.equal(weightOf({ commits: 1 }), 1);
  assert.equal(weightOf({ commits: 206 }), 5);
  assert.equal(weightOf({ commits: 1_000_000 }), 5, 'the top band is open-ended');
});

test('zero, null and missing commits take the lowest band and still get area', () => {
  for (const item of [{ commits: 0 }, { commits: null }, {}, { commits: undefined }]) {
    assert.equal(weightOf(item), BASE_WEIGHT, JSON.stringify(item));
  }
  // Malformed counts degrade the same way rather than throwing or inflating a tile.
  for (const commits of [-1, 1.5, NaN, Infinity, '12', [], {}]) {
    assert.equal(commitsOf({ commits }), null, String(commits));
    assert.equal(weightOf({ commits }), BASE_WEIGHT, String(commits));
  }
  assert.equal(weightOf(null), BASE_WEIGHT);
  assert.equal(weightOf(undefined), BASE_WEIGHT);

  const items = [{ commits: 0 }, { commits: null }, { name: 'no count' }, { commits: 206 }];
  for (const gap of [0, 4]) {
    const cells = layoutItems(items, { width: 400, height: 400, gap });
    cells.forEach((cell, index) => {
      assert.ok(cell.w > 0 && cell.h > 0, `gap ${gap}: item ${index} has no area (${cell.w} × ${cell.h})`);
    });
  }
});

test('areas are quantised: exactly five distinct areas at gap 0, each weight / Σweight of the canvas', () => {
  const width = 1000;
  const height = 800;
  const cells = layoutItems(portfolio, { width, height, gap: 0 });

  const totalWeight = portfolio.reduce((sum, item) => sum + weightOf(item), 0);
  const unit = (width * height) / totalWeight;
  cells.forEach((cell) => {
    const expected = weightOf(cell.item) * unit;
    assert.ok(
      Math.abs(area(cell) - expected) <= expected * 1e-9,
      `${cell.item.name} (${cell.item.commits} commits) has area ${area(cell)}, expected ${expected}`,
    );
  });

  // Group by rounded area: the fixture visits every band, so there are five.
  const distinct = new Set(cells.map((cell) => Math.round(area(cell) / unit * 1e6)));
  assert.deepEqual([...distinct].sort((a, b) => a - b), [1, 2, 3, 4, 5].map((w) => w * 1e6));

  // Every band is present in the fixture, so the check above is not vacuous.
  assert.deepEqual(
    [...new Set(portfolio.map((item) => weightOf(item)))].sort(),
    [1, 2, 3, 4, 5],
  );
});

test('with a gutter, areas still rise strictly band over band (on average)', () => {
  const cells = layoutItems(portfolio, { width: 1000, gap: 4 });
  const mean = (weight) => {
    const picked = cells.filter((cell) => weightOf(cell.item) === weight).map(area);
    assert.ok(picked.length > 0, `weight ${weight} has tiles`);
    return picked.reduce((sum, value) => sum + value, 0) / picked.length;
  };
  for (const weight of [1, 2, 3, 4]) {
    assert.ok(mean(weight) < mean(weight + 1), `mean area of band ${weight} should be below band ${weight + 1}`);
  }
});

test('the layout is deterministic: same items, same canvas, same geometry', () => {
  const first = layoutItems(portfolio, { width: 640, height: 480, gap: 3 });
  const second = layoutItems(portfolio.map((item) => ({ ...item })), { width: 640, height: 480, gap: 3 });
  assert.deepEqual(
    second.map(({ item, ...rect }) => rect),
    first.map(({ item, ...rect }) => rect),
  );

  // Unrelated fields do not matter: only commits and order do.
  const stripped = portfolio.map(({ commits }) => ({ commits }));
  const third = layoutItems(stripped, { width: 640, height: 480, gap: 3 });
  assert.deepEqual(
    third.map(({ item, ...rect }) => rect),
    first.map(({ item, ...rect }) => rect),
  );
});

test('the committed data lays out newest first, in five area steps', () => {
  const records = JSON.parse(readFileSync(new URL('../data/repos.json', import.meta.url), 'utf8'));
  const cells = layoutItems(records, { width: 1000, gap: 0 });

  assert.equal(cells.length, records.length);
  cells.forEach((cell, index) => {
    assert.equal(cell.index, index);
    assert.equal(cell.item, records[index], 'cell i is record i: Prev/Next order is the data order');
  });
  for (let index = 1; index < records.length; index += 1) {
    assert.ok(
      Date.parse(records[index - 1].pushed_at) >= Date.parse(records[index].pushed_at),
      `${records[index - 1].name} should not precede ${records[index].name}`,
    );
  }

  const unit = 1000 * 1000 / records.reduce((sum, record) => sum + weightOf(record), 0);
  const steps = new Set(cells.map((cell) => Math.round(area(cell) / unit)));
  assert.deepEqual([...steps].sort((a, b) => a - b), [1, 2, 3, 4, 5]);
  assert.ok(cells.every((cell) => cell.w > 0 && cell.h > 0));
});

test('degenerate inputs return finite geometry instead of throwing', () => {
  const empty = layoutItems([], { width: 100, gap: 0 });
  assert.deepEqual(empty, [], 'no items, no cells');

  const single = layoutItems([{ label: 'only', pushed_at: iso(0) }], { width: 200, height: 150, gap: 4 });
  assert.equal(single.length, 1);
  assert.deepEqual(
    { index: single[0].index, x: single[0].x, y: single[0].y, w: single[0].w, h: single[0].h },
    { index: 0, x: 0, y: 0, w: 200, h: 150 },
    'a lone tile takes the whole canvas, gutters included',
  );

  const pair = layoutItems([
    { label: 'a', pushed_at: iso(1) },
    { label: 'b', pushed_at: iso(400) },
  ], { width: 300, height: 300, gap: 5 });
  assert.equal(pair.length, 2);
  for (const cell of pair) {
    for (const key of ['x', 'y', 'w', 'h']) {
      assert.ok(Number.isFinite(cell[key]), `${cell.item.label}.${key} is ${cell[key]}`);
      assert.ok(cell[key] >= 0, `${cell.item.label}.${key} is negative (${cell[key]})`);
    }
    assert.ok(cell.w > 0 && cell.h > 0, `${cell.item.label} should have a visible size`);
  }
  assert.ok(!overlaps(pair[0], pair[1]), 'a two-item layout must not overlap');

  // A stage with no size is legal (an unmeasured page or a collapsed container):
  // with either dimension at zero there is nothing to draw, and d3's own answer
  // for a zero-width canvas is a full-height column of zero-width cells — so the
  // module reports nothing at all rather than leak that through.
  for (const [width, height] of [[0, 0], [0, 400], [400, 0]]) {
    const unsized = layoutItems([{ label: 'a', ageDays: 1 }, { label: 'b', ageDays: 90 }], { width, height, gap: 0 });
    assert.deepEqual(
      unsized.map((cell) => ({ x: cell.x, y: cell.y, w: cell.w, h: cell.h })),
      [{ x: 0, y: 0, w: 0, h: 0 }, { x: 0, y: 0, w: 0, h: 0 }],
      `a ${width}x${height} canvas should yield zero-size cells`,
    );
  }
});

test('the layout does not mutate its input', () => {
  const items = portfolio.slice(0, 8).map((item) => Object.freeze({ ...item }));
  Object.freeze(items);
  const snapshot = items.map((item) => item.label);
  layoutItems(items, { width: 400, gap: 2 });
  assert.deepEqual(items.map((item) => item.label), snapshot);
});

test('defaults are the documented ones', () => {
  const cells = layoutItems([{ label: 'a' }], {});
  assert.equal(DEFAULT_WIDTH, 1000);
  assert.deepEqual(
    { x: cells[0].x, y: cells[0].y, w: cells[0].w, h: cells[0].h },
    { x: 0, y: 0, w: DEFAULT_WIDTH, h: DEFAULT_WIDTH },
    'a square stage of DEFAULT_WIDTH, with no gutter',
  );
});
