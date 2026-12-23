import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
import { DatabaseSync, type StatementSync } from 'node:sqlite';
import type { DictDefinition, DictEntry } from '../src/types/dict.ts';

export const DEFAULT_DICT_PATH = resolve(process.cwd(), 'data', 'dict', 'ecdict.db');

export class DictionaryError extends Error {
  readonly statusCode: number;

  constructor(message: string, statusCode: number) {
    super(message);
    this.name = 'DictionaryError';
    this.statusCode = statusCode;
  }
}

interface RawDictRow {
  word: string;
  phonetic: string;
  translation: string;
  exchange: string;
}

const MAX_DEFINITIONS = 4;
const MAX_SENSES_PER_LINE = 4;
const MAX_GLOSS_CHARS = 36;
const MAX_QUERY_LENGTH = 64;
const SURROUNDING_PUNCT_RE = /^[^A-Za-z0-9]+|[^A-Za-z0-9']+$/g;
const POS_PREFIX_RE = /^((?:[a-z]{1,6}\.)(?:\s*(?:&|\/)\s*[a-z]{1,6}\.)?|\[[^\]]{1,8}\])\s*(.+)$/i;
const SPECIALIZED_TAG_RE = /^\[(网络|计|化|医|生|电|建|机|法|经|军|体|地|天|物|数|矿|农|纺|冶|航|海|林|牧|食|印|摄|音|美|戏|哲|宗|心|逻|社|史|文|语|教|商|金|气|水|能|环|材|信|控|自|安|交|测|轻|塑|油|煤|药|牙|兽|解|病|免|遗|微|细|植|动|昆|鸟|鱼)\]/;
const BARE_INFLECTION_RE = /(过去式|过去分词|现在分词|第三人称单数|复数形式|复数|比较级|最高级)/;

/**
 * Normalizes a raw user selection into a clean dictionary query string.
 */
export function normalizeQuery(raw: string): string {
  const normalized = raw
    .replaceAll('\u2018', "'")
    .replaceAll('\u2019', "'")
    .replaceAll('\u201c', '"')
    .replaceAll('\u201d', '"')
    .replace(/\s+/g, ' ')
    .trim()
    .replace(SURROUNDING_PUNCT_RE, '')
    .replace(/'$/, '');

  return normalized;
}

function normalizePhonetic(raw: string): string {
  // ECDICT uses Cyrillic schwa (U+04D9) in many legacy entries
  return raw.replaceAll('\u04d9', '\u0259').trim();
}

function truncateGloss(text: string): string {
  const trimmed = text.trim();
  const parts = trimmed.split(/\s*[,，;；]\s*/).filter(Boolean);
  if (parts.length <= 1) {
    return trimmed.length <= MAX_GLOSS_CHARS
      ? trimmed
      : trimmed.slice(0, MAX_GLOSS_CHARS).trim();
  }
  const kept: string[] = [];
  let length = 0;
  for (const part of parts) {
    const nextLen = kept.length === 0 ? part.length : length + 2 + part.length;
    if (kept.length > 0 && (kept.length >= MAX_SENSES_PER_LINE || nextLen > MAX_GLOSS_CHARS)) {
      break;
    }
    kept.push(part);
    length = nextLen;
  }
  return kept.join('，');
}

/**
 * Parses ECDICT newline-separated Chinese translation lines into concise POS entries.
 */
export function parseDefinitions(rawTranslation: string): DictDefinition[] {
  const lines = rawTranslation
    .replaceAll('\\n', '\n')
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean);

  const core: DictDefinition[] = [];
  const fallback: DictDefinition[] = [];

  for (const line of lines) {
    const isSpecialized = SPECIALIZED_TAG_RE.test(line);
    const match = line.match(POS_PREFIX_RE);
    const entry: DictDefinition = match
      ? { pos: match[1].toLowerCase(), text: truncateGloss(match[2]) }
      : { pos: '', text: truncateGloss(line) };

    if (!entry.text) continue;
    if (isSpecialized) {
      fallback.push(entry);
    } else {
      core.push(entry);
    }
  }

  const chosen = core.length > 0 ? core : fallback;
  return chosen.slice(0, MAX_DEFINITIONS);
}

