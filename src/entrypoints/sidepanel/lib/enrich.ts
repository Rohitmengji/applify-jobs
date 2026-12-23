import type { DetectedField } from '@/core/types';
import { sendTypedToBackground } from '@/core/messages';
import type { ProfileKey } from '@/core/profile.schema';
import { excluded } from '@/core/engine/policy';
import { getProfile } from '@/core/storage/profileStore';
import { valueForKey } from '@/core/engine/values';

export type LlmPatch = { key: ProfileKey; confidence: number; value: string | null };

/**
 * Ask the LLM to map fields the deterministic layers left unmapped, then resolve their
 * values from the profile (§11.4/§11.5). Returns a per-uid patch map so the caller can
 * merge functionally and never clobber a manual edit made during the round-trip.
 */
export async function enrichWithLLM(current: DetectedField[]): Promise<Map<string, LlmPatch>> {
  const out = new Map<string, LlmPatch>();
  const profile = await getProfile();
  if (!profile.settings.llmEnabled) return out;
  const threshold = profile.settings.confidenceThreshold ?? 0.6;

  // Send to LLM: unmapped fields AND low-confidence fields (between 0.3 and threshold).
  // High-confidence fields stay deterministic. Capped at 10 per batch to control cost.
  const candidates = current.filter(
    (f) =>
      !excluded(f) &&
      !f.existing &&
      !f.value &&
      f.source !== 'manual' &&
      f.kind !== 'file' &&
      (f.mappedKey === null || (f.confidence >= 0.3 && f.confidence < threshold)),
  );
  if (candidates.length === 0) return out;
  const batch = candidates.slice(0, 10); // cap per-detection LLM batch

  const res = await sendTypedToBackground({
    type: 'LLM_MAP_FIELDS',
    unresolved: batch.map(({ uid, signals: s }) => ({
      uid,
      signals: {
        label: s.label || s.ariaLabel || s.placeholder,
        inputType: s.inputType,
        required: s.required,
      },
    })),
  });
  if (res.type !== 'LLM_MAP_RESULT') return out;

  const byUid = new Map(res.mappings.map((m) => [m.uid, m]));
  for (const f of batch) {
    const m = byUid.get(f.uid);
    if (
      !m?.key ||
      /^(eeo|workAuth|salary|documents)\./.test(m.key) ||
      !(m.confidence >= 0 && m.confidence <= 1)
    )
      continue;
    // Only adopt LLM result if it improves confidence over the current heuristic
    if (f.mappedKey && m.confidence <= f.confidence) continue;
    const key = m.key as ProfileKey;
    const value = key === 'freeText' ? f.value : (valueForKey(profile, key, f) ?? f.value);
    out.set(f.uid, { key, confidence: m.confidence, value });
  }
  return out;
}
