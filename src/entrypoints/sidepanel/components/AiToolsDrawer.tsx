import type { ReactNode } from 'react';
import type { DetectedField } from '@/core/types';
import { AskAI } from './AskAI';
import { BatchQueue } from './BatchQueue';
import { ReportBug } from './ReportBug';

/** Shared shell for a generated-text card: badge, dismiss, scrollable body, actions. */
function GeneratedPanel({
  badge,
  badgeClass,
  onDismiss,
  text,
  maxHeight,
  caution,
  children,
}: {
  badge: string;
  badgeClass: string;
  onDismiss: () => void;
  text: string;
  maxHeight: string;
  caution: string;
  children: ReactNode;
}) {
  return (
    <div className="mt-2 rounded-lg border border-slate-600 bg-slate-800/80 p-3">
      <div className="flex items-center justify-between mb-1">
        <span className={`text-[9px] font-medium rounded px-1.5 py-0.5 ${badgeClass}`}>
          {badge}
        </span>
        <button
          onClick={onDismiss}
          className="text-slate-500 hover:text-slate-300"
          aria-label={`Dismiss ${badge}`}
          title="Dismiss"
        >
          <svg className="w-3.5 h-3.5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
            <path
              strokeLinecap="round"
              strokeLinejoin="round"
              strokeWidth={2}
              d="M6 18L18 6M6 6l12 12"
            />
          </svg>
        </button>
      </div>
      <pre
        className={`${maxHeight} overflow-y-auto whitespace-pre-wrap font-sans text-[11px] leading-relaxed text-slate-200`}
      >
        {text}
      </pre>
      <p className="mt-2 text-[9px] text-amber-500/80">{caution}</p>
      {children}
    </div>
  );
}

interface Props {
  open: boolean;
  onToggle: () => void;
  aiReady: boolean;
  locked: boolean;
  busy: boolean;
  // Cover letter
  coverLetter: string | null;
  onGenCoverLetter: () => void;
  onClearCoverLetter: () => void;
  // Tailored résumé
  tailored: { text: string } | null;
  tailorBusy: boolean;
  onTailorResume: () => void;
  onDismissTailored: () => void;
  onDownloadTailored: () => void;
  onAttachTailored: () => void;
  onSaveTailored: () => void;
  // Batch
  onBatchNavigate: (url: string) => void;
  onBatchFill: () => Promise<void>;
  // Bug report
  showReport: boolean;
  onShowReport: (show: boolean) => void;
  adapterId: string | null;
  fields: DetectedField[];
  filledMap: Record<string, { ok: boolean; error?: string }>;
}

/**
 * Secondary AI tools, collapsed into one drawer so the field list keeps the vertical space.
 * Purely presentational — every action is owned by a hook in the panel above.
 */
