// Tests for the README excerpt reducer. Run with: node --test
//
// The reducer is the only thing standing between a README's markup and a 90-word
// panel paragraph, so these pin the behaviour that matters: markup never leaks,
// wrapping is unwrapped, prose is preferred over chrome, and truncation is
// signalled once.

import test from 'node:test';
import assert from 'node:assert/strict';

import { excerptFromMarkdown, decodeReadme, countWords, MAX_WORDS } from './readme_excerpt.mjs';

test('returns null when there is no README text', () => {
  assert.equal(excerptFromMarkdown(null), null);
  assert.equal(excerptFromMarkdown(undefined), null);
  assert.equal(excerptFromMarkdown(''), null);
  assert.equal(excerptFromMarkdown('   \n\n  '), null);
});

test('drops badges, images and HTML blocks but keeps the prose under them', () => {
  const readme = [
    '# alpha',
    '',
    '[![Build](https://img.shields.io/badge/build-passing-green.svg)](https://ci.example/alpha)',
    '',
    '<p align="center"><img src="logo.png" width="120"></p>',
    '',
    'A tool that turns a haystack into a needle detector.',
  ].join('\n');
  assert.equal(excerptFromMarkdown(readme), 'A tool that turns a haystack into a needle detector.');
});

test('un-wraps hard-wrapped prose into one paragraph', () => {
  const readme = [
    '# alpha',
    '',
    'Cartograms of the United States rendered with Vega-Lite — and, where',
    'Vega-Lite proves inflexible, with its constitutive dependencies',
    '(Vega, D3/TopoJSON, and go-cart-wasm).',
  ].join('\n');
  assert.equal(
    excerptFromMarkdown(readme),
    'Cartograms of the United States rendered with Vega-Lite — and, where Vega-Lite proves inflexible, with its constitutive dependencies (Vega, D3/TopoJSON, and go-cart-wasm).',
  );
});

test('skips headings, lists, tables, code blocks and horizontal rules', () => {
  const readme = [
    '# alpha',
    '',
    '## Features',
    '',
    '- fast',
    '- small',
    '',
    '| Path | Role |',
    '| --- | --- |',
    '| `a` | core |',
    '',
    '```sh',
    'npm install alpha',
    '```',
    '',
    '---',
    '',
    'Alpha indexes a directory and answers questions about it.',
  ].join('\n');
  assert.equal(excerptFromMarkdown(readme), 'Alpha indexes a directory and answers questions about it.');
});

test('a heading with no blank line after it does not swallow the paragraph', () => {
  // Regression: gavmor/vigil's README is exactly this shape.
  const readme = '# vigil\nWhile your head is down, the world is not pausing outside your office.';
  assert.equal(
    excerptFromMarkdown(readme),
    'While your head is down, the world is not pausing outside your office.',
  );
});

test('angle brackets in prose are text, not HTML', () => {
  // Regression: "fabric:<TAB>" was read as an <TAB> tag and lost the paragraph.
  const readme = [
    '# fabric-patterns-completion',
    '',
    'A BASH function for tab completing `llm` `-t fabric:<TAB>` with the patterns from fabric.',
  ].join('\n');
  assert.equal(
    excerptFromMarkdown(readme),
    'A BASH function for tab completing llm -t fabric:<TAB> with the patterns from fabric.',
  );
});

test('inline code survives emphasis and entity passes intact', () => {
  const readme = [
    '# alpha',
    '',
    'The API sends `access-control-allow-origin: *` and `a_b_c` headers natively, so no proxy is needed.',
  ].join('\n');
  assert.equal(
    excerptFromMarkdown(readme),
    'The API sends access-control-allow-origin: * and a_b_c headers natively, so no proxy is needed.',
  );
});

test('a blockquoted intro is prose, not chrome', () => {
  const readme = [
    '# rsb',
    '',
    '> RSB is an opinionated boilerplate for stand-alone web applications.',
    '> It removes the need for servers.',
  ].join('\n');
  assert.equal(
    excerptFromMarkdown(readme),
    'RSB is an opinionated boilerplate for stand-alone web applications. It removes the need for servers.',
  );
});

test('GitHub alert markers are dropped with the blockquote', () => {
  const readme = [
    '> [!WARNING]',
    '> # THIS IS UNPROVEN',
    '',
    '# alpha',
    '',
    'Alpha records discovery trees and replays them offline.',
  ].join('\n');
  assert.equal(excerptFromMarkdown(readme), 'Alpha records discovery trees and replays them offline.');
});

test('links keep their text, reference links too, and badges leave no brackets', () => {
  const readme = [
    '# alpha',
    '',
    'See the [SIPmath standard](<https://example.org/a_(b)>) and the [docs][d] for details.',
    '',
    '[d]: https://example.org/docs',
  ].join('\n');
  assert.equal(excerptFromMarkdown(readme), 'See the SIPmath standard and the docs for details.');
});

test('HTML entities are decoded', () => {
  const readme = '# alpha\n\nFast&nbsp;&amp;&nbsp;small — a 10&times; speedup over the old parser.';
  assert.equal(excerptFromMarkdown(readme), 'Fast & small — a 10× speedup over the old parser.');
});

