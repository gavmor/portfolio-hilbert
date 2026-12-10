// Reduces a README (GitHub-flavoured Markdown) to the plain-text excerpt the
// portfolio's click panel shows.
//
// Rules, from gavmor/portfolio-hilbert#1 (the panel's README summary) and
// docs/design.md §9 (3 paragraphs, 90 words):
//
//   * drop everything that is not prose: HTML blocks, images, badges, fenced and
//     indented code, tables, lists, headings and horizontal rules;
//   * keep blockquoted prose (a quoted intro is still an intro), minus the markers;
//   * keep the first substantive paragraphs (a paragraph needs at least
//     MIN_WORDS words to count as substantive, which removes lone badges/links);
//   * join each paragraph's hard-wrapped lines into one run of text;
//   * stop at maxWords total and maxParagraphs paragraphs;
//   * mark truncation with a single " …" and nothing else.
//
// Pure and dependency-free: the same input always yields the same excerpt, which
// is what keeps `pnpm data:check` meaningful.

export const MAX_WORDS = 90;
export const MAX_PARAGRAPHS = 3;

/** A paragraph needs this many words to be treated as prose rather than chrome. */
const MIN_WORDS = 3;

/** Real HTML element names. Prose also contains angle brackets — `fabric:<TAB>`,
 *  `<filename>`, `<16` — and those must not be mistaken for markup. */
const HTML_TAGS = new Set([
  'a', 'abbr', 'article', 'aside', 'audio', 'b', 'blockquote', 'body', 'br', 'center', 'code',
  'dd', 'del', 'details', 'div', 'dl', 'dt', 'em', 'figcaption', 'figure', 'font', 'footer',
  'h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'head', 'header', 'hr', 'html', 'i', 'iframe', 'img',
  'ins', 'kbd', 'li', 'link', 'main', 'mark', 'meta', 'nav', 'ol', 'p', 'picture', 'pre',
  's', 'script', 'section', 'small', 'source', 'span', 'strike', 'strong', 'style', 'sub',
  'summary', 'sup', 'svg', 'table', 'tbody', 'td', 'tfoot', 'th', 'thead', 'tr', 'tt', 'u',
  'ul', 'video', 'wbr',
]);

/** Tags that are genuinely inline formatting and safe to drop mid-sentence. */
const INLINE_TAGS = new Set(['a', 'b', 'br', 'code', 'em', 'i', 'kbd', 'span', 'strong', 'sub', 'sup', 'u', 'wbr']);

/** HTML entities that show up in prose. */
const ENTITIES = {
  amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ',
  hellip: '…', mdash: '—', ndash: '–', rarr: '→', larr: '←',
  times: '×', middot: '·', copy: '©', reg: '®', trade: '™',
};

/** Decode named and numeric HTML entities. */
function decodeEntities(text) {
  return text
    .replace(/&([a-zA-Z]+);/g, (match, name) => ENTITIES[name.toLowerCase()] ?? match)
    .replace(/&#(\d+);/g, (match, code) => {
      const point = Number(code);
      return Number.isFinite(point) && point > 0 && point <= 0x10ffff ? String.fromCodePoint(point) : match;
    });
}

/** Strip HTML comments and fenced code, including an unterminated trailing fence. */
function stripNonProse(text) {
  return text
    .replace(/\r\n?/g, '\n')
    .replace(/<!--[\s\S]*?-->/g, '')
    .replace(/(^|\n)[ \t]*(```|~~~)[^\n]*\n[\s\S]*?\n[ \t]*\2[^\n]*(?=\n|$)/g, '$1')
    .replace(/(^|\n)[ \t]*(```|~~~)[\s\S]*$/, '$1');
}

/**
 * Split into paragraph blocks.
 *
 * READMEs routinely put prose straight under a heading with no blank line
 * ("# vigil\nWhile your head is down…"), so an ATX heading starts a new block
 * even when the author left the blank line out. Otherwise the heading glued to
 * the paragraph and the paragraph was discarded with it.
 */
