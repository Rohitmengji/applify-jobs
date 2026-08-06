import { describe, it, expect, beforeEach, vi } from 'vitest';

const local: Record<string, unknown> = {};
const session: Record<string, unknown> = {};

function area(store: Record<string, unknown>) {
  return {
    get: async (k: string) => ({ [k]: store[k] }),
    set: async (o: Record<string, unknown>) => {
      Object.assign(store, o);
    },
    remove: async (k: string) => {
      delete store[k];
    },
  };
}

vi.stubGlobal('chrome', { storage: { local: area(local), session: area(session) } });

const { getCachedMappings, setCachedMappings, deduplicateBatch } = await import('@/core/llm/cache');
const { RateLimiter, checkDailyBudget, recordDailyCall } = await import('@/core/llm/rateLimiter');

const field = (uid: string, label: string) => ({ uid, signals: { label } });

beforeEach(() => {
  for (const k of Object.keys(local)) delete local[k];
  for (const k of Object.keys(session)) delete session[k];
  vi.useRealTimers();
});

/**
 * The cache and the limiter are the two things standing between a loop bug and the user's
 * provider bill, and neither had a test.
 */
describe('mapping cache', () => {
  it('returns a miss for anything it has not seen', async () => {
    const { hits, misses } = await getCachedMappings([field('a', 'Email')]);
    expect(hits.size).toBe(0);
    expect(misses).toHaveLength(1);
  });

  it('hits on identical signals under a different uid', async () => {
    await setCachedMappings(
      [field('a', 'Email')],
      [{ uid: 'a', key: 'personal.email', confidence: 0.9 }],
    );
    // Same question, different element on a later visit — the whole point of caching by
    // signal rather than by uid.
    const { hits, misses } = await getCachedMappings([field('z', 'Email')]);
    expect(misses).toHaveLength(0);
    expect(hits.get('z')?.key).toBe('personal.email');
  });

  it('does not confuse two different questions', async () => {
    await setCachedMappings(
      [field('a', 'Email')],
      [{ uid: 'a', key: 'personal.email', confidence: 0.9 }],
    );
    const { misses } = await getCachedMappings([field('b', 'Phone')]);
    expect(misses.map((m) => m.uid)).toEqual(['b']);
  });

  it('expires an entry older than the TTL', async () => {
    await setCachedMappings(
      [field('a', 'Email')],
      [{ uid: 'a', key: 'personal.email', confidence: 0.9 }],
    );
    vi.useFakeTimers();
    vi.setSystemTime(Date.now() + 31 * 24 * 60 * 60 * 1000);
    const { misses } = await getCachedMappings([field('a', 'Email')]);
    expect(misses).toHaveLength(1);
  });

  it('collapses repeated questions into one call and fans the answer back out', async () => {
    const { unique, fanout } = deduplicateBatch([
      field('a', 'Email'),
      field('b', 'Email'),
      field('c', 'Phone'),
    ]);
    expect(unique).toHaveLength(2);
    expect(fanout.get('a')).toContain('b');
  });
});

describe('rate limiter', () => {
  it('allows up to the cap and then refuses', () => {
    const rl = new RateLimiter(3, 60_000);
    expect([rl.tryAcquire(), rl.tryAcquire(), rl.tryAcquire()]).toEqual([true, true, true]);
    expect(rl.tryAcquire()).toBe(false);
    expect(rl.remaining()).toBe(0);
    expect(rl.retryAfterMs()).toBeGreaterThan(0);
  });

  it('lets the window roll forward', () => {
    vi.useFakeTimers();
    const rl = new RateLimiter(1, 1000);
    expect(rl.tryAcquire()).toBe(true);
    expect(rl.tryAcquire()).toBe(false);
    vi.advanceTimersByTime(1100);
    expect(rl.tryAcquire()).toBe(true);
  });

  it('rehydrates its window so a worker restart does not reset the limit', () => {
    const rl = new RateLimiter(2, 60_000);
    rl.tryAcquire();
    rl.tryAcquire();
    const snapshot = rl.snapshot();

    const restarted = new RateLimiter(2, 60_000);
    expect(restarted.tryAcquire()).toBe(true); // fresh instance has no memory
    restarted.hydrate(snapshot);
    expect(restarted.tryAcquire()).toBe(false);
  });

  it('drops timestamps that fell out of the window while restoring', () => {
    const rl = new RateLimiter(1, 1000);
    rl.hydrate([Date.now() - 5000]);
    expect(rl.tryAcquire()).toBe(true);
  });
});

describe('daily budget', () => {
  it('permits calls until the cap, then refuses', async () => {
    expect(await checkDailyBudget()).toBe(true);
    for (let i = 0; i < 500; i++) await recordDailyCall();
    expect(await checkDailyBudget()).toBe(false);
  });
});
