interface SectionResult {
  exp: number;
  edu: number;
  expFound: boolean;
  eduFound: boolean;
}

interface Props {
  duplicate: string | null;
  adapterId: string | null;
  priorSubmissions: number | null;
  /** We matched an ATS but almost nothing resolved through its adapter. */
  adapterFallback: boolean;
  onReportSite: () => void;
  okCount: number;
  failCount: number;
  sections: SectionResult | null;
  showSummary: boolean;
  busy: boolean;
  hasFields: boolean;
}

/**
 * Everything the panel says about the page itself, between detection and the field list:
 * whether this is a repeat application, how much of a track record we have here, whether
 * the adapter silently fell back, and what the last fill actually landed.
 */
export function SessionNotices({
  duplicate,
  adapterId,
  priorSubmissions,
  adapterFallback,
  onReportSite,
  okCount,
  failCount,
  sections,
  showSummary,
  busy,
  hasFields,
}: Props) {
  return (
    <>
      {duplicate && (
        <div className="mx-3 mt-2 rounded-lg bg-amber-900/30 border border-amber-700/50 px-3 py-2 text-[11px] text-amber-300 flex items-center gap-1.5">
          <span>⚠️</span> {duplicate}
        </div>
      )}

      {/* Track record on this ATS (§9) — honest about how much is actually proven here. */}
      {!busy && hasFields && priorSubmissions != null && (
        <div className="mx-3 mt-2 rounded-lg border border-slate-700 bg-slate-800/50 px-3 py-1.5 text-[10px] text-slate-400">
          {priorSubmissions === 0
            ? `First time filling on ${adapterId ?? 'this site'} — check everything before you submit.`
            : `You've completed ${priorSubmissions} application${priorSubmissions === 1 ? '' : 's'} on ${adapterId ?? 'this site'} before.`}
        </div>
      )}

      {/* Adapter-fallback diagnostic (churn-reduction #2): name the silent-failure moment
          instead of leaving the user to wonder why fields look wrong on a site we claim to
          support. */}
      {adapterFallback && (
        <div
          role="status"
          className="mx-3 mt-2 rounded-lg border border-orange-600/40 bg-orange-950/40 px-3 py-2 text-[11px] text-orange-300"
        >
          <span className="font-semibold">Heuristic mode:</span> this {adapterId} page&apos;s
          structure doesn&apos;t match our adapter — falling back to general-purpose matching. Fills
          may need extra review.{' '}
          <button onClick={onReportSite} className="font-medium underline hover:text-orange-200">
            Report this site
          </button>{' '}
          so we can fix the adapter.
        </div>
      )}

      {/* Post-fill summary — makes the fill self-diagnosing: what landed, what didn't. */}
      {showSummary && !busy && (
        <div
          role="status"
          aria-live="polite"
          className="mx-3 mt-2 rounded-lg border border-slate-700 bg-slate-800 px-3 py-2 text-[11px]"
        >
          <div className="text-slate-200">
            <span className="font-medium text-green-400">
              ✓ Filled {okCount} field{okCount === 1 ? '' : 's'}
            </span>
            {failCount > 0 && (
              <span className="text-amber-400">
                {' '}
                · {failCount} need{failCount === 1 ? 's' : ''} attention
              </span>
            )}
            {sections && sections.exp > 0 && (
              <span className="text-slate-400">
                {' '}
                · {sections.exp} experience row{sections.exp === 1 ? '' : 's'}
              </span>
            )}
            {sections && sections.edu > 0 && (
              <span className="text-slate-400"> · {sections.edu} education</span>
            )}
          </div>
          {/* Warn only when a section was actually PRESENT on the page but nothing filled —
              never on forms that simply have no such section. */}
          {sections && sections.expFound && sections.exp === 0 && (
            <div className="mt-1 text-amber-700">
              ⚠ Couldn’t fill Work Experience automatically — add it on the page manually.
            </div>
          )}
          {sections && sections.eduFound && sections.edu === 0 && (
            <div className="mt-1 text-amber-700">
              ⚠ Couldn’t fill Education automatically — add it on the page manually.
            </div>
          )}
        </div>
      )}
    </>
  );
}
