import type { DetectedField } from '../types';
import type { LearnedMap } from './learn';
import { excluded, isSensitiveLabel } from './policy';

// Only the primary question participates. Never share "Select one" or a neighbouring
// label as a second alias. Preserve numbers, Unicode, punctuation in C++ and C#.
export function answerKey(f: DetectedField, profile: string, url: URL): string | null {
  if (excluded(f) || f.kind === 'file' || f.kind === 'unknown' || f.kind === 'checkbox')
    return null;
  const s = f.signals;
  const text =
    (f.kind === 'radio-group' ? s.legend : '') ||
    s.label ||
    s.ariaLabel ||
    s.placeholder ||
    s.nearbyText;
  const label = (text || '')
    .normalize('NFKC')
    .toLowerCase()
    .replace(/[^\p{L}\p{N}+#]+/gu, ' ')
    .trim();
  if (
    label.length < 3 ||
    label.length > 240 ||
    /^(select( one| an option)?|please select|yes|no|other|answer|your answer|enter text|description|details|from|to|start date|end date)$/.test(
      label,
    )
  )
    return null;
  if (
    /^(first name|last name|full name|email|phone|address|city|country|zip|state)$/.test(label) &&
    /reference|referee|emergency contact|manager|supervisor/i.test(s.legend + ' ' + s.nearbyText)
  )
    return null;
  const specific =
    /\b(company|employer|role|position|this job|joining|join|referral|referred|hear about|why|cover letter|reference|recruiter|motivation|previously applied|here)\b/i.test(
      label,
    );
  // Employer-dependent replies stay on this posting. Never keep raw query strings.
  if (specific && (url.search || url.hash || url.pathname === '/')) return null;
  const scope = specific ? '@' + encodeURIComponent(url.origin + url.pathname) : '';
  return 'manual/' + profile + scope + '::' + f.kind + '|' + label;
}

export function safeAnswer(value: string): boolean {
  return (
    !!value.trim() &&
    value.length <= 3000 &&
    !/\b(?:sk-[a-zA-Z0-9_-]{12,}|(?:\d[ -]?){13,19})\b/.test(value)
  );
}

export function applyRemembered(
  fields: DetectedField[],
  map: LearnedMap,
  profile: string,
  url: URL,
) {
  for (const f of fields) {
    const id = answerKey(f, profile, url);
    if (!id || !map[id] || f.source === 'manual') continue;
    const value = map[id].value;
    if (!safeAnswer(value) || isSensitiveLabel(id.split('|')[1] ?? '')) continue;
    if (f.signals.options?.length && !f.signals.options.includes(value)) continue;
    f.value = value;
    f.source = 'learned';
    f.confidence = 1;
    f.learnedKey = id;
    f.reason = id.includes('@')
      ? 'Your answer for this posting'
      : 'Your last answer to this exact question in this profile';
  }
}
