import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

/**
 * Contrast gate for the recency bands.
 *
 * The monograms are aria-hidden decoration, but they are visible text at
 * `clamp(10px, tile·0.23, 13px)` / 600, so WCAG 2.2 AA 1.4.3 asks for 4.5:1 — the 3:1
 * large-text/non-text floor does not apply. The e2e suite cannot see colour, so this
 * test measures the shipped tokens instead and fails the build if a band slips under.
 *
 * It also holds docs/design.md to the token file: a spec that quotes a different hex or a
 * different ratio than the CSS is how the original wrong "passes AA at >=3:1" claim survived.
 */

const root = new URL('..', import.meta.url);
const read = (path) => readFileSync(new URL(path, root), 'utf8');

const tokensCss = read('docs/design-tokens.css');
const designMd = read('docs/design.md');

const DARK_MEDIA = '@media (prefers-color-scheme: dark)';

/** Pull `--name: value;` pairs out of one slice of CSS. */
function declarations(block) {
  const found = new Map();
  for (const match of block.matchAll(/(--[a-z0-9-]+)\s*:\s*([^;]+);/gi)) {
    found.set(match[1], match[2].trim());
  }
  return found;
}

/** Split the token file into its light :root and its dark :root. */
function splitSchemes(css) {
  const darkAt = css.indexOf(DARK_MEDIA);
  assert.ok(darkAt > 0, 'docs/design-tokens.css has a dark-scheme block');
  return {
    light: declarations(css.slice(0, darkAt)),
    dark: declarations(css.slice(darkAt)),
  };
}

const channels = (hex) => {
  const digits = hex.replace('#', '');
  assert.match(digits, /^[0-9a-f]{6}$/i, `expected a 6-digit hex colour, got ${hex}`);
  return [0, 2, 4].map((i) => parseInt(digits.slice(i, i + 2), 16) / 255);
};

const linear = (c) => (c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4);

/** WCAG 2.1 relative luminance. */
function luminance(hex) {
  const [r, g, b] = channels(hex).map(linear);
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

/** WCAG 2.1 contrast ratio, 1..21. */
function contrast(a, b) {
  const [la, lb] = [luminance(a), luminance(b)];
  return (Math.max(la, lb) + 0.05) / (Math.min(la, lb) + 0.05);
}

/** `.tile:hover, .tile[data-selected] { filter: brightness(1.06) }` multiplies in sRGB. */
const brighten = (hex, factor = 1.06) =>
  '#' +
  channels(hex)
    .map((c) => Math.round(Math.min(1, c * factor) * 255).toString(16).padStart(2, '0'))
    .join('');

const schemes = splitSchemes(tokensCss);
const BANDS = [1, 2, 3, 4, 5];
const AA_TEXT = 4.5;
const AA_NON_TEXT = 3;

const pairs = Object.entries(schemes).flatMap(([scheme, tokens]) =>
  BANDS.map((band) => ({
    scheme,
    band,
    fill: tokens.get(`--cell-${band}`),
    ink: tokens.get(`--cell-ink-${band}`),
  })),
);

test('every monogram/fill pair clears AA text contrast (4.5:1) at rest', () => {
  const failures = pairs
    .map((p) => ({ ...p, ratio: contrast(p.ink, p.fill) }))
    .filter((p) => p.ratio < AA_TEXT)
    .map((p) => `${p.scheme} band ${p.band}: ${p.ink} on ${p.fill} = ${p.ratio.toFixed(2)}:1`);
  assert.deepEqual(failures, []);
});

test('every monogram/fill pair still clears 4.5:1 while hovered or selected', () => {
  // 13px/600 monograms are normal-size text, so AA holds in every state, not only at rest.
  const failures = pairs
    .map((p) => ({ ...p, ratio: contrast(brighten(p.ink), brighten(p.fill)) }))
    .filter((p) => p.ratio < AA_TEXT)
    .map((p) => `${p.scheme} band ${p.band} hovered = ${p.ratio.toFixed(2)}:1`);
  assert.deepEqual(failures, []);
});

test('bands 1-3 keep 3:1 against the page in both schemes', () => {
  const failures = Object.entries(schemes).flatMap(([scheme, tokens]) => {
    const paper = tokens.get('--paper');
    return [1, 2, 3]
      .map((band) => ({
        band,
        ratio: contrast(tokens.get(`--cell-${band}`), paper),
      }))
      .filter(({ ratio }) => ratio < AA_NON_TEXT)
      .map(({ band, ratio }) => `${scheme} band ${band} vs paper = ${ratio.toFixed(2)}:1`);
  });
  assert.deepEqual(failures, []);
});

test('the token block quoted in design.md section 14 matches docs/design-tokens.css', () => {
  const section = designMd.slice(designMd.indexOf('## 14. Design tokens'));
  const block = section.match(/```css\n([\s\S]*?)```/);
  assert.ok(block, 'design.md section 14 carries a ```css token block');
  const quoted = splitSchemes(block[1]);

  const drift = [];
  for (const [scheme, tokens] of Object.entries(quoted)) {
    for (const name of [...BANDS.map((b) => `--cell-${b}`), ...BANDS.map((b) => `--cell-ink-${b}`)]) {
      const fromCss = schemes[scheme].get(name);
      const fromDoc = tokens.get(name);
      if (fromCss !== fromDoc) drift.push(`${scheme} ${name}: tokens.css ${fromCss} vs design.md ${fromDoc}`);
    }
  }
  assert.deepEqual(drift, []);
});

test('the monogram table in design.md section 5 quotes the measured ratios', () => {
  const header = '| Band | Light ink on fill | Ratio | Dark ink on fill | Ratio |';
  const start = designMd.indexOf(header);
  assert.ok(start > 0, 'design.md section 5 carries the monogram contrast table');
  const rows = designMd
    .slice(start + header.length)
    .split('\n')
    .filter((line) => /^\s*\|/.test(line))
    .filter((line) => /^\s*\|\s*\d+\s*\|/.test(line))
    .slice(0, 5);

  const mismatches = [];
  for (const row of rows) {
    const cells = row.split('|').map((cell) => cell.trim()).filter(Boolean);
    assert.equal(cells.length, 5, `unexpected row shape: ${row}`);
    const band = Number(cells[0]);
    assert.ok(BANDS.includes(band), `unexpected band in row: ${row}`);
    for (const [scheme, inkCell, ratioCell] of [
      ['light', cells[1], cells[2]],
      ['dark', cells[3], cells[4]],
    ]) {
      const [ink, fill] = [...inkCell.matchAll(/#[0-9a-f]{6}/gi)].map((m) => m[0]);
      const measured = contrast(ink, fill);
      const quoted = Number(ratioCell);
      if (ink !== schemes[scheme].get(`--cell-ink-${band}`) || fill !== schemes[scheme].get(`--cell-${band}`)) {
        mismatches.push(`${scheme} band ${band}: row says ${inkCell}, tokens say ${schemes[scheme].get(`--cell-ink-${band}`)} on ${schemes[scheme].get(`--cell-${band}`)}`);
      }
      if (Math.abs(measured - quoted) > 0.005) {
        mismatches.push(`${scheme} band ${band}: row says ${quoted}, measured ${measured.toFixed(2)}`);
      }
    }
  }
  assert.deepEqual(mismatches, []);
});
