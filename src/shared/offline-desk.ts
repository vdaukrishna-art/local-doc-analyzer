export const DESK_MODEL = 'gemma4:e2b';
export const DESK_MAX_PROMPT = 32_000;

export const deskAnswerFormat = {
  type: 'object',
  properties: {
    claims: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          text: { type: 'string' },
          sources: { type: 'array', items: { type: 'integer' } },
        },
        required: ['text', 'sources'],
      },
    },
  },
  required: ['claims'],
};

export type DeskStatus = { ready: true; model: string } | { ready: false; error: string };

export const deskVerificationFormat = {
  type: 'object',
  properties: { keep: { type: 'array', items: { type: 'integer' } } },
  required: ['keep'],
};

export interface DictionaryEntry {
  partOfSpeech: string;
  definition: string;
}

export interface DictionaryResult {
  word: string;
  entries: DictionaryEntry[];
}

export interface OfflineDeskAPI {
  status(): Promise<DeskStatus>;
  answer(requestId: string, prompt: string, mode?: 'verify'): Promise<{ text: string; truncated?: boolean } | { error: string }>;
  define(term: string): Promise<DictionaryResult | { error: string }>;
  abort(requestId: string): Promise<void>;
}