function splitBlocks(text) {
  return text
    // A heading always starts and ends its own block, even when the author left
    // the blank lines out ("# vigil\nWhile your head is down…").
    .replace(/(^|\n)([ \t]*#{1,6}(?:[ \t][^\n]*)?)[ \t]*(?=\n|$)/g, '$1\n$2\n\n')
    .split(/\n[ \t]*\n+/)
    .map((block) => block.trim())
    .filter(Boolean);
}

/** Drop a setext heading ("Title" over "=====") from the front of a block. */
function stripLeadingSetextHeading(block) {
  return block.replace(/^[^\n]+\n[ \t]*(?:=+|-{3,})[ \t]*\n?/, '').trim();
}

/** Drop blockquote markers and GitHub alert markers before the block is judged. */
function stripQuoteMarkers(block) {
  return block
    .replace(/^[ \t]*>[ \t]?/gm, '')
    .replace(/^\[!(NOTE|TIP|IMPORTANT|WARNING|CAUTION)\][ \t]*/i, '')
    .trim();
}

/** Cut a block at the first line that starts structure (list item, table row). */
function cutAtStructure(block) {
  return block
    .split(/\n[ \t]*(?=(?:[-+*]|\d+[.)])\s|\||[✓✔•‣◦▪▸▹·]\s)/)
    .map((part) => part.trim())
    .filter(Boolean)[0] ?? '';
}

/** True for a block that is structure, not prose. Checked on the cleaned block. */
function isSkippedBlock(block) {
  if (block === '') return true;
  if (/^#{1,6}(\s|$)/.test(block)) return true; // ATX heading
  if (/^([-*+]|\d+[.)])\s/.test(block)) return true; // list
  if (/^[*✓✔•‣◦▪▸▹·]\s/.test(block)) return true; // list written with a bullet glyph
  if (/^\|/.test(block) || /^\|?[\s:|-]+\|[\s:|-]*$/.test(block)) return true; // table
  if (/^([-*_])\s*(\1\s*){2,}$/.test(block)) return true; // horizontal rule
  if (/^<[a-zA-Z!]/.test(block)) return true; // HTML block (<p>, <div>, <img>, <!--)
  if (/^( {4}|\t)/.test(block)) return true; // indented code
  if (hasInlineMarkup(block)) return true; // prose describing markup reads broken once stripped
  // A whole-block emphasis run is a caption/attribution line under an image.
  if (/^(\*[^*]+\*|\*\*[^*]+\*\*|_[^_]+_)$/.test(block)) return true;
  return false;
}

/** True when the block's prose is interleaved with raw markup. */
function hasInlineMarkup(block) {
  for (const match of block.matchAll(/<\/?([a-zA-Z][a-zA-Z0-9]*)\b[^>]*>/g)) {
    const tag = match[1].toLowerCase();
    if (HTML_TAGS.has(tag) && !INLINE_TAGS.has(tag)) return true;
  }
  return false;
}

/** Rewrite inline markdown to plain text. Images go entirely; links keep their text. */
function stripInline(block) {
  // Inline code is text the author meant literally: park it so emphasis and
  // entity passes cannot chew on it, then put it back.
  const code = [];
  let text = block
    .replace(/`([^`]*)`/g, (_match, inner) => {
      code.push(inner);
      return `\u0000${code.length - 1}\u0000`;
    });

  text = text
    // ![alt](src) — images and badges carry no readable summary
    .replace(/!\[[^\]]*\]\([^)]*\)/g, '')
    // [text](href) -> text; the destination may itself contain parentheses
    .replace(/\[([^\]]*)\]\((?:[^()]|\([^()]*\))*\)/g, '$1')
    // [text][ref] reference-style links -> text
    .replace(/\[([^\]]+)\]\[[^\]]*\]/g, '$1')
    // a badge whose image was removed leaves "[]" behind
    .replace(/\[\s*\]/g, '')
    // <https://...> autolinks
    .replace(/<https?:\/\/[^>]*>/g, '')
    // real HTML tags only: `<TAB>` or `<filename>` in prose is text, not markup
    .replace(/<\/?([a-zA-Z][a-zA-Z0-9]*)\b[^>]*>/g, (match, name) =>
      HTML_TAGS.has(name.toLowerCase()) ? '' : match,
    )
    // un-wrap the hard-wrapped prose before emphasis, so a span can cross a line break
    .replace(/\s+/g, ' ')
    // bold / italic / strikethrough. Underscore emphasis is deliberately left
    // alone: in these READMEs `_` is far more often part of an identifier.
    .replace(/(\*\*|~~)(.+?)\1/g, '$2')
    .replace(/\*([^*]+)\*/g, '$1')
    // &nbsp; and friends
    .replace(/&[a-zA-Z]+;|&#\d+;/g, (match) => decodeEntities(match))
    // bare URLs
    .replace(/\bhttps?:\/\/\S+/g, '')
    // markdown escapes
    .replace(/\\([\\`*_{}[\]()#+\-.!|>])/g, '$1')
    // a removed construct can leave a space in front of punctuation
    .replace(/\s+([,;:.!?])/g, '$1');

  return text
    .replace(/\u0000(\d+)\u0000/g, (_match, index) => code[Number(index)])
    .replace(/\s+/g, ' ')
    .trim();
}

