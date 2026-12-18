export interface SegmentedArticle {
  title: string;
  paragraphs: string[][];
}

export interface SegmentParagraphOptions {
  /** Force regex fallback splitter instead of Intl.Segmenter (mainly for testing). */
  forceFallback?: boolean;
}

const MAX_AUTO_TITLE_LENGTH = 120;

/**
 * Case-sensitive (capitalized) titles, honorifics, months, and corporate/citation
 * abbreviations that should not trigger a sentence break.
 */
const CAPITALIZED_ABBREVIATIONS = [
  // Titles & honorifics
  'Mr',
  'Mrs',
  'Ms',
  'Dr',
  'Prof',
  'Sr',
  'Jr',
  'St',
  'Rev',
  'Gen',
  'Col',
  'Lt',
  'Sgt',
  'Capt',
  'Sen',
  'Rep',
  'Gov',
  'Pres',
  'Hon',
  'Messrs',
  'Mmes',
  // Citations, references, and business entities
  'Fig',
  'Vol',
  'Ch',
  'Sec',
  'Inc',
  'Ltd',
  'Corp',
  'Co',
  'Dept',
  'Est',
  'Eq',
  'Ref',
  'Univ',
  'Assn',
  // Months
  'Jan',
  'Feb',
  'Mar',
  'Apr',
  'Aug',
  'Sept',
  'Sep',
  'Oct',
  'Nov',
  'Dec',
];

/**
 * Case-insensitive abbreviations & Latinisms that never end a clause on their own
 * or should stay attached inside a sentence.
 */
const CASE_INSENSITIVE_ABBREVIATIONS = [
  'etc',
  'vs',
  'cf',
  'al',
  'pp',
  'approx',
  'ibid',
  'ed',
  'eds',
  'trans',
];

const MULTI_PERIOD_ACRONYMS_RE =
  /\b(?:Ph\.D\.|U\.S\.A\.|U\.S\.|U\.K\.|U\.N\.|D\.C\.|E\.U\.|e\.g\.|i\.e\.|a\.m\.|p\.m\.|B\.C\.|A\.D\.|a\.k\.a\.)/gi;

const GENERIC_MULTI_PERIOD_RE = /(?<![A-Za-z])(?:[A-Za-z]\.){2,}/g;

const CAPITALIZED_ABBR_RE = new RegExp(
  `\\b(?:${CAPITALIZED_ABBREVIATIONS.join('|')})\\.`,
  'g',
);

const CASE_INSENSITIVE_ABBR_RE = new RegExp(
  `\\b(?:${CASE_INSENSITIVE_ABBREVIATIONS.join('|')})\\.`,
  'gi',
);

// "No." and "p." are protected specifically when followed by a number (so standalone "No. I disagree." still splits)
const NUMBER_PREFIX_ABBR_RE = /\b(?:No|p)\.(?=\s*\d)/g;

// Name initials such as "J. K. Rowling" or "John F. Kennedy"
const NAME_INITIAL_RE = /(?<![A-Za-z])([A-Z])\.(?=\s+[A-Z])/g;

