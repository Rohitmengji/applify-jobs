import { describe, it, expect, beforeEach, vi } from 'vitest';
import type { Profile } from '@/core/profile.schema';

const base: Partial<Profile> = {
  personal: { firstName: 'Ada', lastName: 'L', email: 'a@b.com' },
  answerBank: [],
} as unknown as Profile;

let stored: Profile;
const getProfile = vi.fn(async () => structuredClone(stored));
const saveProfile = vi.fn(async (p: Profile) => {
  stored = structuredClone(p);
});

vi.mock('@/core/storage/profileStore', () => ({
  getProfile: (...a: unknown[]) => getProfile(...(a as [])),
  saveProfile: (p: Profile) => saveProfile(p),
}));

const { rememberAnswer } = await import('@/core/llm/answerBank');

const Q1 = 'Why do you want to work at this company?';
const Q2 = 'Describe a time you resolved a difficult technical disagreement';
const A = 'Because the problem space is one I have spent five years in.';

describe('rememberAnswer', () => {
  beforeEach(() => {
    stored = structuredClone(base) as Profile;
    getProfile.mockClear();
    saveProfile.mockClear();
  });

  it('persists an answer', async () => {
    expect(await rememberAnswer(Q1, A)).toBe(true);
    expect(stored.answerBank).toHaveLength(1);
    expect(stored.answerBank[0].questionPattern).toBe(Q1);
  });

  it('does not duplicate a question it already holds', async () => {
    await rememberAnswer(Q1, A);
    await rememberAnswer(Q1, 'a different answer to the same question');
    expect(stored.answerBank).toHaveLength(1);
  });

  // The failure this replaces: two drafts finishing together each read the same profile,
  // and the second save discards the first one's entry.
  it('keeps both answers when two writes race', async () => {
    await Promise.all([rememberAnswer(Q1, A), rememberAnswer(Q2, A)]);
    const questions = stored.answerBank.map((a) => a.questionPattern);
    expect(questions).toContain(Q1);
    expect(questions).toContain(Q2);
  });

  it('retries when a write is lost, rather than reporting success', async () => {
    // Simulate the concurrent-overwrite case: the first save is silently discarded.
    let dropped = false;
    saveProfile.mockImplementationOnce(async () => {
      dropped = true;
    });
    expect(await rememberAnswer(Q1, A)).toBe(true);
    expect(dropped).toBe(true);
    expect(stored.answerBank).toHaveLength(1);
  });

  it('ignores fragments too short to be a real question or answer', async () => {
    expect(await rememberAnswer('Name?', A)).toBe(false);
    expect(await rememberAnswer(Q1, 'yes')).toBe(false);
    expect(stored.answerBank).toHaveLength(0);
  });
});
