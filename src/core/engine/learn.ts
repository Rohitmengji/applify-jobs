import type { DetectedField, FieldSignals } from '../types';
import type { Profile, ProfileKey } from '../profile.schema';
import { valueForKey } from './values';
import { normLabel as norm } from './util';

// IMPLEMENTATION.md "Learning Engine" / "Knowledge Graph" — remember how the user
// resolved a field (by a stable, site-independent fingerprint) so the next form with
// that field auto-fills without re-asking. This module is PURE (no storage/DOM) so it's
// fully unit-tested; persistence lives in storage/learnStore.ts.

export interface LearnedEntry {
  /** Profile key, when the field maps to a structured profile value (re-resolved each fill). */
  key: ProfileKey | null;
  /** Literal answer, for custom/free-text fields with no profile key. */
  value: string;
  uses: number;
  updatedAt: number;
  /**
   * When this answer last actually filled a field. Eviction goes by this rather than
   * `updatedAt`, so an answer written once years ago but used on every application is not
   * discarded ahead of one typed last week and never needed since. Absent on entries
   * predating the field — `updatedAt` stands in.
   */
  lastUsedAt?: number;
  /**
   * Who produced this answer. 'user' is a value the applicant typed or picked; 'engine' is
   * one the extension filled and the applicant merely didn't override. Absent on entries
   * written before provenance was tracked — treat those as unknown, not as 'user'.
   */
  origin?: 'user' | 'engine';
}
export type LearnedMap = Record<string, LearnedEntry>;

/**
 * The field's question text, in the same order the side panel displays it. `nearbyText`
 * MUST come before name/id: on forms that render questions as plain text next to a bare
 * textarea (Rippling, custom Greenhouse boards) name/id is a per-posting UUID, and
 * fingerprinting on it means the answer is never recalled again.
 */
function questionOf(s: FieldSignals): string {
  return s.label || s.ariaLabel || s.placeholder || s.nearbyText || s.name || s.id;
}

// Auto-generated identifiers (uuids, long hex runs, digit soup) carry no meaning, so they
// must never be fuzzy-matched against — every uuid looks alike under tokenization.
function isOpaqueId(label: string): boolean {
  return /[0-9a-f]{8,}|^[\d ]+$/i.test(label);
}

// A field's identity, independent of volatile ids — `kind | best-label`. Site-independent
// on purpose: a "Visa status" question learned on one ATS fills on the next.
export function fieldFingerprint(field: DetectedField): string {
  return `${field.kind}|${norm(questionOf(field.signals)).slice(0, 60)}`;
}

/**
 * Generate multiple fingerprints for a field — increases match probability.
 * The primary fingerprint uses the best label; secondary uses alternative signals.
 */
export function fieldFingerprints(field: DetectedField): string[] {
  const s = field.signals;
  const fps: string[] = [];
  const kind = field.kind;

  // Primary: best label
  const primary = norm(questionOf(s)).slice(0, 60);
  if (primary.length > 1) fps.push(`${kind}|${primary}`);

  // Secondary: other signals that might differ across sites
  if (s.label && s.ariaLabel && norm(s.ariaLabel) !== primary) {
    fps.push(`${kind}|${norm(s.ariaLabel)}`);
  }
  if (s.placeholder && norm(s.placeholder) !== primary && norm(s.placeholder).length > 3) {
    fps.push(`${kind}|${norm(s.placeholder)}`);
  }
  // Nearby text as a last resort (often contains the question on custom forms)
  if (s.nearbyText && norm(s.nearbyText) !== primary && norm(s.nearbyText).length > 5) {
    fps.push(`${kind}|${norm(s.nearbyText).slice(0, 60)}`);
  }

  return fps;
}

function hasLabel(fingerprint: string): boolean {
  return (fingerprint.split('|')[1] ?? '').length > 1;
}

export const GLOBAL_SCOPE = 'global';

// Learned entries are stored under a scope key so the same question can have a
// per-ATS answer (e.g. Greenhouse vs Workday) plus a cross-ATS global fallback.
export function scopeKey(adapterId: string | null | undefined, fingerprint: string): string {
  return `${adapterId || GLOBAL_SCOPE}::${fingerprint}`;
}

/**
 * Rebuild the minimum field a stored entry was learned from, out of its own scope key
 * (`scope::kind|label`). `valueForKey` reads only `kind` and the label signals, so this
 * resolves a profile key the same way the original fill did.
 */
export function fieldFromScopeKey(key: string): DetectedField | null {
  const fingerprint = key.slice(key.indexOf('::') + 2);
  const sep = fingerprint.indexOf('|');
  if (sep < 0) return null;
  const kind = fingerprint.slice(0, sep) as DetectedField['kind'];
  const label = fingerprint.slice(sep + 1);
  if (!label) return null;
  return {
    uid: '',
    kind,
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
  };
}

