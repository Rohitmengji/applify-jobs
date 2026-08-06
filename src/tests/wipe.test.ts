import { describe, it, expect, vi, beforeEach } from 'vitest';

const local: Record<string, unknown> = {};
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
    clear: async () => {
      for (const k of Object.keys(store)) delete store[k];
    },
  };
}

vi.stubGlobal('chrome', { storage: { local: area(local), session: area(session) } });

const dbDelete = vi.fn(async () => {});
const dbOpen = vi.fn(async () => {});
vi.mock('@/core/storage/blobStore', () => ({
  db: { delete: dbDelete, open: dbOpen },
}));

const { wipeAllData } = await import('@/core/storage/wipe');

describe('wipeAllData', () => {
  beforeEach(() => {
    Object.assign(local, {
      profile: { firstName: 'Ada' },
      learnedFields: { 'text|email': 'ada@example.com' },
      llmApiKey: 'sk-secret',
      profileVariants: [{ id: 'v1' }],
      profile_v1: { firstName: 'Ada' }, // dynamic key — no module owns this name
      onboardingDone: true,
    });
    Object.assign(session, { fillProgress: {}, errorLog: ['boom'] });
  });

  it('leaves nothing behind in either storage area', async () => {
    await wipeAllData();
    expect(Object.keys(local)).toEqual([]);
    expect(Object.keys(session)).toEqual([]);
  });

  // The guarantee we actually need: a store added next year is wiped without anyone
  // remembering to register it. Clearing wholesale is what buys that; a key list would not.
  it('wipes keys no module knows about', async () => {
    local['someFutureStore'] = { sensitive: true };
    session['someFutureSessionStore'] = 1;
    await wipeAllData();
    expect(local['someFutureStore']).toBeUndefined();
    expect(session['someFutureSessionStore']).toBeUndefined();
  });

  it('drops the IndexedDB database and reopens it', async () => {
    await wipeAllData();
    expect(dbDelete).toHaveBeenCalled();
    expect(dbOpen).toHaveBeenCalled();
  });

  it('clears the onboarding flag so the extension returns to first-run', async () => {
    await wipeAllData();
    expect(local['onboardingDone']).toBeUndefined();
  });
});
