import test from 'node:test';
import assert from 'node:assert/strict';

import {
  MAX_ORDER,
  DEFAULT_WIDTH,
  cellCount,
  sideLength,
  orderForCount,
  d2xy,
  xy2d,
  curveCells,
  layoutItems,
} from '../lib/hilbert-layout.mjs';

const ORDERS = [0, 1, 2, 3, 4, 5];

test('curve size helpers', () => {
  assert.equal(cellCount(0), 1);
  assert.equal(cellCount(1), 4);
  assert.equal(cellCount(2), 16);
  assert.equal(cellCount(3), 64);
  assert.equal(sideLength(0), 1);
  assert.equal(sideLength(3), 8);
});

test('known small-order cells: order 0 is a single cell', () => {
  assert.deepEqual(d2xy(0, 0), { x: 0, y: 0 });
});

test('known small-order cells: order 1 walks a U shape', () => {
  assert.deepEqual([0, 1, 2, 3].map((d) => d2xy(d, 1)), [
    { x: 0, y: 0 },
    { x: 0, y: 1 },
    { x: 1, y: 1 },
    { x: 1, y: 0 },
  ]);
});

test('known small-order cells: order 2 matches the published hilbert-curve table', () => {
  // 1  2  15 16        distance -> cell, laid out as a 4x4 square
  // 4  3  14 13
  // 5  8  9  12
  // 6  7  10 11
  const expected = [
    { x: 0, y: 0 }, { x: 1, y: 0 }, { x: 1, y: 1 }, { x: 0, y: 1 },
    { x: 0, y: 2 }, { x: 0, y: 3 }, { x: 1, y: 3 }, { x: 1, y: 2 },
    { x: 2, y: 2 }, { x: 2, y: 3 }, { x: 3, y: 3 }, { x: 3, y: 2 },
    { x: 3, y: 1 }, { x: 2, y: 1 }, { x: 2, y: 0 }, { x: 3, y: 0 },
  ];
  assert.deepEqual([...Array(16).keys()].map((d) => d2xy(d, 2)), expected);
  assert.deepEqual(expected.map((p) => xy2d(p, 2)), [...Array(16).keys()]);
});

test('known order-3 values published by the upstream library', () => {
  assert.deepEqual(d2xy(17, 3), { x: 1, y: 4 });
  assert.equal(xy2d({ x: 5, y: 2 }, 3), 55);
});

test('xy2d inverts d2xy for every cell of orders 0-5', () => {
  for (const order of ORDERS) {
    for (let d = 0; d < cellCount(order); d += 1) {
      assert.equal(xy2d(d2xy(d, order), order), d, `order ${order}, distance ${d}`);
    }
  }
});

test('consecutive distances are orthogonally adjacent cells', () => {
  for (const order of ORDERS) {
    if (order === 0) continue;
    const total = cellCount(order);
    let previous = d2xy(0, order);
    for (let d = 1; d < total; d += 1) {
      const current = d2xy(d, order);
      const step = Math.abs(current.x - previous.x) + Math.abs(current.y - previous.y);
      assert.equal(step, 1, `order ${order}: distance ${d - 1} -> ${d} jumped ${step} cells`);
      previous = current;
    }
  }
});

test('the curve visits every cell exactly once', () => {
  for (const order of ORDERS) {
    const total = cellCount(order);
    const seen = new Set();
    for (let d = 0; d < total; d += 1) {
      const { x, y } = d2xy(d, order);
      assert.ok(x >= 0 && x < sideLength(order), `x ${x} out of bounds at order ${order}`);
      assert.ok(y >= 0 && y < sideLength(order), `y ${y} out of bounds at order ${order}`);
      seen.add(`${x},${y}`);
    }
    assert.equal(seen.size, total, `order ${order} revisited a cell`);
  }
});

test('d2xy and xy2d reject out-of-range and non-integer input', () => {
  assert.throws(() => d2xy(4, 1), RangeError);
  assert.throws(() => d2xy(-1, 2), RangeError);
  assert.throws(() => d2xy(1.5, 2), RangeError);
  assert.throws(() => d2xy(0, -1), RangeError);
  assert.throws(() => d2xy(0, MAX_ORDER + 1), RangeError);
  assert.throws(() => xy2d({ x: 4, y: 0 }, 2), RangeError);
  assert.throws(() => xy2d({ x: 0, y: -1 }, 2), RangeError);
  assert.throws(() => xy2d({ x: 0.5, y: 0 }, 2), RangeError);
  assert.throws(() => xy2d({}, 2), RangeError);
  assert.throws(() => xy2d(undefined, 2), RangeError);
});