export function AiToolsDrawer({
  open,
  onToggle,
  aiReady,
  locked,
  busy,
  coverLetter,
  onGenCoverLetter,
  onClearCoverLetter,
  tailored,
  tailorBusy,
  onTailorResume,
  onDismissTailored,
  onDownloadTailored,
  onAttachTailored,
  onSaveTailored,
  onBatchNavigate,
  onBatchFill,
  showReport,
  onShowReport,
  adapterId,
  fields,
  filledMap,
}: Props) {
  return (
    <>
      <button
        onClick={onToggle}
        aria-expanded={open}
        className="flex items-center justify-between px-3 py-1.5 text-[11px] font-medium text-slate-400 transition hover:text-slate-200"
      >
        <span>🧰 AI tools &amp; extras</span>
        <span aria-hidden className="text-[9px]">
          {open ? '▾' : '▸'}
        </span>
      </button>

      <div className={open ? 'max-h-[45vh] overflow-y-auto' : 'hidden'}>
        {/* Ask AI — paste any question, get an answer to copy */}
        <AskAI />

        {/* AI not configured — tell the user why the AI actions are missing instead of
            letting the buttons fail silently later (Track 3). */}
        {!aiReady && (
          <div className="mx-3 mt-2 rounded-lg border border-slate-600 bg-slate-800 px-3 py-2 text-[11px] text-slate-300">
            <span className="font-medium text-slate-100">AI features are off.</span> Add an OpenAI,
            Anthropic, or Google Gemini API key in Settings — or configure a local Ollama endpoint —
            to unlock cover letters, “Draft All Answers,” and Ask AI.
          </div>
        )}

        {aiReady && (
          <div className="px-3 py-1.5">
            <div className="flex gap-1.5">
              <button
                onClick={onGenCoverLetter}
                disabled={locked}
                className="flex-1 rounded-lg border border-purple-500/40 bg-purple-950/60 px-2 py-1.5 text-[10px] font-semibold text-purple-200 transition hover:bg-purple-900/60 disabled:cursor-not-allowed disabled:opacity-50"
              >
                {busy ? '...' : '✨ Cover Letter'}
              </button>
              <button
                onClick={onTailorResume}
                disabled={locked || tailorBusy}
                className="flex-1 rounded-lg border border-sky-500/40 bg-sky-950/60 px-2 py-1.5 text-[10px] font-semibold text-sky-200 transition hover:bg-sky-900/60 disabled:cursor-not-allowed disabled:opacity-50"
              >
                {tailorBusy ? '...' : '📄 Tailor Résumé'}
              </button>
            </div>

            {coverLetter && (
              <GeneratedPanel
                badge="Cover Letter"
                badgeClass="bg-purple-900/40 text-purple-300"
                onDismiss={onClearCoverLetter}
                text={coverLetter}
                maxHeight="max-h-40"
                caution="⚠️ AI can make mistakes. Review before using."
              >
                <button
                  onClick={() => navigator.clipboard.writeText(coverLetter)}
                  className="mt-1.5 rounded-md bg-indigo-900/40 border border-indigo-700/50 px-2.5 py-1 text-[10px] font-medium text-indigo-300 transition hover:bg-indigo-900/60"
                >
                  📋 Copy to clipboard
                </button>
              </GeneratedPanel>
            )}

            {tailored && (
              <GeneratedPanel
                badge="Tailored Résumé"
                badgeClass="bg-sky-900/40 text-sky-300"
                onDismiss={onDismissTailored}
                text={tailored.text}
                maxHeight="max-h-48"
                caution="⚠️ AI rephrases your experience. Verify every line is accurate before attaching."
              >
                <div className="mt-2 flex flex-wrap gap-2">
                  <button
                    onClick={onDownloadTailored}
                    className="rounded-md border border-slate-600 px-2 py-1 text-[10px] font-medium text-slate-300 transition hover:bg-slate-700"
                  >
                    ⬇ Download PDF
                  </button>
                  <button
                    onClick={onAttachTailored}
                    disabled={locked}
                    className="rounded-md bg-sky-700 px-2 py-1 text-[10px] font-medium text-white transition hover:brightness-110 disabled:cursor-not-allowed disabled:opacity-50"
                  >
                    📎 Attach
                  </button>
                  <button
                    onClick={onSaveTailored}
                    className="rounded-md bg-emerald-900/40 border border-emerald-700/50 px-2 py-1 text-[10px] font-medium text-emerald-300 transition hover:bg-emerald-900/60"
                  >
                    💾 Save
                  </button>
                </div>
              </GeneratedPanel>
            )}
          </div>
        )}

        {/* Batch queue — paste multiple job URLs and process them one by one */}
        <BatchQueue onNavigate={onBatchNavigate} onBatchFill={onBatchFill} />

        <div className="px-3 py-2">
          {showReport ? (
            <ReportBug
              adapterId={adapterId}
              fieldsDetected={fields.length}
              fieldsFilled={Object.values(filledMap).filter((f) => f.ok).length}
              failedFields={Object.entries(filledMap)
                .filter(([, v]) => !v.ok)
                .map(([uid, v]) => {
                  const f = fields.find((x) => x.uid === uid);
                  return {
                    label: f?.signals.label || f?.signals.ariaLabel || uid,
                    mappedKey: f?.mappedKey ?? null,
                    error: v.error,
                  };
                })}
              onClose={() => onShowReport(false)}
            />
          ) : (
            <button
              onClick={() => onShowReport(true)}
              className="w-full rounded-lg border border-dashed border-slate-600 px-3 py-1.5 text-[10px] text-slate-500 transition hover:border-red-500/50 hover:text-red-400"
            >
              🐛 Report a bug
            </button>
          )}
        </div>
      </div>
    </>
  );
}
