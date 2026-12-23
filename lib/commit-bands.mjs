/**
 * Commit bands: the single source of truth for how a repo's `commits` count
 * (data/repos.json, written by scripts/fetch_repos.mjs) is quantised into five
 * bands, and how much treemap area each band carries.
 *
 * Layout, UI (legend, tooltip, panel) and tests all import from here; nothing
 * else may restate an edge, a label or a weight. The reasoning and the measured
 * distribution are in docs/design.md §18.
 *
 * Zero dependencies and no DOM, so it loads unchanged in Node and the browser.
 *
 * @module commit-bands
 */

/**
 * Inclusive upper edge of each band but the last, in commits.
 *
 * Quantiles (20th/40th/60th/80th percentile) of the 137 public records
 * committed on 2026-12-23, which split them 32 / 28 / 24 / 26 / 27. The edges
 * are then frozen, so a rebuild never silently re-cuts the bands.
 */
export const COMMIT_BAND_EDGES = Object.freeze([2, 5, 13, 37]);

/** Area weight of each band, in band order. A band's tiles are `weight`× the base area. */
export const COMMIT_BAND_WEIGHTS = Object.freeze([1, 2, 3, 4, 5]);

const ids = ['c1', 'c2', 'c3', 'c4', 'c5'];

function labelFor(index) {
  const upper = COMMIT_BAND_EDGES[index];
  if (index === 0) return `≤ ${upper} commits`;
  const lower = COMMIT_BAND_EDGES[index - 1] + 1;
  if (index === COMMIT_BAND_EDGES.length) return `${lower}+ commits`;
  return `${lower}–${upper} commits`;
}

/**
 * The five bands, fewest commits first.
 *
 * `min`/`max` are inclusive; `max` is `Infinity` for the last band.
 * `id` is stable (use it as a CSS/DOM key); `label` is the legend text.
 *
 * @type {ReadonlyArray<Readonly<{ id: string, index: number, label: string, min: number, max: number, weight: number }>>}
 */
export const COMMIT_BANDS = Object.freeze(
  ids.map((id, index) =>
    Object.freeze({
      id,
      index,
      label: labelFor(index),
      min: index === 0 ? 0 : COMMIT_BAND_EDGES[index - 1] + 1,
      max: index === COMMIT_BAND_EDGES.length ? Infinity : COMMIT_BAND_EDGES[index],
      weight: COMMIT_BAND_WEIGHTS[index],
    }),
  ),
);

/**
 * The band a commit count falls in.
 * @param {number} commits Non-negative integer.
 * @returns {typeof COMMIT_BANDS[number]}
 */
export function commitBandOf(commits) {
  if (!Number.isInteger(commits) || commits < 0) {
    throw new RangeError(`commits must be a non-negative integer, received ${String(commits)}`);
  }
  const index = COMMIT_BAND_EDGES.findIndex((edge) => commits <= edge);
  return COMMIT_BANDS[index === -1 ? COMMIT_BANDS.length - 1 : index];
}

/**
 * Area weight for a commit count. A record with no count (`null`, i.e. a
 * private tile) gets the lightest weight rather than a guess.
 * @param {number|null|undefined} commits
 * @returns {number}
 */
export function commitWeightOf(commits) {
  return commits == null ? COMMIT_BANDS[0].weight : commitBandOf(commits).weight;
}