// Tokenize for fuzzy matching — extract meaningful words (3+ chars)
function tokenize(s: string): Set<string> {
  return new Set(
    s
      .toLowerCase()
      .replace(/[^a-z0-9 ]+/g, ' ')
      .split(/\s+/)
      .filter((w) => w.length >= 3),
  );
}

function jaccardSimilarity(a: Set<string>, b: Set<string>): number {
  const inter = [...a].filter((x) => b.has(x)).length;
  const union = new Set([...a, ...b]).size;
  return union === 0 ? 0 : inter / union;
}

// Apply learned entries to fields. Prefer an answer learned on THIS ATS, then the
// global one. Learned reflects explicit user feedback, so it overrides heuristic/llm/
// none — but NOT a tuned adapter mapping, nor the user's current-session manual edit.
//
// FUZZY MATCHING: if the exact fingerprint isn't found, search all stored fingerprints
// for a similar one (Jaccard similarity > 0.5 on the label tokens). This handles
// "Are you authorized to work?" matching "Are you legally authorized to work in the US?"
export function applyLearned(
  fields: DetectedField[],
  learned: LearnedMap,
  profile: Profile,
  adapterId: string | null = null,
): DetectedField[] {
  // Build an index of all fingerprint labels for fuzzy matching
  const allKeys = Object.keys(learned);

  for (const f of fields) {
    if (f.source === 'manual') continue; // this session's edit always wins
    // Never auto-fill a protected/EEO field from the learned store (and never let a fuzzy
    // match bleed a stored answer into a protected question). Mirrors the write-side guard.
    if (isProtectedOrSearch(f)) continue;

    // Try all fingerprints (primary + secondary) for exact match
    const fps = fieldFingerprints(f);
    let entry: LearnedEntry | undefined;
    let matchedKey: string | undefined;

    for (const fp of fps) {
      const scoped = adapterId ? scopeKey(adapterId, fp) : null;
      if (scoped && learned[scoped]) {
        entry = learned[scoped];
        matchedKey = scoped;
        break;
      }
      const global = scopeKey(null, fp);
      if (learned[global]) {
        entry = learned[global];
        matchedKey = global;
        break;
      }
    }

    // 2) Fuzzy match — search all stored fingerprints for a similar label
    if (!entry) {
      const fpLabel = fps[0]?.split('|')[1] ?? '';
      const fpKind = fps[0]?.split('|')[0] ?? '';
      if (fpLabel.length > 3 && !isOpaqueId(fpLabel)) {
        const fpTokens = tokenize(fpLabel);
        let bestScore = 0;
        let bestEntry: LearnedEntry | undefined;
        let bestKey: string | undefined;

        for (const key of allKeys) {
          const storedFp = key.split('::')[1] ?? '';
          const storedKind = storedFp.split('|')[0] ?? '';
          const storedLabel = storedFp.split('|')[1] ?? '';
          if (storedKind !== fpKind || storedLabel.length <= 3) continue;
          if (isOpaqueId(storedLabel)) continue;

          const score = jaccardSimilarity(fpTokens, tokenize(storedLabel));
          // Boost score for entries with more uses (battle-tested answers)
          const usageBoost = Math.min((learned[key]?.uses ?? 1) * 0.02, 0.1);
          if (score + usageBoost > bestScore && score >= 0.5) {
            bestScore = score + usageBoost;
            bestEntry = learned[key];
            bestKey = key;
          }
        }
        if (bestEntry) {
          entry = bestEntry;
          matchedKey = bestKey;
        }
      }
    }

    if (!entry) continue;

    // A tuned adapter mapping is trusted over a learned *mapping* (both just resolve profile
    // keys, and the adapter knows the site). It is NOT trusted over a learned *literal*:
    // that literal only exists because the user overruled the profile-derived answer here,
    // and ignoring it means the same correction has to be made on every application.
    if (f.source === 'adapter' && entry.key) continue;

    const mapped = entry.key ? valueForKey(profile, entry.key, f) : null;
    const confidence = Math.min(0.97, 0.85 + entry.uses * 0.02); // grows with uses
    if (entry.key && mapped != null) {
      f.mappedKey = entry.key;
      f.confidence = confidence;
      f.source = 'learned';
      f.reason = `Learned (used ${entry.uses}x)`;
      f.value = mapped;
      f.learnedKey = matchedKey;
    } else if (entry.value) {
      // No key, or the key resolves to nothing in the current profile — the remembered
      // literal is the only real answer we have, so never leave the field blank.
      f.value = entry.value;
      f.confidence = confidence;
      f.source = 'learned';
      f.reason = `Learned answer (used ${entry.uses}x)`;
      f.learnedKey = matchedKey;
    }
  }
  return fields;
}

