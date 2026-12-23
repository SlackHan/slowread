import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { segmentArticleText, segmentParagraph } from './segmenter.ts';

describe('segmentParagraph', () => {
  it.each([false, true])(
    'splits basic English sentences accurately (forceFallback=%s)',
    (forceFallback) => {
      const text = 'First sentence. Second sentence! Is this the third? Yes, it is.';
      expect(segmentParagraph(text, { forceFallback })).toEqual([
        'First sentence.',
        'Second sentence!',
        'Is this the third?',
        'Yes, it is.',
      ]);
    },
  );

  it.each([false, true])(
    'joins internal soft line breaks into single spaces (forceFallback=%s)',
    (forceFallback) => {
      const text = 'Choosing to read slowly\nfeels almost like\r\na quiet act of defiance. Next sentence.';
      expect(segmentParagraph(text, { forceFallback })).toEqual([
        'Choosing to read slowly feels almost like a quiet act of defiance.',
        'Next sentence.',
      ]);
    },
  );

  it.each([false, true])(
    'protects titles and honorifics (forceFallback=%s)',
    (forceFallback) => {
      const text =
        'Dr. Maryanne Wolf met Prof. Alan Turing and Mrs. Ada Lovelace in St. Louis. ' +
        'Later, Gen. Grant spoke with Sen. Clay, Gov. Adams, Rev. King, and Mr. Smith Jr. at dinner.';
      expect(segmentParagraph(text, { forceFallback })).toEqual([
        'Dr. Maryanne Wolf met Prof. Alan Turing and Mrs. Ada Lovelace in St. Louis.',
        'Later, Gen. Grant spoke with Sen. Clay, Gov. Adams, Rev. King, and Mr. Smith Jr. at dinner.',
      ]);
    },
  );

  it.each([false, true])(
    'protects common abbreviations, Latinisms, citations, and months (forceFallback=%s)',
    (forceFallback) => {
      const text =
        'See Fig. 2 and Vol. 3, Ch. 4, Sec. 1, pp. 12-15 (e.g., Smith et al. vs. Jones, cf. p. 8). ' +
        'Acme Corp. and Beta Inc. signed the deal on Jan. 5 and Sept. 12, i.e., before Q4. ' +
        'Item No. 7 was delayed, etc. for good reason.';
      expect(segmentParagraph(text, { forceFallback })).toEqual([
        'See Fig. 2 and Vol. 3, Ch. 4, Sec. 1, pp. 12-15 (e.g., Smith et al. vs. Jones, cf. p. 8).',
        'Acme Corp. and Beta Inc. signed the deal on Jan. 5 and Sept. 12, i.e., before Q4.',
        'Item No. 7 was delayed, etc. for good reason.',
      ]);
    },
  );

  it.each([false, true])(
    'does not false-merge normal words like "No." or "fig." at sentence ends (forceFallback=%s)',
    (forceFallback) => {
      const text = 'No. I disagree completely. She ate a fig. Then she left.';
      expect(segmentParagraph(text, { forceFallback })).toEqual([
        'No.',
        'I disagree completely.',
        'She ate a fig.',
        'Then she left.',
      ]);
    },
  );

  it.each([false, true])(
    'protects multi-period acronyms and time/era markers (forceFallback=%s)',
    (forceFallback) => {
      const text =
        'Researchers in the U.S. and the U.K. presented at the U.N. around 9 a.m. and 4 p.m. EST. ' +
        'Her Ph.D. thesis compared 44 B.C. Rome with A.D. 100 trade routes in the U.S.A. effortlessly.';
      expect(segmentParagraph(text, { forceFallback })).toEqual([
        'Researchers in the U.S. and the U.K. presented at the U.N. around 9 a.m. and 4 p.m. EST.',
        'Her Ph.D. thesis compared 44 B.C. Rome with A.D. 100 trade routes in the U.S.A. effortlessly.',
      ]);
    },
  );

  it.each([false, true])(
    'protects decimals, version numbers, and name initials (forceFallback=%s)',
    (forceFallback) => {
      const text =
        'Retention rose by 1.5 to 3.14 times after upgrading to v2.0 and v2.1.3 in trials. ' +
        'J. K. Rowling and John F. Kennedy remain widely quoted.';
      expect(segmentParagraph(text, { forceFallback })).toEqual([
        'Retention rose by 1.5 to 3.14 times after upgrading to v2.0 and v2.1.3 in trials.',
        'J. K. Rowling and John F. Kennedy remain widely quoted.',
      ]);
    },
  );

  it.each([false, true])(
    'handles quotes, parentheses, and dialogue attribution accurately (forceFallback=%s)',
    (forceFallback) => {
      const text =
        '"Translation is the most intimate act of reading," the literary critic observed. ' +
        'She also cited a metaphor (e.g., "bar"). ' +
        '"Hello!" she shouted. ' +
        'He replied, "Hello." Next came silence.';
      expect(segmentParagraph(text, { forceFallback })).toEqual([
        '"Translation is the most intimate act of reading," the literary critic observed.',
        'She also cited a metaphor (e.g., "bar").',
        '"Hello!" she shouted.',
        'He replied, "Hello."',
        'Next came silence.',
      ]);
    },
  );

  it.each([false, true])(
    'handles ellipses, smart quotes, URLs, and email addresses (forceFallback=%s)',
    (forceFallback) => {
      const text =
        'He paused... and smiled. ' +
        'She waited… then answered. ' +
        '“Really?” he asked. ' +
        'Visit HTTPS://example.com/v1.2 or (www.example.org). ' +
        'Email alice.smith@example.com. ' +
        'Done!';
      expect(segmentParagraph(text, { forceFallback })).toEqual([
        'He paused... and smiled.',
        'She waited… then answered.',
        '“Really?” he asked.',
        'Visit HTTPS://example.com/v1.2 or (www.example.org).',
        'Email alice.smith@example.com.',
        'Done!',
      ]);
    },
  );

  it.each([false, true])(
    'preserves blockquotes conservatively without breaking prose (forceFallback=%s)',
    (forceFallback) => {
      const text = '> "Slow reading stays with you." Next thought.';
      expect(segmentParagraph(text, { forceFallback })).toEqual([
        '> "Slow reading stays with you."',
        'Next thought.',
      ]);
    },
  );

  it.each([false, true])(
    'returns no sentences for empty or whitespace-only paragraphs (forceFallback=%s)',
    (forceFallback) => {
      expect(segmentParagraph('', { forceFallback })).toEqual([]);
      expect(segmentParagraph('   \n\t  ', { forceFallback })).toEqual([]);
    },
  );

  it.each([false, true])(
    'keeps an ultra-long unpunctuated paragraph as a single sentence (forceFallback=%s)',
    (forceFallback) => {
      const text = `${'unbroken '.repeat(120)}clause`;
      expect(segmentParagraph(text, { forceFallback })).toEqual([text.trim()]);
    },
  );

  it.each([false, true])(
    'keeps leading and trailing punctuation attached to the surrounding sentence (forceFallback=%s)',
    (forceFallback) => {
      expect(segmentParagraph('And then it ended...', { forceFallback })).toEqual([
        'And then it ended...',
      ]);
      expect(segmentParagraph('"Wait."', { forceFallback })).toEqual(['"Wait."']);
    },
  );
});

