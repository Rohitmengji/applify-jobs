import { describe, it, expect, vi } from 'vitest';

const local: Record<string, unknown> = {
  llmApiKey: 'AIzaTESTKEY',
  llmProvider: 'google',
  llmBaseUrl: '',
  llmModel: 'gemini-2.5-pro',
  llmModelCheap: '',
};
const session: Record<string, unknown> = {};

function area(store: Record<string, unknown>) {
  return {
    get: async (keys: string | string[]) => {
      const list = Array.isArray(keys) ? keys : [keys];
      return Object.fromEntries(list.map((k) => [k, store[k]]));
    },
    set: async (obj: Record<string, unknown>) => {
      Object.assign(store, obj);
    },
    remove: async (key: string) => {
      delete store[key];
    },
  };
}

vi.stubGlobal('chrome', { storage: { local: area(local), session: area(session) } });

const calls: { url: string; init: RequestInit }[] = [];
vi.stubGlobal('fetch', async (url: string, init: RequestInit) => {
  calls.push({ url, init });
  return {
    ok: true,
    json: async () => ({ candidates: [{ content: { parts: [{ text: 'OK' }] } }] }),
  } as unknown as Response;
});

const { testLLM } = await import('@/core/llm/client');

describe('Gemini request shape', () => {
  it('authenticates with a header, never a query credential', async () => {
    const res = await testLLM();
    expect(res.ok).toBe(true);

    const { url, init } = calls[0];
    // A `?key=` credential ends up in proxy and server access logs; a header does not.
    expect(new URL(url).searchParams.get('key')).toBeNull();
    expect(url).not.toContain('AIzaTESTKEY');
    expect((init.headers as Record<string, string>)['x-goog-api-key']).toBe('AIzaTESTKEY');
  });
});
