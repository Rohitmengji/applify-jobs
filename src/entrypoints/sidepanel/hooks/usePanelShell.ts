import { useCallback, useRef, useState } from 'react';

/**
 * The primitives every panel feature needs: the busy flag, the transient notice, the tab
 * this panel is bound to, and the active-tab guard.
 *
 * This exists to break a dependency cycle. `useFillSession` defines the real guard (it has
 * to — the guard re-detects), but `useCoverLetter`, `useTailoredResume` and `useWizard` all
 * need to call it, and two of those are constructed before the session. Holding the guard
 * behind a ref here gives every consumer a stable identity from the first render, so no
 * callback has to be rebuilt when the guard is finally installed — and nothing has to be
 * threaded back through props in the wrong direction.
 */
export function usePanelShell() {
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  // Outcome of the last AI draft. A panel-level notice like `notice`, not drafting state:
  // `detect` has to clear it when the page changes, and drafting has to set it, so parking
  // it in either of those hooks would make them depend on each other.
  const [aiError, setAiError] = useState<string | null>(null);

  const tabIdRef = useRef<number | null>(null); // tab this panel is bound to (#5)
  const windowIdRef = useRef<number | undefined>(undefined); // the window this panel lives in

  const guardRef = useRef<() => Promise<number | null>>(async () => null);
  const activeTabGuard = useCallback(() => guardRef.current(), []);
  const currentTabId = useCallback(() => tabIdRef.current, []);

  return {
    busy,
    setBusy,
    notice,
    setNotice,
    aiError,
    setAiError,
    tabIdRef,
    windowIdRef,
    guardRef,
    activeTabGuard,
    currentTabId,
  };
}

export type PanelShell = ReturnType<typeof usePanelShell>;
