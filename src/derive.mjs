/**
 * Pure derivations for the portfolio page (gavmor/portfolio-hilbert#1).
 *
 * Everything the design spec (docs/design.md §3, §5, §6, §18) computes *at
 * render time* rather than storing in data/repos.json lives here: the commit
 * band, the language category, age in days, the relative-date string, absolute
 * dates, the size label and the `hidden` filter. No DOM, no fetch — exercised
 * directly by test/derive.test.mjs.
 *
 * @module derive
 */

import { COMMIT_BANDS, commitBandOf } from '../lib/commit-bands.mjs';

/** Milliseconds in a day. */
export const DAY_MS = 86_400_000;

const MONTHS = Object.freeze(['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']);

/**
 * Whole days since the last push, clamped at zero so a clock skew or a future
 * `pushed_at` cannot produce a negative age.
 *
 * @param {string} pushedAt ISO-8601 timestamp from the data file.
 * @param {number} [now=Date.now()] Reference instant in epoch milliseconds.
 * @returns {number} Non-negative integer day count.
 */
export function ageDays(pushedAt, now = Date.now()) {
  const pushed = Date.parse(pushedAt);
  if (Number.isNaN(pushed)) throw new RangeError(`pushed_at is not a valid date: ${String(pushedAt)}`);
  return Math.max(0, Math.floor((now - pushed) / DAY_MS));
}

/**
 * The one relative-date wording used by the tooltip, list rows, panel and the
 * live region (docs/design.md §6). No other variants.
 *
 * @param {number} days Age in days.
 * @returns {string} `today`, `yesterday`, `12 days ago`, `1 month ago`,
 *   `1.3 years ago`, `4 years ago` …
 */
export function relDate(days) {
  if (!Number.isInteger(days) || days < 0) {
    throw new RangeError(`days must be a non-negative integer, received ${String(days)}`);
  }
  if (days === 0) return 'today';
  if (days === 1) return 'yesterday';
  if (days < 30) return `${days} days ago`;
  if (days < 365) {
    const months = Math.round(days / 30);
    return `${months} month${months === 1 ? '' : 's'} ago`;
  }
  const years = days < 730 ? (days / 365).toFixed(1).replace(/\.0$/, '') : String(Math.round(days / 365));
  return `${years} year${years === '1' ? '' : 's'} ago`;
}

/**
 * Absolute date, unabbreviated month, no locale surprises: `9 Dec 2026`.
 * @param {string|Date} value ISO timestamp or Date.
 * @returns {string}
 */
export function absDate(value) {
  const date = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(date.getTime())) throw new RangeError(`not a valid date: ${String(value)}`);
  // `getUTC*` keeps the label stable regardless of the build machine's zone.
  return `${date.getUTCDate()} ${MONTHS[date.getUTCMonth()]} ${date.getUTCFullYear()}`;
}

/**
 * Human size from GitHub's `diskUsage` kilobytes: `812 KB`, `23 MB`, `1.4 GB`.
 * @param {number} kilobytes
 * @returns {string}
 */
export function formatSize(kilobytes) {
  if (typeof kilobytes !== 'number' || !Number.isFinite(kilobytes) || kilobytes < 0) {
    throw new RangeError(`size must be a non-negative number, received ${String(kilobytes)}`);
  }
  if (kilobytes < 1024) return `${Math.round(kilobytes)} KB`;
  const megabytes = kilobytes / 1024;
  if (megabytes < 1024) return `${megabytes < 10 ? megabytes.toFixed(1).replace(/\.0$/, '') : Math.round(megabytes)} MB`;
  return `${(megabytes / 1024).toFixed(1).replace(/\.0$/, '')} GB`;
}

/** How many named languages get their own category; the long tail becomes {@link OTHER_LANGUAGE}. */
export const TOP_LANGUAGE_COUNT = 8;

/** Category of a record whose `language` is `null` (GitHub could not detect one) or empty. */
export const UNKNOWN_LANGUAGE = 'Unknown';

/** Category that pools every language outside the top {@link TOP_LANGUAGE_COUNT}. */
export const OTHER_LANGUAGE = 'Other';

