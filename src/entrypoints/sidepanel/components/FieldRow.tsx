import { useEffect, useRef, useState } from 'react';
import type { DetectedField, FillSource } from '@/core/types';
import type { SavedAnswer } from '@/core/profile.schema';
import {
  SOURCE_BADGE,
  TIER_BADGE,
  SENSITIVE_NOTICE,
  fillTier,
  needsReview,
  fieldLabel,
  questionText,
} from '../lib/ui';

// Shown when the engine recorded no specific reason — honest about the layer that decided,
// rather than inventing provenance the system doesn't actually have.
const PROVENANCE_FALLBACK: Record<FillSource, string> = {
  adapter: 'Matched by this site’s built-in adapter.',
  heuristic: 'Matched by label to a field in your profile.',
  answerBank: 'A saved answer of yours matched this question.',
  llm: 'Drafted by AI from your profile — not previously confirmed by you.',
  learned: 'You answered this on an earlier application.',
  manual: 'You typed this.',
  none: 'Nothing matched this field — it’s yours to answer.',
};

export interface ResumePicker {
  field: DetectedField;
  options: { id: string; label: string }[];
  selected?: string;
  onSelect: (id: string) => void;
  disabled: boolean;
}

interface Props {
  resumePicker?: ResumePicker;
  aiReady: boolean;
  field: DetectedField;
  threshold?: number;
  filled?: boolean;
  error?: string;
  suggestions?: SavedAnswer[];
  onChange: (uid: string, value: string) => void;
  /** Fires when the user COMMITS an edit (blur after typing, or picking a choice) — used to
   *  auto-save the answer for future reuse. May return a promise that resolves to `true`
   *  when the value was actually learned (so we can show a brief "saved" pulse). */
  onForget: (field: DetectedField) => void;
  onCommit?: (field: DetectedField, value: string) => void | Promise<boolean | void>;
  /** Resolves to an error message when nothing could be drafted, or null on success. */
  onDraft: (field: DetectedField) => void | Promise<string | null | void>;
  onSaveAnswer?: (question: string, answer: string) => void;
}

const TRUTHY = ['yes', 'true', '1', 'on'];

