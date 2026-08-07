import { useCallback, useState } from 'react';
import { sendTypedToBackground } from '@/core/messages';
import { sendToFrame } from '../lib/messaging';

interface Options {
  activeTabGuard: () => Promise<number | null>;
  /** Guards against a tab switch completing mid-request. */
  currentTabId: () => number | null;
  onBusyChange: (busy: boolean) => void;
}

/**
 * Draft a cover letter from the posting on screen. Extracted from App.tsx (T-18) —
 * self-contained apart from the shared busy flag.
 */
export function useCoverLetter({ activeTabGuard, currentTabId, onBusyChange }: Options) {
  const [coverLetter, setCoverLetter] = useState<string | null>(null);

  const genCoverLetter = useCallback(async () => {
    onBusyChange(true);
    setCoverLetter(null);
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
      if (currentTabId() !== tabId) return; // user switched tabs during the LLM call
      if (res.type === 'LLM_COVER_LETTER_RESULT' && res.text) {
        setCoverLetter(res.text);
      } else {
        const err = (res as { error?: string }).error;
        setCoverLetter(err ? `Error: ${err}` : 'Could not generate. Check AI settings.');
      }
    } catch {
      setCoverLetter('Failed to generate cover letter.');
    } finally {
      onBusyChange(false);
    }
  }, [activeTabGuard, currentTabId, onBusyChange]);

  return {
    coverLetter,
    genCoverLetter,
    clearCoverLetter: useCallback(() => setCoverLetter(null), []),
  };
}
