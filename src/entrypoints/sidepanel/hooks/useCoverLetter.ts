import { useCallback, useState, useRef } from 'react';
import { sendTypedToBackground } from '@/core/messages';
import { sendToFrame } from '../lib/messaging';

interface Options {
  activeTabGuard: () => Promise<number | null>;
  /** Guards against a tab switch completing mid-request. */
  currentTabId: () => number | null;
  onError: (message: string | null) => void;
  onBusyChange: (busy: boolean) => void;
}

/**
 * Draft a cover letter from the posting on screen. Extracted from App.tsx (T-18) —
 * self-contained apart from the shared busy flag.
 */
export function useCoverLetter({ activeTabGuard, currentTabId, onBusyChange, onError }: Options) {
  const revision = useRef(0);
  const [coverLetter, setCoverLetter] = useState<string | null>(null);

  const genCoverLetter = useCallback(async () => {
    onBusyChange(true);
    onError(null);
    setCoverLetter(null);
    const run = revision.current;
    try {
      const tabId = await activeTabGuard();
      if (tabId == null) return;
      const info = await sendToFrame(tabId, 0, { type: 'GET_PAGE_INFO' }).catch(() => null);
      const res = await sendTypedToBackground({
        type: 'LLM_COVER_LETTER',
        company: info?.type === 'PAGE_INFO' ? info.company : 'the company',
        role: info?.type === 'PAGE_INFO' ? info.role : 'this role',
        description: info?.type === 'PAGE_INFO' ? info.description : undefined,
      });
      if (run !== revision.current || currentTabId() !== tabId) return; // user switched tabs during the LLM call
      if (res.type === 'LLM_COVER_LETTER_RESULT' && res.text) {
        setCoverLetter(res.text);
      } else {
        const err = (res as { error?: string }).error;
        onError(err ? `Error: ${err}` : 'Could not generate. Check AI settings.');
      }
    } catch {
      if (run === revision.current)
        onError('Could not draft the letter. Check your provider in Settings and try again.');
    } finally {
      onBusyChange(false);
    }
  }, [activeTabGuard, currentTabId, onBusyChange, onError]);

  return {
    coverLetter,
    genCoverLetter,
    clearCoverLetter: useCallback(() => {
      revision.current++;
      setCoverLetter(null);
    }, []),
  };
}
