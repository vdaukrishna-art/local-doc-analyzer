import { chunkTextWithOverlap } from './chunker';
import type { DeskClaim, DeskDocument, DeskEvidence } from './desk-library';

const segmenter = new Intl.Segmenter(undefined, { granularity: 'word' });
const common = new Set('a an the and of for to in on by what which how is are was were be does do did who when where why can could would you it its about me tell with from this that or as their at explain describe pdf document file according please definition define meaning mean summary summarize summarise'.split(' '));
const indexedTerms = new WeakMap<DeskEvidence, Set<string>>();
const pageReferences = /\b(?:pages?\s+|pp?\.\s*)(\d+)(?:\s*(?:[-–]|to|through)\s*(\d+))?/gi;

function singular(word: string): string {
  if (!/^[a-z]{4,}$/.test(word)) return word;
  if (word.endsWith('ies')) return word.slice(0, -3) + 'y';
  if (/(?:ch|sh|ss|x|z)es$/.test(word)) return word.slice(0, -2);
  if (word.endsWith('s') && !/(?:ss|us|is)$/.test(word)) return word.slice(0, -1);
  return word;
}

function terms(text: string): Set<string> {
  const words = new Set<string>();
  for (const token of segmenter.segment(text.normalize('NFKC').toLowerCase())) {
    if (token.isWordLike && !common.has(token.segment)) words.add(singular(token.segment));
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
  const ranges = [...question.matchAll(pageReferences)].map((match) => {
    const start = Number(match[1]);
    const end = Number(match[2] ?? match[1]);
    return [Math.min(start, end), Math.max(start, end)] as const;
  });
  const pool = ranges.length
    ? passages.filter(({ kind, page }) => kind === 'original' && page !== null
      && ranges.some(([first, last]) => page >= first && page <= last))
    : passages;
  const query = [...terms(question.replace(pageReferences, ' '))];
  const matches = pool.map((passage) => {
    let words = indexedTerms.get(passage);
    if (!words) {
      words = terms(passage.excerpt);
      indexedTerms.set(passage, words);
    }
    return query.filter((word) => words.has(word));
  });
  const frequencies = new Map<string, number>();
  for (const matched of matches) {
    for (const word of matched) frequencies.set(word, (frequencies.get(word) ?? 0) + 1);
  }
  const ranked = pool.map((passage, index) => ({
    passage,
    score: (matches[index] ?? []).reduce((sum, word) => (
      sum + Math.log1p(pool.length / (frequencies.get(word) ?? 1))
    ), 0),
  })).filter(({ score }) => score > 0 || ranges.length)
    .sort((left, right) => right.score - left.score
      || Number(right.passage.kind === 'original') - Number(left.passage.kind === 'original'));
  return ranked.slice(0, 10).map(({ passage }) => passage);
}

export function definitionTerm(question: string): string | undefined {
  const clean = question.trim().replace(/[.!?]+$/, '');
  const match = clean.match(/^(?:define\s+|(?:what(?: is|'s) (?:the )?)?meaning of\s+)(.+)$/i)
    ?? clean.match(/^what does\s+(.+?)\s+mean$/i)
    ?? clean.match(/^(.+?)\s+meaning$/i);
  const term = match?.[1]?.trim().replace(/^["“]|["”]$/g, '');
  if (term && term.length <= 100) return term;
}

export function isOverviewQuestion(question: string): boolean {
  const normalized = question.toLowerCase().trim().replace(/[.?!]+$/, '').replace(/\s+/g, ' ')
    .replace(/^(?:(?:can|could) you )/, '').replace(/^please /, '')
    .replace(/^(?:give me|write|provide) (?:a |an )?/, '');
  return /^(?:(?:brief|short|full) )?(?:summary|overview|summari[sz]e)(?: (?:of |for )?(?:this |the )?(?:whole |entire )?(?:pdf|document|file))?$/.test(normalized);
}

export function selectOverviewEvidence(passages: DeskEvidence[]): DeskEvidence[] {
  const originals = passages.filter(({ kind }) => kind === 'original');
  const limit = 14;
  if (originals.length <= limit) return originals;

  const firstOnPage = new Map<number | null, DeskEvidence>();
  for (const passage of originals) {
    if (!firstOnPage.has(passage.page)) firstOnPage.set(passage.page, passage);
  }
  const pages = [...firstOnPage.values()];
  const pool = pages.length >= limit ? pages : originals;
  return Array.from({ length: limit }, (_, index) => {
    const passage = pool[Math.round(index * (pool.length - 1) / (limit - 1))]!;
    return { ...passage, excerpt: chunkTextWithOverlap(passage.excerpt, 230, 0)[0] ?? passage.excerpt };
  });
}

export function evidencePrompt(
  question: string,
  evidence: DeskEvidence[],
  options?: { overview?: boolean; retry?: boolean },
): string {
  return [
    options?.overview
      ? 'Summarize the main topics in these sampled passages from the PDF. Cover material from the beginning, middle, and end. Group related details and omit repetitive worked examples.'
      : 'Answer the specific question directly. Use the requested pages and topic. Prefer the original PDF. Reports are supporting material. If a report differs from the PDF, describe the disagreement and cite both sources.',
    options?.retry
      ? 'Return at most 4 claims, one sentence each and at most 25 words per claim.'
      : 'Return at most 6 claims, at most 40 words per claim.',
    'Cite each claim using the numeric IDs of the supporting excerpts. Finish the JSON object.',
    'Use the language of the question. Return an empty claims array when the supplied excerpts do not contain an answer.',
    JSON.stringify({ question, excerpts: evidence.map(({ kind, page, excerpt }, index) => ({
      id: index + 1, kind, page, excerpt,
    })) }),
  ].join('\n\n');
}

export function extractClaims(text: string, evidence: DeskEvidence[]): DeskClaim[] | null {
  let answer: { claims?: unknown[] } | null;
  try {
    answer = JSON.parse(text);
  } catch {
    return null;
  }
  if (!Array.isArray(answer?.claims)) return null;
  const claims: DeskClaim[] = [];
  for (const item of answer.claims.slice(0, 20)) {
    const claim = item as { text?: unknown; sources?: unknown } | null;
    if (typeof claim?.text !== 'string' || !claim.text.trim() || !Array.isArray(claim.sources)) continue;
    if (!claim.sources.length || claim.sources.some((id) => !Number.isInteger(id) || !evidence[id - 1])) continue;
    const sources = [...new Set<number>(claim.sources)].map((id) => evidence[id - 1]!);
    claims.push({ text: claim.text.trim(), sources });
  }
  return claims;
}

export function verificationPrompt(question: string, claims: DeskClaim[], evidence: DeskEvidence[]): string {
  const used = new Set(claims.flatMap(({ sources }) => sources));
  return JSON.stringify({
    question,
    claims: claims.map(({ text, sources }, index) => ({
      id: index + 1, text, sources: sources.map((source) => evidence.indexOf(source) + 1),
    })),
    excerpts: evidence.flatMap(({ kind, page, excerpt }, index) => used.has(evidence[index]!)
      ? [{ id: index + 1, kind, page, excerpt }]
      : []),
  });
}

export function verifiedClaims(text: string, claims: DeskClaim[]): DeskClaim[] {
  try {
    const result = JSON.parse(text) as { keep?: unknown } | null;
    const keep = result?.keep;
    if (Array.isArray(keep)) return claims.filter((_claim, index) => keep.includes(index + 1));
  } catch { /* An unreadable verification does not approve any claims. */ }
  return [];
}
