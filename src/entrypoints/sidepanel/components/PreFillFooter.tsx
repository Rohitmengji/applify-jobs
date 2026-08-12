interface Props {
  /** Suppressed while a notice is showing, so the footer can't stack three banners deep. */
  noticeShown: boolean;
  requiredEmptyCount: number;
  fieldCount: number;
  plan: { fill: number; input: number; sensitive: number };
  pendingSubmit: { url: string; label: string } | null;
  submitted: boolean;
  onConfirmSubmitted: () => void;
  resumeOptions: { id: string; label: string }[];
  selectedResumeId: string | undefined;
  onSelectResume: (id: string) => void;
}

/**
 * The contract shown immediately above the Fill button: what is about to happen, what the
 * form still needs from the user, and — after a fill — the one click that tells us the fill
 * was actually right.
 */
export function PreFillFooter({
  noticeShown,
  requiredEmptyCount,
  fieldCount,
  plan,
  pendingSubmit,
  submitted,
  onConfirmSubmitted,
  resumeOptions,
  selectedResumeId,
  onSelectResume,
}: Props) {
  return (
    <>
      {/* Pre-submit safety net (Track 3): required fields with no value would sail past
          "Fill" and get the form bounced on the page. Make them impossible to miss. */}
      {!noticeShown && requiredEmptyCount > 0 && (
        <div className="mx-3 mb-1 mt-1 rounded-lg border border-amber-600/40 bg-amber-950/40 px-3 py-1.5 text-[10px] text-amber-300">
          <span className="font-semibold">
            {requiredEmptyCount} required field{requiredEmptyCount === 1 ? '' : 's'} still empty.
          </span>{' '}
          Fill {requiredEmptyCount === 1 ? 'it' : 'them'} above before submitting on the page — the
          form may be rejected otherwise.
        </div>
      )}

      {/* Plain-language plan (§1). The review table above is already a preview — nothing is
          written until "Fill" — but the counts make that contract explicit. */}
      {!noticeShown && fieldCount > 0 && (
        <div className="mx-3 mb-1 mt-1 rounded-lg border border-slate-700 bg-slate-800/60 px-3 py-1.5 text-[10px] leading-snug text-slate-300">
          Found {fieldCount} field{fieldCount === 1 ? '' : 's'}:{' '}
          <span className="font-semibold text-green-300">{plan.fill} ready to fill</span>
          {plan.input > 0 && (
            <>
              , <span className="font-semibold text-amber-300">{plan.input} need you</span>
            </>
          )}
          {plan.sensitive > 0 && (
            <>
              ,{' '}
              <span className="font-semibold text-slate-200">
                {plan.sensitive} left blank on purpose
              </span>
            </>
          )}
          . Nothing is typed into the page until you press Fill.
        </div>
      )}

      {/* Success signal (§P6). The extension never submits, so this click is the only
          evidence a fill was correct — it's what promotes the tracker entry out of
          "in-progress" and commits the held learn entries from that fill. */}
      {pendingSubmit && (
        <div className="mx-3 mb-1 mt-1">
          {submitted ? (
            <div className="rounded-lg border border-green-700/50 bg-green-950/40 px-3 py-1.5 text-[10px] text-green-300">
              ✅ Marked as submitted — {pendingSubmit.label}. Answers from this fill are now
              remembered.
            </div>
          ) : (
            <button
              onClick={onConfirmSubmitted}
              className="w-full rounded-lg border border-green-700/50 bg-green-950/40 px-3 py-1.5 text-[11px] font-medium text-green-300 hover:bg-green-900/50"
            >
              ✅ I submitted this application
              <span className="block text-[9px] font-normal text-green-400/80">
                Confirms the fill was right, so these answers are reused next time
              </span>
            </button>
          )}
        </div>
      )}

      {/* Résumé picker — shown only when the user has >1 résumé uploaded */}
      {resumeOptions.length > 1 && (
        <div className="mx-3 mb-1 mt-1 flex items-center gap-2">
          <label htmlFor="oca-resume-pick" className="text-[10px] font-medium text-slate-400">
            <span aria-hidden>📎</span>
            <span className="sr-only">Résumé to attach</span>
          </label>
          <select
            id="oca-resume-pick"
            className="flex-1 rounded border border-slate-600 bg-slate-800 px-2 py-0.5 text-[10px] text-slate-200"
            value={selectedResumeId ?? ''}
            onChange={(e) => onSelectResume(e.target.value)}
          >
            {resumeOptions.map((r) => (
              <option key={r.id} value={r.id}>
                {r.label}
              </option>
            ))}
          </select>
        </div>
      )}
    </>
  );
}
