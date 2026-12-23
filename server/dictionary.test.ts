import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  buildLemmaCandidates,
  DictionaryError,
  extractExchangeLemma,
  LocalDictionary,
  normalizeQuery,
  parseDefinitions,
} from './dictionary.ts';

function createFixtureDb(dbPath: string): void {
  const db = new DatabaseSync(dbPath);
  try {
    db.exec(`
      CREATE TABLE entries (
        key TEXT PRIMARY KEY,
        word TEXT NOT NULL,
        phonetic TEXT NOT NULL,
        translation TEXT NOT NULL,
        exchange TEXT NOT NULL,
        rank INTEGER NOT NULL
      ) WITHOUT ROWID;
    `);
    const insert = db.prepare(
      'INSERT INTO entries (key, word, phonetic, translation, exchange, rank) VALUES (?, ?, ?, ?, ?, ?)',
    );
    insert.run(
      'ephemeral',
      'ephemeral',
      "i'femәrәl",
      'a. 朝生暮死的, 短命的, 短暂的, 瞬息的, 昙花一现的',
      '',
      100,
    );
    insert.run(
      'run',
      'run',
      'rʌn',
      'n. 跑, 赛跑, 奔跑, 运转, 趋势\nvi. 跑, 奔跑, 跑步, 竞赛, 行驶\nvt. 使跑, 参赛, 驾驶, 管理\na. 熔化的, 浇铸的\n[计] 运行',
      'p:ran/d:run/i:running/3:runs',
      10,
    );
    insert.run(
      'ran',
      'ran',
      'ræn',
      'v. 跑(run的过去式)',
      '0:run/1:p',
      50,
    );
    insert.run(
      'saw',
      'saw',
      'sɒ:',
      'n. 锯子, 谚语\nvt. 锯, 锯开\nv. 看见(see的过去式)',
      '0:see/1:p',
      40,
    );
    insert.run(
      'study',
      'study',
      "'stʌdi",
      'n. 学习, 研究, 学科, 论文, 书房\nvt. 学习, 读书, 研究',
      's:studies/p:studied/d:studied/i:studying',
      20,
    );
    insert.run(
      'take off',
      'take off',
      '',
      '拿掉, 取消, 脱下, 起飞, 离开',
      '',
      200,
    );
    insert.run(
      'reader',
      'reader',
      "'ri:dә",
      'n. 读者, 读物, 校对人',
      '',
      30,
    );
    insert.run(
      'only-tech',
      'only-tech',
      '',
      '[计] 专用技术词',
      '',
      900,
    );
    insert.run(
      'engineer',
      'engineer',
      ".endʒi'niә",
      'n. 工程师, 工兵\nvt. 设计, 监造',
      'd:engineered/p:engineered',
      60,
    );
    insert.run(
      'engineered',
      'engineered',
      '',
      'a. 设计的, 工程',
      '0:engineer/1:dp/d:engineered/p:engineered',
      120,
    );
  } finally {
    db.close();
  }
}

describe('dictionary helpers', () => {
  it('normalizes surrounding punctuation and smart quotes', () => {
    expect(normalizeQuery('  “ephemeral,” ')).toBe('ephemeral');
    expect(normalizeQuery("readers’")).toBe('readers');
    expect(normalizeQuery('  take   off. ')).toBe('take off');
    expect(normalizeQuery('...')).toBe('');
  });

  it('parses POS definitions, drops specialized noise when core exists, and caps senses', () => {
    const defs = parseDefinitions(
      'n. 跑, 赛跑, 奔跑, 运转, 趋势\nvi. 跑, 奔跑\nvt. 管理\na. 熔化的\n[计] 运行\nadv. extra',
    );
    expect(defs).toHaveLength(4);
    expect(defs[0]).toEqual({ pos: 'n.', text: '跑，赛跑，奔跑，运转' });
    expect(defs.some((d) => d.pos === '[计]')).toBe(false);

    // Falls back to specialized tag when it is the only definition
    const techDefs = parseDefinitions('[计] 专用技术词');
    expect(techDefs).toEqual([{ pos: '[计]', text: '专用技术词' }]);
  });

  it('extracts lemma references from ECDICT exchange strings', () => {
    expect(extractExchangeLemma('0:run/1:p')).toBe('run');
    expect(extractExchangeLemma('p:ran/d:run')).toBeNull();
    expect(extractExchangeLemma('')).toBeNull();
  });

  it('builds English lemma candidates for common inflections', () => {
    expect(buildLemmaCandidates('studies')).toContain('study');
    expect(buildLemmaCandidates('stopped')).toContain('stop');
    expect(buildLemmaCandidates('making')).toContain('make');
    expect(buildLemmaCandidates("reader's")).toContain('reader');
    expect(buildLemmaCandidates('happily')).toContain('happy');
  });
});

describe('LocalDictionary', () => {
  let tempDir: string;
  let dbPath: string;
  let dict: LocalDictionary;

  beforeEach(async () => {
    tempDir = await mkdtemp(join(tmpdir(), 'slow-reading-dict-'));
    dbPath = join(tempDir, 'ecdict.db');
    createFixtureDb(dbPath);
    dict = new LocalDictionary({ dbPath });
  });

  afterEach(async () => {
    dict.close();
    await rm(tempDir, { recursive: true, force: true });
  });

  it('normalizes Cyrillic schwa in phonetics and trims excessive synonyms', () => {
    const entry = dict.lookup('Ephemeral,');
    expect(entry).not.toBeNull();
    expect(entry?.word).toBe('ephemeral');
    expect(entry?.phonetic).toBe("i'femərər".replace("ərər", "ərəl"));
    expect(entry?.definitions).toEqual([
      { pos: 'a.', text: '朝生暮死的，短命的，短暂的，瞬息的' },
    ]);
  });

  it('resolves bare inflection pointers to the base lemma while preserving polysemous words', () => {
    const ran = dict.lookup('ran');
    expect(ran?.lemma).toBe('run');
    expect(ran?.word).toBe('ran');
    expect(ran?.definitions[0].pos).toBe('n.');

    const saw = dict.lookup('saw');
    expect(saw?.lemma).toBeUndefined();
    expect(saw?.definitions[0]).toEqual({ pos: 'n.', text: '锯子，谚语' });

    const engineered = dict.lookup('engineered');
    expect(engineered?.lemma).toBe('engineer');
    expect(engineered?.phonetic).toBe(".endʒi'niə");
    expect(engineered?.definitions).toEqual([{ pos: 'a.', text: '设计的，工程' }]);
  });

  it('falls back to rule-based lemmatization for plural and possessive forms', () => {
    const studies = dict.lookup('studies');
    expect(studies?.lemma).toBe('study');
    expect(studies?.word).toBe('studies');

    const possessive = dict.lookup("reader's");
    expect(possessive?.lemma).toBe('reader');
    expect(possessive?.phonetic).toBe("'ri:də");
  });

  it('looks up short phrases and returns null for unknown words', () => {
    expect(dict.lookup('take off')?.definitions[0].text).toContain('起飞');
    expect(dict.lookup('nonexistentxyz')).toBeNull();
    expect(dict.lookup('12345')).toBeNull();
  });

  it('throws 503 DictionaryError when DB file is missing', () => {
    const missing = new LocalDictionary({ dbPath: join(tempDir, 'missing.db') });
    expect(missing.isAvailable()).toBe(false);
    expect(() => missing.lookup('hello')).toThrow(DictionaryError);
    try {
      missing.lookup('hello');
    } catch (err) {
      expect((err as DictionaryError).statusCode).toBe(503);
    }
  });
});
