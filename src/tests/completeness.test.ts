import { describe, it, expect } from 'vitest';
import { computeProfileCompleteness } from '@/core/engine/completeness';
import { EMPTY } from '@/core/storage/profileStore';
import { ProfileSchema, type Profile } from '@/core/profile.schema';

function withPersonal(overrides: Partial<Profile['personal']> = {}): Profile {
  return {
    ...EMPTY,
    personal: { ...EMPTY.personal, ...overrides },
  };
}

describe('computeProfileCompleteness', () => {
  it('scores a blank profile low but not necessarily zero', () => {
    const { score, missing } = computeProfileCompleteness(EMPTY);
    expect(score).toBeLessThan(20);
    expect(missing.length).toBeGreaterThan(0);
    // Highest-weight missing item should surface first (résumé is weight 10).
    expect(missing[0].key).toBe('documents.resume');
  });

  it('scores a fully-filled profile at (or very near) 100', () => {
    const full: Profile = ProfileSchema.parse({
      schemaVersion: 2,
      personal: {
        firstName: 'Ada',
        lastName: 'Lovelace',
        email: 'ada@example.com',
        phone: '5551234',
        address: { city: 'London', state: 'LDN', zip: 'W1A 1AA', country: 'United Kingdom' },
      },
      links: { linkedin: 'https://linkedin.com/in/ada', portfolio: 'https://ada.dev' },
      workAuth: {
        authorizedToWork: true,
        needsSponsorship: false,
        requiresVisa: false,
        authorizedCountries: ['United Kingdom'],
      },
      eeo: {},
      experience: [
        {
          id: '11111111-1111-1111-1111-111111111111',
          title: 'Engineer',
          company: 'Acme',
          startDate: '2020',
          current: true,
        },
      ],
      education: [
        {
          id: '22222222-2222-2222-2222-222222222222',
          school: 'Cambridge',
          degree: 'BSc',
        },
      ],
      skills: ['React', 'TypeScript'],
      salary: { expected: '95000', period: 'year', marketExpectations: {} },
      documents: {
        resumes: [{ id: '33333333-3333-3333-3333-333333333333', blobId: 'b1', filename: 'r.pdf' }],
        coverLetters: [],
      },
      answerBank: [],
      references: [
        {
          id: '44444444-4444-4444-4444-444444444444',
          name: 'Charles Babbage',
        },
      ],
      coverLetterTemplates: [],
      projects: [],
      settings: {},
    });

    const { score, missing } = computeProfileCompleteness(full);
    expect(score).toBe(100);
    expect(missing).toEqual([]);
  });

  it('increases monotonically as fields are added', () => {
    const bare = withPersonal();
    const withName = withPersonal({ firstName: 'Ada', lastName: 'Lovelace' });
    const withEmail = withPersonal({ firstName: 'Ada', lastName: 'Lovelace', email: 'a@b.com' });

    const s0 = computeProfileCompleteness(bare).score;
    const s1 = computeProfileCompleteness(withName).score;
    const s2 = computeProfileCompleteness(withEmail).score;
    expect(s1).toBeGreaterThan(s0);
    expect(s2).toBeGreaterThan(s1);
  });

  it('never scores EEO fields — they must stay opt-in, not nudged', () => {
    const { items } = computeProfileCompleteness(EMPTY);
    expect(items.some((i) => i.key.startsWith('eeo.'))).toBe(false);
  });

  it('never scores workAuth boolean flags — they always have a schema default', () => {
    const { items } = computeProfileCompleteness(EMPTY);
    expect(items.some((i) => i.key === 'workAuth.authorizedToWork')).toBe(false);
    expect(items.some((i) => i.key === 'workAuth.needsSponsorship')).toBe(false);
    expect(items.some((i) => i.key === 'workAuth.requiresVisa')).toBe(false);
  });

  it('sorts missing items by weight descending', () => {
    const { missing } = computeProfileCompleteness(EMPTY);
    for (let i = 1; i < missing.length; i++) {
      expect(missing[i - 1].weight).toBeGreaterThanOrEqual(missing[i].weight);
    }
  });
});
