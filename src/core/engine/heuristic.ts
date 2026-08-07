import type { DetectedField } from '../types';
import type { ProfileKey } from '../profile.schema';
import { SYNONYMS, AUTOCOMPLETE_MAP } from './synonyms';
import { normLabel as norm, tokenizeAttr } from './util';

// IMPLEMENTATION.md §11.3 — score each field against the synonym dictionary.
// Signal sources are weighted (autocomplete + label strongest, nearby text weakest).

const WEIGHTS = {
  autocomplete: 1.0,
  // Vendor test hooks describe the form's semantics and stay stable across tenants and
  // redesigns, which makes them the best signal available after autocomplete.
  testId: 0.92,
  label: 0.9,
  ariaLabel: 0.88,
  name: 0.75,
  id: 0.75,
  placeholder: 0.65,
  legend: 0.6,
  tableHeader: 0.6,
  describedBy: 0.5,
  nearbyText: 0.4,
} as const;

// An opaque id tells us nothing and actively risks a false match (":r3a:", "mui-4821",
// long hex). Recognising them is cheaper than letting them score.
const OPAQUE_ID = /^(:r[0-9a-z]+:|mui-\d+|[0-9a-f]{8,}|[0-9]+)$/i;

// Input types specific enough that the wrong one contradicts a match.
const TYPED_INPUTS = new Set(['email', 'tel', 'url', 'number', 'date']);

type MatchResult = { key: ProfileKey | null; confidence: number; reason?: string };

// WeakMap cache keyed by the signals object reference — same signals ⇒ same result.
// Avoids re-running the O(synonyms × haystacks) loop on the same field within one
// detection pass. Entries are GC'd when the DetectedField is released.
const matchCache = new WeakMap<object, MatchResult>();

// WeakMap has no .clear(); entries are GC'd when the signals objects are released between detects.

export function matchField(field: DetectedField): MatchResult {
  const s = field.signals;

  const cached = matchCache.get(s);
  if (cached) return cached;

  const result = computeMatch(field);
  matchCache.set(s, result);
  return result;
}

function computeMatch(field: DetectedField): MatchResult {
  const s = field.signals;

  // 1) autocomplete is authoritative when present
  if (s.autocomplete && AUTOCOMPLETE_MAP[s.autocomplete]) {
    return {
      key: AUTOCOMPLETE_MAP[s.autocomplete],
      confidence: 0.98,
      reason: `autocomplete="${s.autocomplete}"`,
    };
  }

  const rawId = s.id ?? '';
  const haystacks: [keyof typeof WEIGHTS, string][] = [
    ['testId', tokenizeAttr(s.testId ?? '')],
    ['label', norm(s.label)],
    ['ariaLabel', norm(s.ariaLabel)],
    // Machine-readable attributes are split into words first — "candidateFirstName" only
    // contains "first name" once the case boundaries become spaces.
    ['name', tokenizeAttr(s.name)],
    ['id', OPAQUE_ID.test(rawId) ? '' : tokenizeAttr(rawId)],
    ['placeholder', norm(s.placeholder)],
    ['legend', norm(s.legend ?? '')],
    ['tableHeader', norm(s.tableHeader ?? '')],
    ['describedBy', norm(s.describedBy ?? '')],
    ['nearbyText', norm(s.nearbyText)],
  ];

  let best: { key: ProfileKey | null; confidence: number; reason?: string } = {
    key: null,
    confidence: 0,
  };

  for (const [key, syns] of Object.entries(SYNONYMS) as [ProfileKey, string[]][]) {
    let score = 0;
    let matchReason = '';
    for (const [src, text] of haystacks) {
      if (!text) continue;
      for (const syn of syns) {
        let thisScore = 0;
        if (text === syn) {
          thisScore = WEIGHTS[src]; // exact match: full weight
        } else if (text.includes(syn)) {
          const ratio = syn.length / text.length;
          if (ratio > 0.15 || syn.includes(' ')) {
            thisScore = WEIGHTS[src] * 0.9 * Math.min(ratio * 3, 1);
          }
        }
        if (thisScore > score) {
          score = thisScore;
          matchReason = `${src}="${text}" matched "${syn}"`;
        }
      }
    }
    if (score > best.confidence) best = { key, confidence: score, reason: matchReason };
  }

  return applyTypeConstraints(best, s);
}

// Type and length constraints never pick a key — they only sharpen or soften one the
// synonyms already chose, because a control's shape corroborates its meaning.
function applyTypeConstraints(m: MatchResult, s: DetectedField['signals']): MatchResult {
  if (!m.key) return m;

  const EXPECTED_TYPE: Partial<Record<string, string>> = {
    'personal.email': 'email',
    'personal.phone': 'tel',
    'links.linkedin': 'url',
    'links.github': 'url',
    'links.portfolio': 'url',
    'links.website': 'url',
  };

  const expected = EXPECTED_TYPE[m.key];
  const actual = s.inputType;
  let confidence = m.confidence;

  if (expected && actual === expected) confidence = Math.min(1, confidence * 1.1);
  // A dedicated input type contradicting the match is strong evidence we picked wrong;
  // "text" is the default and says nothing either way.
  else if (expected && actual && TYPED_INPUTS.has(actual) && actual !== expected) confidence *= 0.7;

  // A short cap suits a code, not prose: it corroborates zip/state over a longer key.
  if (s.maxLength !== undefined && s.maxLength <= 12) {
    if (m.key === 'personal.address.zip' || m.key === 'personal.address.state')
      confidence = Math.min(1, confidence * 1.1);
  }

  return confidence === m.confidence ? m : { ...m, confidence };
}
