import { createWriteStream } from 'node:fs';
import { mkdir, readFile, rename, rm, stat } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { DatabaseSync } from 'node:sqlite';

const ECDICT_CSV_URL =
  'https://raw.githubusercontent.com/skywind3000/ECDICT/master/ecdict.csv';

const DEFAULT_OUTPUT_PATH = resolve(process.cwd(), 'data', 'dict', 'ecdict.db');
const DEFAULT_TEMP_CSV = resolve(process.cwd(), 'data', 'dict', 'ecdict.csv.tmp');

const VALID_WORD_RE = /^[A-Za-z][A-Za-z0-9'’.\- ]{0,47}$/;

/**
 * Parse a single CSV text payload (RFC 4180) row-by-row via callback
 * to avoid allocating 770k row arrays at once.
 */
function parseCsv(csvText, onRow) {
  const len = csvText.length;
  let i = 0;
  let row = [];
  let field = '';
  let inQuotes = false;

  while (i < len) {
    const ch = csvText[i];

    if (inQuotes) {
      if (ch === '"') {
        if (i + 1 < len && csvText[i + 1] === '"') {
          field += '"';
          i += 2;
        } else {
          inQuotes = false;
          i += 1;
        }
      } else {
        field += ch;
        i += 1;
      }
      continue;
    }

    if (ch === '"') {
      inQuotes = true;
      i += 1;
    } else if (ch === ',') {
      row.push(field);
      field = '';
      i += 1;
    } else if (ch === '\r') {
      row.push(field);
      field = '';
      onRow(row);
      row = [];
      i += i + 1 < len && csvText[i + 1] === '\n' ? 2 : 1;
    } else if (ch === '\n') {
      row.push(field);
      field = '';
      onRow(row);
      row = [];
      i += 1;
    } else {
      field += ch;
      i += 1;
    }
  }

  if (field.length > 0 || row.length > 0) {
    row.push(field);
    onRow(row);
  }
}

function toPositiveInt(raw) {
  if (!raw) return 0;
  const n = Number.parseInt(raw, 10);
  return Number.isFinite(n) && n > 0 ? n : 0;
}

/**
 * Smaller rank means higher priority when two entries share the same lowercase key.
 */
function computeRank(word, phonetic, collins, oxford, tag, bnc, frq) {
  let score = 1_000_000;
  if (frq > 0) {
    score = Math.min(score, frq);
  }
  if (bnc > 0) {
    score = Math.min(score, bnc + 500);
  }
  if (oxford === '1') {
    score -= 200_000;
  }
  if (collins > 0) {
    score -= collins * 20_000;
  }
  if (tag) {
    score -= 10_000;
  }
  if (phonetic) {
    score -= 1_000;
  }
  // Prefer lowercase common words over capitalized proper-noun duplicates on ties
  if (word === word.toLowerCase()) {
    score -= 50;
  }
  return score;
}

function shouldKeepEntry(word, phonetic, collins, oxford, tag, bnc, frq, translation) {
  if (!translation || !translation.trim()) return false;
  if (!VALID_WORD_RE.test(word)) return false;

  // Keep core vocabulary, tagged/graded words, frequency-ranked words,
  // words with phonetics, and concise single-word entries (skip long obscure multi-word trivia).
  const hasSignal =
    bnc > 0 ||
    frq > 0 ||
    collins > 0 ||
    oxford === '1' ||
    tag.length > 0 ||
    phonetic.length > 0;

  if (hasSignal) return true;

  const spaceCount = (word.match(/ /g) ?? []).length;
  return spaceCount <= 2 && word.length <= 28;
}

function normalizeTranslation(raw) {
  return raw
    .replaceAll('\\n', '\n')
    .replaceAll('\r\n', '\n')
    .replaceAll('\r', '\n')
    .split('\n')
    .map((line) => line.trim())
    .filter(Boolean)
    .join('\n');
}

async function downloadCsv(url, targetPath) {
  console.log(`[setup-dict] Downloading ECDICT from ${url} ...`);
  const res = await fetch(url);
  if (!res.ok || !res.body) {
    throw new Error(`Failed to download ECDICT: HTTP ${res.status}`);
  }
  await mkdir(dirname(targetPath), { recursive: true });
  const readable = Readable.fromWeb(res.body);
  let downloaded = 0;
  let lastLoggedMb = 0;
  readable.on('data', (chunk) => {
    downloaded += chunk.length;
    const mb = downloaded / 1024 / 1024;
    if (mb - lastLoggedMb >= 10) {
      lastLoggedMb = mb;
      console.log(`[setup-dict] Downloaded ${mb.toFixed(1)} MB ...`);
    }
  });
  await pipeline(readable, createWriteStream(targetPath));
  console.log(`[setup-dict] Download complete (${(downloaded / 1024 / 1024).toFixed(1)} MB).`);
}

function buildDatabase(csvText, dbPath) {
  const db = new DatabaseSync(dbPath);
  try {
    db.exec(`
      PRAGMA journal_mode = OFF;
      PRAGMA synchronous = OFF;
      PRAGMA temp_store = MEMORY;
      CREATE TABLE meta (
        k TEXT PRIMARY KEY,
        v TEXT NOT NULL
      );
      CREATE TABLE entries (
        key TEXT PRIMARY KEY,
        word TEXT NOT NULL,
        phonetic TEXT NOT NULL,
        translation TEXT NOT NULL,
        exchange TEXT NOT NULL,
        rank INTEGER NOT NULL
      ) WITHOUT ROWID;
    `);

    const selectRankStmt = db.prepare('SELECT rank FROM entries WHERE key = ?');
    const upsertStmt = db.prepare(`
      INSERT INTO entries (key, word, phonetic, translation, exchange, rank)
      VALUES (?, ?, ?, ?, ?, ?)
      ON CONFLICT(key) DO UPDATE SET
        word = excluded.word,
        phonetic = excluded.phonetic,
        translation = excluded.translation,
        exchange = excluded.exchange,
        rank = excluded.rank
      WHERE excluded.rank < entries.rank
    `);

    let isHeader = true;
    let totalRows = 0;
    let keptRows = 0;

    db.exec('BEGIN TRANSACTION;');
    parseCsv(csvText, (row) => {
      if (isHeader) {
        isHeader = false;
        return;
      }
      if (row.length < 4) return;
      totalRows += 1;

      const word = (row[0] ?? '').trim();
      const phonetic = (row[1] ?? '').trim();
      const rawTranslation = row[3] ?? '';
      const collins = toPositiveInt(row[5]);
      const oxford = (row[6] ?? '').trim();
      const tag = (row[7] ?? '').trim();
      const bnc = toPositiveInt(row[8]);
      const frq = toPositiveInt(row[9]);
      const exchange = (row[10] ?? '').trim();

      if (!shouldKeepEntry(word, phonetic, collins, oxford, tag, bnc, frq, rawTranslation)) {
        return;
      }

      const translation = normalizeTranslation(rawTranslation);
      if (!translation) return;

      const key = word.toLowerCase();
      const rank = computeRank(word, phonetic, collins, oxford, tag, bnc, frq);

      const existing = selectRankStmt.get(key);
      if (existing && typeof existing.rank === 'number' && existing.rank <= rank) {
        return;
      }

      upsertStmt.run(key, word, phonetic, translation, exchange, rank);
      if (!existing) {
        keptRows += 1;
      }
    });
    db.exec('COMMIT;');

    const countRow = db.prepare('SELECT COUNT(*) AS count FROM entries').get();
    const finalCount = Number(countRow?.count ?? keptRows);
    const insertMeta = db.prepare('INSERT OR REPLACE INTO meta (k, v) VALUES (?, ?)');
    insertMeta.run('source', ECDICT_CSV_URL);
    insertMeta.run('entry_count', String(finalCount));
    insertMeta.run('built_at', new Date().toISOString());

    db.exec('VACUUM;');
    console.log(
      `[setup-dict] Indexed ${finalCount.toLocaleString()} entries (scanned ${totalRows.toLocaleString()} CSV rows).`,
    );
  } finally {
    db.close();
  }
}

async function main() {
  const args = process.argv.slice(2);
  const localCsvArgIdx = args.indexOf('--csv');
  const providedCsv = localCsvArgIdx !== -1 ? args[localCsvArgIdx + 1] : null;
  const outputPath = DEFAULT_OUTPUT_PATH;
  const tempDbPath = `${outputPath}.tmp`;
  const tempCsvPath = providedCsv ? resolve(providedCsv) : DEFAULT_TEMP_CSV;

  await mkdir(dirname(outputPath), { recursive: true });
  await rm(tempDbPath, { force: true });

  try {
    if (!providedCsv) {
      await downloadCsv(ECDICT_CSV_URL, tempCsvPath);
    } else {
      console.log(`[setup-dict] Reading local CSV: ${tempCsvPath}`);
    }

    console.log('[setup-dict] Building SQLite dictionary index ...');
    const csvText = await readFile(tempCsvPath, 'utf-8');
    buildDatabase(csvText, tempDbPath);

    await rename(tempDbPath, outputPath);
    const info = await stat(outputPath);
    console.log(
      `[setup-dict] Ready: ${join('data', 'dict', 'ecdict.db')} (${(info.size / 1024 / 1024).toFixed(1)} MB)`,
    );
  } finally {
    await rm(tempDbPath, { force: true });
    if (!providedCsv) {
      await rm(tempCsvPath, { force: true });
    }
  }
}

main().catch((err) => {
  console.error('[setup-dict] Error:', err);
  process.exit(1);
});