export function FieldRow({
  aiReady,
  resumePicker,
  field,
  threshold,
  filled,
  error,
  suggestions,
  onChange,
  onForget,
  onCommit,
  onDraft,
  onSaveAnswer,
}: Props) {
  const s = field.signals;
  const badge = SOURCE_BADGE[field.source];
  const review = needsReview(field, threshold);
  const tierName = fillTier(field, threshold);
  const tier = TIER_BADGE[tierName];
  const [showWhy, setShowWhy] = useState(false);
  // Brief visual confirmation that the answer was captured to the learned store. Cleared
  // automatically after 2s so it doesn't linger.
  const [justLearned, setJustLearned] = useState(false);
  const [drafting, setDrafting] = useState(false);
  const [draftError, setDraftError] = useState<string | null>(null);
  const draft = async () => {
    setDrafting(true);
    setDraftError(null);
    try {
      setDraftError((await onDraft(field)) ?? null);
    } catch (e) {
      setDraftError(e instanceof Error ? e.message : String(e));
    } finally {
      setDrafting(false);
    }
  };
  const learnedTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(
    () => () => {
      if (learnedTimer.current) clearTimeout(learnedTimer.current);
    },
    [],
  );
  const flashLearned = () => {
    setJustLearned(true);
    if (learnedTimer.current) clearTimeout(learnedTimer.current);
    learnedTimer.current = setTimeout(() => setJustLearned(false), 2000);
  };
  const commitWithFeedback = onCommit
    ? async (f: DetectedField, v: string) => {
        const result = await onCommit(f, v);
        if (result !== false) flashLearned();
      }
    : undefined;
  // Free-text: explicitly mapped to freeText, OR an unmapped textarea/text field that
  // an open question would land in. Either way, offer "Draft with AI" (§17/§20, #13).
  // A real open question is a sentence — the length floor keeps the button off single-word
  // controls like a location "Search" combobox, where a drafted paragraph is nonsense.
  // Sensitive questions are excluded outright: we leave them blank, so offering to draft
  // one would both contradict that and ship a protected-class question to a third party.
  const isFreeText =
    aiReady &&
    tierName !== 'sensitive' &&
    questionText(field).length >= 10 &&
    (field.mappedKey === 'freeText' ||
      field.mappedKey === 'documents.coverLetter' ||
      (field.mappedKey === null && (field.kind === 'textarea' || field.kind === 'text')));

  // Detect cover letter fields specifically for the prominent "Generate from JD" button
  const label = questionText(field).toLowerCase();
  const isCoverLetter =
    field.mappedKey === 'documents.coverLetter' ||
    /cover letter|covering letter|motivation letter|why .* (this|the) (role|position|company|job)|tell us why|why.*join/i.test(
      label,
    );

  return (
    <li
      role="listitem"
      aria-labelledby={`oca-field-label-${field.uid}`}
      className={`flex flex-col gap-1.5 border-b border-slate-700/50 px-3 py-2.5 transition-colors ${review ? 'bg-amber-900/20' : 'hover:bg-slate-800/30'}`}
    >
      <div className="flex items-start justify-between gap-2">
        <span
          id={`oca-field-label-${field.uid}`}
          className="text-[13px] font-medium leading-snug text-slate-100"
          title={fieldLabel(field)}
        >
          {fieldLabel(field)}
          {s.required && (
            <span aria-label="required" className="ml-0.5 text-red-400">
              *
            </span>
          )}
        </span>
        <span className="flex shrink-0 items-center gap-1.5">
          {filled && (
            <span title="filled" aria-label="field filled" className="text-xs text-green-500">
              ✓
            </span>
          )}
          <span
            className={`shrink-0 rounded-full px-2 py-0.5 text-[9px] font-semibold ${tier.cls}`}
            aria-label={field.existing ? 'Already on the page' : tier.full}
            title={field.existing ? 'Already on the page' : tier.full}
          >
            {field.existing
              ? 'On page'
              : resumePicker?.selected
                ? 'Selected'
                : field.source === 'learned'
                  ? 'Remembered'
                  : tier.label}
          </span>
          <button
            onClick={() => setShowWhy((v) => !v)}
            aria-expanded={showWhy}
            aria-label={`Why this value? Source: ${field.source}`}
            title="Where did this come from?"
            className="rounded-full border border-slate-600 px-1.5 text-[10px] leading-4 text-slate-400 hover:bg-slate-700 hover:text-slate-200"
          >
            ⓘ
          </button>
        </span>
      </div>

      {showWhy && (
        <div className="rounded-md border border-slate-700 bg-slate-800/60 px-2 py-1 text-[10px] leading-snug text-slate-300">
          <div>{tier.full}</div>
          <div className="mt-1 text-slate-400">
            <span className={`mr-1.5 rounded px-1 py-0.5 font-semibold ${badge.cls}`}>
              {badge.label}
            </span>
            {field.reason ?? PROVENANCE_FALLBACK[field.source]}
          </div>
        </div>
      )}

      {tierName === 'sensitive' && (
        <div className="rounded-md border border-slate-600/60 bg-slate-800/60 px-2 py-1 text-[10px] leading-snug text-slate-300">
          🔒 {SENSITIVE_NOTICE}
        </div>
      )}

      {field.learnedKey?.startsWith('manual/') && (
        <button
          type="button"
          className="self-start text-xs text-indigo-300 underline"
          onClick={() => onForget(field)}
        >
          Forget this answer
        </button>
      )}
      {field.existing ? (
        <p className="text-xs text-emerald-300">
          {field.reason === 'Remembered on this device' ? 'Saved to Training. ' : ''}Already filled
          on the page.
        </p>
      ) : (
        tierName !== 'sensitive' && (
          <>
            {field.source === 'llm' && field.value && (
              <button
                className="text-xs text-indigo-300 underline"
                onClick={() => onChange(field.uid, field.value!)}
              >
                Review facts, then use this suggestion
              </button>
            )}
            {resumePicker ? (
              <label className="grid gap-1 text-xs text-slate-300">
                <span className="sr-only">Attach to {fieldLabel(field)}</span>
                <select
                  value={resumePicker.selected ?? ''}
                  disabled={resumePicker.disabled}
                  onChange={(e) => resumePicker.onSelect(e.target.value)}
                  className="w-full rounded border border-slate-600 p-2 text-sm"
                >
                  <option value="">Do not attach</option>
                  {resumePicker.options.map((r) => (
                    <option key={r.id} value={r.id}>
                      {r.label}
                    </option>
                  ))}
                </select>
                {resumePicker.selected && (
                  <span>
                    Attach on fill ·{' '}
                    {resumePicker.options.find((r) => r.id === resumePicker.selected)?.label}
                  </span>
                )}
              </label>
            ) : (
              <ValueEditor
                field={field}
                labelId={`oca-field-label-${field.uid}`}
                onChange={onChange}
                onCommit={commitWithFeedback}
              />
            )}

            {justLearned && (
              <span
                role="status"
                aria-live="polite"
                className="self-start rounded-full bg-fuchsia-900/40 border border-fuchsia-600/40 px-2 py-0.5 text-[9px] font-semibold text-fuchsia-300 animate-pulse"
              >
                🧠 Saved to Training
              </span>
            )}

            {isFreeText && isCoverLetter && !field.value && (
              <button
                onClick={draft}
                disabled={drafting}
                className="mt-1 w-full rounded-lg bg-linear-to-r from-purple-900/40 to-pink-900/40 border border-purple-600/50 px-3 py-2 text-[11px] font-medium text-purple-300 transition hover:border-purple-500 hover:shadow-sm disabled:cursor-not-allowed disabled:opacity-50"
              >
                {drafting ? '⏳ Generating…' : '✨ Generate Cover Letter from Job Description'}
              </button>
            )}
            {isFreeText && !isCoverLetter && !field.value && (
              <button
                onClick={draft}
                disabled={drafting}
                className="self-start rounded-md border border-purple-600/40 bg-purple-950/50 px-2 py-1 text-[11px] font-medium text-purple-300 transition hover:bg-purple-900/50 disabled:cursor-not-allowed disabled:opacity-50"
              >
                {drafting ? '⏳ Drafting…' : '✨ Draft with AI'}
              </button>
            )}
            {draftError && (
              <span
                role="alert"
                className="rounded-md border border-red-700/50 bg-red-950/40 px-2 py-1 text-[11px] text-red-300"
              >
                {draftError}
              </span>
            )}
            {suggestions && suggestions.length > 0 && !field.value && (
              <div className="mt-1 space-y-1">
                <span className="text-[10px] text-slate-500">Saved answers:</span>
                {suggestions.map((s) => (
                  <button
                    key={s.id}
                    onClick={() => onChange(field.uid, s.answer)}
                    className="block w-full truncate rounded bg-slate-800 px-2 py-1 text-left text-[11px] text-slate-300 hover:bg-indigo-900/40"
                    title={s.answer}
                  >
                    {s.answer.length > 80 ? s.answer.slice(0, 80) + '…' : s.answer}
                  </button>
                ))}
              </div>
            )}
            {/* Save to Training — prominent prompt for new questions the user answered */}
            {field.value &&
              (field.source === 'llm' || field.source === 'manual') &&
              isFreeText &&
              onSaveAnswer && (
                <button
                  onClick={() => onSaveAnswer(questionText(field), field.value!)}
                  className="self-start flex items-center gap-1 rounded-md bg-teal-900/30 border border-teal-700/50 px-2 py-1 text-[10px] font-medium text-teal-300 transition hover:bg-teal-900/50"
                >
                  <span>🧠</span> Save to answer bank
                </button>
              )}
          </>
        )
      )}
      {error && (
        <span
          role="alert"
          className="rounded-md border border-red-700/50 bg-red-950/40 px-2 py-1 text-[11px] leading-snug text-red-300"
        >
          {error}
        </span>
      )}
    </li>
  );
}

