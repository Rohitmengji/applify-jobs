import { describe, it, expect, beforeEach, vi } from 'vitest';

// Minimal in-memory chrome.storage.local mock (MV3 promise API) — matches the pattern in
// fillProgress.test.ts. adminConfig.ts only touches chrome.storage.local.
const store: Record<string, unknown> = {};
vi.stubGlobal('chrome', {
  storage: {
    local: {
      get: async (key: string) => ({ [key]: store[key] }),
      set: async (obj: Record<string, unknown>) => {
        Object.assign(store, obj);
      },
      remove: async (key: string) => {
        delete store[key];
      },
    },
  },
});

// Imported AFTER the mock so the module sees `chrome`.
const { setAdminPassword, verifyAdminPassword, attemptAdminLogin, getAdminLockoutRemainingMs } =
  await import('@/core/storage/adminConfig');

beforeEach(() => {
  for (const k of Object.keys(store)) delete store[k];
});

describe('verifyAdminPassword', () => {
  it('returns false when no password has been set', async () => {
    expect(await verifyAdminPassword('anything')).toBe(false);
  });

  it('verifies the correct password and rejects a wrong one', async () => {
    await setAdminPassword('correct-horse-battery-staple');
    expect(await verifyAdminPassword('correct-horse-battery-staple')).toBe(true);
    expect(await verifyAdminPassword('wrong-password')).toBe(false);
  });
});

describe('attemptAdminLogin — brute-force lockout', () => {
  it('succeeds immediately with the right password and resets any prior failure count', async () => {
    await setAdminPassword('correct-horse-battery-staple');
    await attemptAdminLogin('nope'); // one failure
    const result = await attemptAdminLogin('correct-horse-battery-staple');
    expect(result).toEqual({ result: 'ok' });
    expect(await getAdminLockoutRemainingMs()).toBe(0);
  });

  it('reports remaining attempts on each wrong guess before the threshold', async () => {
    await setAdminPassword('correct-horse-battery-staple');
    const r1 = await attemptAdminLogin('wrong1');
    expect(r1).toEqual({ result: 'invalid', attemptsRemaining: 4 });
    const r2 = await attemptAdminLogin('wrong2');
    expect(r2).toEqual({ result: 'invalid', attemptsRemaining: 3 });
  });

  it('locks out after 5 consecutive failures and blocks further attempts (even the right password)', async () => {
    await setAdminPassword('correct-horse-battery-staple');
    for (let i = 0; i < 4; i++) await attemptAdminLogin('wrong');
    const fifth = await attemptAdminLogin('wrong'); // 5th failure trips the lockout
    expect(fifth.result).toBe('locked');
    if (fifth.result === 'locked') expect(fifth.retryAfterMs).toBeGreaterThan(0);

    // Locked out — even the correct password is rejected until the lockout expires.
    const duringLockout = await attemptAdminLogin('correct-horse-battery-staple');
    expect(duringLockout.result).toBe('locked');
    expect(await getAdminLockoutRemainingMs()).toBeGreaterThan(0);
  });
});
