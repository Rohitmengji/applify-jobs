import { describe, it, expect } from 'vitest';
import { fieldLabel, questionText, fillTier } from '@/entrypoints/sidepanel/lib/ui';
import type { DetectedField, FieldSignals } from '@/core/types';

function field(signals: Partial<FieldSignals>): DetectedField {
  return {
    uid: 'u1',
    kind: 'textarea',
    signals: {
      label: '',
      name: '',
      id: '',
      placeholder: '',
      ariaLabel: '',
      autocomplete: '',
      nearbyText: '',
      required: false,
      ...signals,
    },
    mappedKey: null,
    confidence: 0,
    value: null,
    source: 'none',
    filled: false,
  };
}

describe('questionText / fieldLabel', () => {
  // The regression: the review table rendered the question (via nearbyText) while the
  // drafting path only looked at label/ariaLabel/placeholder and reported "no label".
  it('agrees with fieldLabel for every fallback source', () => {
    const cases = [
      field({ label: 'Why this role?' }),
      field({ ariaLabel: 'Why this role?' }),
      field({ placeholder: 'Why this role?' }),
      field({ nearbyText: 'How did you arrive at this number?' }),
      field({ name: 'current_salary_reason' }),
      field({ id: 'why-leaving' }),
    ];
    for (const f of cases) {
      expect(questionText(f)).not.toBe('');
      expect(fieldLabel(f)).toBe(questionText(f));
    }
  });

  it('falls back to nearbyText when there is no label, aria-label or placeholder', () => {
    const f = field({ nearbyText: 'Why do you plan to leave your current job?' });
    expect(questionText(f)).toBe('Why do you plan to leave your current job?');
  });

  it('returns empty (never the display placeholder) when nothing identifies the field', () => {
    expect(questionText(field({ id: 'a1b2c3d4e5f6' }))).toBe('');
    expect(fieldLabel(field({ id: 'a1b2c3d4e5f6' }))).toBe('(unlabeled field)');
  });
});

describe('fillTier', () => {
  const withValue = (f: DetectedField, over: Partial<DetectedField>): DetectedField => ({
    ...f,
    value: 'x',
    mappedKey: 'personal.firstName',
    source: 'heuristic',
    ...over,
  });

  it('flags EEO questions as answer-it-yourself regardless of confidence', () => {
    const f = withValue(field({ label: 'Race / Ethnicity' }), {
      mappedKey: 'eeo.race',
      confidence: 1,
      source: 'adapter',
    });
    expect(fillTier(f)).toBe('sensitive');
  });

  it('flags unmapped sensitive questions even when the key is null', () => {
    const f = withValue(field({ label: 'Date of birth' }), {
      mappedKey: null,
      source: 'none',
      confidence: 0,
    });
    expect(fillTier(f)).toBe('sensitive');
  });

  it('leaves work authorization to the applicant even if a default profile value exists', () => {
    const f = withValue(field({ label: 'Are you authorized to work in the US?' }), {
      mappedKey: 'workAuth.authorizedToWork',
      confidence: 0.95,
    });
    expect(fillTier(f)).toBe('sensitive');
  });

  it('separates confident fills from ones worth a look', () => {
    const base = field({ label: 'First name' });
    expect(fillTier(withValue(base, { confidence: 0.95 }))).toBe('ok');
    expect(fillTier(withValue(base, { confidence: 0.75 }))).toBe('check');
    expect(fillTier(withValue(base, { confidence: 0.2 }))).toBe('input');
  });

  it('trusts what the user typed or previously corrected', () => {
    const base = field({ label: 'Notice period' });
    expect(fillTier(withValue(base, { source: 'manual', confidence: 0 }))).toBe('ok');
    expect(fillTier(withValue(base, { source: 'learned', confidence: 0 }))).toBe('ok');
  });
});
