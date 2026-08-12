import type { WizardStatus } from '@/core/types';
import type { ReviewItem } from '@/core/storage/fillProgress';

// Turn a terse wizard error into something a stranded user can act on. The content script
// emits short machine strings ('wizard failed', 'no adapter', 'busy', …); map the ones we
// know to a next step, and fall back to generic guidance for the rest.
function wizardErrorHelp(message: string): string {
  const m = message.toLowerCase();
  if (m.includes('no adapter'))
    return 'No multi-step handler for this site — use “Fill & Next” to fill each step and advance manually.';
  if (m.includes('busy')) return 'Another action is still running. Wait a moment, then try again.';
  if (m.includes('max') || m.includes('step'))
    return 'The run stopped after too many steps. Click “Next step” to advance manually, then Re-detect.';
  // 'wizard failed' and anything unrecognized:
  return 'The automated run hit a snag. Try “Next step” to advance manually, then Re-detect — your filled values are kept.';
}

interface Props {
  status: WizardStatus | null;
  crossStep: ReviewItem[];
  onDismissCrossStep: (uid: string) => void;
}

/** Where a multi-step run got to, and what it left behind for the user to check. */
export function WizardBanners({ status, crossStep, onDismissCrossStep }: Props) {
  if (!status) return null;
  return (
    <>
      {status.phase === 'review' && (
        <div className="mx-3 mt-2 rounded-lg bg-green-900/30 border border-green-700/50 px-3 py-2 text-[11px] text-green-300 flex items-center gap-1.5">
          <span className="text-green-400">✓</span> Reached the review step — check the page and
          submit.
        </div>
      )}
      {status.phase === 'review' && crossStep.length > 0 && (
        <section
          role="region"
          aria-label="Before you submit"
          className="mx-3 mt-2 rounded-lg border border-amber-700/50 bg-amber-950/25 px-3 py-2"
        >
          <h2 className="text-[11px] font-semibold text-amber-300">
            Before you submit — {crossStep.length} {crossStep.length === 1 ? 'answer' : 'answers'}{' '}
            worth a look
          </h2>
          <p className="mt-0.5 text-[10px] text-amber-400/80">
            Filled on earlier steps, so they are no longer on screen. Anything you typed yourself is
            not listed.
          </p>
          <ul className="mt-1.5 space-y-1.5">
            {crossStep.map((r) => (
              <li key={r.uid} className="text-[10px] leading-tight">
                <div className="flex items-start justify-between gap-2">
                  <span className="text-slate-400">
                    {r.label}
                    <span className="ml-1 text-slate-600">· step {r.step + 1}</span>
                  </span>
                  <button
                    onClick={() => onDismissCrossStep(r.uid)}
                    aria-label={`Mark "${r.label}" as checked`}
                    className="shrink-0 text-slate-500 transition hover:text-slate-300"
                  >
                    ✓
                  </button>
                </div>
                <div className="text-slate-200 break-words">{r.value}</div>
              </li>
            ))}
          </ul>
        </section>
      )}
      {status.phase === 'stopped' && (
        <div
          role="status"
          aria-live="polite"
          className="mx-3 mt-2 rounded-lg border border-amber-700/50 bg-amber-900/30 px-3 py-2 text-[11px] text-amber-300"
        >
          <div className="font-medium">⏹ Stopped</div>
          <div className="mt-0.5 text-amber-400/90">
            Nothing further was filled or advanced. What was already filled is still on the page —
            use Undo if you want it back.
          </div>
        </div>
      )}
      {status.phase === 'error' && (
        <div
          role="alert"
          aria-live="assertive"
          className="mx-3 mt-2 rounded-lg bg-red-900/30 border border-red-700/50 px-3 py-2 text-[11px] text-red-300"
        >
          <div className="font-medium">Multi-step run stopped</div>
          <div className="mt-0.5 text-red-400">{wizardErrorHelp(status.message)}</div>
        </div>
      )}
    </>
  );
}