function ValueEditor({
  field,
  labelId,
  onChange,
  onCommit,
}: {
  field: DetectedField;
  labelId: string;
  onChange: (uid: string, value: string) => void;
  onCommit?: (field: DetectedField, value: string) => void | Promise<boolean | void>;
}) {
  const v = field.value ?? '';
  const set = (val: string) => onChange(field.uid, val);
  // Auto-save a discrete choice immediately; auto-save typed text only when it actually
  // changed during this focus (so tabbing through an auto-filled field doesn't re-learn it).
  const commit = (val: string) => onCommit?.(field, val);
  const focusValue = useRef(v);
  // Capture a pause in typing and flush the last edit when the field loses focus.
  const typeTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(
    () => () => {
      if (typeTimer.current) clearTimeout(typeTimer.current);
    },
    [],
  );
  const scheduleCommit = (val: string) => {
    if (typeTimer.current) clearTimeout(typeTimer.current);
    typeTimer.current = setTimeout(() => {
      if (val !== focusValue.current) {
        focusValue.current = val;
        commit(val);
      }
    }, 800);
  };
  const flushAndCommit = (val: string) => {
    if (typeTimer.current) {
      clearTimeout(typeTimer.current);
      typeTimer.current = null;
    }
    if (val !== focusValue.current) commit(val);
  };

  if (field.kind === 'file') {
    return (
      <div
        aria-labelledby={labelId}
        className="rounded border border-slate-600 bg-slate-800 px-2 py-1.5 text-[12px] text-slate-400"
      >
        Choose this file directly on the application.
      </div>
    );
  }

  if (field.kind === 'checkbox') {
    const checked = TRUTHY.includes(v.toLowerCase());
    return (
      <label className="flex items-center gap-2 text-xs text-slate-200">
        <input
          type="checkbox"
          aria-labelledby={labelId}
          checked={checked}
          onChange={(e) => {
            const val = e.target.checked ? 'yes' : 'no';
            set(val);
            commit(val);
          }}
        />
        {checked ? 'Yes' : 'No'}
      </label>
    );
  }

  const opts = field.signals.options;
  const isChoice =
    field.kind === 'select-native' ||
    field.kind === 'select-custom' ||
    field.kind === 'radio-group';
  if (isChoice && opts && opts.length > 0) {
    // If the resolved value isn't an exact option (common: fuzzy native-select fills),
    // surface it as a selectable entry instead of silently showing blank (#11).
    const unmatched = v !== '' && !opts.includes(v);
    return (
      <select
        aria-labelledby={labelId}
        value={unmatched ? v : opts.includes(v) ? v : ''}
        onChange={(e) => {
          set(e.target.value);
          commit(e.target.value);
        }}
        className="w-full rounded border border-slate-600 bg-slate-800 px-2 py-1.5 text-[13px] text-slate-100"
      >
        <option value="">— select —</option>
        {unmatched && <option value={v}>{v} (no exact match)</option>}
        {opts.map((o, i) => (
          <option key={`${o}-${i}`} value={o}>
            {o}
          </option>
        ))}
      </select>
    );
  }

  if (field.kind === 'textarea') {
    return (
      <textarea
        aria-labelledby={labelId}
        value={v}
        onChange={(e) => {
          set(e.target.value);
          scheduleCommit(e.target.value);
        }}
        onFocus={() => (focusValue.current = v)}
        onBlur={() => flushAndCommit(v)}
        rows={3}
        className="w-full rounded border border-slate-600 bg-slate-800 px-2 py-1.5 text-[13px] leading-snug text-slate-100 focus:border-indigo-400"
      />
    );
  }

  return (
    <input
      type="text"
      aria-labelledby={labelId}
      value={v}
      onChange={(e) => {
        set(e.target.value);
        scheduleCommit(e.target.value);
      }}
      onFocus={() => (focusValue.current = v)}
      onBlur={() => flushAndCommit(v)}
      className="w-full rounded border border-slate-600 bg-slate-800 px-2 py-1.5 text-[13px] text-slate-100 focus:border-indigo-400"
    />
  );
}
