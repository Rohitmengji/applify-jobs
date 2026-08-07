// Semantic option matching — the coercion layer between a resolved value and the literal
// option text a control offers. Mapping a field correctly is a different problem from
// getting the value into the shape that control accepts: a correct "5" still fails against
// ["0-2 years", "3-5 years", "6+ years"], and a correct "30 days" fails against
// ["Immediate", "2 weeks", "1 month"]. Purely deterministic and string-based — this runs
// only after exact/alias/substring matching in fill.ts has already missed.

const num = String.raw`\d+(?:\.\d+)?`;

interface Bucket {
  min: number;
  max: number;
  minExclusive?: boolean;
  maxExclusive?: boolean;
}

/** Parse an option label into the numeric interval it represents, or null if it isn't one. */
function parseBucket(text: string): Bucket | null {
  const t = text.toLowerCase().trim();
  if (!t) return null;
  if (/^(none|n\/a|no experience)$/.test(t)) return { min: 0, max: 0 };

  let m = t.match(new RegExp(String.raw`^(${num})\s*(?:\+|or more|and above|or above)`));
  if (m) return { min: Number(m[1]), max: Infinity };

  m = t.match(new RegExp(String.raw`(?:more than|greater than|over|above)\s*(${num})`));
  if (m) return { min: Number(m[1]), max: Infinity, minExclusive: true };

  m = t.match(new RegExp(String.raw`(?:less than|fewer than|under|below)\s*(${num})`));
  if (m) return { min: 0, max: Number(m[1]), maxExclusive: true };

  m = t.match(new RegExp(String.raw`^(${num})\s*(?:-|–|—|to)\s*(${num})`));
  if (m) return { min: Number(m[1]), max: Number(m[2]) };

  m = t.match(new RegExp(String.raw`^(${num})\b`));
  if (m) return { min: Number(m[1]), max: Number(m[1]) };

  return null;
}

function inBucket(n: number, b: Bucket): boolean {
  return (b.minExclusive ? n > b.min : n >= b.min) && (b.maxExclusive ? n < b.max : n <= b.max);
}

/**
 * Fit a bare number into a bucketed option list ("3-5 years", "10+", "Less than 1").
 * Requires most options to parse as buckets, so a numeric answer is never forced into an
 * unrelated list that merely happens to start with a digit.
 */
export function matchNumericBucket(optionTexts: string[], target: string): string | null {
  const t = target.toLowerCase().trim();
  const n = t.match(new RegExp(String.raw`^(${num})\b`));
  if (!n) return null;
  const value = Number(n[1]);

  const parsed = optionTexts.map((o) => ({ text: o, bucket: parseBucket(o) }));
  const buckets = parsed.filter((p) => p.bucket);
  if (buckets.length < 2 || buckets.length < optionTexts.length / 2) return null;

  // A value on a shared boundary (5 in both "3-5" and "5-7") belongs to the range that
  // actually contains it rather than the one that just touches it.
  const strict = buckets.find(
    (p) => p.bucket!.min < value && value < p.bucket!.max && inBucket(value, p.bucket!),
  );
  return (strict ?? buckets.find((p) => inBucket(value, p.bucket!)))?.text ?? null;
}

/** Duration label → days, or null if the label isn't a duration. */
function parseDurationDays(text: string): number | null {
  const t = text.toLowerCase().trim();
  if (!t) return null;
  if (/^(immediate|immediately|asap|right away|available now|none|no notice)\b/.test(t)) return 0;

  const m = t.match(new RegExp(String.raw`(${num})\s*(day|week|month|year)`));
  if (!m) return null;
  const n = Number(m[1]);
  const unit = m[2];
  return unit === 'day' ? n : unit === 'week' ? n * 7 : unit === 'month' ? n * 30 : n * 365;
}

// A month is 30 days here and 4 weeks is 28 — close enough to be the same answer. Anything
// beyond this is a genuinely different commitment (2 weeks is not 1 month) and must be left
// for the user rather than guessed at.
const DURATION_TOLERANCE_DAYS = 3;

/** Match "30 days" against ["Immediate", "2 weeks", "1 month"] via equivalent durations. */
export function matchDuration(optionTexts: string[], target: string): string | null {
  const days = parseDurationDays(target);
  if (days == null) return null;

  let best: { text: string; diff: number } | null = null;
  for (const text of optionTexts) {
    const d = parseDurationDays(text);
    if (d == null) continue;
    const diff = Math.abs(d - days);
    const tolerance = Math.max(DURATION_TOLERANCE_DAYS, days * 0.1);
    if (diff <= tolerance && (!best || diff < best.diff)) best = { text, diff };
  }
  return best?.text ?? null;
}

/**
 * Last-resort semantic match, tried after exact/alias/substring have all missed.
 * Returns the option's original text, or null to leave the field for the user.
 */
export function matchOptionSemantic(optionTexts: string[], target: string): string | null {
  if (!target.trim() || optionTexts.length === 0) return null;
  return matchNumericBucket(optionTexts, target) ?? matchDuration(optionTexts, target);
}
