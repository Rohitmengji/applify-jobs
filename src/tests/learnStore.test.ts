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
const {
  pruneRedundantLearned,
  getLearned,
  deleteLearnedEntries,
  isRedundantLearned,
  recordLearned,
  touchLearned,
} = await import('@/core/storage/learnStore');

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

describe('recordLearned corrections (T-14)', () => {
  beforeEach(() => {
    delete store.learnedFields;
  });

  it('removes the entry that produced the wrong value, including a fuzzy match', async () => {
    // The user was shown "5 years" on a form whose label only *resembled* the stored one.
    // Correcting it must not leave the original alive to match the next lookalike form.
    seed({
      'global::text|years of experience': entry({ value: '5', origin: 'user' }),
    });

    await recordLearned(
      [{ fingerprint: 'text|total years experience', key: null, value: '9' }],
      null,
      'user',
      ['global::text|years of experience'],
    );

    const map = await getLearned();
    expect(map['global::text|years of experience']).toBeUndefined();
    expect(map['global::text|total years experience'].value).toBe('9');
  });

  it('does not delete the superseded entry when the correction lands on it', async () => {
    // Exact-match correction: the same key is both replaced and rewritten. Deleting after
    // writing would throw the corrected answer away.
    seed({ 'global::text|notice period': entry({ value: '3 months', origin: 'user' }) });

    await recordLearned(
      [{ fingerprint: 'text|notice period', key: null, value: '1 month' }],
      null,
      'user',
      ['global::text|notice period'],
    );

    expect((await getLearned())['global::text|notice period'].value).toBe('1 month');
  });

  it('clears the per-ATS entry too, so the stale answer cannot win on that site', async () => {
    seed({ 'greenhouse::text|salary': entry({ value: '50000', origin: 'user' }) });

    await recordLearned(
      [{ fingerprint: 'text|expected salary', key: null, value: '80000' }],
      'greenhouse',
      'user',
      ['greenhouse::text|salary'],
    );

    const map = await getLearned();
    expect(map['greenhouse::text|salary']).toBeUndefined();
    expect(map['greenhouse::text|expected salary'].value).toBe('80000');
    expect(map['global::text|expected salary'].value).toBe('80000');
  });

  it('deletes nothing when no superseded key is supplied', async () => {
    // A bulk engine fill passes no replaceKeys; it must never remove a user's answer.
    seed({ 'global::text|why us': entry({ value: 'Mission', origin: 'user' }) });

    await recordLearned(
      [{ fingerprint: 'text|why here', key: null, value: 'Team' }],
      null,
      'engine',
    );

    expect((await getLearned())['global::text|why us'].value).toBe('Mission');
  });
});

describe('touchLearned + eviction (T-14)', () => {
  beforeEach(() => {
    delete store.learnedFields;
  });

  it('records last use without disturbing the value, origin or write time', async () => {
    seed({
      'global::text|q': entry({ value: 'answer', origin: 'user', updatedAt: 1000, uses: 4 }),
    });

    await touchLearned(['global::text|q']);

    const e = (await getLearned())['global::text|q'];
    expect(e.lastUsedAt).toBeGreaterThan(1000);
    // Using an answer is not learning one: these must be untouched, or eviction loses the
    // distinction it depends on and a read starts looking like a write.
    expect(e.value).toBe('answer');
    expect(e.origin).toBe('user');
    expect(e.updatedAt).toBe(1000);
    expect(e.uses).toBe(4);
  });

  it('ignores keys that no longer exist', async () => {
    seed({ 'global::text|q': entry({ value: 'a' }) });
    await expect(touchLearned(['global::text|gone', ''])).resolves.toBeUndefined();
    expect(Object.keys(await getLearned())).toHaveLength(1);
  });

  it('keeps a long-serving answer over a recently written but unused one', async () => {
    // The regression this closes: eviction sorted by updatedAt, so an answer written once
    // long ago and used on every application since was dropped first.
    const map: LearnedMap = {};
    for (let i = 0; i < 4000; i++) {
      map[`global::text|filler${i}`] = entry({ value: String(i), updatedAt: 9_000_000 + i });
    }
    map['global::text|veteran'] = entry({
      value: 'still useful',
      updatedAt: 1, // written long ago
      lastUsedAt: 9_999_999, // but used on the most recent application
    });
    seed(map);

    // One more write pushes the map over the 4000 cap.
    await recordLearned([{ fingerprint: 'text|newest', key: null, value: 'x' }]);

    const after = await getLearned();
    expect(after['global::text|veteran']).toBeDefined();
    expect(Object.keys(after).length).toBeLessThanOrEqual(4000);
  });
});