test('curveCells returns the whole curve in order', () => {
  for (const order of ORDERS) {
    const cells = curveCells(order);
    assert.equal(cells.length, cellCount(order));
    assert.deepEqual(cells, [...Array(cellCount(order)).keys()].map((d) => d2xy(d, order)));
  }
});

test('orderForCount: 0 and 1 fit a single cell', () => {
  assert.equal(orderForCount(0), 0);
  assert.equal(orderForCount(1), 0);
});

test('orderForCount: exact powers of four are a tight fit', () => {
  assert.equal(orderForCount(4), 1);
  assert.equal(orderForCount(16), 2);
  assert.equal(orderForCount(64), 3);
  assert.equal(orderForCount(256), 4);
  for (let order = 0; order <= 8; order += 1) {
    assert.equal(orderForCount(4 ** order), order, `4^${order} should need order ${order}`);
  }
});

test('orderForCount: one item past a power of four bumps the order', () => {
  assert.equal(orderForCount(2), 1);
  assert.equal(orderForCount(3), 1);
  assert.equal(orderForCount(5), 2);
  assert.equal(orderForCount(15), 2);
  assert.equal(orderForCount(17), 3);
  assert.equal(orderForCount(63), 3);
  assert.equal(orderForCount(65), 4);
});

test('orderForCount holds just under each power of four', () => {
  assert.equal(orderForCount(3), 1);
  assert.equal(orderForCount(15), 2);
  assert.equal(orderForCount(255), 4);
  assert.equal(orderForCount(1023), 5);
  for (let order = 1; order <= 8; order += 1) {
    assert.equal(orderForCount(4 ** order - 1), order, `4^${order} - 1 still needs order ${order}`);
  }
});

test('orderForCount rejects bad input', () => {
  assert.throws(() => orderForCount(-1), RangeError);
  assert.throws(() => orderForCount(1.5), RangeError);
  assert.throws(() => orderForCount('5'), RangeError);
});

test('layoutItems places items in curve order with unique cells', () => {
  const items = [...Array(10).keys()].map((i) => ({ id: `repo-${i}` }));
  const layout = layoutItems(items, { width: 1000 });

  assert.equal(layout.order, 2);
  assert.equal(layout.side, 4);
  assert.equal(layout.cellCount, 16);
  assert.equal(layout.cells.length, 10);

  const seen = new Set();
  layout.cells.forEach((cell, index) => {
    assert.equal(cell.index, index);
    assert.equal(cell.item, items[index]);
    assert.equal(cell.distance, index);
    assert.deepEqual({ x: cell.col, y: cell.row }, d2xy(index, layout.order));
    assert.equal(xy2d({ x: cell.col, y: cell.row }, layout.order), index);
    seen.add(`${cell.col},${cell.row}`);
  });
  assert.equal(seen.size, items.length);
});

test('layoutItems geometry fills the given width exactly, gaps included', () => {
  for (const [count, width, gap] of [[1, 100, 0], [5, 100, 2], [16, 640, 4], [40, 900, 1.5]]) {
    const layout = layoutItems(Array.from({ length: count }, (_, i) => i), { width, gap });
    const pitch = layout.size + gap;
    for (const cell of layout.cells) {
      assert.ok(cell.size > 0, `cell size must be positive (count ${count})`);
      assert.ok(Math.abs(cell.x - cell.col * pitch) < 1e-9, 'x follows col * pitch');
      assert.ok(Math.abs(cell.y - cell.row * pitch) < 1e-9, 'y follows row * pitch');
      assert.ok(cell.x >= 0 && cell.y >= 0, 'cells stay inside the square');
      assert.ok(cell.col < layout.side && cell.row < layout.side, 'cells stay inside the grid');
      assert.ok(cell.x + cell.size <= width + 1e-9, `cell exceeds width (count ${count})`);
      assert.ok(cell.y + cell.size <= width + 1e-9, `cell exceeds height (count ${count})`);
    }
  }
});