// Answers we must NEVER persist to the learned store, by label. Protected/voluntary
// disclosures (we never guess these — see §EEO) and secrets. Also search/filter boxes,
// which aren't application answers at all.
const PROTECTED_LABEL =
  /gender|\bsex\b|sexual orientation|\brace\b|ethnicity|hispanic|latino|veteran|military|disabilit|criminal|felony|conviction|background check|drug test|password|date of birth|\bdob\b|birth ?date|\bssn\b|social security|social insurance|\bsin\b|national insurance|national id|tax id|\bein\b|passport|driver'?s? licen[cs]e|bank account|routing number|sort code|\biban\b/i;
const SEARCH_LABEL = /search|filter|keyword|\bquery\b|find jobs?/i;

// A protected/sensitive or non-answer (search) field — must never be persisted to the
// learned store NOR auto-filled FROM it. Independent of the field's current value so it can
// gate both the write side (shouldLearn) and the read side (applyLearned).
export function isProtectedOrSearch(field: DetectedField): boolean {
  if (field.mappedKey && field.mappedKey.startsWith('eeo.')) return true; // protected class
  const s = field.signals;
  const label = (s.label || s.ariaLabel || s.placeholder || s.name || '').toLowerCase();
  // Protected matching also considers nearbyText: on label-less forms that is the only place
  // the question ("Race/Ethnicity", "Date of birth") appears, and missing it would persist a
  // protected answer. The search heuristic stays on explicit signals to avoid false positives
  // from unrelated page copy.
  if (PROTECTED_LABEL.test(label) || PROTECTED_LABEL.test(s.nearbyText.toLowerCase())) return true;
  return SEARCH_LABEL.test(label);
}

// Protected/sensitive ONLY (EEO / DOB / gov-id / financial) — NOT the search-box heuristic.
// Used where a labeled sub-field legitimately contains "search" (e.g. a "Search company"
// typeahead that IS the company field): we still block truly sensitive labels but don't drop
// a real answer field just because its placeholder says "Search…".
export function isSensitiveLabel(label: string): boolean {
  return PROTECTED_LABEL.test(label.toLowerCase());
}

// Whether a field's answer is safe + meaningful to remember for future fills.
export function shouldLearn(field: DetectedField): boolean {
  if (field.value == null || field.value.trim() === '') return false; // blank/whitespace
  if (field.kind === 'file') return false; // files aren't learned
  return !isProtectedOrSearch(field);
}

// Which of the just-filled fields are worth remembering: the user's own edits, accepted
// AI/answer-bank drafts, and custom/unmapped fields — i.e. the ones the deterministic
// layers couldn't resolve on their own. Also learn adapter/heuristic fills so non-adapter
// sites with similar questions benefit from confirmed answers. Protected/blank/search
// fields are dropped (shouldLearn); duplicate fingerprints within one batch are collapsed
// so a single recordLearned call can't double-count `uses`.
export function learnableEntries(
  fields: DetectedField[],
  profile?: Profile,
): { fingerprint: string; key: ProfileKey | null; value: string }[] {
  const out: { fingerprint: string; key: ProfileKey | null; value: string }[] = [];
  const seen = new Set<string>();
  for (const f of fields) {
    if (!shouldLearn(f)) continue;
    const value = f.value; // shouldLearn guarantees non-null/non-blank
    if (value == null) continue; // (narrows the type for TS)
    let key = f.mappedKey && f.mappedKey !== 'freeText' ? f.mappedKey : null;

    // The whole point of a manual correction is that the automatic answer was wrong. If the
    // value the user committed disagrees with what this mapping resolves to, the mapping is
    // disproven — remember the literal answer instead, or the next fill re-resolves the same
    // wrong value from the profile and the correction is silently thrown away.
    if (key && profile) {
      const mapped = valueForKey(profile, key, f);
      if (mapped == null || norm(mapped) !== norm(value)) key = null;
    }

    // Record ALL fingerprints for this field (primary + secondary) so future matching
    // can find it via any signal — label, ariaLabel, placeholder, or nearbyText.
    const fps = fieldFingerprints(f);
    for (const fingerprint of fps) {
      if (!hasLabel(fingerprint)) continue;
      if (seen.has(fingerprint)) continue; // de-dup within this batch
      seen.add(fingerprint);
      out.push({ fingerprint, key, value });
    }
  }
  return out;
}
