/**
 * Squarified-treemap layout for the portfolio (gavmor/portfolio-hilbert#1).
 *
 * Zero UI dependencies: this module knows nothing about the data fetch, the DOM
 * or the renderer. It turns an ordered list of items into rectangles on a
 * canvas, with area set by each item's commit-count band: five quantised steps
 * defined in `lib/commit-bands.mjs` (docs/design.md §18). Recency plays no part
 * in size.
 *
 * The tiling itself is **not** hand-rolled: it is delegated to `d3-hierarchy`'s
 * `treemap` + `treemapSquarify`, which keeps tiles close to square by
 * construction and fills the canvas exactly. What this module adds on top is
 * the weight model (commit band → area), stable indexing (item `i` keeps index
 * `i`, so Prev/Next still walk newest to oldest), gutter handling, and
 * degenerate cases (empty list, one item, zero-size canvas) that the raw
 * library answers with NaN or off-canvas coordinates.
 *
 * Coordinate system: `x` grows to the right, `y` grows downwards, both from the
 * top-left corner of a `width` × `height` canvas (square unless `height` is
 * given). Each cell is `{ item, index, x, y, w, h }` — `x`/`y` are the top-left
 * pixel corner, `w`/`h` the size in pixels.
 *
 * Gutters: `gap` is the visible space between neighbours. It is split evenly
 * between the two sides that meet, so neighbouring tiles are exactly `gap`
 * apart, and the outer edge of the canvas stays flush (no wasted margin). With
 * `gap: 0` the cells tile the canvas exactly and every tile's area is exactly
 * `weight / Σweights` of the canvas, so there are only five distinct areas.
 * With a gutter each tile also loses a strip of `gap / 2` on every side, so
 * areas stay ordered by band but are no longer exactly equal within one.
 *
 * @module treemap-layout
 */

import { hierarchy, treemap, treemapSquarify } from 'd3-hierarchy';
import { COMMIT_BANDS, commitWeightOf } from './commit-bands.mjs';

/** Area weight of the lightest band. Every tile gets at least this, so none can vanish. */
export const BASE_WEIGHT = COMMIT_BANDS[0].weight;

/** Area weight of the busiest band: its tiles are `MAX_WEIGHT / BASE_WEIGHT`× the lightest. */
export const MAX_WEIGHT = COMMIT_BANDS[COMMIT_BANDS.length - 1].weight;

/** Default canvas side, in pixels, when the caller gives no width. */
export const DEFAULT_WIDTH = 1000;

/** Default gutter, in pixels, between neighbouring tiles. */
export const DEFAULT_GAP = 0;

/**
 * The commit count of an item, or `null` when it carries none we can use.
 *
 * `null`, a missing field, a non-number and a negative or fractional number all
 * read as "no count" and land in the lowest band, so one malformed record can
 * neither crash the page nor inflate a tile. (Bad data is rejected earlier, by
 * `scripts/validate-data.mjs` at build time and `src/derive.mjs` at load.)
 *
 * @param {object} item A project record.
 * @returns {number|null} A non-negative integer, or `null`.
 */
export function commitsOf(item) {
  if (item == null || typeof item !== 'object') return null;
  const { commits } = item;
  return Number.isInteger(commits) && commits >= 0 ? commits : null;
}

/**
 * Area weight of an item: the weight of its commit band, `1`…`5`. Zero commits
 * and a missing count both give the lowest band's weight, never `0`.
 *
 * @param {object} item A project record.
 * @returns {number} One of the `COMMIT_BANDS[*].weight` values.
 */
export function weightOf(item) {
  return commitWeightOf(commitsOf(item));
}

/**
 * Clamp a coordinate or a length into a range, turning NaN into the low bound.
 *
 * @param {number} value
 * @param {number} low
 * @param {number} high
 * @returns {number}
 */
function clamp(value, low, high) {
  if (!Number.isFinite(value)) return low;
  return Math.min(Math.max(value, low), Math.max(low, high));
}

/**
 * Lay an ordered list of items out as a commit-band-weighted squarified treemap.
 *
 * The order of the returned array is the order of `items`: element `i` is the
 * layout for `items[i]` and carries `index: i`, no matter where the squarifier
 * put it on the canvas. Data arrives newest first (`src/derive.mjs` never
 * sorts), so index order is still "newest to oldest" for Prev/Next. The result
 * depends only on the items' commit counts, their order and the canvas: the
 * same input always yields the same geometry.
 *
 * The function never throws for an empty list, a one- or two-item list, or a
 * zero-size canvas: those return cells with finite zero geometry instead of
 * NaN. It does throw for a non-list and for negative or non-finite numbers,
 * which are caller bugs rather than data shapes.
 *
 * @param {readonly object[]} items Items in data order (newest first), each
 *   with an optional integer `commits`.
 * @param {object} [options]
 * @param {number} [options.width=DEFAULT_WIDTH] Canvas width in pixels; `0` is
 *   legal (an unlaid-out stage) and yields zero-size cells.
 * @param {number} [options.height=width] Canvas height in pixels; square by
 *   default, which is what the page's stage is.
 * @param {number} [options.gap=DEFAULT_GAP] Gutter in pixels between
 *   neighbouring tiles, split evenly between them.
 * @returns {Array<{ item: object, index: number, x: number, y: number, w: number, h: number }>}
 *   One cell per item, in input order.
 */
export function layoutItems(items, { width = DEFAULT_WIDTH, height = width, gap = DEFAULT_GAP } = {}) {
  if (items == null || typeof items.length !== 'number') {
    throw new TypeError('items must be an array-like list');
  }
  for (const [name, value] of [['width', width], ['height', height], ['gap', gap]]) {
    if (typeof value !== 'number' || !Number.isFinite(value) || value < 0) {
      throw new RangeError(`${name} must be a non-negative finite number, received ${String(value)}`);
    }
  }

  const total = items.length;
  const cells = new Array(total);
  if (total === 0) return cells;

  const nodes = new Array(total);
  for (let index = 0; index < total; index += 1) {
    const item = items[index];
    nodes[index] = { item, index, weight: weightOf(item) };
  }

  // A stage with no size cannot be tiled: d3 divides by the canvas and hands
  // back NaN. Report the cells it would have drawn, all at zero size.
  if (width === 0 || height === 0) {
    for (let index = 0; index < total; index += 1) {
      cells[index] = { item: nodes[index].item, index, x: 0, y: 0, w: 0, h: 0 };
    }
    return cells;
  }

  const root = hierarchy({ children: nodes }).sum((node) => node.weight ?? 0);
  treemap()
    .tile(treemapSquarify)
    .size([width, height])
    .paddingInner(gap)
    .paddingOuter(0)
    .round(false)(root);

  for (const leaf of root.leaves()) {
    const { item, index } = leaf.data;
    // d3 can land a hair past the edge (`100.00000000000003`) through floating
    // point error, and a gutter wider than the canvas produces negative sizes.
    const x = clamp(leaf.x0, 0, width);
    const y = clamp(leaf.y0, 0, height);
    cells[index] = {
      item,
      index,
      x,
      y,
      w: clamp(leaf.x1 - leaf.x0, 0, width - x),
      h: clamp(leaf.y1 - leaf.y0, 0, height - y),
    };
  }

  const unplaced = cells.findIndex((cell) => cell === undefined);
  if (unplaced !== -1) throw new Error(`treemap left item ${unplaced} unplaced; this is a bug in the layout`);

  return cells;
}