/**
 * Extracts ECDICT lemma reference ("0:<base>") if present.
 */
export function extractExchangeLemma(exchange: string): string | null {
  if (!exchange) return null;
  for (const part of exchange.split('/')) {
    if (part.startsWith('0:')) {
      const lemma = part.slice(2).trim();
      if (lemma) return lemma;
    }
  }
  return null;
}

function isPureInflectionTranslation(rawTranslation: string): boolean {
  const compact = rawTranslation.replaceAll('\\n', '\n').trim();
  const lines = compact.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
  if (lines.length === 0 || lines.length > 2) return false;
  return lines.every((line) => BARE_INFLECTION_RE.test(line) && line.length <= 36);
}

function isDoubleConsonant(word: string, stem: string): boolean {
  if (stem.length < 2 || word.length < stem.length + 1) return false;
  const last = stem[stem.length - 1];
  const prev = stem[stem.length - 2];
  return last === prev && !/[aeiouwy]/i.test(last);
}

/**
 * Generates ordered English lemma candidates for words absent from exact lookup.
 */
export function buildLemmaCandidates(word: string): string[] {
  const lower = word.toLowerCase();
  const candidates: string[] = [];
  const push = (candidate: string) => {
    const clean = candidate.trim();
    if (clean.length >= 2 && clean !== lower && !candidates.includes(clean)) {
      candidates.push(clean);
    }
  };

  if (lower.endsWith("'s")) {
    push(lower.slice(0, -2));
  } else if (lower.endsWith("s'")) {
    push(lower.slice(0, -1));
    push(lower.slice(0, -2));
  }

  if (lower.endsWith('ies') && lower.length > 4) {
    push(`${lower.slice(0, -3)}y`);
  }
  if (lower.endsWith('es') && lower.length > 3) {
    push(lower.slice(0, -2));
    push(lower.slice(0, -1));
  }
  if (lower.endsWith('s') && !lower.endsWith('ss') && lower.length > 3) {
    push(lower.slice(0, -1));
  }

  if (lower.endsWith('ied') && lower.length > 4) {
    push(`${lower.slice(0, -3)}y`);
  }
  if (lower.endsWith('ed') && lower.length > 3) {
    const stem = lower.slice(0, -2);
    push(stem);
    push(`${stem}e`);
    if (isDoubleConsonant(lower, stem)) {
      push(stem.slice(0, -1));
    }
  }

  if (lower.endsWith('ing') && lower.length > 4) {
    const stem = lower.slice(0, -3);
    push(stem);
    push(`${stem}e`);
    if (isDoubleConsonant(lower, stem)) {
      push(stem.slice(0, -1));
    }
  }

  if (lower.endsWith('ier') && lower.length > 4) {
    push(`${lower.slice(0, -3)}y`);
  }
  if (lower.endsWith('er') && lower.length > 3) {
    const stem = lower.slice(0, -2);
    push(stem);
    push(`${stem}e`);
    if (isDoubleConsonant(lower, stem)) {
      push(stem.slice(0, -1));
    }
  }

  if (lower.endsWith('iest') && lower.length > 5) {
    push(`${lower.slice(0, -4)}y`);
  }
  if (lower.endsWith('est') && lower.length > 4) {
    const stem = lower.slice(0, -3);
    push(stem);
    push(`${stem}e`);
    if (isDoubleConsonant(lower, stem)) {
      push(stem.slice(0, -1));
    }
  }

  if (lower.endsWith('ily') && lower.length > 4) {
    push(`${lower.slice(0, -3)}y`);
  }
  if (lower.endsWith('ly') && lower.length > 3) {
    const stem = lower.slice(0, -2);
    push(stem);
    push(`${stem}le`);
    push(`${stem}e`);
  }

  return candidates;
}

export interface DictionaryOptions {
  dbPath?: string;
}

export class LocalDictionary {
  private readonly dbPath: string;
  private db: DatabaseSync | null = null;
  private lookupStmt: StatementSync | null = null;

  constructor(options: DictionaryOptions = {}) {
    this.dbPath = options.dbPath ?? DEFAULT_DICT_PATH;
  }

