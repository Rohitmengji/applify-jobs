import type { DetectedField, FillSource } from '@/core/types';
import { isSensitiveLabel } from '@/core/engine/learn';

// Source badge palette (IMPLEMENTATION.md §17).
export const SOURCE_BADGE: Record<FillSource, { label: string; cls: string }> = {
  adapter: { label: 'adapter', cls: 'bg-green-900/50 text-green-300' },
  heuristic: { label: 'heuristic', cls: 'bg-blue-900/50 text-blue-300' },
  answerBank: { label: 'saved', cls: 'bg-teal-900/50 text-teal-300' },
  llm: { label: 'AI', cls: 'bg-purple-900/50 text-purple-300' },
  learned: { label: 'learned', cls: 'bg-fuchsia-900/50 text-fuchsia-300' },
  manual: { label: 'you', cls: 'bg-amber-900/50 text-amber-300' },
  none: { label: '—', cls: 'bg-slate-700 text-slate-400' },
};

export function needsReview(f: DetectedField, threshold = 0.6): boolean {
  // User-derived values are trusted: their current edit (manual) or a remembered
  // correction/answer (learned).
  if (f.source === 'manual' || f.source === 'learned') return false;
  // A free-text field mapped but not yet drafted still needs the user's attention (#6).
  if (f.mappedKey === 'freeText' && !f.value) return true;
  return f.mappedKey === null || f.source === 'none' || f.confidence < threshold;
}

/**
 * What the user is told about a field. A raw "87%" invites false precision or needless
 * anxiety; a fixed set of plain statements tells them what to actually do.
 */
export type FillTier = 'sensitive' | 'input' | 'check' | 'ok';

/** Questions we deliberately never answer — see SENSITIVE_NOTICE for the reason shown. */
export function isSensitiveField(f: DetectedField): boolean {
  return f.mappedKey?.startsWith('eeo.') === true || isSensitiveLabel(questionText(f));
}

export function fillTier(f: DetectedField, threshold = 0.6): FillTier {
  if (isSensitiveField(f)) return 'sensitive';
  if (needsReview(f, threshold)) return 'input';
  if (f.source === 'manual' || f.source === 'learned' || f.confidence >= 0.9) return 'ok';
  return 'check';
}

// `label` stays short so it can't squeeze the question text in a narrow panel; `full` is the
// real sentence, surfaced via the accessible name and the "why" panel.
export const TIER_BADGE: Record<FillTier, { label: string; full: string; cls: string }> = {
  ok: {
    label: 'Ready',
    full: 'Filled from your profile.',
    cls: 'bg-green-900/50 text-green-300',
  },
  check: {
    label: 'Check',
    full: 'Filled, but worth a look before you submit.',
    cls: 'bg-amber-900/50 text-amber-300',
  },
  input: {
    label: 'Needs you',
    full: "Couldn't work this one out — please answer it.",
    cls: 'bg-red-900/50 text-red-300',
  },
  sensitive: {
    label: '🔒 Yours',
    full: 'Left blank on purpose — this one is yours to answer.',
    cls: 'bg-slate-700 text-slate-300',
  },
};

// One fixed statement, never generated per field, so it reads as policy rather than excuse.
export const SENSITIVE_NOTICE =
  "We don't answer this one for you — it's personal or affects your legal standing, so please fill it in yourself.";

export function fieldLabel(f: DetectedField): string {
  return questionText(f) || '(unlabeled field)';
}

/**
 * The field's question text for AI drafting, answer-bank lookup and learning.
 * Must stay in sync with `fieldLabel` — a field whose question the UI can render but this
 * cannot is the "Draft with AI does nothing" bug. Returns '' when there is genuinely no
 * text (never the '(unlabeled field)' placeholder, which must not reach the LLM).
 */
export function questionText(f: DetectedField): string {
  const s = f.signals;
  return (
    s.label || s.ariaLabel || s.placeholder || s.nearbyText || humanize(s.name) || humanize(s.id)
  );
}

// Turn a name/id token into readable words; returns '' for auto-generated ids (long hex
// runs, "--" separators, pure numbers) so we never show gibberish like "primaryQuestionnaire b493…".
function humanize(raw: string): string {
  if (!raw || /--|[0-9a-f]{8,}|^\d+$/i.test(raw)) return '';
  const words = raw
    .replace(/[_\-.]+/g, ' ')
    .replace(/([a-z])([A-Z])/g, '$1 $2')
    .replace(/\s+/g, ' ')
    .trim();
  if (words.length < 2) return '';
  return words.charAt(0).toUpperCase() + words.slice(1);
}