test('a caption line under an image is not prose', () => {
  const readme = [
    '# alpha',
    '',
    '![Downtown, 282 buildings](preview.png)',
    '',
    '*Downtown, 282 buildings, tallest 243 m.*',
    '',
    'A reusable utility that extrudes every footprint to its real roof height.',
  ].join('\n');
  assert.equal(
    excerptFromMarkdown(readme),
    'A reusable utility that extrudes every footprint to its real roof height.',
  );
});

test('a paragraph continuing on a line that starts with emphasis is not cut short', () => {
  // Regression: `**bold**` at the start of a wrapped line was read as a bullet.
  const readme = [
    '# alpha',
    '',
    'The work starts from a simple fact, verified against the literature:',
    '**no single algorithm guarantees zero error** and shape preservation.',
  ].join('\n');
  assert.equal(
    excerptFromMarkdown(readme),
    'The work starts from a simple fact, verified against the literature: no single algorithm guarantees zero error and shape preservation.',
  );
});

test('a lead-in colon is dropped when the list it introduced is not included', () => {
  const readme = [
    '# alpha',
    '',
    'Contains core types shared between the host and plugins:',
    '',
    '- Host',
    '- Plugin',
  ].join('\n');
  assert.equal(excerptFromMarkdown(readme), 'Contains core types shared between the host and plugins');
});

test('a short lead-in is skipped when real prose follows it', () => {
  // gavmor/sipkit: "A kernel for the SIPmath 3.1 Standard in three languages:" + table.
  const readme = [
    '# sipkit',
    '',
    'A kernel for the SIPmath 3.1 Standard in three languages:',
    '',
    '| Path | Language |',
    '| --- | --- |',
    '| `crates/sipkit` | Rust |',
    '',
    'The kernel implements HDR 2.0 counters and Metalog quantiles, and every implementation is checked against the shared fixtures.',
  ].join('\n');
  assert.equal(
    excerptFromMarkdown(readme),
    'The kernel implements HDR 2.0 counters and Metalog quantiles, and every implementation is checked against the shared fixtures.',
  );
});

test('a lowercase fragment after a code block is skipped when prose follows', () => {
  const readme = [
    '# alpha',
    '',
    '```sh',
    './measure.sh ../repo',
    '```',
    '',
    'produces a single JSON object of net deletions.',
    '',
    '# Usage',
    '',
    'Run the script against any git checkout you have locally.',
  ].join('\n');
  assert.equal(excerptFromMarkdown(readme), 'Run the script against any git checkout you have locally.');
});

test('a lowercase fragment is kept when it is the only prose there is', () => {
  const readme = '# alpha\n\n```sh\n./run.sh\n```\n\nproduces a single JSON object of net deletions.';
  assert.equal(excerptFromMarkdown(readme), 'produces a single JSON object of net deletions.');
});

test('truncates at 90 words with exactly one ellipsis', () => {
  const sentence = 'word '.repeat(200).trim();
  const excerpt = excerptFromMarkdown(`# alpha\n\n${sentence}`);
  assert.equal(countWords(excerpt), MAX_WORDS);
  assert.ok(excerpt.endsWith(' …'), 'truncation must be marked with a single ellipsis');
  assert.equal((excerpt.match(/…/g) || []).length, 1);
  assert.ok(!excerpt.includes('...'));
});

test('a short README is never truncated or given an ellipsis', () => {
  const excerpt = excerptFromMarkdown('# alpha\n\nA tiny tool that does one thing well.');
  assert.equal(excerpt, 'A tiny tool that does one thing well.');
  assert.ok(!excerpt.includes('…'));
});

test('keeps at most three paragraphs', () => {
  const readme = ['p one is here.', 'p two is here.', 'p three is here.', 'p four is here.']
    .map((p) => `# alpha\n\n${p}`)
    .join('\n\n');
  const excerpt = excerptFromMarkdown(`# alpha\n\n${readme}`);
  const paragraphs = excerpt.replace(/ …$/, '').split('\n\n');
  assert.equal(paragraphs.length, 3);
  assert.ok(excerpt.endsWith('…'), 'a capped excerpt still signals there is more');
});

test('respects custom limits', () => {
  const excerpt = excerptFromMarkdown('# a\n\nalpha beta gamma delta epsilon zeta', { maxWords: 4 });
  assert.equal(excerpt, 'alpha beta gamma delta …');
});

test('is deterministic', () => {
  const readme = '# a\n\n**bold** text with [a link](https://example.org) and `code`.\n\nSecond para here.';
  assert.equal(excerptFromMarkdown(readme), excerptFromMarkdown(readme));
});

test('decodeReadme decodes the base64 body gh returns', () => {
  const payload = { encoding: 'base64', content: Buffer.from('# alpha\n\nHello.').toString('base64') };
  assert.equal(decodeReadme(payload), '# alpha\n\nHello.');
  assert.equal(decodeReadme(null), null);
  assert.equal(decodeReadme({ encoding: 'base64' }), null);
  assert.equal(decodeReadme({ encoding: 'utf-8', content: 'x' }), null);
});

test('countWords ignores the truncation ellipsis', () => {
  assert.equal(countWords('one two three …'), 3);
  assert.equal(countWords(null), 0);
});
