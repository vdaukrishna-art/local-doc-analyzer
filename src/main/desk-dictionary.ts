import { open, readFile } from 'node:fs/promises';
import path from 'node:path';
import type { DictionaryEntry, DictionaryResult } from '../shared/offline-desk';

const parts = { noun: 'Noun', verb: 'Verb', adj: 'Adjective', adv: 'Adverb' } as const;
type Part = keyof typeof parts;

export function createDictionary(directory: string) {
  const indexes = new Map<Part, Promise<string[]>>();

  function indexFor(part: Part): Promise<string[]> {
    const existing = indexes.get(part);
    if (existing) return existing;
    const loading = readFile(path.join(directory, 'index.' + part), 'utf8')
      .then((text) => text.split('\n').filter((line) => /^[^\s]/.test(line)))
      .catch((error: unknown) => {
        indexes.delete(part);
        throw error;
      });
    indexes.set(part, loading);
    return loading;
  }

  async function entriesFor(word: string, part: Part): Promise<DictionaryEntry[]> {
    const lines = await indexFor(part);
    let low = 0;
    let high = lines.length;
    while (low < high) {
      const middle = Math.floor((low + high) / 2);
      const line = lines[middle]!;
      if (line.slice(0, line.indexOf(' ')) < word) low = middle + 1;
      else high = middle;
    }
    const entry = lines[low];
    if (!entry?.startsWith(word + ' ')) return [];
    const fields = entry.trim().split(/\s+/);
    // Sense offsets follow the tag counts and the variable-length pointer list.
    const start = 6 + Number(fields[3]);
    const offsets = fields.slice(start, start + Math.min(3, Number(fields[2]))).map(Number);
    const file = await open(path.join(directory, 'data.' + part), 'r');
    try {
      const entries: DictionaryEntry[] = [];
      const buffer = Buffer.alloc(65536);
      for (const offset of offsets) {
        const { bytesRead } = await file.read(buffer, 0, buffer.length, offset);
        const line = buffer.toString('utf8', 0, bytesRead).split('\n', 1)[0] ?? '';
        const marker = line.indexOf('|');
        const definition = marker < 0 ? '' : line.slice(marker + 1).trim();
        if (definition) entries.push({ partOfSpeech: parts[part], definition });
      }
      return entries;
    } finally {
      await file.close();
    }
  }

  return async (input: string): Promise<DictionaryResult> => {
    const term = input.normalize('NFKC').trim().toLowerCase().replace(/\s+/g, '_');
    if (!/^[a-z][a-z_'-]{0,99}$/.test(term)) return { word: input, entries: [] };
    const candidates = new Set([term]);
    if (term.endsWith('ies')) candidates.add(term.slice(0, -3) + 'y');
    if (term.endsWith('s')) candidates.add(term.slice(0, -1));
    if (term.endsWith('es')) candidates.add(term.slice(0, -2));
    for (const word of candidates) {
      const entries = (await Promise.all((Object.keys(parts) as Part[]).map((part) => entriesFor(word, part)))).flat();
      if (entries.length) return { word: word.replace(/_/g, ' '), entries };
    }
    return { word: input, entries: [] };
  };
}
