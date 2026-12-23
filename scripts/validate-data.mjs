/**
 * Guards the build against data that must never reach a public page.
 *
 * The data layer (scripts/fetch_repos.mjs) already applies issue #1's rules and
 * its own test suite proves it. This is the second gate, at the point where the
 * site is assembled: if a private or forked record ever leaks into the build,
 * `pnpm build` fails instead of publishing it.
 *
 * Kept pure and dependency-free so test/validate-data.test.mjs can exercise it.
 *
 * @module validate-data
 */

const REQUIRED_FIELDS = [
  ['name', 'string'],
  ['pushed_at', 'string'],
  ['created_at', 'string'],
  ['html_url', 'string'],
  ['visibility', 'string'],
  ['fork', 'boolean'],
  ['archived', 'boolean'],
];

/**
 * Check one record's shape.
 * @param {any} record
 * @param {number} index
 * @returns {string[]} Problems, empty when the record is fine.
 */
function checkShape(record, index) {
  const problems = [];
  if (!record || typeof record !== 'object') return [`record ${index} is not an object`];

  for (const [field, type] of REQUIRED_FIELDS) {
    if (typeof record[field] !== type) {
      problems.push(`record ${index} (${record.name ?? 'unnamed'}): ${field} must be a ${type}, got ${typeof record[field]}`);
    }
  }
  if (Number.isNaN(Date.parse(record.pushed_at ?? ''))) {
    problems.push(`record ${index} (${record.name ?? 'unnamed'}): pushed_at is not a valid ISO date`);
  }
  if (!['public', 'private'].includes(record.visibility)) {
    problems.push(`record ${index} (${record.name ?? 'unnamed'}): visibility must be "public" or "private"`);
  }
  if (record.description != null && typeof record.description !== 'string') {
    problems.push(`record ${index} (${record.name ?? 'unnamed'}): description must be a string or null`);
  }
  if (!Array.isArray(record.screenshots)) {
    problems.push(`record ${index} (${record.name ?? 'unnamed'}): screenshots must be an array`);
  }
  // Public records carry the commit count the area/colour bands are cut from
  // (lib/commit-bands.mjs). A private tile has none, so null is fine there.
  if (record.visibility === 'public' || record.commits != null) {
    if (!Number.isInteger(record.commits) || record.commits < 0) {
      problems.push(
        `record ${index} (${record.name ?? 'unnamed'}): commits must be a non-negative integer, got ${String(record.commits)}`,
      );
    }
  }
  return problems;
}

/**
 * Validate the whole data set before it is copied into the build.
 *
 * Invariants (issue #1, docs/data.md):
 * - never a private record unless the overlay opted it in (`curated: true` via
 *   `showPrivate`), because that is the only path that carries a safe blurb;
 * - never a fork or an archived repo in a default build;
 * - ordered by `pushed_at` descending, since the order *is* the treemap order;
 * - `commits` is a non-negative integer on every public record.
 *
 * @param {unknown} records Parsed data/repos.json.
 * @param {object|null} [meta] Parsed data/repos.meta.json, when present.
 * @returns {{ ok: boolean, problems: string[], count: number }}
 */
export function validateSiteData(records, meta = null) {
  const problems = [];

  if (!Array.isArray(records)) {
    return { ok: false, problems: ['data/repos.json must be a JSON array'], count: 0 };
  }
  if (records.length === 0) problems.push('data/repos.json is empty');

  records.forEach((record, index) => {
    problems.push(...checkShape(record, index));
    if (!record || typeof record !== 'object') return;

    if (record.visibility === 'private' && record.curated !== true) {
      problems.push(`${record.name}: private repo without an overlay opt-in (curated) reached the build`);
    }
    if (record.fork === true) {
      problems.push(`${record.name}: forked repo reached the build (forks are excluded by default)`);
    }
    if (record.archived === true) {
      problems.push(`${record.name}: archived repo reached the build (archived repos need an overlay entry)`);
    }
  });

  for (let index = 1; index < records.length; index += 1) {
    const previous = Date.parse(records[index - 1]?.pushed_at ?? '');
    const current = Date.parse(records[index]?.pushed_at ?? '');
    if (Number.isNaN(previous) || Number.isNaN(current)) continue;
    if (previous < current) {
      problems.push(`order broken at ${records[index - 1]?.name} → ${records[index]?.name}: pushed_at is not descending`);
    }
  }

  if (meta && typeof meta === 'object' && meta.counts && Number.isInteger(meta.counts.emitted)) {
    if (meta.counts.emitted !== records.length) {
      problems.push(`data/repos.json holds ${records.length} records but data/repos.meta.json says ${meta.counts.emitted} were emitted`);
    }
  }

  return { ok: problems.length === 0, problems, count: records.length };
}
