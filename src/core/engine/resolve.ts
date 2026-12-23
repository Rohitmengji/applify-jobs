import { requestFillContext } from '@/core/messages';
import { detectFields } from './detect';
import { matchField } from './heuristic';
import { matchAdapter } from './adapters';
import type { fillContext } from '../storage/answerMemory';
import { answerKey, applyRemembered } from './memory';
import { excluded } from './policy';
import { fieldElement, hasExistingValue } from './target';

import { valueForKey, totalExperienceYears } from './values';
import { normLabel as norm } from './util';
import type { DetectedField } from '../types';
import type { Profile } from '../profile.schema';

// IMPLEMENTATION.md §11.5 — the orchestrator (runs in the content script).
// Deterministic-first: adapter detection → heuristic mapping → value resolution.
// Low-confidence + free-text fields are returned unresolved; the side panel asks
// the background for LLM mapping/drafting, then sends ResolvedFill[] via FILL.
export async function resolveAll(): Promise<{
  fields: DetectedField[];
  adapterId: string | null;
  multiStep: boolean;
}> {
  const { profile, learned, remember, id, training }: Awaited<ReturnType<typeof fillContext>> =
    await requestFillContext();
  const adapter = matchAdapter(new URL(location.href), document);
  const threshold = profile.settings.confidenceThreshold ?? 0.6;

  // 1) detection: adapter-specific if available, else generic
  const fields = adapter?.detectFields ? adapter.detectFields(document) : detectFields();

  // 2) mapping + value resolution
  for (const f of fields) {
    // adapter may have pre-mapped during detection; respect a confident mapping
    if (!f.mappedKey || f.confidence < threshold) {
      const m = matchField(f);
      // Only adopt a heuristic result when it actually mapped to a key — a null match
      // must leave the field as source:'none' so it's flagged "needs review", not
      // mislabeled as a (failed) heuristic mapping.
      if (m.key && m.confidence >= (f.confidence ?? 0)) {
        f.mappedKey = m.key;
        f.confidence = m.confidence;
        f.source = 'heuristic';
        f.reason = m.reason;
      }
    } else {
      f.source = 'adapter';
      f.reason = 'Matched by site-specific adapter';
    }
    if (excluded(f)) continue;
    if (f.mappedKey) {
      const v = valueForKey(profile, f.mappedKey, f);
      if (v != null) f.value = v;
    }

    // Auto-compute special fields that don't map to a profile key but have deterministic values
    if (!f.value && !f.mappedKey) {
      const auto = autoComputeValue(f, profile);
      if (auto) {
        f.value = auto.value;
        f.confidence = auto.confidence;
        f.source = 'heuristic';
        f.reason = auto.reason;
      }
    }
  }

  const url = new URL(location.href);
  const normalize = (s: string) =>
    s
      .normalize('NFKC')
      .toLowerCase()
      .replace(/[^\p{L}\p{N}+#]+/gu, ' ')
      .trim();
  const bank = new Map(training.map(([label, value]) => [normalize(label), value]));
  const applicationHint =
    /apply|applicant|application|resume|résumé|job[s]?\b|career|candidate|recruit/i;
  const jobPage =
    !!adapter ||
    applicationHint.test(url.pathname + ' ' + document.title) ||
    fields.some((f) => /resume|résumé|curriculum vitae|cover letter/i.test(f.signals.label));
  const eligible: DetectedField[] = [];
  const counts = new Map<string, number>();
  for (const f of fields) {
    const el = fieldElement(f.uid);
    if (el && hasExistingValue(el)) {
      f.existing = true;
      f.value = null;
    }
    const form = el?.closest('form');
    const unrelated =
      el?.closest('header,nav,[role=search],[role=navigation]') ||
      form?.querySelector('input[type=password]') ||
      /login|newsletter|subscribe|sign.in|search|contact.us|feedback|payment|checkout/i.test(
        (form?.id ?? '') + ' ' + (form?.getAttribute('action') ?? ''),
      );
    if (excluded(f) || unrelated) {
      f.value = null;
      f.source = 'none';
      f.confidence = 0;
      if (unrelated) f.existing = true;
      continue;
    }
    if (!jobPage && !applicationHint.test(form?.id ?? '')) continue;
    const key = answerKey(f, id, url);
    if (key) {
      if (remember) f.memoryKey = key;
      counts.set(key, (counts.get(key) ?? 0) + 1);
      eligible.push(f);
    }
  }
  for (const f of eligible) {
    const key = answerKey(f, id, url)!;
    if (counts.get(key)! > 1) {
      delete f.memoryKey;
      continue;
    }
    if (f.existing) continue;
    const value = bank.get(key.split('|')[1]);
    if (value && (!f.signals.options?.length || f.signals.options.includes(value))) {
      f.value = value;
      f.source = 'answerBank';
      f.confidence = 1;
      f.reason = 'Saved in your profile';
    }
    if (remember) applyRemembered([f], learned, id, url);
  }

  return {
    fields,
    adapterId: adapter?.id ?? null,
    multiStep: adapter?.isMultiStep?.(document) ?? false,
  };
}

// Auto-compute values for fields that have deterministic answers based on context,
// even without a profile key mapping. These are common questions with obvious answers.

function autoComputeValue(
  field: DetectedField,
  profile: Profile,
): { value: string; confidence: number; reason: string } | null {
  const label = norm(
    field.signals.label ||
      field.signals.ariaLabel ||
      field.signals.placeholder ||
      field.signals.nearbyText,
  );
  if (!label) return null;

  // "Today's date" / "Date" / "Current date"
  if (/today.s date|current date|date of application/.test(label)) {
    const today = new Date().toISOString().split('T')[0]; // YYYY-MM-DD
    return { value: today, confidence: 0.95, reason: "Auto-computed: today's date" };
  }

  // "Full name" / "Your name" (compose from first + last)
  if (/^(full name|your name|candidate name|applicant name|name)$/.test(label)) {
    const name = [profile.personal.firstName, profile.personal.lastName].filter(Boolean).join(' ');
    if (name) return { value: name, confidence: 0.93, reason: 'Composed: firstName + lastName' };
  }

  // "Years of experience" / "Total experience" — summed from the actual employment spans
  if (
    /^(total )?(years? of (professional |work )?experience|experience in years)$/.test(label) &&
    field.kind === 'text'
  ) {
    const years = totalExperienceYears(profile);
    if (years != null) {
      // ATS "years" inputs are almost always whole numbers; show the precise figure in the
      // reason so the user can audit what was summed.
      const rounded = Math.round(years);
      return {
        value: String(rounded),
        confidence: 0.88,
        reason: `Auto-computed: ${years} years across your employment history (gaps excluded)`,
      };
    }
  }

  // "Notice period" — DO NOT auto-fill (sensitive, affects negotiation). Let learning handle it.

  // "Current location" / "Location"
  if (/^(current location|your location|location|city)$/.test(label) && field.kind === 'text') {
    const city = profile.personal.address.city;
    if (city) return { value: city, confidence: 0.9, reason: 'Profile city' };
  }

  // "Current company" / "Current employer"
  if (/current company|current employer|present company|present employer/.test(label)) {
    const current = profile.experience.find((e) => e.current);
    if (current)
      return { value: current.company, confidence: 0.92, reason: 'Current experience company' };
  }

  // "Current designation" / "Current role" / "Job title"
  if (/current designation|current role|current title|job title|current position/.test(label)) {
    const current = profile.experience.find((e) => e.current);
    if (current)
      return { value: current.title, confidence: 0.92, reason: 'Current experience title' };
  }

  return null;
}

/**
 * Smart date formatting: detects whether the field expects DD/MM/YYYY, MM/DD/YYYY, or YYYY-MM-DD
 * based on the placeholder, nearby text, or input pattern.
 */
export function formatDateForField(isoDate: string, field: DetectedField): string {
  const placeholder = (field.signals.placeholder || '').toLowerCase();
  const label = (field.signals.label || '').toLowerCase();

  // Check placeholder patterns
  if (/dd.mm.yyyy|dd\/mm\/yyyy/.test(placeholder)) {
    const [y, m, d] = isoDate.split('-');
    return `${d}/${m}/${y}`;
  }
  if (/mm.dd.yyyy|mm\/dd\/yyyy/.test(placeholder)) {
    const [y, m, d] = isoDate.split('-');
    return `${m}/${d}/${y}`;
  }
  if (/yyyy.mm.dd/.test(placeholder)) {
    return isoDate; // already ISO
  }

  // Indian date format (common on Naukri, Indian career sites)
  if (/date of birth|dob/i.test(label) && /india|naukri/i.test(document.location.hostname)) {
    const [y, m, d] = isoDate.split('-');
    return `${d}/${m}/${y}`;
  }

  // Default: ISO format (works with native date inputs)
  return isoDate;
}
