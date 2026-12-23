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
    json: async () => ({
      choices: [{ message: { content: 'OK' } }],
      candidates: [{ content: { parts: [{ text: 'OK' }] } }],
    }),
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

describe('local OpenAI import and request routing', () => {
  it('reads only a single OpenAI setting and tests through the selected provider', async () => {
    const { readOpenAIKey } = await import('@/core/llm/importKey');
    const fake = 'sk-' + 'demo'.repeat(7);
    const key = readOpenAIKey('OTHER=ignored\nOpenAIKey="' + fake + '"\n');
    expect(key).toEqual(fake);
    expect(readOpenAIKey('OPENAI_API_KEY=' + fake)).toBe(fake);
    expect(readOpenAIKey('OpenAIKey=' + fake + '\nOpenAIKey=' + fake)).toBeNull();
    expect(readOpenAIKey('OpenAIKey=invalid')).toBeNull();
    Object.assign(local, { llmProvider: 'openai', llmApiKey: key, llmModel: '' });
    expect((await testLLM()).ok).toBe(true);
    const last = calls.at(-1)!;
    expect(last.url).toEqual('https://api.openai.com/v1/chat/completions');
    expect((last.init.headers as Record<string, string>).authorization).toBe('Bearer ' + fake);
    expect(last.init.body).not.toContain(fake);
  });
  it('rejects arbitrary endpoints before making a request', async () => {
    const before = calls.length;
    Object.assign(local, {
      llmProvider: 'openai',
      llmApiKey: 'sk-test',
      llmBaseUrl: 'https://example.com',
    });
    expect((await testLLM()).ok).toBe(false);
    expect(calls).toHaveLength(before);
  });
});
