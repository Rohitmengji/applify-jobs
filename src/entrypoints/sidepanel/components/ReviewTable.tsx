import { useState } from 'react';
import type { DetectedField } from '@/core/types';
import type { SavedAnswer } from '@/core/profile.schema';
import { FieldRow } from './FieldRow';
import { needsReview, questionText } from '../lib/ui';
import { findTopAnswers } from '@/core/llm/answerBank';

interface Props {
  fields: DetectedField[];
  filledMap: Record<string, { ok: boolean; error?: string }>;
  threshold: number;
  answerBank: SavedAnswer[];
  onChange: (uid: string, value: string) => void;
  onForget: (field: DetectedField) => void;
  onCommit?: (field: DetectedField, value: string) => void | Promise<boolean | void>;
  onDraft: (field: DetectedField) => void | Promise<string | null | void>;
  onSaveAnswer?: (question: string, answer: string) => void;
}

export function ReviewTable({
  fields,
  filledMap,
  threshold,
  answerBank,
  onChange,
  onForget,
  onCommit,
  onDraft,
  onSaveAnswer,
}: Props) {
  const [focused, setFocused] = useState<string | null>(null);
  const [filter, setFilter] = useState('');
  const [onlyReview, setOnlyReview] = useState(false);

  if (fields.length === 0) {
    return (
      <div className="flex-1 flex flex-col items-center justify-center p-8 text-center">
        <div className="text-4xl mb-3">📋</div>
        <div className="text-sm font-medium text-slate-300 mb-1">No fields detected</div>
        <div className="text-xs text-slate-500 max-w-50">
          Navigate to a job application page, then click Detect to find form fields.
        </div>
      </div>
    );
  }

  // A field that failed to fill (or silently reverted) needs the user just as much as a
  // low-confidence one, even though its mapping was fine — so it sorts, counts and filters
  // with them. Otherwise "3 need attention" points at rows the ⚠ filter hides.
  const needsAttention = (f: DetectedField) =>
    (onlyReview && focused === f.uid) ||
    needsReview(f, threshold) ||
    filledMap[f.uid]?.ok === false;

  // Needs-review rows float to the top (using the user's configured threshold, #19).
  const sorted = [...fields].sort((a, b) => Number(needsAttention(b)) - Number(needsAttention(a)));
  const reviewCount = fields.filter(needsAttention).length;

  const displayed = sorted.filter((f) => {
    if (onlyReview && !needsAttention(f)) return false;
    if (filter) {
      const label = (
        f.signals.label ||
        f.signals.ariaLabel ||
        f.signals.placeholder ||
        ''
      ).toLowerCase();
      if (!label.includes(filter.toLowerCase())) return false;
    }
    return true;
  });

  return (
    <div className="flex min-h-0 flex-1 flex-col overflow-hidden">
      {/* Filter bar */}
      <div className="mx-3 mt-2 flex shrink-0 items-center gap-2" role="search">
        <label htmlFor="oca-field-filter" className="sr-only">
          Filter fields by label
        </label>
        <input
          id="oca-field-filter"
          type="text"
          value={filter}
          onChange={(e) => setFilter(e.target.value)}
          placeholder="Filter fields…"
          className="min-w-0 flex-1 rounded border border-slate-600 bg-slate-800 px-2 py-1 text-[11px] text-slate-200 placeholder:text-slate-500 focus:border-indigo-400"
        />
        {reviewCount > 0 && (
          <button
            type="button"
            onClick={() => setOnlyReview(!onlyReview)}
            aria-pressed={onlyReview}
            aria-label={`${onlyReview ? 'Show all fields' : 'Show only'} ${reviewCount} field${reviewCount === 1 ? '' : 's'} that need review`}
            className={`shrink-0 rounded px-2 py-1 text-[10px] font-medium transition ${
              onlyReview
                ? 'bg-amber-900/50 text-amber-300 border border-amber-600/50'
                : 'bg-slate-800 text-slate-400 border border-slate-600 hover:bg-amber-900/30'
            }`}
          >
            {onlyReview ? `⚠ ${reviewCount}` : `⚠ ${reviewCount}`}
          </button>
        )}
      </div>
      {reviewCount > 0 && !onlyReview && (
        <div
          className="mx-3 mt-1.5 shrink-0 rounded-md bg-amber-950/50 border border-amber-600/40 px-2 py-1 text-[10px] text-amber-300"
          role="status"
        >
          <span className="font-bold">{reviewCount}</span> field{reviewCount > 1 ? 's' : ''} need
          review
        </div>
      )}
      <ul
        className="min-h-0 flex-1 overflow-y-auto mt-1"
        role="list"
        onFocus={(e) =>
          setFocused(
            e.target
              .closest('li')
              ?.getAttribute('aria-labelledby')
              ?.replace('oca-field-label-', '') ?? null,
          )
        }
        onBlur={(e) => {
          if (!e.currentTarget.contains(e.relatedTarget)) setFocused(null);
        }}
        aria-label={`${displayed.length} detected field${displayed.length === 1 ? '' : 's'}`}
      >
        {displayed.map((f) => {
          const label = questionText(f);
          const isFreeText =
            f.mappedKey === 'freeText' ||
            (f.mappedKey === null && (f.kind === 'textarea' || f.kind === 'text'));
          const suggestions = isFreeText && label ? findTopAnswers(label, answerBank) : [];
          return (
            <FieldRow
              key={f.uid}
              field={f}
              threshold={threshold}
              filled={filledMap[f.uid]?.ok}
              error={filledMap[f.uid]?.error}
              suggestions={suggestions}
              onChange={onChange}
              onForget={onForget}
              onCommit={onCommit}
              onDraft={onDraft}
              onSaveAnswer={onSaveAnswer}
            />
          );
        })}
      </ul>
    </div>
  );
}
