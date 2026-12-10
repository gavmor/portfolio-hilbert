/**
 * Squarified-treemap layout for the portfolio (gavmor/portfolio-hilbert#1).
 *
 * Zero UI dependencies: this module knows nothing about the data fetch, the DOM
 * or the renderer. It turns an ordered list of items into rectangles on a
 * canvas, with area weighted by how recently each item was touched.
 *
 * The tiling itself is **not** hand-rolled: it is delegated to `d3-hierarchy`'s
 * `treemap` + `treemapSquarify`, which keeps tiles close to square by
 * construction and fills the canvas exactly. What this module adds on top is
 * the weight model (recency → area), stable indexing (item `i` keeps index `i`,
 * so Prev/Next still walk newest to oldest), gutter handling, and degenerate
 * cases (empty list, one item, zero-size canvas) that the raw library answers
 * with NaN or off-canvas coordinates.
 *
 * Coordinate system: `x` grows to the right, `y` grows downwards, both from the
 * top-left corner of a `width` × `height` canvas (square unless `height` is
 * given). Each cell is `{ item, index, x, y, w, h }` — `x`/`y` are the top-left
 * pixel corner, `w`/`h` the size in pixels.
 *
 * Gutters: `gap` is the visible space between neighbours. It is split evenly
 * between the two sides that meet, so neighbouring tiles are exactly `gap`
 * apart, and the outer edge of the canvas stays flush (no wasted margin). With
 * `gap: 0` the cells tile the canvas exactly.
 *
 * @module treemap-layout
 */

import { hierarchy, treemap, treemapSquarify } from 'd3-hierarchy';

/** Area of a tile that has not been touched for a very long time. */
export const BASE_WEIGHT = 1;

/** Area of the freshest possible tile, i.e. `BASE_WEIGHT + 5`. */
export const NEWEST_WEIGHT = 6;

/**
 * Recency decay, in days: `exp(-ageDays / RECENCY_DECAY_DAYS)`. At 300 days a
 * tile keeps `exp(-1) ≈ 37%` of the extra area recency buys it, which makes the
 * newest project ≈ `NEWEST_WEIGHT`× the area of the oldest.
 */
export const RECENCY_DECAY_DAYS = 300;

/** Default canvas side, in pixels, when the caller gives no width. */
export const DEFAULT_WIDTH = 1000;

/** Default gutter, in pixels, between neighbouring tiles. */
export const DEFAULT_GAP = 0;

/** Milliseconds in a day, matching `src/derive.mjs`. */
const DAY_MS = 86_400_000;

/**
 * Area weight for an item's age: `BASE_WEIGHT + 5 · exp(-ageDays / 300)`, the
 * one tunable in the layout. An unknown age is treated as the oldest (`1`), so
 * a record with no usable date cannot silently inflate a tile.
 *
 * @param {number|null} ageDays Whole days since the item was last touched, or
 *   `null` when the item carries no date.
 * @returns {number} Weight in `[BASE_WEIGHT, NEWEST_WEIGHT]`.
 */
export function recencyWeight(ageDays) {
  if (ageDays == null) return BASE_WEIGHT;
  if (typeof ageDays !== 'number' || !Number.isFinite(ageDays) || ageDays < 0) {
    throw new RangeError(`ageDays must be a non-negative finite number or null, received ${String(ageDays)}`);
  }
  const decay = Math.exp(-ageDays / RECENCY_DECAY_DAYS);
  return BASE_WEIGHT + (NEWEST_WEIGHT - BASE_WEIGHT) * decay;
}

/** Alias of {@link recencyWeight}, for call sites that read better as `weightOf(age)`. */
export const weightOf = recencyWeight;

/**
 * Age of an item in whole days, from whichever date the data pipeline exposed.
 *
 * `src/derive.mjs`'s `toProjects` already attaches `ageDays` to every record, so
 * that is preferred; the raw `pushed_at` ISO timestamp (the field
 * `data/repos.json` stores) is the fallback. A record with neither yields
 * `null`, which {@link recencyWeight} reads as the oldest tile.
 *
 * @param {object} item A project record.
 * @param {number} [now=Date.now()] Reference instant in epoch milliseconds.
 * @returns {number|null} Non-negative integer day count, or `null`.
 */
export function ageDaysOf(item, now = Date.now()) {
  if (item == null || typeof item !== 'object') return null;
  if (typeof item.ageDays === 'number' && Number.isFinite(item.ageDays)) {
    return Math.max(0, Math.floor(item.ageDays));
  }
  const stamp = item.pushed_at ?? item.pushedAt ?? item.date;
  if (typeof stamp !== 'string' && !(stamp instanceof Date)) return null;
  const time = stamp instanceof Date ? stamp.getTime() : Date.parse(stamp);
  if (Number.isNaN(time)) return null;
  return Math.max(0, Math.floor((now - time) / DAY_MS));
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
 * Lay an ordered list of items out as a recency-weighted squarified treemap.
 *
 * The order of the returned array is the order of `items`: element `i` is the
 * layout for `items[i]` and carries `index: i`, no matter where the squarifier
 * put it on the canvas. Data arrives newest first (`src/derive.mjs` never
 * sorts), so index order is still "newest to oldest" for Prev/Next.
 *
 * The function never throws for an empty list, a one- or two-item list, or a
 * zero-size canvas: those return cells with finite zero geometry instead of
 * NaN. It does throw for a non-list and for negative or non-finite numbers,
 * which are caller bugs rather than data shapes.
 *
 * @param {readonly object[]} items Items in data order (newest first).
 * @param {object} [options]
 * @param {number} [options.width=DEFAULT_WIDTH] Canvas width in pixels; `0` is
 *   legal (an unlaid-out stage) and yields zero-size cells.
 * @param {number} [options.height=width] Canvas height in pixels; square by
 *   default, which is what the page's stage is.
 * @param {number} [options.gap=DEFAULT_GAP] Gutter in pixels between
 *   neighbouring tiles, split evenly between them.
 * @param {number} [options.now=Date.now()] Reference instant used to age
 *   `pushed_at` timestamps, for deterministic tests.
 * @returns {Array<{ item: object, index: number, x: number, y: number, w: number, h: number }>}
 *   One cell per item, in input order.
 */
export function layoutItems(items, { width = DEFAULT_WIDTH, height = width, gap = DEFAULT_GAP, now = Date.now() } = {}) {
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
    const ageDays = ageDaysOf(item, now);
    nodes[index] = { item, index, ageDays, weight: recencyWeight(ageDays) };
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
