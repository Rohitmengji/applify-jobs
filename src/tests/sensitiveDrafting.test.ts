import { describe, it, expect } from 'vitest';
import type { DetectedField } from '@/core/types';
import { isSensitiveField, questionText } from '@/entrypoints/sidepanel/lib/ui';

function field(partial: Partial<DetectedField> & { label: string }): DetectedField {
  const { label, ...rest } = partial;
  return {
    uid: 'u1',
    kind: 'textarea',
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
    mappedKey: null,
    confidence: 0,
    value: null,
    source: 'none',
    filled: false,
    ...rest,
  } as DetectedField;
}

/**
 * F-16 rule 1, and the EEO invariant it sits next to: a protected question is never
 * drafted, never batched, and never banked.
 *
 * These mirror the three call sites in the side panel. They are asserted against the same
 * predicate the UI uses, so a field that reaches any of those paths has already been
 * judged non-sensitive by exactly this function.
 */
describe('protected questions never reach the LLM or the answer bank', () => {
  const PROTECTED = [
    'Do you identify as a person with a disability?',
    'Are you a protected veteran?',
    'What is your gender identity?',
    'Please describe your race or ethnicity',
  ];

  for (const label of PROTECTED) {
    it(`treats "${label}" as sensitive`, () => {
      expect(isSensitiveField(field({ label }))).toBe(true);
    });
  }

  it('treats an EEO-mapped field as sensitive regardless of wording', () => {
    expect(isSensitiveField(field({ label: 'Optional question', mappedKey: 'eeo.race' }))).toBe(
      true,
    );
  });

  // The guard must not swallow the open questions the feature exists for.
  const ORDINARY = [
    'Why do you want to work here?',
    'Describe a challenging project you led',
    'What is your notice period?',
  ];

  for (const label of ORDINARY) {
    it(`leaves "${label}" draftable`, () => {
      const f = field({ label });
      expect(isSensitiveField(f)).toBe(false);
      expect(questionText(f).length).toBeGreaterThanOrEqual(10);
    });
  }
});