/** Cut `text` to at most `limit` words, ending with a single ellipsis. */
function cutToWords(text, limit) {
  const words = text.split(' ').filter(Boolean);
  if (words.length <= limit) return text;
  const head = words.slice(0, limit).join(' ').replace(/[\s,;:.!?–—-]+$/, '');
  return `${head} …`;
}

/** A paragraph this short that ends in ':' is a lead-in to a list or table. */
const LEAD_IN_WORDS = 12;

/**
 * Reduce README markdown to a plain-text excerpt.
 *
 * @param {string} markdown  raw README text
 * @param {object} [options]
 * @param {number} [options.maxWords=90]
 * @param {number} [options.maxParagraphs=3]
 * @returns {string|null}  paragraphs separated by a blank line, or null when the
 *                         README has no usable prose
 */
export function excerptFromMarkdown(markdown, options = {}) {
  const { maxWords = MAX_WORDS, maxParagraphs = MAX_PARAGRAPHS } = options;
  if (typeof markdown !== 'string') return null;

  // Pass 1: every block that is prose, cleaned, in document order.
  const candidates = [];
  for (const raw of splitBlocks(stripNonProse(markdown))) {
    const quoted = stripQuoteMarkers(stripLeadingSetextHeading(raw));
    const block = cutAtStructure(quoted) || quoted;
    if (isSkippedBlock(block)) continue;

    const cleaned = stripInline(block);
    if (!cleaned) continue;
    const wordCount = cleaned.split(' ').filter(Boolean).length;
    if (wordCount < MIN_WORDS) continue;
    // "…in three languages:" introduced a table the excerpt drops, so it ends on
    // a promise it cannot keep — unless nothing better follows.
    candidates.push({ text: cleaned.replace(/:$/, '').trim(), words: wordCount, leadIn: /:$/.test(cleaned) });
  }
  if (candidates.length === 0) return null;

  // A short lead-in is scaffolding, not a summary, so drop it whenever real prose
  // exists; a README whose only prose is a lead-in keeps it.
  const isScaffolding = (candidate) => candidate.leadIn && candidate.words < LEAD_IN_WORDS;
  const usable = candidates.some((candidate) => !isScaffolding(candidate))
    ? candidates.filter((candidate) => !isScaffolding(candidate))
    : candidates;

  // Start at the first paragraph that reads like the start of a sentence — a
  // README that opens with a code block often continues "produces a single JSON
  // object…" lowercase. Skip such fragments when a proper paragraph follows.
  const start = Math.max(0, usable.findIndex((candidate) => !/^[a-z]/.test(candidate.text)));

  const paragraphs = [];
  let words = 0;
  let truncated = false;

  for (let index = start; index < usable.length; index += 1) {
    const { text, words: blockWords } = usable[index];

    if (paragraphs.length === maxParagraphs) {
      truncated = true; // capped by paragraph count, with prose still to come
      break;
    }

    if (words + blockWords <= maxWords) {
      paragraphs.push(text);
      words += blockWords;
      continue;
    }

    const room = Math.max(0, maxWords - words);
    if (room >= MIN_WORDS) paragraphs.push(cutToWords(text, room));
    truncated = true;
    break;
  }

  const excerpt = paragraphs.join('\n\n');
  return truncated && !excerpt.endsWith('…') ? `${excerpt} …` : excerpt;
}

/** Decode the base64 body of `gh api repos/<owner>/<name>/readme`. */
export function decodeReadme(payload) {
  if (!payload || typeof payload.content !== 'string') return null;
  if (payload.encoding && payload.encoding !== 'base64') return null;
  return Buffer.from(payload.content, 'base64').toString('utf8');
}

/** Word count of an excerpt, ignoring the truncation ellipsis. */
export function countWords(excerpt) {
  if (typeof excerpt !== 'string') return 0;
  return excerpt.replace(/…/g, ' ').split(/\s+/).filter(Boolean).length;
}
