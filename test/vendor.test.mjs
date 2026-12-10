/**
 * The vendored dependency is the one piece of the page that is not written
 * here, and the one the import map has to agree with. These tests keep the
 * three descriptions of it — the import map in index.html, the VENDORED table
 * in scripts/build.mjs, and the pin in package.json — from drifting apart, and
 * keep the ESM build from being swapped for the UMD one (which an import map
 * cannot use).
 *
 * No browser and no dist/ needed: everything asserted is in the source tree.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { VENDORED } from '../scripts/build.mjs';

const root = fileURLToPath(new URL('..', import.meta.url));
const read = (path) => readFile(join(root, path), 'utf8');

/** The imports object of the page's import map. */
async function importMap() {
  const html = await read('index.html');
  const script = html.match(/<script type="importmap">([\s\S]*?)<\/script>/);
  assert.ok(script, 'index.html carries an import map');
  return JSON.parse(script[1]).imports;
}

test('the import map resolves each vendored package to the file the build copies', async () => {
  const imports = await importMap();
  for (const dependency of VENDORED) {
    assert.equal(
      imports[dependency.specifier],
      `./${dependency.to}`,
      `${dependency.specifier} must resolve to ./${dependency.to}`,
    );
  }
});

test('the import map names exactly the vendored packages, with no stale entry', async () => {
  const imports = await importMap();
  assert.deepEqual(
    Object.keys(imports).sort(),
    VENDORED.map((dependency) => dependency.specifier).sort(),
    'an import-map entry that VENDORED does not copy would 404 in the browser',
  );
});

test('each vendored package is pinned to the recorded version in package.json', async () => {
  const { dependencies } = JSON.parse(await read('package.json'));
  for (const dependency of VENDORED) {
    assert.equal(dependencies[dependency.specifier], dependency.version, `${dependency.specifier} must be pinned to ${dependency.version}`);
  }
});

test('each vendored copy lives in vendor/ and records its source and version', async () => {
  for (const dependency of VENDORED) {
    assert.match(dependency.to, /^vendor\/[a-z0-9][a-z0-9.-]*\.js$/, `${dependency.to} must be a .js file in vendor/`);
    assert.match(dependency.source, /^https:\/\//, `${dependency.specifier} must record a source URL`);
    assert.ok(dependency.source.includes(dependency.version), `${dependency.specifier}: the source URL must name version ${dependency.version}`);
  }
});

test('the vendored file is the ES module build, not the UMD/CJS one', async () => {
  for (const dependency of VENDORED) {
    const source = await read(dependency.from);
    assert.match(source, /\bexport\s*[{*]|\bexport\s+(default|const|function|class)\b/, `${dependency.from} must be an ES module`);
    assert.doesNotMatch(source, /typeof exports|define\.amd/, `${dependency.from} looks like a UMD build — an import map cannot use it`);
  }
});

test('node_modules holds the pinned version', async (t) => {
  for (const dependency of VENDORED) {
    let manifest;
    try {
      manifest = JSON.parse(await read(`node_modules/${dependency.specifier}/package.json`));
    } catch {
      t.diagnostic(`${dependency.specifier} is not installed; skipping its version check (run the install)`);
      continue;
    }
    assert.equal(manifest.version, dependency.version, `node_modules/${dependency.specifier} is ${manifest.version}, VENDORED records ${dependency.version}`);
  }
});