  isAvailable(): boolean {
    return existsSync(this.dbPath);
  }

  private ensureOpen(): StatementSync {
    if (this.lookupStmt) {
      return this.lookupStmt;
    }
    if (!existsSync(this.dbPath)) {
      throw new DictionaryError(
        'Offline dictionary is not installed. Run "npm run setup:dict" to build it.',
        503,
      );
    }
    try {
      const db = new DatabaseSync(this.dbPath, { readOnly: true });
      const stmt = db.prepare(
        'SELECT word, phonetic, translation, exchange FROM entries WHERE key = ?',
      );
      this.db = db;
      this.lookupStmt = stmt;
      return stmt;
    } catch (err) {
      throw new DictionaryError(
        err instanceof Error ? `Failed to open dictionary: ${err.message}` : 'Failed to open dictionary',
        500,
      );
    }
  }

  private findExact(key: string): RawDictRow | null {
    const stmt = this.ensureOpen();
    const row = stmt.get(key.toLowerCase()) as RawDictRow | undefined;
    return row ?? null;
  }

  lookup(rawQuery: string): DictEntry | null {
    const cleaned = normalizeQuery(rawQuery);
    if (!cleaned || cleaned.length > MAX_QUERY_LENGTH || !/[A-Za-z]/.test(cleaned)) {
      return null;
    }

    const exact = this.findExact(cleaned);
    if (exact) {
      const exchangeLemma = extractExchangeLemma(exact.exchange);
      if (exchangeLemma && exchangeLemma.toLowerCase() !== exact.word.toLowerCase()) {
        const lemmaRow = this.findExact(exchangeLemma);
        if (lemmaRow && isPureInflectionTranslation(exact.translation)) {
          const definitions = parseDefinitions(lemmaRow.translation);
          if (definitions.length > 0) {
            return {
              word: exact.word,
              phonetic: normalizePhonetic(exact.phonetic || lemmaRow.phonetic),
              definitions,
              lemma: lemmaRow.word,
            };
          }
        }
      }

      const definitions = parseDefinitions(exact.translation);
      if (definitions.length > 0) {
        let phonetic = normalizePhonetic(exact.phonetic);
        let lemma: string | undefined;
        // For derived/inflected forms lacking their own pronunciation, borrow the base lemma cue
        if (!phonetic && exchangeLemma && exchangeLemma.toLowerCase() !== exact.word.toLowerCase()) {
          const lemmaRow = this.findExact(exchangeLemma);
          if (lemmaRow) {
            phonetic = normalizePhonetic(lemmaRow.phonetic);
            lemma = lemmaRow.word;
          }
        }
        return {
          word: exact.word,
          phonetic,
          definitions,
          ...(lemma ? { lemma } : {}),
        };
      }
    }

    // Possessive & morphological fallback
    const candidates = buildLemmaCandidates(cleaned);
    for (const candidate of candidates) {
      const row = this.findExact(candidate);
      if (!row) continue;

      // Follow one hop if candidate itself points to a base lemma
      const nestedLemma = extractExchangeLemma(row.exchange);
      if (
        nestedLemma &&
        nestedLemma.toLowerCase() !== row.word.toLowerCase() &&
        isPureInflectionTranslation(row.translation)
      ) {
        const baseRow = this.findExact(nestedLemma);
        if (baseRow) {
          const baseDefs = parseDefinitions(baseRow.translation);
          if (baseDefs.length > 0) {
            return {
              word: cleaned.toLowerCase(),
              phonetic: normalizePhonetic(row.phonetic || baseRow.phonetic),
              definitions: baseDefs,
              lemma: baseRow.word,
            };
          }
        }
      }

      const definitions = parseDefinitions(row.translation);
      if (definitions.length > 0) {
        return {
          word: cleaned.toLowerCase(),
          phonetic: normalizePhonetic(row.phonetic),
          definitions,
          lemma: row.word,
        };
      }
    }

    return null;
  }

  close(): void {
    this.lookupStmt = null;
    if (this.db) {
      this.db.close();
      this.db = null;
    }
  }
}