// Decimal and version numbers (applied repeatedly to handle multi-dot versions like v2.0.1)
const DECIMAL_BETWEEN_DIGITS_RE = /(\d)\.(\d)/g;
const LEADING_DECIMAL_RE = /(?<=^|[\s([$€£¥+-])\.(\d)/g;

// Ellipsis followed by a lowercase continuation ("He paused... and smiled.")
const MID_SENTENCE_ELLIPSIS_RE = /\.\.\.(?=\s+[a-z])/g;

// URLs and email addresses (protect internal periods, preserve trailing sentence punctuation)
const URL_OR_EMAIL_RE =
  /(?:https?:\/\/[^\s]+|www\.[^\s]+|\b[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}\b)/gi;

let cachedIntlSegmenter: Intl.Segmenter | null | undefined;

function getIntlSegmenter(): Intl.Segmenter | null {
  if (cachedIntlSegmenter !== undefined) {
    return cachedIntlSegmenter;
  }
  if (typeof Intl !== 'undefined' && typeof Intl.Segmenter === 'function') {
    cachedIntlSegmenter = new Intl.Segmenter('en', { granularity: 'sentence' });
  } else {
    cachedIntlSegmenter = null;
  }
  return cachedIntlSegmenter;
}

function pickDotSentinel(text: string): string {
  for (let code = 0xe000; code <= 0xe0ff; code++) {
    const ch = String.fromCharCode(code);
    if (!text.includes(ch)) {
      return ch;
    }
  }
  return '\uE000';
}

function replaceDots(str: string, sentinel: string): string {
  return str.replace(/\./g, sentinel);
}

function protectPeriods(text: string, sentinel: string): string {
  let result = text;

  // 1. URLs & email addresses (preserve trailing sentence-ending punctuation like "." or ").")
  result = result.replace(URL_OR_EMAIL_RE, (match) => {
    const trailingMatch = match.match(/[.,!?;:)\]"”'’]+$/);
    if (!trailingMatch) {
      return replaceDots(match, sentinel);
    }
    const core = match.slice(0, match.length - trailingMatch[0].length);
    return replaceDots(core, sentinel) + trailingMatch[0];
  });

  // 2. Decimal & version numbers (loop for multi-dot numbers like 2.0.1)
  let prev = '';
  while (prev !== result) {
    prev = result;
    result = result.replace(DECIMAL_BETWEEN_DIGITS_RE, `$1${sentinel}$2`);
  }
  result = result.replace(LEADING_DECIMAL_RE, `${sentinel}$1`);

  // 3. Explicit and generic multi-period acronyms / Latinisms (U.S., U.S.A., Ph.D., e.g., i.e., a.m., p.m., B.C., A.D.)
  result = result.replace(MULTI_PERIOD_ACRONYMS_RE, (m) => replaceDots(m, sentinel));
  result = result.replace(GENERIC_MULTI_PERIOD_RE, (m) => replaceDots(m, sentinel));

  // 4. Single-period abbreviations & titles
  result = result.replace(CAPITALIZED_ABBR_RE, (m) => replaceDots(m, sentinel));
  result = result.replace(CASE_INSENSITIVE_ABBR_RE, (m) => replaceDots(m, sentinel));
  result = result.replace(NUMBER_PREFIX_ABBR_RE, (m) => replaceDots(m, sentinel));

  // 5. Name initials (J. K. Rowling, John F. Kennedy)
  result = result.replace(NAME_INITIAL_RE, `$1${sentinel}`);

  // 6. Mid-sentence ellipses followed by lowercase continuation
  result = result.replace(MID_SENTENCE_ELLIPSIS_RE, `${sentinel}${sentinel}${sentinel}`);

  return result;
}

function splitProtectedWithIntl(protectedText: string, segmenter: Intl.Segmenter): string[] {
  const parts: string[] = [];
  for (const { segment } of segmenter.segment(protectedText)) {
    const trimmed = segment.trim();
    if (trimmed) {
      parts.push(trimmed);
    }
  }
  return parts;
}

function splitProtectedWithFallback(protectedText: string): string[] {
  return protectedText
    .split(/(?<=[.!?]["”'’)\]]*)\s+/)
    .map((s) => s.trim())
    .filter(Boolean);
}

function mergeFragmentedSegments(segments: string[]): string[] {
  const merged: string[] = [];

  for (const seg of segments) {
    if (merged.length === 0) {
      merged.push(seg);
      continue;
    }

    const prev = merged[merged.length - 1];

    // Attach stray closing quotes/brackets/punctuation back onto previous sentence
    if (/^["”'’)\],;:]+$/.test(seg)) {
      merged[merged.length - 1] = prev + seg;
      continue;
    }

    // Merge lowercase dialogue attributions following a quoted exclamation/question/period
    // e.g. `"Hello!" she shouted.` or `"Really?" he asked.`
    if (/[.!?]["”'’]\s*$/.test(prev) && /^[a-z]/.test(seg)) {
      merged[merged.length - 1] = `${prev} ${seg}`;
      continue;
    }

    merged.push(seg);
  }

  return merged;
}

/**
 * Joins internal soft line breaks within a paragraph into single spaces and splits
 * English prose into accurate individual sentences.
 */
export function segmentParagraph(
  paragraph: string,
  options?: SegmentParagraphOptions,
): string[] {
  const normalized = paragraph.replace(/\r\n?/g, '\n').replace(/\s+/g, ' ').trim();
  if (!normalized) {
    return [];
  }

  const sentinel = pickDotSentinel(normalized);
  const protectedText = protectPeriods(normalized, sentinel);

  const segmenter = options?.forceFallback ? null : getIntlSegmenter();
  const rawSegments = segmenter
    ? splitProtectedWithIntl(protectedText, segmenter)
    : splitProtectedWithFallback(protectedText);

  const merged = mergeFragmentedSegments(rawSegments);
  const sentinelRe = new RegExp(sentinel, 'g');

  return merged
    .map((segment) => segment.replace(sentinelRe, '.').trim())
    .filter(Boolean);
}

const YAML_KEY_LINE_RE =
  /^(?:[A-Za-z0-9_.-]+|"[^"]+"|'[^']+')[ \t]*:(?:[ \t]|$)/;

function isYamlFrontmatterLine(line: string): boolean {
  if (!line.trim()) return true;
  if (/^[ \t]+/.test(line)) return true;
  if (/^#/.test(line)) return true;
  if (/^-(?:[ \t]|$)/.test(line)) return true;
  return YAML_KEY_LINE_RE.test(line);
}

function stripFrontmatter(text: string): string {
  const openingMatch = text.match(/^---[ \t]*\n/);
  if (!openingMatch) return text;

  const rest = text.slice(openingMatch[0].length);
  const lines = rest.split('\n');
  // A blank line right after opening `---` marks a thematic break, not YAML frontmatter
  if (lines.length === 0 || !lines[0].trim()) return text;

  let closingIndex = -1;
  for (let i = 0; i < lines.length; i++) {
    if (/^(?:---|\.\.\.)[ \t]*$/.test(lines[i])) {
      closingIndex = i;
      break;
    }
    if (!isYamlFrontmatterLine(lines[i])) {
      return text;
    }
  }

  if (closingIndex === -1) return text;
  return lines
    .slice(closingIndex + 1)
    .join('\n')
    .replace(/^\n+/, '');
}

function isThematicBreak(block: string): boolean {
  return /^([-*_])(?:[ \t]*\1){2,}[ \t]*$/.test(block.trim());
}

function stripMarkdownHeadingPrefix(line: string): string {
  return line.replace(/^#{1,6}\s+/, '').trim();
}

function isLikelyTitleBlock(block: string, totalBlocks: number): boolean {
  if (totalBlocks < 2) {
    return false;
  }
  if (block.includes('\n')) {
    return false;
  }
  const cleaned = stripMarkdownHeadingPrefix(block);
  if (!cleaned || cleaned.length > MAX_AUTO_TITLE_LENGTH) {
    return false;
  }
  // Explicit Markdown H1-H6 heading line is always a title block
  if (/^#{1,6}\s+/.test(block) && !/[.!?]["”'’)\]]*$/.test(cleaned)) {
    return true;
  }
  // A title block should not end with sentence-ending punctuation (. ! ?)
  if (/[.!?]["”'’)\]]*$/.test(cleaned)) {
    return false;
  }
  return true;
}

/**
 * Segments raw article text into an extracted (or provided) title and paragraphs of sentences.
 */
export function segmentArticleText(
  rawText: string,
  explicitTitle?: string,
): SegmentedArticle {
  const normalized = stripFrontmatter(
    rawText.replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n').trim(),
  ).trim();
  const trimmedExplicitTitle = explicitTitle?.trim();

  if (!normalized) {
    return {
      title: trimmedExplicitTitle || 'Untitled',
      paragraphs: [],
    };
  }

  const blocks = normalized
    .split(/\n\s*\n+/)
    .map((block) => block.trim())
    .filter((block) => Boolean(block) && !isThematicBreak(block));

  if (blocks.length === 0) {
    return {
      title: trimmedExplicitTitle || 'Untitled',
      paragraphs: [],
    };
  }

  let title: string;
  let bodyBlocks: string[];

  if (trimmedExplicitTitle) {
    title = trimmedExplicitTitle;
    bodyBlocks = blocks;
  } else if (isLikelyTitleBlock(blocks[0], blocks.length)) {
    title = stripMarkdownHeadingPrefix(blocks[0]);
    bodyBlocks = blocks.slice(1);
  } else {
    title = 'Untitled';
    bodyBlocks = blocks;
  }

  const paragraphs = bodyBlocks
    .map((block) => {
      const cleanedBlock = !block.includes('\n') && /^#{1,6}\s+/.test(block)
        ? stripMarkdownHeadingPrefix(block)
        : block;
      return segmentParagraph(cleanedBlock);
    })
    .filter((sentences) => sentences.length > 0);

  return { title, paragraphs };
}
