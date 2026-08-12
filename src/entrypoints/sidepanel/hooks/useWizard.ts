import { useCallback, useEffect, useRef, useState } from 'react';
import type { WizardStatus } from '@/core/types';
import { sendToFrame } from '../lib/messaging';
import { getReviewItems, resolveReviewItem, type ReviewItem } from '@/core/storage/fillProgress';

interface Options {
  activeTabGuard: () => Promise<number | null>;
  onBusyChange: (busy: boolean) => void;
  /** Tells the session which frames a wizard action wrote to, so Undo can target them. */
  onFramesTouched: (frames: Set<number>) => void;
  /** URL of the job currently being filled — keys the cross-step review items. */
  pendingUrl: string | undefined;
}

/**
 * Multi-step run control (§wizard) plus the cross-step review list.
 *
 * Owns `status`, `isRunning` and `adapterFrameRef` because all three are written from three
 * places — `detect`, the content-script broadcast listener and the run actions themselves.
 * Centralising them here is what lets the session hook stay out of wizard bookkeeping; the
 * session calls `reset()` and `applyStatus()` rather than holding the state itself.
 */
export function useWizard({ activeTabGuard, onBusyChange, onFramesTouched, pendingUrl }: Options) {
  const [status, setStatus] = useState<WizardStatus | null>(null);
  const [isRunning, setIsRunning] = useState(false);
  // Frame that owns the multi-step adapter.
  const adapterFrameRef = useRef(0);
  // fillAll reads the step at call time; a ref keeps its callback identity stable so it is
  // not rebuilt on every STATUS broadcast mid-run.
  const statusRef = useRef<WizardStatus | null>(null);
  statusRef.current = status;

  // Fields flagged on earlier wizard steps, surfaced once the run halts at review.
  const [crossStep, setCrossStep] = useState<ReviewItem[]>([]);
  useEffect(() => {
    if (status?.phase !== 'review' || !pendingUrl) return;
    void getReviewItems(pendingUrl).then(setCrossStep);
  }, [status?.phase, pendingUrl]);

  const dismissCrossStep = useCallback(
    async (uid: string) => {
      if (!pendingUrl) return;
      await resolveReviewItem(pendingUrl, uid);
      setCrossStep((prev) => prev.filter((r) => r.uid !== uid));
    },
    [pendingUrl],
  );

  /** Fresh page or tab — drop every trace of the previous run. */
  const reset = useCallback(() => {
    setStatus(null);
    setIsRunning(false);
    adapterFrameRef.current = 0;
    setCrossStep([]);
  }, []);

  /** A STATUS broadcast from the content script. */
  const applyStatus = useCallback((s: WizardStatus) => {
    setStatus(s);
    // Track whether a multi-step run is still in flight to gate Re-detect (#1).
    setIsRunning(s.phase === 'filling' || s.phase === 'ready');
  }, []);

  /** The wizard step a fill is happening on, read at call time. */
  const currentStep = useCallback(() => {
    const st = statusRef.current;
    return st && 'step' in st ? st.step : 0;
  }, []);

  // Every run action targets the adapter frame and reports it as touched, so "Undo last
  // fill" reverts exactly the frame that was written to.
  const runInAdapterFrame = useCallback(
    async (message: { type: 'WIZARD_NEXT' | 'WIZARD_RUN' | 'FILL_AND_NEXT' }) => {
      onBusyChange(true);
      try {
        const tabId = await activeTabGuard();
        if (tabId == null) return;
        await sendToFrame(tabId, adapterFrameRef.current, message);
        onFramesTouched(new Set([adapterFrameRef.current]));
      } catch {
        /* page navigated / port closed — status arrives via broadcast */
      } finally {
        onBusyChange(false);
      }
    },
    [activeTabGuard, onBusyChange, onFramesTouched],
  );

  const runStep = useCallback(
    () => runInAdapterFrame({ type: 'WIZARD_NEXT' }),
    [runInAdapterFrame],
  );

  const runToReview = useCallback(async () => {
    setIsRunning(true); // gates Re-detect until a STATUS broadcast reports the run ended (#1)
    // WIZARD_RUN drives multiple steps; the content script's undo snapshot naturally
    // reflects whichever step ran last, so "Undo last fill" still does something sane.
    await runInAdapterFrame({ type: 'WIZARD_RUN' });
  }, [runInAdapterFrame]);

  /** Generic "Fill & Next" — fills the current step and clicks Next (works without adapter). */
  const fillAndNext = useCallback(
    () => runInAdapterFrame({ type: 'FILL_AND_NEXT' }),
    [runInAdapterFrame],
  );

  // Halt a multi-step run. Deliberately fire-and-forget and never gated on `busy`: the
  // whole point is that it works while the run holds the content script's in-flight lock.
  const stopRun = useCallback(async () => {
    setIsRunning(false);
    try {
      const tabId = await activeTabGuard();
      if (tabId == null) return;
      await sendToFrame(tabId, adapterFrameRef.current, { type: 'WIZARD_STOP' });
    } catch {
      /* the run stops on its own poll; nothing to recover */
    }
  }, [activeTabGuard]);

  return {
    status,
    isRunning,
    adapterFrameRef,
    crossStep,
    dismissCrossStep,
    reset,
    applyStatus,
    currentStep,
    runStep,
    runToReview,
    stopRun,
    fillAndNext,
  };
}
