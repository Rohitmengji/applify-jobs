import { describe, it, expect } from 'vitest';
import {
  fieldFingerprint,
  applyLearned,
  learnableEntries,
  scopeKey,
  type LearnedMap,
} from '@/core/engine/learn';
import { ProfileSchema, type Profile } from '@/core/profile.schema';
import type { DetectedField, FieldKind, FillSource } from '@/core/types';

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

function fld(
  label: string,
  opts: Partial<Pick<DetectedField, 'kind' | 'mappedKey' | 'value' | 'source' | 'confidence'>> = {},
): DetectedField {
  return {
    uid: Math.random().toString(36).slice(2),
    kind: (opts.kind ?? 'text') as FieldKind,
    signals: {
      label,
      name: '',
      id: '',
      placeholder: '',
      ariaLabel: '',
      autocomplete: '',
      nearbyText: '',
      required: false,
    },
    mappedKey: opts.mappedKey ?? null,
    confidence: opts.confidence ?? 0,
    value: opts.value ?? null,
    source: (opts.source ?? 'none') as FillSource,
    filled: false,
  };
}

describe('fieldFingerprint', () => {
  it('is stable across case/punctuation and keyed by kind', () => {
    expect(fieldFingerprint(fld('How did you hear about us?'))).toBe(
      fieldFingerprint(fld('how did you HEAR  about us')),
    );
    expect(fieldFingerprint(fld('Country', { kind: 'select-native' }))).not.toBe(
      fieldFingerprint(fld('Country', { kind: 'text' })),
    );
  });

  // Label-less forms (Rippling et al.) put the question in nearbyText and give the control a
  // per-posting uuid for name/id — fingerprinting on the uuid means it never matches again.
  it('prefers the nearby question text over a per-posting id', () => {
    const withUuid = fld('', { kind: 'textarea' });
    withUuid.signals.id = 'a3f9c1d2-77be-4e10-9c2f-0b1e5d6a8c44';
    withUuid.signals.nearbyText = 'Why do you plan to leave your current job?';

    const elsewhere = fld('Why do you plan to leave your current job?', { kind: 'textarea' });
    expect(fieldFingerprint(withUuid)).toBe(fieldFingerprint(elsewhere));
  });
});

