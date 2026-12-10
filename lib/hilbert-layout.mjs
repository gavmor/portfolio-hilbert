/**
 * Hilbert-curve layout engine for the portfolio (gavmor/portfolio-hilbert#1).
 *
 * Zero UI dependencies: this module knows nothing about the data fetch, the DOM
 * or the renderer. It turns an ordered list of items into grid cells sitting on
 * a Hilbert curve, plus the pixel geometry needed to draw them.
 *
 * The curve geometry itself is **not** hand-rolled: it is delegated to
 * `hilbert-curve` 2.0.5 (see docs/hilbert-spike.md for the comparison against
 * `d3-hilbert` that led to that choice). What this module adds on top is
 * validation (upstream silently returns `{x:0,y:0}` for out-of-range indices),
 * curve-order selection and the render geometry.
 *
 * Coordinate system: cells are indexed `col` (x, left to right) and `row`
 * (y, top to bottom), both integers in `[0, 2^order)`. Pixel geometry uses the
 * same orientation, so `y` grows downwards from the top-left corner.
 *
 * @module hilbert-layout
 */

import * as hilbertCurveModule from 'hilbert-curve';

/**
 * `hilbert-curve` ships two builds with different shapes: the CJS/UMD build
 * (`main`) exposes the functions on `module.exports`, while the ES build
 * (`module`, which bundlers and browsers pick) exposes them as named exports
 * only, with no default. Resolve the module in a way that works under both, so
 * `import X from 'hilbert-curve'` does not quietly depend on Node's CJS interop
 * and then break in the browser.
 */
const curve =
  typeof hilbertCurveModule.indexToPoint === 'function'
    ? hilbertCurveModule
    : hilbertCurveModule.default;

if (typeof curve?.indexToPoint !== 'function' || typeof curve?.pointToIndex !== 'function') {
  throw new Error('hilbert-curve did not expose indexToPoint/pointToIndex; check the installed version (2.0.5 expected)');
}

/**
 * Largest supported curve order. `4^26` is the biggest cell count that is still
 * an exactly representable integer in a JS number; anything past that would
 * silently lose precision in distance values.
 */
export const MAX_ORDER = 26;

/** Default total width, in pixels, of the square the layout is fitted into. */
export const DEFAULT_WIDTH = 1000;

/**
 * Assert that `order` is a usable curve order.
 * @param {number} order
 * @returns {void}
 */
function assertOrder(order) {
  if (!Number.isInteger(order) || order < 0 || order > MAX_ORDER) {
    throw new RangeError(`order must be an integer in [0, ${MAX_ORDER}], received ${String(order)}`);
  }
}

/**
 * Assert that `count` is a usable item count.
 * @param {number} count
 * @returns {void}
 */
function assertCount(count) {
  if (!Number.isInteger(count) || count < 0) {
    throw new RangeError(`count must be a non-negative integer, received ${String(count)}`);
  }
}

/**
 * Number of cells in a curve of the given order, i.e. `4^order`.
 * @param {number} order
 * @returns {number}
 */
export function cellCount(order) {
  assertOrder(order);
  return 4 ** order;
}

/**
 * Cells per side of a curve of the given order, i.e. `2^order`.
 * @param {number} order
 * @returns {number}
 */
export function sideLength(order) {
  assertOrder(order);
  return 2 ** order;
}

/**
 * Smallest curve order whose `4^order` cells can hold `count` items.
 *
 * `0` and `1` both give order `0` (a single cell): a curve of order 0 holds one
 * item, and an empty portfolio needs no cells at all. Exact powers of four land
 * on the tight fit — `orderForCount(4) === 1`, `orderForCount(16) === 2` — while
 * one item past a power of four bumps the order (`orderForCount(5) === 2`).
 *
 * @param {number} count Number of items to place; a non-negative integer.
 * @returns {number} Curve order `n` such that `4^n >= count`.
 */
export function orderForCount(count) {
  assertCount(count);
  let order = 0;
  while (4 ** order < count) order += 1;
  if (order > MAX_ORDER) {
    throw new RangeError(`count ${count} needs order > ${MAX_ORDER} (${4 ** MAX_ORDER} cells)`);
  }
  return order;
}

