import { chunkTextWithOverlap } from './chunker';
import type { DeskClaim, DeskDocument, DeskEvidence } from './desk-library';

const segmenter = new Intl.Segmenter(undefined, { granularity: 'word' });
const common = new Set('a an the and of for to in on by what which how is are was were be does do did who when where why can you it its about me tell with from this that or as their at explain describe'.split(' '));

function terms(text: string): Set<string> {
  const words = new Set<string>();
  for (const token of segmenter.segment(text.normalize('NFKC').toLowerCase())) {
    if (token.isWordLike && !common.has(token.segment)) words.add(token.segment);
  }
  return words;
}

export function sourceExcerpts(document: DeskDocument): DeskEvidence[] {
  return [document, ...document.reports].flatMap((source, index) => source.pages.flatMap((text, page) => (
    chunkTextWithOverlap(text, 340, 0.16).filter((part) => part.trim()).map((excerpt) => ({
      sourceId: source.id,
      name: source.name,
      kind: index === 0 ? 'original' : 'report',
      page: source.pdf ? page + 1 : null,
      excerpt,
    }))
  )));
}

export function selectEvidence(question: string, passages: DeskEvidence[]): DeskEvidence[] {
  const query = [...terms(question)];
  const matches = passages.map((passage) => {
    const words = terms(passage.excerpt);
    return query.filter((word) => words.has(word));
  });
  const frequencies = new Map<string, number>();
  for (const matched of matches) {
    for (const word of matched) frequencies.set(word, (frequencies.get(word) ?? 0) + 1);
  }
  const ranked = passages.map((passage, index) => ({
    passage,
    score: (matches[index] ?? []).reduce((sum, word) => (
      sum + Math.log1p(passages.length / (frequencies.get(word) ?? 1))
    ), 0),
  })).sort((left, right) => right.score - left.score);
  const originals = ranked.filter(({ passage }) => passage.kind === 'original');
  const reports = ranked.filter(({ passage, score }) => passage.kind === 'report' && (score > 0 || ranked.length <= 10));
  const reserved = new Set([...originals.slice(0, 2), ...reports.slice(0, 2)]);
  for (const item of ranked) {
    if (reserved.size >= 10) break;
    if (item.passage.kind === 'original' || item.score > 0 || ranked.length <= 10) reserved.add(item);
  }
  return [...reserved].map(({ passage }) => passage);
}

export function evidencePrompt(question: string, evidence: DeskEvidence[]): string {
  return [
    'Answer the question with brief claims. Each claim must cite the numeric ID of every excerpt it relies on.',
    'Prefer the original PDF. Reports are supporting material. If a report differs from the PDF, describe the disagreement and cite both sources.',
    'Use the language of the question. Return an empty claims array when the supplied excerpts do not contain an answer.',
    JSON.stringify({ question, excerpts: evidence.map(({ kind, page, excerpt }, index) => ({
      id: index + 1, kind, page, excerpt,
    })) }),
  ].join('\n\n');
}

export function extractClaims(text: string, evidence: DeskEvidence[]): DeskClaim[] {
  const answer = JSON.parse(text) as { claims?: unknown[] } | null;
  if (!Array.isArray(answer?.claims)) throw new Error('Local AI returned an unreadable answer. Try again.');
  const claims: DeskClaim[] = [];
  for (const item of answer.claims.slice(0, 20)) {
    const claim = item as { text?: unknown; sources?: unknown } | null;
    if (typeof claim?.text !== 'string' || !claim.text.trim() || !Array.isArray(claim.sources)) continue;
    if (!claim.sources.length || claim.sources.some((id) => !Number.isInteger(id) || !evidence[id - 1])) continue;
    const sources = [...new Set<number>(claim.sources)].map((id) => evidence[id - 1]!);
    claims.push({ text: claim.text.trim(), sources });
  }
  if (answer.claims.length && !claims.length) throw new Error('Local AI returned no usable citations. Try rephrasing the question.');
  return claims;
}