test('a full curve reaches the far edges, flush with the requested width', () => {
  // Only a complete curve is guaranteed to touch the far corner; a prefix of the
  // curve (a small portfolio) deliberately leaves trailing cells empty.
  for (const [order, width, gap] of [[1, 200, 0], [2, 512, 6], [3, 1000, 2]]) {
    const count = cellCount(order);
    const layout = layoutItems(Array.from({ length: count }, (_, i) => i), { width, gap });
    assert.equal(layout.order, order);
    const rightmost = Math.max(...layout.cells.map((c) => c.x + c.size));
    const lowest = Math.max(...layout.cells.map((c) => c.y + c.size));
    assert.ok(Math.abs(rightmost - width) < 1e-9, `rightmost edge ${rightmost} should touch ${width}`);
    assert.ok(Math.abs(lowest - width) < 1e-9, `lowest edge ${lowest} should touch ${width}`);
  }
});

test('a partial curve stays inside the square but leaves trailing cells empty', () => {
  const layout = layoutItems(Array.from({ length: 9 }, (_, i) => i), { width: 512, gap: 6 });
  assert.equal(layout.order, 2);
  assert.equal(layout.cellCount, 16);
  const occupied = new Set(layout.cells.map((c) => `${c.col},${c.row}`));
  assert.equal(occupied.size, 9);
  assert.ok(occupied.size < layout.cellCount, 'trailing cells are left empty by design');
  for (const cell of layout.cells) {
    assert.ok(cell.x + cell.size <= 512, 'no cell overflows the square');
    assert.ok(cell.y + cell.size <= 512, 'no cell overflows the square');
  }
});

test('layoutItems handles the empty and single-item cases', () => {
  const empty = layoutItems([]);
  assert.equal(empty.order, 0);
  assert.equal(empty.side, 1);
  assert.equal(empty.cells.length, 0);
  assert.equal(empty.size, DEFAULT_WIDTH);

  const single = layoutItems(['only'], { width: 200 });
  assert.equal(single.order, 0);
  assert.deepEqual(single.cells, [
    { item: 'only', index: 0, distance: 0, col: 0, row: 0, x: 0, y: 0, size: 200 },
  ]);
});

test('layoutItems rejects impossible geometry and bad input', () => {
  assert.throws(() => layoutItems(null), TypeError);
  assert.throws(() => layoutItems([], { width: 0 }), RangeError);
  assert.throws(() => layoutItems([], { width: -5 }), RangeError);
  assert.throws(() => layoutItems([], { width: Number.NaN }), RangeError);
  assert.throws(() => layoutItems([], { gap: -1 }), RangeError);
  assert.throws(() => layoutItems(Array.from({ length: 5 }, (_, i) => i), { width: 10, gap: 10 }), RangeError);
});

test('the upstream ES build exposes the named exports the module relies on', async () => {
  // The CJS/UMD build hangs the functions on module.exports, the ES build (what
  // bundlers and browsers pick) has named exports only. Losing that distinction
  // breaks the browser build at runtime, not in Node, so guard it here.
  const { readFileSync } = await import('node:fs');
  const { createRequire } = await import('node:module');
  const { pathToFileURL } = await import('node:url');

  const require = createRequire(import.meta.url);
  const pkgPath = require.resolve('hilbert-curve/package.json');
  const pkg = JSON.parse(readFileSync(pkgPath, 'utf8'));
  const esBuild = pkg.module ?? pkg.exports?.['.']?.import ?? pkg.main;
  assert.ok(esBuild, 'hilbert-curve must declare an ES build');

  const source = readFileSync(new URL(esBuild, pathToFileURL(pkgPath)), 'utf8');
  const exportClause = source.match(/export\s*\{([^}]*)\}/)?.[1] ?? '';
  assert.match(exportClause, /indexToPoint/, 'ES build must export indexToPoint by name');
  assert.match(exportClause, /pointToIndex/, 'ES build must export pointToIndex by name');
});

test('layoutItems does not mutate its input', () => {
  const items = [{ id: 'a' }, { id: 'b' }, { id: 'c' }, { id: 'd' }, { id: 'e' }];
  const snapshot = items.map((i) => i.id);
  Object.freeze(items);
  layoutItems(items);
  assert.deepEqual(items.map((i) => i.id), snapshot);
});
