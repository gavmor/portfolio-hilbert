#!/usr/bin/env node
/**
 * Prove that dist/ is safe to publish.
 *
 * `scripts/validate-data.mjs` guards the *build*: a private, forked or
 * out-of-order record stops `pnpm build:site`. This guards the *artifact*, one
 * step later, because the deploy workflow publishes exactly these bytes to a
 * public URL (issue #1, and the deployment task's rule: nothing private and no
 * secrets in the published artifact).
 *
 * It answers four questions:
 *   1. Are the files the page needs actually there, and nothing else? (an
 *      allowlist of top-level entries; no dotfiles except `.nojekyll`, no
 *      `data/overlay.json`, no `.git`, no test/e2e/docs trees, no env files)
 *   2. Does the published data still pass the data gate?
 *   3. Does every record point at a github.com/gavmor repo and is none of them a
 *      private repo without the overlay's opt-in?
 *   4. Do any of the published text files contain something that looks like a
 *      credential?
 *
 * The checks are pure so test/check-artifact.test.mjs can exercise them; the
 * CLI at the bottom walks dist/ and joins in the committed data file.
 *
 * @module check-artifact
 */

import { readdir, readFile, stat } from 'node:fs/promises';
import { extname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { validateSiteData } from './validate-data.mjs';

/** Files the page cannot work without. */
export const REQUIRED = [
  'index.html',
  'favicon.ico',
  'favicon.svg',
  'tokens.css',
  'src/app.mjs',
  'src/app.css',
  'src/derive.mjs',
  'lib/treemap-layout.mjs',
  'lib/commit-bands.mjs',
  'vendor/d3-hierarchy.js',
  'data/repos.json',
  '.nojekyll',
];

/** The only top-level entries dist/ may contain. */
export const ALLOWED_TOP_LEVEL = [
  'index.html',
  'favicon.ico',
  'favicon.svg',
  'tokens.css',
  'src',
  'lib',
  'vendor',
  'data',
  '.nojekyll',
];

/** Path fragments that must never reach a public artifact. */
export const FORBIDDEN = [
  /(^|\/)\.git(\/|$)/,
  /(^|\/)node_modules(\/|$)/,
  /(^|\/)overlay\.json$/,
  /(^|\/)\.env/,
  /\.(pem|key|p12|pfx|keystore)$/i,
  /(^|\/)(secret|secrets|credential|credentials)(\/|\.|$)/i,
  /\.map$/,
  /(^|\/)test-results(\/|$)/,
  /(^|\/)playwright-report(\/|$)/,
];

/** Text extensions worth scanning for credentials. */
const TEXT_EXTENSIONS = new Set(['.html', '.css', '.js', '.mjs', '.json', '.txt', '.svg', '.map']);

/** Shapes of things that look like a leaked credential. */
export const SECRET_PATTERNS = [
  /gh[pousr]_[A-Za-z0-9]{16,}/,
  /github_pat_[A-Za-z0-9_]{20,}/,
  /AKIA[0-9A-Z]{16}/,
  /-----BEGIN [A-Z ]*PRIVATE KEY-----/,
];

/**
 * Check an assembled artifact.
 *
 * @param {object} input
 * @param {string[]} input.files Relative POSIX paths inside the artifact.
 * @param {unknown} input.records Parsed data/repos.json as published.
 * @param {Record<string, string>} [input.texts] File contents to scan, by path.
 * @returns {{ ok: boolean, problems: string[], count: number }}
 */
export function checkArtifact({ files, records, texts = {} }) {
  const problems = [];
  const present = new Set(files);

  for (const required of REQUIRED) {
    if (!present.has(required)) problems.push(`missing from the artifact: ${required}`);
  }

  for (const file of files) {
    const top = file.split('/')[0];
    if (!ALLOWED_TOP_LEVEL.includes(top)) {
      problems.push(`unexpected top-level entry in the artifact: ${top} (from ${file})`);
    }
    if (FORBIDDEN.some((pattern) => pattern.test(file))) {
      problems.push(`refusing to publish ${file}`);
    }
    const dotfile = file.split('/').find((segment) => segment.startsWith('.') && segment !== '.nojekyll');
    if (dotfile) problems.push(`refusing to publish the dotfile ${file}`);
  }

  const verdict = validateSiteData(records);
  problems.push(...verdict.problems);

  if (Array.isArray(records)) {
    for (const record of records) {
      if (!record || typeof record !== 'object') continue;
      const url = record.html_url;
      if (typeof url !== 'string' || !url.startsWith('https://github.com/gavmor/')) {
        problems.push(`${record.name ?? '(unnamed)'}: html_url is not a github.com/gavmor repo (${url})`);
      }
      if (record.visibility === 'private' && record.curated !== true) {
        problems.push(`${record.name ?? '(unnamed)'}: a private repo is in the published artifact without the overlay's showPrivate opt-in`);
      }
    }
  }

  const scanned = new Set();
  for (const [path, text] of Object.entries(texts)) {
    if (typeof text !== 'string') continue;
    scanned.add(path);
    if (!TEXT_EXTENSIONS.has(extname(path).toLowerCase())) continue;
    for (const pattern of SECRET_PATTERNS) {
      const hit = text.match(pattern);
      if (hit) problems.push(`${path}: looks like a leaked credential (${hit[0].slice(0, 12)}…)`);
    }
  }

  return { ok: problems.length === 0, problems, count: Array.isArray(records) ? records.length : 0 };
}

/** Every file under `dir`, as POSIX paths relative to it. */
async function walk(dir, prefix = '') {
  const entries = await readdir(join(dir, prefix), { withFileTypes: true });
  const files = [];
  for (const entry of entries) {
    const path = prefix ? `${prefix}/${entry.name}` : entry.name;
    if (entry.isDirectory()) files.push(...(await walk(dir, path)));
    else files.push(path);
  }
  return files.sort();
}

async function main() {
  const root = fileURLToPath(new URL('..', import.meta.url));
  const dist = join(root, 'dist');

  let files;
  try {
    files = await walk(dist);
  } catch {
    console.error('artifact: dist/ does not exist — run `pnpm build:site` first.');
    process.exitCode = 1;
    return;
  }

  const texts = {};
  let bytes = 0;
  for (const file of files) {
    const info = await stat(join(dist, file));
    bytes += info.size;
    if (TEXT_EXTENSIONS.has(extname(file).toLowerCase())) {
      texts[file] = await readFile(join(dist, file), 'utf8');
    }
  }

  const records = JSON.parse(texts['data/repos.json'] ?? 'null');
  const verdict = checkArtifact({ files, records, texts });
  const problems = [...verdict.problems];

  // The published data must be the committed data — nothing injected on the way.
  try {
    const committed = await readFile(join(root, 'data/repos.json'), 'utf8');
    const published = texts['data/repos.json'];
    if (published !== undefined && published !== committed) {
      problems.push('dist/data/repos.json differs from the committed data/repos.json (stale or modified build)');
    }
  } catch (error) {
    problems.push(`cannot read the committed data file: ${error.message}`);
  }

  if (problems.length > 0) {
    console.error(`artifact: refusing to publish — ${problems.length} problem(s) in dist/:`);
    for (const problem of problems) console.error(`  ✗ ${problem}`);
    process.exitCode = 1;
    return;
  }

  console.log(`artifact: ${files.length} files, ${(bytes / 1024).toFixed(0)} KB, ${verdict.count} projects`);
  console.log('artifact: no private repo without an overlay opt-in, no fork, no credential, nothing outside the allowlist');
}

if (process.argv[1] === fileURLToPath(import.meta.url)) await main();