/**
 * The language categories present in a set of projects, in legend order:
 * the named top-N languages by project count (ties broken alphabetically, so
 * the order is deterministic), then `Other`, then `Unknown`. `Other` and
 * `Unknown` appear only when at least one project falls in them, and `Other`
 * only when there are more than `topN` distinct languages.
 *
 * This is the single list the palette and legend key off; a project's own
 * category is its `languageCategory` field (see {@link toProjects}).
 *
 * @param {readonly {language?: string|null}[]} projects Records or projects.
 * @param {number} [topN=TOP_LANGUAGE_COUNT] How many named languages to keep.
 * @returns {Array<{ name: string, kind: 'language'|'other'|'unknown', count: number }>}
 *   Categories in order, each with the number of projects it covers.
 */
export function languageCategories(projects, topN = TOP_LANGUAGE_COUNT) {
  if (!Number.isInteger(topN) || topN < 0) {
    throw new RangeError(`topN must be a non-negative integer, received ${String(topN)}`);
  }
  const counts = new Map();
  let unknown = 0;
  for (const project of projects) {
    const language = project.language;
    if (typeof language !== 'string' || language === '') unknown += 1;
    else counts.set(language, (counts.get(language) ?? 0) + 1);
  }
  const ranked = [...counts].sort((a, b) => b[1] - a[1] || (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0));
  const categories = ranked.slice(0, topN).map(([name, count]) => ({ name, kind: /** @type {const} */ ('language'), count }));
  const tail = ranked.slice(topN).reduce((sum, [, count]) => sum + count, 0);
  if (tail > 0) categories.push({ name: OTHER_LANGUAGE, kind: 'other', count: tail });
  if (unknown > 0) categories.push({ name: UNKNOWN_LANGUAGE, kind: 'unknown', count: unknown });
  return categories;
}

/**
 * Turn committed records into the renderer's view model: drop `hidden`
 * records (the renderer owns that decision — docs/design.md §17.7) and derive,
 * per project:
 *
 * - `commitBand` / `commitBandIndex` / `commitBandLabel`: the commit band
 *   (`lib/commit-bands.mjs`: `c1`…`c5`, `0`…`4`, `≤ 2 commits` …) that sets the
 *   tile's area. A record with no `commits` (`null`, i.e. a private tile, or
 *   absent) is in the lowest band.
 * - `languageCategory`: the colour key, one of {@link languageCategories}'s names.
 * - `ageDays`: information only (tooltip, panel, list); it drives neither size
 *   nor colour.
 *
 * Order is preserved exactly as committed (newest first); the treemap's leaf
 * order *is* the data order, so this never sorts.
 *
 * @param {readonly object[]} records Records from data/repos.json.
 * @param {number} [now=Date.now()] Reference instant in epoch milliseconds.
 * @returns {Array<object>} View-model projects, hidden ones removed.
 */
export function toProjects(records, now = Date.now()) {
  if (!Array.isArray(records)) throw new TypeError('records must be an array');
  const visible = records.filter((record) => record && record.hidden !== true);
  const named = new Set(languageCategories(visible).filter((category) => category.kind === 'language').map((category) => category.name));
  return visible.map((record) => {
    const days = ageDays(record.pushed_at, now);
    const band = commitBandOf(record.commits ?? 0);
    const language = typeof record.language === 'string' && record.language !== '' ? record.language : null;
    return {
      ...record,
      ageDays: days,
      commitBand: band.id,
      commitBandIndex: band.index,
      commitBandLabel: band.label,
      languageCategory: language === null ? UNKNOWN_LANGUAGE : named.has(language) ? language : OTHER_LANGUAGE,
    };
  });
}

/**
 * Project counts per commit band, in band order (fewest commits first).
 * @param {readonly {commitBandIndex: number}[]} projects View-model projects.
 * @returns {number[]} Five counts.
 */
export function commitBandCounts(projects) {
  const counts = COMMIT_BANDS.map(() => 0);
  for (const project of projects) counts[project.commitBandIndex] += 1;
  return counts;
}
