import type { ProfileKey } from './profile.schema';

// IMPLEMENTATION.md §8 — shared engine + message types.

export type FieldKind =
  | 'text'
  | 'email'
  | 'tel'
  | 'url'
  | 'number'
  | 'textarea'
  | 'select-native'
  | 'select-custom'
  | 'checkbox'
  | 'radio-group'
  | 'file'
  | 'date'
  | 'unknown';

export interface FieldSignals {
  label: string; // best human-readable label text
  name: string;
  id: string;
  placeholder: string;
  ariaLabel: string;
  autocomplete: string; // the HTML autocomplete attribute, if any
  nearbyText: string; // visible text immediately preceding the control
  required: boolean;
  testId?: string; // data-automation-id / data-qa / data-testid — stable across tenants
  legend?: string; // enclosing <fieldset><legend> — often the only label on a radio group
  tableHeader?: string; // associated <th> text for grid-shaped forms
  describedBy?: string; // resolved aria-describedby help text
  options?: string[]; // for selects / radio groups / custom dropdowns
  minLength?: number; // HTML minlength attribute
  maxLength?: number; // HTML maxlength attribute
  inputType?: string; // HTML input type (number, email, tel, etc.)
}

export type FillSource =
  'adapter' | 'heuristic' | 'answerBank' | 'llm' | 'manual' | 'learned' | 'none';

export interface DetectedField {
  uid: string; // stable id assigned at detection (data-oca-uid on the el)
  kind: FieldKind;
  signals: FieldSignals;
  mappedKey: ProfileKey | null;
  confidence: number; // 0..1
  value: string | null; // resolved string value to fill (files handled separately)
  source: FillSource;
  filled: boolean;
  existing?: boolean;
  memoryKey?: string;
  error?: string;
  /** Why this mapping was chosen — shown on hover/click for transparency. */
  reason?: string;
  /** Index of the frame this field was detected in (0 = top frame). */
  frameId?: number;
  /**
   * Scope key of the learned entry that produced this value, when `source === 'learned'`.
   *
   * Needed because the match may have been fuzzy: without it, correcting the answer writes a
   * new entry under the *edited* field's fingerprint and leaves the wrong one in place, still
   * able to fuzzy-match the next form. See learnStore.recordLearned(replaceKey).
   */
  learnedKey?: string;
}

export type WizardStatus =
  | { phase: 'idle' }
  | { phase: 'detecting' }
  | { phase: 'ready'; step: number; totalSteps?: number }
  | { phase: 'filling'; step: number }
  | { phase: 'review'; step: number }
  | { phase: 'stopped'; step: number }
  | { phase: 'error'; message: string };
