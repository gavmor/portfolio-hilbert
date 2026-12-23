import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { lab } from 'd3-color';

import {
  SLOT_COUNT,
  TABLEAU_INDEXES,
  THEMES,
  contrast,
  paletteFor,
  renderBlocks,
  splice,
} from '../scripts/palette.mjs';
import { TOP_LANGUAGE_COUNT } from '../src/derive.mjs';

const tokensPath = new URL('../docs/design-tokens.css', import.meta.url);
const css = readFileSync(tokensPath, 'utf8');

/** `--name: value;` declarations inside the generated block of one theme (0 = light, 1 = dark). */
function tokensOf(theme) {
  const blocks = [...css.matchAll(/BEGIN language palette[^\n]*\n([\s\S]*?)\/\* END language palette/g)];
  assert.equal(blocks.length, 2, 'one generated block per theme');
  return Object.fromEntries([...blocks[theme === 'light' ? 0 : 1][1].matchAll(/(--[\w-]+):\s*([^;]+);/g)].map((m) => [m[1], m[2].trim()]));
}

const deltaE = (a, b) => {
  const x = lab(a);
  const y = lab(b);
  return Math.hypot(x.l - y.l, x.a - y.a, x.b - y.b);
};

test('the palette has a slot for every language category derive can produce', () => {
  assert.equal(TABLEAU_INDEXES.length, SLOT_COUNT);
  assert.ok(SLOT_COUNT >= TOP_LANGUAGE_COUNT, `${SLOT_COUNT} slots for ${TOP_LANGUAGE_COUNT} named languages`);
});

test('the committed tokens are exactly what scripts/palette.mjs derives from d3', () => {
  assert.equal(splice(css), css, 'run `pnpm palette:write` and commit the result');
  const { light, dark } = renderBlocks();
  assert.ok(css.includes(light));
  assert.ok(css.includes(dark));
});

for (const theme of ['light', 'dark']) {
  test(`${theme}: every filled tile reads its label at 4.5:1 and stands off the page at 3:1`, () => {
    const t = THEMES[theme];
    const tokens = tokensOf(theme);
    const fills = [...Array.from({ length: SLOT_COUNT }, (_, i) => `--lang-${i + 1}`), '--lang-other'];
    for (const name of fills) {
      const fill = tokens[name];
      assert.ok(fill, `${theme} defines ${name}`);
      assert.ok(contrast(fill, tokens['--lang-ink']) >= 4.5, `${theme} ${name} ${fill} vs label ink: ${contrast(fill, tokens['--lang-ink']).toFixed(2)}`);
      assert.ok(contrast(fill, t.page) >= 3, `${theme} ${name} ${fill} vs page: ${contrast(fill, t.page).toFixed(2)}`);
    }
  });

  test(`${theme}: the fitted page and ink colours are the surface tokens`, () => {
    const t = THEMES[theme];
    assert.equal(tokensOf(theme)['--lang-ink'], t.ink);
    // The palette is fitted to these colours; if a surface token moves, refit.
    const all = (name) => [...css.matchAll(new RegExp(`${name}:\\s*(#[0-9a-f]{6})`, 'gi'))].map((m) => m[1].toLowerCase());
    const slot = theme === 'light' ? 0 : 1;
    assert.equal(all('--paper')[slot], t.page);
    assert.equal(all('--ink')[slot], t.text);
  });

  test(`${theme}: the colours are told apart from each other (ΔE ≥ 20, never the only cue anyway)`, () => {
    const tokens = tokensOf(theme);
    const fills = [...Array.from({ length: SLOT_COUNT }, (_, i) => tokens[`--lang-${i + 1}`]), tokens['--lang-other']];
    assert.equal(new Set(fills).size, fills.length, 'no repeated fill');
    for (let i = 0; i < fills.length; i += 1) {
      for (let j = i + 1; j < fills.length; j += 1) {
        assert.ok(deltaE(fills[i], fills[j]) >= 20, `${theme}: ${fills[i]} and ${fills[j]} are ΔE ${deltaE(fills[i], fills[j]).toFixed(1)} apart`);
      }
    }
  });

  test(`${theme}: Other is a neutral grey, Unknown is an outline rather than a fill`, () => {
    const t = THEMES[theme];
    const tokens = tokensOf(theme);
    const other = lab(tokens['--lang-other']);
    assert.ok(Math.hypot(other.a, other.b) < 2, `Other is achromatic, got a=${other.a.toFixed(1)} b=${other.b.toFixed(1)}`);

    // Unknown keeps the quiet surface colour for its fill, so only its dashed edge is "ink".
    assert.equal(tokens['--lang-unknown'], t.surface);
    assert.ok(contrast(tokens['--lang-unknown-edge'], t.page) >= 3, 'the dashed edge stands off the page at 3:1');
    assert.ok(contrast(tokens['--lang-unknown-ink'], tokens['--lang-unknown']) >= 4.5, 'its label reads at 4.5:1');
    assert.notEqual(tokens['--lang-unknown'], tokens['--lang-other']);
    assert.ok(deltaE(tokens['--lang-unknown'], tokens['--lang-other']) >= 20, 'fills of Unknown and Other differ');
  });
}

test('paletteFor rejects an unknown theme', () => {
  assert.throws(() => paletteFor('sepia'), RangeError);
});

test('no recency tokens survive in the token file', () => {
  assert.doesNotMatch(css, /--cell-\d|--cell-ink-|recency/i);
});

test('no recency band survives in src/ or app.css', () => {
  for (const file of ['app.mjs', 'app.css', 'derive.mjs']) {
    const text = readFileSync(new URL(`../src/${file}`, import.meta.url), 'utf8');
    assert.doesNotMatch(text, /recency|recent|\bBAND_(EDGES|LABELS)\b|\bbandOf\b|\bbandCounts\b|--cell-\d|data-band|project\.band\b/i, `src/${file}`);
  }
});
