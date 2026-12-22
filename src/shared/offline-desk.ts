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

export interface OfflineDeskAPI {
  status(): Promise<DeskStatus>;
  answer(requestId: string, prompt: string): Promise<{ text: string; truncated?: boolean } | { error: string }>;
  abort(requestId: string): Promise<void>;
}
