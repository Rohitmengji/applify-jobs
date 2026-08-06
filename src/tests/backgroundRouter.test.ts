import { describe, it, expect, beforeEach, vi } from 'vitest';
import type { Profile } from '@/core/profile.schema';

// Every listener the worker registers, captured so the test can drive them.
const listeners: {
  message: ((msg: unknown, sender: unknown, respond: (r: unknown) => void) => unknown)[];
} = { message: [] };

const profile = {
  personal: { firstName: 'Ada', lastName: 'L', email: 'a@b.com' },
  answerBank: [],
  settings: { llmEnabled: true, autoAdvanceWizard: true, confidenceThreshold: 0.6 },
} as unknown as Profile;

vi.mock('wxt/utils/define-background', () => ({
  defineBackground: (fn: () => void) => fn,
}));
vi.mock('@/core/storage/profileStore', () => ({ getProfile: async () => profile }));
vi.mock('@/core/storage/blobStore', () => ({ getFile: async () => null }));
vi.mock('@/core/storage/learnStore', () => ({ recordLearned: vi.fn() }));

const draftAnswerWithLLM = vi.fn(async () => 'a drafted answer that is long enough');
const mapFieldsWithLLM = vi.fn(async () => [{ uid: 'u1', key: 'personal.email', confidence: 0.9 }]);
vi.mock('@/core/llm/client', () => ({
  mapFieldsWithLLM: (...a: unknown[]) => mapFieldsWithLLM(...(a as [])),
  draftAnswerWithLLM: (...a: unknown[]) => draftAnswerWithLLM(...(a as [])),
  extractResumeWithLLM: vi.fn(async () => ({})),
  generateCoverLetter: vi.fn(async () => 'letter'),
  tailorResumeWithLLM: vi.fn(async () => ({})),
  testLLM: vi.fn(async () => ({ ok: true, provider: 'openai', model: 'x' })),
}));

const findAnswer = vi.fn(() => null);
vi.mock('@/core/llm/answerBank', () => ({
  findAnswer: (...a: unknown[]) => findAnswer(...(a as [])),
  rememberAnswer: vi.fn(async () => true),
}));

vi.stubGlobal('chrome', {
  runtime: { onMessage: { addListener: (fn: never) => listeners.message.push(fn) } },
  sidePanel: { setPanelBehavior: async () => {} },
  alarms: { create: () => {}, clear: async () => {}, onAlarm: { addListener: () => {} } },
  action: {
    setBadgeText: async () => {},
    setBadgeBackgroundColor: async () => {},
    getBadgeText: async () => '',
  },
  tabs: { onActivated: { addListener: () => {} }, sendMessage: async () => ({}) },
  commands: { onCommand: { addListener: () => {} } },
  storage: {
    local: { get: async () => ({}), set: async () => {}, remove: async () => {} },
    session: { get: async () => ({}), set: async () => {}, remove: async () => {} },
  },
});

// defineBackground is mocked to return its callback verbatim; the real signature says it
// returns a definition object, so the cast is the mock showing through.
const background = (await import('@/entrypoints/background')).default as unknown as () => void;
background();

/** Drive the router the way Chrome does, and wait for the async reply. */
function send(msg: unknown): Promise<unknown> {
  return new Promise((resolve) => {
    let answered = false;
    for (const fn of listeners.message) {
      const kept = fn(msg, {}, (r) => {
        answered = true;
        resolve(r);
      });
      // A handler that means to reply asynchronously must return true, or Chrome closes
      // the channel and the caller hangs forever.
      if (kept === true) return;
    }
    if (!answered) resolve(undefined);
  });
}

describe('background message router', () => {
  beforeEach(() => {
    draftAnswerWithLLM.mockClear();
    mapFieldsWithLLM.mockClear();
    findAnswer.mockClear();
  });

  it('answers GET_PROFILE', async () => {
    const res = (await send({ type: 'GET_PROFILE' })) as { type: string; profile: Profile };
    expect(res.type).toBe('PROFILE');
    expect(res.profile.personal.email).toBe('a@b.com');
  });

  it('answers a draft request', async () => {
    const res = (await send({ type: 'LLM_DRAFT_ANSWER', question: 'Why this company?' })) as {
      type: string;
      answer: string;
      source: string;
    };
    expect(res.type).toBe('LLM_DRAFT_RESULT');
    expect(res.answer).toContain('drafted answer');
    expect(res.source).toBe('llm');
  });

  // The whole reason the answer bank exists: a question already answered must not be paid
  // for again.
  it('prefers a banked answer over calling the model', async () => {
    findAnswer.mockReturnValueOnce({
      id: '1',
      questionPattern: 'Why this company?',
      answer: 'because of the problem space',
      tags: [],
    } as never);

    const res = (await send({ type: 'LLM_DRAFT_ANSWER', question: 'Why this company?' })) as {
      source: string;
    };
    expect(res.source).toBe('answerBank');
    expect(draftAnswerWithLLM).not.toHaveBeenCalled();
  });

  it('reports a provider failure instead of resolving empty', async () => {
    draftAnswerWithLLM.mockRejectedValueOnce(new Error('AI key rejected (401)'));
    const res = (await send({ type: 'LLM_DRAFT_ANSWER', question: 'Why this company?' })) as {
      error?: string;
    };
    expect(res.error).toContain('401');
  });

  it('answers a mapping request', async () => {
    const res = (await send({
      type: 'LLM_MAP_FIELDS',
      unresolved: [{ uid: 'u1', signals: { label: 'Email' } }],
    })) as { type: string; mappings: { key: string }[] };
    expect(res.type).toBe('LLM_MAP_RESULT');
    expect(res.mappings[0].key).toBe('personal.email');
  });

  // A failed mapping call must resolve the channel with nothing rather than hang the
  // panel waiting for a reply that never comes.
  it('resolves with an empty mapping when the provider fails', async () => {
    mapFieldsWithLLM.mockRejectedValueOnce(new Error('offline'));
    const res = (await send({
      type: 'LLM_MAP_FIELDS',
      unresolved: [{ uid: 'u1', signals: { label: 'Email' } }],
    })) as { type: string; mappings: unknown[] };
    expect(res.type).toBe('LLM_MAP_RESULT');
    expect(res.mappings).toEqual([]);
  });

  // An unrecognised message must not be answered at all — replying would close a channel
  // another listener intends to use.
  it('ignores a message it does not handle', async () => {
    expect(await send({ type: 'SOMETHING_ELSE' })).toBeUndefined();
  });
});
