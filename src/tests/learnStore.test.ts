import { describe, it, expect, beforeEach, vi } from 'vitest';
import { ProfileSchema, type Profile } from '@/core/profile.schema';
import type { LearnedMap } from '@/core/engine/learn';

// Minimal in-memory chrome.storage.local mock (MV3 promise API).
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
const { pruneRedundantLearned, getLearned, deleteLearnedEntries, isRedundantLearned } =
  await import('@/core/storage/learnStore');

const profile: Profile = ProfileSchema.parse({
  schemaVersion: 2,
  personal: {
    firstName: 'Ada',
    lastName: 'Lovelace',
    email: 'ada@example.com',
    phone: '5551234',
    address: { country: 'UK' },
  },
  links: {},
  workAuth: { authorizedToWork: true, needsSponsorship: false, requiresVisa: false },
  eeo: {},
  experience: [],
  education: [],
  skills: [],
  documents: { resumes: [], coverLetters: [] },
  answerBank: [],
  settings: {},
});

function seed(map: LearnedMap) {
  store.learnedFields = map;
}

const entry = (over: Partial<LearnedMap[string]> = {}): LearnedMap[string] => ({
  key: null,
  value: '',
  uses: 1,
  updatedAt: Date.now(),
  ...over,
});

describe('pruneRedundantLearned', () => {
  beforeEach(() => {
    delete store.learnedFields;
  });

  it('drops entries that only restate what the profile already answers', async () => {
    seed({
      'global::text|first name': entry({ key: 'personal.firstName', value: 'Ada' }),
      'greenhouse::text|first name': entry({ key: 'personal.firstName', value: 'Ada' }),
    });

    const res = await pruneRedundantLearned(profile);

    expect(res.removed).toBe(2);
    expect(await getLearned()).toEqual({});
  });

  it('keeps a correction whose value differs from the profile', async () => {
    seed({
      'global::text|preferred name': entry({ key: 'personal.firstName', value: 'Augusta' }),
    });

    const res = await pruneRedundantLearned(profile);

    expect(res.removed).toBe(0);
    expect(Object.keys(await getLearned())).toHaveLength(1);
  });

  it('never touches free-text answers — nothing in the profile reproduces them', async () => {
    seed({
      'global::textarea|why do you want this role': entry({
        key: null,
        value: 'Because I like compilers.',
      }),
    });

    const res = await pruneRedundantLearned(profile);

    expect(res.removed).toBe(0);
  });

  it('never touches an answer the user typed, even if it matches the profile', async () => {
    seed({
      'global::text|first name': entry({
        key: 'personal.firstName',
        value: 'Ada',
        origin: 'user',
      }),
    });

    const res = await pruneRedundantLearned(profile);

    expect(res.removed).toBe(0);
    expect(res.kept).toBe(1);
  });

  it('resolves booleans through the stored field kind, so Yes/No entries are recognised', async () => {
    seed({
      'global::radio-group|are you authorized to work': entry({
        key: 'workAuth.authorizedToWork',
        value: 'Yes',
      }),
    });

    const res = await pruneRedundantLearned(profile);

    expect(res.removed).toBe(1);
  });
});

// The triage viewer shows this per row and offers a bulk forget over the filtered set.
// Its whole promise to the user is "safe to forget", so the classifier is pinned here.
describe('isRedundantLearned', () => {
  it('is true only when the profile reproduces the stored answer exactly', () => {
    expect(
      isRedundantLearned(
        'global::text|first name',
        { key: 'personal.firstName', value: 'Ada' },
        profile,
      ),
    ).toBe(true);

    expect(
      isRedundantLearned(
        'global::text|preferred name',
        { key: 'personal.firstName', value: 'Augusta' },
        profile,
      ),
    ).toBe(false);
  });

  it('is false for a literal answer, whatever it says', () => {
    expect(
      isRedundantLearned('global::textarea|why here', { key: null, value: 'Ada' }, profile),
    ).toBe(false);
  });

  it('ignores the origin — a user-typed answer that matches is still redundant', () => {
    // pruneRedundantLearned applies the origin guard itself; the classifier must not, or the
    // viewer could never show entries the observer wrongly stamped as user-typed.
    expect(
      isRedundantLearned(
        'global::text|legal first name',
        { key: 'personal.firstName', value: 'Ada' },
        profile,
      ),
    ).toBe(true);
  });
});

describe('deleteLearnedEntries', () => {
  beforeEach(() => {
    delete store.learnedFields;
  });

  it('removes exactly the listed keys in one write', async () => {
    seed({
      'global::text|a': entry({ value: '1' }),
      'global::text|b': entry({ value: '2' }),
      'global::text|c': entry({ value: '3' }),
    });

    const removed = await deleteLearnedEntries(['global::text|a', 'global::text|c']);

    expect(removed).toBe(2);
    expect(Object.keys(await getLearned())).toEqual(['global::text|b']);
  });

  it('ignores keys that are not present and never throws', async () => {
    seed({ 'global::text|a': entry({ value: '1' }) });

    expect(await deleteLearnedEntries(['global::text|missing'])).toBe(0);
    expect(await deleteLearnedEntries([])).toBe(0);
    expect(Object.keys(await getLearned())).toHaveLength(1);
  });
});