describe('applyLearned', () => {
  // A learned key whose profile slot is empty used to leave the field blank, throwing away
  // the literal answer stored alongside it.
  it('falls back to the remembered literal when the mapped profile key is empty', () => {
    const f = fld('Portfolio URL');
    const learned: LearnedMap = {
      [scopeKey(null, fieldFingerprint(f))]: {
        key: 'links.portfolio',
        value: 'https://ada.dev',
        uses: 2,
        updatedAt: 0,
      },
    };
    applyLearned([f], learned, profile);
    expect(f.value).toBe('https://ada.dev');
    expect(f.source).toBe('learned');
  });

  it('reports which entry filled the field, so a correction can supersede it', () => {
    const f = fld('Portfolio URL');
    const key = scopeKey(null, fieldFingerprint(f));
    const learned: LearnedMap = {
      [key]: { key: null, value: 'https://ada.dev', uses: 1, updatedAt: 0 },
    };
    applyLearned([f], learned, profile);
    expect(f.learnedKey).toBe(key);
  });

  it('reports the fuzzily-matched entry, which is the one a correction must remove', () => {
    // The exact-match case is easy. This is the one that mattered: without the key, editing
    // the field writes a new entry under the *edited* label and leaves the wrong answer
    // alive to fuzzy-match the next lookalike form.
    const stored = fld('How many years of relevant experience do you have?');
    const asked = fld('How many years of relevant experience have you got?');
    const key = scopeKey(null, fieldFingerprint(stored));
    const learned: LearnedMap = {
      [key]: { key: null, value: '5', uses: 1, updatedAt: 0 },
    };

    applyLearned([asked], learned, profile);

    expect(asked.source).toBe('learned');
    expect(asked.learnedKey).toBe(key);
    expect(asked.learnedKey).not.toBe(scopeKey(null, fieldFingerprint(asked)));
  });

  it('fills an unmapped field from a learned profile-key entry (value re-resolved from profile)', () => {
    const f = fld('Mobile');
    const learned: LearnedMap = {
      [scopeKey(null, fieldFingerprint(f))]: {
        key: 'personal.phone',
        value: '',
        uses: 1,
        updatedAt: 0,
      },
    };
    applyLearned([f], learned, profile);
    expect(f.mappedKey).toBe('personal.phone');
    expect(f.source).toBe('learned');
    expect(f.value).toBe('5551234'); // from profile, not the stored blank
  });

  it('fills a custom field from a learned literal value', () => {
    const f = fld('How did you hear about us?', { kind: 'text' });
    const learned: LearnedMap = {
      [scopeKey(null, fieldFingerprint(f))]: {
        key: null,
        value: 'LinkedIn',
        uses: 2,
        updatedAt: 0,
      },
    };
    applyLearned([f], learned, profile);
    expect(f.value).toBe('LinkedIn');
    expect(f.source).toBe('learned');
  });

  // An adapter mapping is tuned for the site, so a learned *mapping* must not displace it —
  // but a learned *literal* exists only because the user overruled that adapter by hand.
  it('lets a user-corrected literal override an adapter fill', () => {
    const f = fld('Preferred name', { source: 'adapter', mappedKey: 'personal.firstName' });
    const learned: LearnedMap = {
      [scopeKey(null, fieldFingerprint(f))]: {
        key: null,
        value: 'Ada L.',
        uses: 1,
        updatedAt: 0,
      },
    };
    applyLearned([f], learned, profile, null);
    expect(f.value).toBe('Ada L.');
    expect(f.source).toBe('learned');
  });

  it('overrides a heuristic mapping but never an adapter or a current manual edit', () => {
    const heur = fld('Mobile', {
      source: 'heuristic',
      mappedKey: 'personal.email',
      confidence: 0.8,
    });
    const adapter = fld('Mobile', {
      source: 'adapter',
      mappedKey: 'personal.email',
      confidence: 0.99,
      value: 'x',
    });
    const manual = fld('Mobile', { source: 'manual', value: 'typed', confidence: 1 });
    const learned: LearnedMap = {
      [scopeKey(null, fieldFingerprint(heur))]: {
        key: 'personal.phone',
        value: '',
        uses: 1,
        updatedAt: 0,
      },
    };
    applyLearned([heur, adapter, manual], learned, profile);
    expect(heur.source).toBe('learned'); // heuristic overridden
    expect(adapter.source).toBe('adapter'); // adapter untouched
    expect(manual.value).toBe('typed'); // manual untouched
  });

  it('never auto-fills a protected/EEO field from the learned store (read-side guard)', () => {
    const f = fld('Gender', { kind: 'text' });
    const learned: LearnedMap = {
      [scopeKey(null, fieldFingerprint(f))]: { key: null, value: 'Male', uses: 5, updatedAt: 0 },
    };
    applyLearned([f], learned, profile);
    expect(f.value).toBeNull(); // protected → not filled even with a matching learned entry
    expect(f.source).toBe('none');
  });

  it('prefers an ATS-scoped answer over the global one, and falls back to global', () => {
    const f = () => fld('How did you hear about us?', { kind: 'text' });
    const fp = fieldFingerprint(f());
    const learned: LearnedMap = {
      [scopeKey('greenhouse', fp)]: {
        key: null,
        value: 'A Greenhouse recruiter',
        uses: 1,
        updatedAt: 0,
      },
      [scopeKey(null, fp)]: { key: null, value: 'LinkedIn', uses: 1, updatedAt: 0 },
    };
    const onGh = f();
    applyLearned([onGh], learned, profile, 'greenhouse');
    expect(onGh.value).toBe('A Greenhouse recruiter'); // scoped wins

    const onWd = f();
    applyLearned([onWd], learned, profile, 'workday');
    expect(onWd.value).toBe('LinkedIn'); // no workday entry → global fallback
  });
});

