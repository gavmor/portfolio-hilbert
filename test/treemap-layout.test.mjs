import test from 'node:test';
import assert from 'node:assert/strict';

import {
  BASE_WEIGHT,
  NEWEST_WEIGHT,
  DEFAULT_WIDTH,
  RECENCY_DECAY_DAYS,
  recencyWeight,
  ageDaysOf,
  layoutItems,
} from '../lib/treemap-layout.mjs';

/**
 * Every fixture is dated relative to this instant and every call passes it as
 * `now`, so nothing here depends on the wall clock and a rerun in 2031 sees the
 * same geometry. The date is the one the design spec was wired to.
 */
const NOW = Date.parse('2026-12-10T12:00:00Z');
const DAY_MS = 86_400_000;
const iso = (daysAgo) => new Date(NOW - daysAgo * DAY_MS).toISOString();

/** Floating-point slack for area sums and edge comparisons, in px / px². */
const EPS = 1e-6;

/**
 * A realistic portfolio: 126 repos (the count the page actually ships), each
 * pushed a week after the previous one, so ages span roughly two years and the
 * weights vary enough for squarifying to be non-trivial.
 */
const portfolio = Array.from({ length: 126 }, (_, i) => ({
  name: `repo-${String(i).padStart(3, '0')}`,
  label: `L${i}`,
  pushed_at: iso(i * 7),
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
    const cells = layoutItems(portfolio, { width, height, gap: 0, now: NOW });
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
    const cells = layoutItems(portfolio, { width, height, gap, now: NOW });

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
    const cells = layoutItems(portfolio, { width, gap, now: NOW });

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
  const cells = layoutItems(portfolio, { width: 1000, gap: 2, now: NOW });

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

  const cells = layoutItems(shuffled, { width: 1000, gap: 3, now: NOW });

  assert.equal(cells.length, shuffled.length);
  cells.forEach((cell, i) => {
    assert.equal(cell.index, i, `cell ${i} carries index ${cell.index}`);
    assert.equal(cell.item, shuffled[i], `cell ${i} should hold the ${i}th input item`);
  });

  // The fixture is genuinely scrambled on both axes the layout could sort by.
  assert.notDeepEqual(shuffled.map((item) => item.label), portfolio.map((item) => item.label));
  const ages = shuffled.map((item) => ageDaysOf(item, NOW));
  assert.notDeepEqual(ages, [...ages].sort((a, b) => a - b), 'input order should not be age order');
  const areas = cells.map(area);
  assert.notDeepEqual(areas, [...areas].sort((a, b) => b - a), 'input order should not be area order');

  // The layout is not the identity function on positions either: consecutive
  // items are scattered over the canvas.
  const spatial = [...cells].sort((a, b) => (a.y - b.y) || (a.x - b.x));
  assert.notDeepEqual(spatial.map((cell) => cell.index), [...cells.keys()], 'fixture should be spatially shuffled');
});

test('recency drives area: the newer of two otherwise identical items wins', () => {
  const newer = { name: 'newer', pushed_at: iso(0) };
  const older = { name: 'older', pushed_at: iso(600) };

  const weights = [ageDaysOf(newer, NOW), ageDaysOf(older, NOW)].map((days) => recencyWeight(days));
  assert.ok(weights[0] > weights[1], `newer weight ${weights[0]} should exceed older weight ${weights[1]}`);

  const cells = layoutItems([newer, older], { width: 100, height: 100, gap: 0, now: NOW });
  assert.ok(area(cells[0]) > area(cells[1]), `newer area ${area(cells[0])} should exceed older area ${area(cells[1])}`);

  // The split is proportional to the weights, not merely ordered by them.
  const expectedRatio = weights[0] / weights[1];
  const actualRatio = area(cells[0]) / area(cells[1]);
  assert.ok(
    Math.abs(actualRatio - expectedRatio) <= expectedRatio * 1e-9,
    `area ratio ${actualRatio} should match weight ratio ${expectedRatio}`,
  );

  // Same order the other way round, so the result follows the dates rather than
  // the position in the list.
  const flipped = layoutItems([older, newer], { width: 100, height: 100, gap: 0, now: NOW });
  assert.ok(area(flipped[1]) > area(flipped[0]), 'the older item must stay smaller when listed first');
});

test('the recency weight sits between BASE_WEIGHT and NEWEST_WEIGHT', () => {
  assert.equal(recencyWeight(0), NEWEST_WEIGHT);
  assert.equal(recencyWeight(null), BASE_WEIGHT, 'an item with no date is the oldest');
  assert.ok(recencyWeight(RECENCY_DECAY_DAYS) < NEWEST_WEIGHT);
  assert.ok(recencyWeight(RECENCY_DECAY_DAYS) > BASE_WEIGHT);

  let previous = Infinity;
  for (const days of [0, 1, 7, 30, 90, 300, 365, 1095, 3650, 100_000]) {
    const weight = recencyWeight(days);
    assert.ok(weight <= previous, `weight must not grow with age (${days} days)`);
    assert.ok(weight >= BASE_WEIGHT && weight <= NEWEST_WEIGHT, `weight ${weight} out of range at ${days} days`);
    previous = weight;
  }

  // Ageing is monotone whatever field the record carries.
  assert.equal(ageDaysOf({ pushed_at: iso(10) }, NOW), 10);
  assert.equal(ageDaysOf({ pushedAt: iso(10) }, NOW), 10);
  assert.equal(ageDaysOf({ date: iso(10) }, NOW), 10);
  assert.equal(ageDaysOf({ ageDays: 10 }, NOW), 10, 'a ready-made ageDays wins over a timestamp');
  assert.equal(ageDaysOf({}, NOW), null);
  assert.equal(ageDaysOf({ pushed_at: 'not a date' }, NOW), null);
});

test('the reference date is injectable, so geometry does not depend on the clock', () => {
  const items = [{ label: 'a', pushed_at: iso(5) }, { label: 'b', pushed_at: iso(50) }];
  const first = layoutItems(items, { width: 200, gap: 0, now: NOW });
  const second = layoutItems(items, { width: 200, gap: 0, now: NOW });
  assert.deepEqual(second, first, 'two calls with the same reference instant must agree exactly');

  // A frozen clock and explicit dates agree with a record that already carries
  // its age, which is what `src/derive.mjs` hands the layout in production.
  const derived = [{ label: 'a', ageDays: 5 }, { label: 'b', ageDays: 50 }];
  const fromAge = layoutItems(derived, { width: 200, gap: 0, now: NOW });
  assert.deepEqual(
    fromAge.map((cell) => ({ ...cell, item: cell.item.label })),
    first.map((cell) => ({ ...cell, item: cell.item.label })),
    'ageDays and pushed_at must age to the same weights',
  );
});

test('degenerate inputs return finite geometry instead of throwing', () => {
  const empty = layoutItems([], { width: 100, gap: 0, now: NOW });
  assert.deepEqual(empty, [], 'no items, no cells');

  const single = layoutItems([{ label: 'only', pushed_at: iso(0) }], { width: 200, height: 150, gap: 4, now: NOW });
  assert.equal(single.length, 1);
  assert.deepEqual(
    { index: single[0].index, x: single[0].x, y: single[0].y, w: single[0].w, h: single[0].h },
    { index: 0, x: 0, y: 0, w: 200, h: 150 },
    'a lone tile takes the whole canvas, gutters included',
  );

  const pair = layoutItems([
    { label: 'a', pushed_at: iso(1) },
    { label: 'b', pushed_at: iso(400) },
  ], { width: 300, height: 300, gap: 5, now: NOW });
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
    const unsized = layoutItems([{ label: 'a', ageDays: 1 }, { label: 'b', ageDays: 90 }], { width, height, gap: 0, now: NOW });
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
  layoutItems(items, { width: 400, gap: 2, now: NOW });
  assert.deepEqual(items.map((item) => item.label), snapshot);
});

test('defaults are the documented ones', () => {
  const cells = layoutItems([{ label: 'a' }], { now: NOW });
  assert.equal(DEFAULT_WIDTH, 1000);
  assert.deepEqual(
    { x: cells[0].x, y: cells[0].y, w: cells[0].w, h: cells[0].h },
    { x: 0, y: 0, w: DEFAULT_WIDTH, h: DEFAULT_WIDTH },
    'a square stage of DEFAULT_WIDTH, with no gutter',
  );
});
