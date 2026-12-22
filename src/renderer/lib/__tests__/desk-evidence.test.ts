import { describe, expect, it } from 'vitest';
import { definitionTerm, extractClaims, isOverviewQuestion, selectEvidence, selectOverviewEvidence, verifiedClaims } from '../desk-evidence';
import type { DeskEvidence } from '../desk-library';

function source(page: number, kind: DeskEvidence['kind'] = 'original'): DeskEvidence {
  return { page, kind, sourceId: 'doc', name: 'Document', excerpt: 'Text from this page' };
}

describe('PDF overview evidence', () => {
  it('recognizes broad summary requests and leaves topic summaries in question answering', () => {
    expect(isOverviewQuestion('Summary')).toBe(true);
    expect(isOverviewQuestion('Could you give me a brief summary of the entire PDF?')).toBe(true);
    expect(isOverviewQuestion('Summarize page 10')).toBe(false);
    expect(isOverviewQuestion('Summary of the discounted cash-flow method')).toBe(false);
  });

  it('samples original pages from the beginning through the end of a long PDF', () => {
    const passages = Array.from({ length: 146 }, (_, index) => [source(index + 1), source(index + 1)]).flat();
    const overview = selectOverviewEvidence([...passages, source(1, 'report')]);
    expect(overview).toHaveLength(14);
    expect(overview[0]?.page).toBe(1);
    expect(overview.at(-1)?.page).toBe(146);
    expect(overview.some(({ page }) => page !== null && page >= 65 && page <= 82)).toBe(true);
    expect(overview.every(({ kind }) => kind === 'original')).toBe(true);
  });
});

describe('structured local answers', () => {
  it('distinguishes a response cut off inside a JSON string from a valid abstention', () => {
    expect(extractClaims('{"claims":[{"text":"Cut off', [source(1)])).toBeNull();
    expect(extractClaims('{"claims":[]}', [source(1)])).toEqual([]);
  });

  it('keeps supported citation IDs tied to the exact source pages', () => {
    const evidence = [source(10), source(100)];
    expect(extractClaims('{"claims":[{"text":"A supported claim.","sources":[2,2]}]}', evidence))
      .toEqual([{ text: 'A supported claim.', sources: [evidence[1]] }]);
  });
});

describe('question-specific evidence', () => {
  it('does not fall back to unrelated pages or reports', () => {
    const passages = [
      { ...source(1), excerpt: 'The archive opens on Tuesdays.' },
      { ...source(7), excerpt: 'Archive access codes are listed here.' },
      { ...source(7, 'report'), excerpt: 'Archive access codes are in the report.' },
    ];
    expect(selectEvidence('What is an eclipse?', passages)).toEqual([]);
    expect(selectEvidence('What are the archive access codes on page 7?', passages)).toEqual([passages[1]]);
    expect(selectEvidence('What is on page 25?', passages)).toEqual([]);
  });

  it('recognizes requests for meaning and rejects unapproved claims', () => {
    const claims = [{ text: 'First answer', sources: [source(1)] }, { text: 'Second answer', sources: [source(2)] }];
    expect(definitionTerm('What does liquidity mean?')).toBe('liquidity');
    expect(definitionTerm('What is the access code?')).toBeUndefined();
    expect(verifiedClaims('{"keep":[2,3,"1"]}', claims)).toEqual([claims[1]]);
    expect(verifiedClaims('{"keep":[', claims)).toEqual([]);
  });
});