describe('learnableEntries', () => {
  it('captures manual / custom / AI fields, with the profile key when mapped', () => {
    const fields = [
      fld('Phone', { source: 'manual', mappedKey: 'personal.phone', value: '5551234' }),
      fld('How did you hear about us?', { source: 'manual', mappedKey: null, value: 'LinkedIn' }),
      fld('Why us?', { source: 'llm', mappedKey: 'freeText', value: 'Because…' }),
    ];
    const out = learnableEntries(fields);
    expect(out).toHaveLength(3);
    expect(out.find((e) => e.value === '5551234')?.key).toBe('personal.phone');
    expect(out.find((e) => e.value === 'LinkedIn')?.key).toBeNull();
    expect(out.find((e) => e.value === 'Because…')?.key).toBeNull(); // freeText → literal
  });

  it('skips valueless fields and unlabeled fields', () => {
    const fields = [
      fld('Notes', { source: 'manual', value: null }),
      fld('', { source: 'manual', value: 'x' }),
    ];
    expect(learnableEntries(fields)).toEqual([]);
  });

  // The correction bug: a user fixes a mis-mapped field, we stored the (wrong) profile key,
  // and the next fill re-resolved the same wrong value from the profile — discarding the fix.
  it('drops a mapping the committed value disproves and remembers the literal instead', () => {
    const wrong = fld('Mobile number', {
      source: 'manual',
      mappedKey: 'personal.phone', // heuristic guessed phone; profile says 5551234
      value: '+44 7700 900123', // ...the user typed something else
    });
    const out = learnableEntries([wrong], profile);
    expect(out[0].key).toBeNull();
    expect(out[0].value).toBe('+44 7700 900123');
  });

  it('keeps the mapping when the committed value confirms it', () => {
    const right = fld('Mobile number', {
      source: 'manual',
      mappedKey: 'personal.phone',
      value: '5551234',
    });
    expect(learnableEntries([right], profile)[0].key).toBe('personal.phone');
  });

  it('records adapter/heuristic hits so non-adapter sites benefit', () => {
    const fields = [
      fld('First name', { source: 'adapter', mappedKey: 'personal.firstName', value: 'Ada' }),
      fld('Phone', { source: 'heuristic', mappedKey: 'personal.phone', value: '5551234' }),
    ];
    const out = learnableEntries(fields);
    expect(out).toHaveLength(2);
    expect(out[0].key).toBe('personal.firstName');
    expect(out[1].key).toBe('personal.phone');
  });

  it('never persists protected / EEO fields (by label or mappedKey)', () => {
    const fields = [
      fld('Gender', { source: 'manual', value: 'Female' }),
      fld('Are you a protected veteran?', { source: 'manual', value: 'No' }),
      fld('Disability status', { source: 'manual', value: 'Yes' }),
      fld('Race / Ethnicity', { source: 'manual', value: 'Asian' }),
      fld('Voluntary self-ID', { source: 'manual', mappedKey: 'eeo.gender', value: 'Male' }),
      fld('Date of birth', { source: 'manual', value: '1990-01-01' }),
      fld('Social Security Number', { source: 'manual', value: '111-22-3333' }),
      fld('Bank account number', { source: 'manual', value: '12345678' }),
    ];
    expect(learnableEntries(fields)).toEqual([]);
  });

  it('skips search / filter boxes and blank/whitespace values', () => {
    const fields = [
      fld('Search jobs', { source: 'manual', value: 'engineer' }),
      fld('Filter by location', { source: 'manual', value: 'NYC' }),
      fld('Notes', { source: 'manual', value: '   ' }), // whitespace-only
    ];
    expect(learnableEntries(fields)).toEqual([]);
  });

  it('de-dupes identical fingerprints within one batch (no double uses)', () => {
    const fields = [
      fld('How did you hear about us?', { source: 'manual', value: 'LinkedIn' }),
      fld('How did you hear about us?', { source: 'manual', value: 'Referral' }),
    ];
    const out = learnableEntries(fields);
    // Same kind|label → one fingerprint; first value wins, no duplicate entry.
    expect(out).toHaveLength(1);
    expect(out[0].value).toBe('LinkedIn');
  });
});
