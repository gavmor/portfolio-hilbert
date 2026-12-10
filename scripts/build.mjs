#!/usr/bin/env node
/**
 * Assemble the static site into dist/.
 *
 * Issue #1: "`pnpm build` generates the data from GitHub and the site with no
 * manual steps." `pnpm build` therefore runs the data fetch and then this
 * script; `pnpm build:site` runs only this half, offline, against the committed
 * data file (which is what CI uses when it must not touch the GitHub API).
 *
 * This is deliberately not a bundler: the page is plain ESM plus an import map,
 * so the build copies files and vendors the one runtime dependency. What it
 * adds over `cp` is the gate — it refuses to assemble a site whose data would
 * publish a private repo, a fork or an unsorted curve.
 *
 * dist/
 *   index.html
 *   favicon.ico
 *   favicon.svg
 *   tokens.css                     <- docs/design-tokens.css (single source)
 *   src/{app.mjs,app.css,derive.mjs}
 *   lib/hilbert-layout.mjs         <- the tested layout module, unchanged
 *   vendor/hilbert-curve.esm.js    <- the ES build the import map points at
 *   data/{repos.json,repos.meta.json}
 *   .nojekyll
 */

import { cp, mkdir, readFile, rm, stat, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { orderForCount } from '../lib/hilbert-layout.mjs';
import { validateSiteData } from './validate-data.mjs';

const root = fileURLToPath(new URL('..', import.meta.url));
const dist = join(root, 'dist');
const rel = (path) => path.slice(root.length).replaceAll('\\', '/');

/** Copy a file or directory into dist, creating parents. */
async function copy(from, to = from) {
  const target = join(dist, to);
  await mkdir(dirname(target), { recursive: true });
  await cp(join(root, from), target, { recursive: true });
}

async function sizeOf(path) {
  const info = await stat(path);
  return info.size;
}

async function main() {
  // 1. Gate the data before anything is written.
  const records = JSON.parse(await readFile(join(root, 'data/repos.json'), 'utf8'));
  let meta = null;
  try {
    meta = JSON.parse(await readFile(join(root, 'data/repos.meta.json'), 'utf8'));
  } catch {
    meta = null; // optional: only used for the "data as of" caption
  }

  const verdict = validateSiteData(records, meta);
  if (!verdict.ok) {
    console.error('build: refusing to assemble the site — data/repos.json failed its checks:');
    for (const problem of verdict.problems) console.error(`  ✗ ${problem}`);
    process.exitCode = 1;
    return;
  }

  // 2. Clean slate.
  await rm(dist, { recursive: true, force: true });
  await mkdir(dist, { recursive: true });

  // 3. Copy the page, styles, modules, data and the vendored dependency.
  await copy('index.html');
  await copy('favicon.ico');
  await copy('favicon.svg');
  await copy('src');
  await copy('lib/hilbert-layout.mjs');
  await copy('data/repos.json');
  if (meta) await copy('data/repos.meta.json');
  await copy('docs/design-tokens.css', 'tokens.css');
  await copy('node_modules/hilbert-curve/dist/hilbert-curve.esm.js', 'vendor/hilbert-curve.esm.js');
  await writeFile(join(dist, '.nojekyll'), '');

  // 4. Report what was assembled.
  const files = [
    'index.html',
    'favicon.ico',
    'favicon.svg',
    'tokens.css',
    'src/app.mjs',
    'src/app.css',
    'src/derive.mjs',
    'lib/hilbert-layout.mjs',
    'vendor/hilbert-curve.esm.js',
    'data/repos.json',
  ];
  let total = 0;
  for (const file of files) total += await sizeOf(join(dist, file));

  const privateCount = records.filter((record) => record.visibility === 'private').length;
  const forkCount = records.filter((record) => record.fork).length;

  console.log(`build: ${verdict.count} projects → dist/ (${(total / 1024).toFixed(0)} KB of source assets)`);
  console.log(`build: private repos in the build: ${privateCount} · forks: ${forkCount} · curve order ${orderForCount(verdict.count)}`);
  console.log('build: served by `pnpm serve`; deploy dist/ to GitHub Pages.');
  for (const file of files) console.log(`  ${rel(join(dist, file))}`);
}

await main();
