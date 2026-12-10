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
 *   tokens.css                     <- docs/design-tokens.css (single source)
 *   src/{app.mjs,app.css,derive.mjs}
 *   lib/hilbert-layout.mjs         <- the tested layout module, unchanged
 *   vendor/d3-hierarchy.js         <- the ES build the import map points at
 *   data/{repos.json,repos.meta.json}
 *   .nojekyll
 *
 * The vendored copy is not in git: it is copied out of node_modules on every
 * build, and the VENDORED table below records the exact release it comes from
 * (version + tarball URL) so a file in dist/ can be traced to its tarball.
 */

import { cp, mkdir, readFile, rm, stat, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { orderForCount } from '../lib/hilbert-layout.mjs';
import { validateSiteData } from './validate-data.mjs';

const root = fileURLToPath(new URL('..', import.meta.url));
const dist = join(root, 'dist');
const rel = (path) => path.slice(root.length).replaceAll('\\', '/');

/**
 * The runtime dependencies the page imports by bare specifier.
 *
 * The page's import map points each specifier at `vendor/<name>`, and this
 * table is what that file is: the package's ESM build, copied byte for byte out
 * of node_modules — never the UMD/CJS one, which the browser's import map
 * cannot use. `version` is checked against the installed package on every
 * build, so an unreviewed upgrade cannot reach the artifact silently.
 *
 * Provenance, for the vendored copies:
 *   d3-hierarchy 3.1.3
 *     https://registry.npmjs.org/d3-hierarchy/-/d3-hierarchy-3.1.3.tgz
 *     ESM bundle: node_modules/d3-hierarchy/dist/d3-hierarchy.mjs
 *   hilbert-curve 2.0.5  (transitory: lib/hilbert-layout.mjs still imports it)
 *     https://registry.npmjs.org/hilbert-curve/-/hilbert-curve-2.0.5.tgz
 *     ESM bundle: node_modules/hilbert-curve/dist/hilbert-curve.esm.js
 */
export const VENDORED = [
  {
    specifier: 'd3-hierarchy',
    version: '3.1.3',
    from: 'node_modules/d3-hierarchy/dist/d3-hierarchy.mjs',
    to: 'vendor/d3-hierarchy.js',
    source: 'https://registry.npmjs.org/d3-hierarchy/-/d3-hierarchy-3.1.3.tgz',
  },
  {
    specifier: 'hilbert-curve',
    version: '2.0.5',
    from: 'node_modules/hilbert-curve/dist/hilbert-curve.esm.js',
    to: 'vendor/hilbert-curve.esm.js',
    source: 'https://registry.npmjs.org/hilbert-curve/-/hilbert-curve-2.0.5.tgz',
  },
];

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

/**
 * Copy each vendored dependency into dist/, refusing a version that drifted
 * from the one this table records.
 */
async function vendorDependencies() {
  for (const dependency of VENDORED) {
    const manifestPath = join(root, 'node_modules', dependency.specifier, 'package.json');
    const manifest = JSON.parse(await readFile(manifestPath, 'utf8'));
    if (manifest.version !== dependency.version) {
      throw new Error(
        `build: node_modules/${dependency.specifier} is ${manifest.version}, but vendor/ records ${dependency.version} (${dependency.source}) — reinstall the pinned version or update VENDORED deliberately`,
      );
    }
    await copy(dependency.from, dependency.to);
  }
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

  // 3. Copy the page, styles, modules, data and the vendored dependencies.
  await copy('index.html');
  await copy('src');
  await copy('lib/hilbert-layout.mjs');
  await copy('data/repos.json');
  if (meta) await copy('data/repos.meta.json');
  await copy('docs/design-tokens.css', 'tokens.css');
  try {
    await vendorDependencies();
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
    return;
  }
  await writeFile(join(dist, '.nojekyll'), '');

  // 4. Report what was assembled.
  const files = [
    'index.html',
    'tokens.css',
    'src/app.mjs',
    'src/app.css',
    'src/derive.mjs',
    'lib/hilbert-layout.mjs',
    ...VENDORED.map((dependency) => dependency.to),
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

if (process.argv[1] === fileURLToPath(import.meta.url)) await main();