describe('segmentArticleText', () => {
  it('extracts title when first block is a short single line and there are at least 2 blocks', () => {
    const raw = 'A Short Title\r\n\r\nFirst sentence. Second sentence.\r\n\r\nThird sentence.';
    const result = segmentArticleText(raw);
    expect(result.title).toBe('A Short Title');
    expect(result.paragraphs).toEqual([
      ['First sentence.', 'Second sentence.'],
      ['Third sentence.'],
    ]);
  });

  it('uses fallback "Untitled" when there is only one block or first block ends with sentence punctuation', () => {
    const singleBlock = segmentArticleText('Only one paragraph here. With two sentences.');
    expect(singleBlock.title).toBe('Untitled');
    expect(singleBlock.paragraphs).toEqual([
      ['Only one paragraph here.', 'With two sentences.'],
    ]);

    const sentenceFirst = segmentArticleText(
      'This first block ends with a period.\n\nSecond paragraph starts here.',
    );
    expect(sentenceFirst.title).toBe('Untitled');
    expect(sentenceFirst.paragraphs).toEqual([
      ['This first block ends with a period.'],
      ['Second paragraph starts here.'],
    ]);
  });

  it('respects an explicit title and preserves all content blocks as body paragraphs', () => {
    const result = segmentArticleText(
      'Short Opening Line\n\nSecond paragraph here.',
      'My Custom Title',
    );
    expect(result.title).toBe('My Custom Title');
    expect(result.paragraphs).toEqual([
      ['Short Opening Line'],
      ['Second paragraph here.'],
    ]);
  });

  it('segments the entire verbatim starter sample.txt into exact title, 5 paragraphs, and 20 sentences', () => {
    const samplePath = resolve(process.cwd(), 'server', 'seed', 'sample.txt');
    const sampleText = readFileSync(samplePath, 'utf-8');
    const result = segmentArticleText(sampleText);

    expect(result.title).toBe('The Quiet Architecture of Slow Reading');
    expect(result.paragraphs).toHaveLength(5);

    const allSentences = result.paragraphs.flat();
    expect(allSentences).toHaveLength(20);

    expect(result.paragraphs).toEqual([
      [
        'In an era engineered for frictionless scrolling, choosing to read slowly feels almost like a quiet act of defiance.',
        'Every modern interface whispers the same promise: faster summaries, instant takeaways, zero resistance.',
        'Yet researchers in cognitive science—including Dr. Maryanne Wolf, a prominent neuroscientist in the U.S.—have repeatedly warned that deep comprehension is not a passive download.',
        'When we skim a screen for keywords, our brains shift into a triage mode that favors speed over nuance.',
      ],
      [
        'Consider what happens when you pause to translate a single paragraph by hand.',
        'Suddenly, the illusion of understanding evaporates.',
        'A sentence that seemed effortless at a glance reveals hidden joints: an understated irony, a deliberate shift in tense, or a metaphor borrowed from architecture or finance (e.g., "leveraging attention" or "structural fatigue").',
        'You can no longer glide past an unfamiliar verb and hope the context will rescue you.',
      ],
      [
        '"Translation is the most intimate act of reading," the literary critic Gayatri Spivak once observed.',
        'Her point extends far beyond literature.',
        'To render an idea faithfully into another language, you must first dismantle its scaffolding and examine every beam.',
        'Why did the author choose "reluctant" instead of "unwilling"?',
        'Why place that short, blunt clause at the very end of a 35-word sentence?',
        'In answering these small questions, a reader stops consuming text and begins conversing with it.',
      ],
      [
        'Recent studies suggest that deliberate friction—the slight mental strain of wrestling with phrasing, checking a subtle distinction, or revising an awkward draft—improves long-term retention by nearly 1.5 to 2 times compared with passive rereading.',
        'Convenience, it turns out, is a poor teacher.',
        'The mind remembers what it had to work for.',
      ],
      [
        'None of this means we should abandon quick reading altogether; skimming has its place in a world overflowing with information.',
        'Still, if we outsource all our patience to algorithms and one-click translators, we risk losing the exact muscle that lets us think clearly across languages.',
        'Sometimes the most productive thing you can do with a difficult text is simply sit with one sentence at a time, resist the urge to rush, and build its meaning from the ground up.',
      ],
    ]);
  });

  it('strips YAML frontmatter, markdown heading hashes, and thematic breaks on import', () => {
    const md = [
      '---',
      'title: Ignored Frontmatter',
      'date: 2026-12-19',
      '---',
      '',
      '# Reading With Care',
      '',
      'First sentence here. Second sentence follows.',
      '',
      '---',
      '',
      '## Part Two',
      '',
      'Another quiet thought.',
      '',
      '***',
    ].join('\n');

    const result = segmentArticleText(md);
    expect(result.title).toBe('Reading With Care');
    expect(result.paragraphs).toEqual([
      ['First sentence here.', 'Second sentence follows.'],
      ['Part Two'],
      ['Another quiet thought.'],
    ]);
  });

  it('handles CRLF frontmatter with BOM, blank lines, and "---" inside YAML values', () => {
    const md = [
      '\uFEFF---',
      'title: Part 1 --- A Study',
      '',
      'summary: |',
      '  line one',
      '  ---',
      '  line two',
      'tags:',
      '  - reading',
      '...',
      '',
      '# True Title',
      '',
      '---',
      '',
      'Opening sentence.',
    ].join('\r\n');

    const result = segmentArticleText(md);
    expect(result.title).toBe('True Title');
    expect(result.paragraphs).toEqual([['Opening sentence.']]);
  });

  it('does not eat body prose when a non-frontmatter article starts with "---"', () => {
    const md = [
      '---',
      '',
      'First paragraph: remember this carefully.',
      '',
      '---',
      '',
      'Second paragraph.',
    ].join('\n');

    const result = segmentArticleText(md);
    expect(result.title).toBe('Untitled');
    expect(result.paragraphs).toEqual([
      ['First paragraph: remember this carefully.'],
      ['Second paragraph.'],
    ]);
  });

  it('preserves a single-block markdown heading and follows CommonMark thematic break rules', () => {
    const headingOnly = segmentArticleText('# Standalone Heading');
    expect(headingOnly.title).toBe('Untitled');
    expect(headingOnly.paragraphs).toEqual([['Standalone Heading']]);

    const mixedRule = segmentArticleText('Intro\n\n- - -\n\nMiddle.\n\n-*_\n\nEnd.');
    expect(mixedRule.title).toBe('Intro');
    expect(mixedRule.paragraphs).toEqual([
      ['Middle.'],
      ['-*_'],
      ['End.'],
    ]);
  });
});