/**
 * Map a distance along the curve to its grid cell (`d2xy`).
 * @param {number} distance Index along the curve, integer in `[0, 4^order)`.
 * @param {number} order Curve order.
 * @returns {{ x: number, y: number }} Cell coordinates, `0 <= x, y < 2^order`.
 */
export function d2xy(distance, order) {
  assertOrder(order);
  const cells = cellCount(order);
  if (!Number.isInteger(distance) || distance < 0 || distance >= cells) {
    throw new RangeError(`distance must be an integer in [0, ${cells}) for order ${order}, received ${String(distance)}`);
  }
  const point = curve.indexToPoint(distance, order);
  return { x: point.x, y: point.y };
}

/**
 * Map a grid cell to its distance along the curve (`xy2d`), the inverse of
 * {@link d2xy}.
 * @param {{ x: number, y: number }} point Cell coordinates.
 * @param {number} order Curve order.
 * @returns {number} Distance along the curve, integer in `[0, 4^order)`.
 */
export function xy2d(point, order) {
  assertOrder(order);
  const { x, y } = point ?? {};
  const side = sideLength(order);
  for (const [name, value] of [['x', x], ['y', y]]) {
    if (!Number.isInteger(value) || value < 0 || value >= side) {
      throw new RangeError(`point.${name} must be an integer in [0, ${side}) for order ${order}, received ${String(value)}`);
    }
  }
  return curve.pointToIndex({ x, y }, order);
}

/**
 * Every cell of a curve, in curve order. Useful for drawing the curve path
 * faintly through the trailing cells a small portfolio leaves empty.
 * @param {number} order Curve order.
 * @returns {Array<{ x: number, y: number }>} `4^order` cells, starting at distance 0.
 */
export function curveCells(order) {
  const cells = [];
  const total = cellCount(order);
  for (let d = 0; d < total; d += 1) cells.push(d2xy(d, order));
  return cells;
}

/**
 * Lay an ordered list of items out along a Hilbert curve.
 *
 * Items are placed in the order given: `items[0]` sits at curve distance 0
 * (the start of the curve) and each following item takes the next cell. Cells
 * beyond `items.length` are left empty — that is deliberate and visible, not
 * hidden (see issue #1).
 *
 * @param {readonly any[]} items Items in curve order. The item itself is
 *   passed through untouched as `cell.item`.
 * @param {object} [options]
 * @param {number} [options.width=DEFAULT_WIDTH] Side of the square, in pixels,
 *   that the grid is fitted into. Cell size is derived from this.
 * @param {number} [options.gap=0] Gap between neighbouring cells, in pixels.
 * @returns {{
 *   order: number,
 *   side: number,
 *   cellCount: number,
 *   width: number,
 *   height: number,
 *   size: number,
 *   gap: number,
 *   cells: Array<{
 *     item: any, index: number, distance: number,
 *     col: number, row: number,
 *     x: number, y: number, size: number
 *   }>
 * }} Layout: curve metadata plus one entry per item. `x`/`y` are the top-left
 *   pixel corner of the cell, `size` its side in pixels.
 */
export function layoutItems(items, { width = DEFAULT_WIDTH, gap = 0 } = {}) {
  if (items == null || typeof items.length !== 'number') {
    throw new TypeError('items must be an array-like list');
  }
  if (typeof width !== 'number' || !Number.isFinite(width) || width <= 0) {
    throw new RangeError(`width must be a positive finite number, received ${String(width)}`);
  }
  if (typeof gap !== 'number' || !Number.isFinite(gap) || gap < 0) {
    throw new RangeError(`gap must be a non-negative finite number, received ${String(gap)}`);
  }

  const total = items.length;
  const order = orderForCount(total);
  const side = sideLength(order);
  const usable = width - gap * (side - 1);
  if (usable <= 0) {
    throw new RangeError(`gap ${gap} leaves no room for cells across a side of ${side} in width ${width}`);
  }
  const size = usable / side;

  const cells = new Array(total);
  for (let index = 0; index < total; index += 1) {
    const { x: col, y: row } = d2xy(index, order);
    cells[index] = Object.freeze({
      item: items[index],
      index,
      distance: index,
      col,
      row,
      x: col * (size + gap),
      y: row * (size + gap),
      size,
    });
  }

  return Object.freeze({
    order,
    side,
    cellCount: cellCount(order),
    width,
    height: width,
    size,
    gap,
    cells: Object.freeze(cells),
  });
}
