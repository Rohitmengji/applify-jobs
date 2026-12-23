import { useCallback, useState, useRef } from 'react';
import type { DetectedField } from '@/core/types';
import { getProfile, saveProfile } from '@/core/storage/profileStore';
import { getFile, putBlob } from '@/core/storage/blobStore';
import { sendTypedToBackground } from '@/core/messages';
import { sendToFrame, fileToB64 } from '../lib/messaging';

interface Options {
  fields: DetectedField[];
  /** Resolves the tab this panel is bound to, or null if it is gone. */
  activeTabGuard: () => Promise<number | null>;
  /** Guards against a tab switch completing mid-request. */
  currentTabId: () => number | null;
  selectedResumeId: string | undefined;
  onNotice: (message: string | null) => void;
  onResumeSaved: (doc: { id: string; label: string }) => void;
}

/**
 * Tailor the user's résumé to the current posting, and everything you can then do with the
 * result. Extracted from App.tsx (T-18) because it is genuinely self-contained: nothing
 * else in the panel reads `tailored`, and the fill engine never touches it.
 */
import { resumeTarget } from '@/core/engine/policy';
export function useTailoredResume({
  fields,
  activeTabGuard,
  currentTabId,
  selectedResumeId,
  onNotice,
  onResumeSaved,
}: Options) {
  const revision = useRef(0);
  const [tailored, setTailored] = useState<{ text: string; file: File } | null>(null);
  const [tailorBusy, setTailorBusy] = useState(false);

  const tailorResume = useCallback(async () => {
    setTailorBusy(true);
    setTailored(null);
    onNotice(null);
    const run = revision.current;
    try {
      const tabId = await activeTabGuard();
      if (tabId == null) return;
      const profile = await getProfile();
      const pickId = selectedResumeId ?? profile.documents.defaultResumeId;
      const resumeDoc = profile.documents.resumes?.find((r) => r.id === pickId);
      const tailorBlobId = resumeDoc?.blobId ?? profile.documents.resumeBlobId;
      if (!tailorBlobId) {
        onNotice('Upload your résumé in Settings → Documents first, then tailor it.');
        return;
      }

      // Base wording from the existing PDF; DOCX falls back to the structured profile,
      // which the tailoring always includes anyway.
      let baseText = '';
      try {
        const file = await getFile(tailorBlobId);
        if (file) {
          const { isPdf, extractPdfText } = await import('@/core/parser/pdf');
          if (isPdf(file)) baseText = await extractPdfText(file);
        }
      } catch {
        /* extraction is best-effort */
      }

      const info = await sendToFrame(tabId, 0, { type: 'GET_PAGE_INFO' }).catch(() => null);
      const jobInfo = {
        company: info?.type === 'PAGE_INFO' ? info.company : '',
        role: info?.type === 'PAGE_INFO' ? info.role : '',
        description: info?.type === 'PAGE_INFO' ? info.description : undefined,
      };

      const res = await sendTypedToBackground({ type: 'LLM_TAILOR_RESUME', jobInfo, baseText });
      if (res.type !== 'LLM_TAILOR_RESULT' || !res.data) {
        onNotice(
          res.type === 'LLM_TAILOR_RESULT' && res.error
            ? `Résumé tailoring: ${res.error}`
            : 'Could not tailor résumé. Check AI settings.',
        );
        return;
      }

      const { normalizeTailored, tailoredToPlainText } = await import('@/core/resume/tailored');
      const t = normalizeTailored(res.data);
      if (!t) {
        onNotice('The AI response could not be turned into a résumé — try again.');
        return;
      }
      const { renderResumePdf } = await import('@/core/resume/renderResumePdf');
      const base = (profile.personal.firstName || 'resume').toLowerCase();
      const co = (jobInfo.company || 'tailored').replace(/[^a-z0-9]+/gi, '-').toLowerCase();
      const file = renderResumePdf(t, `${base}-${co}.pdf`);
      if (run !== revision.current || currentTabId() !== tabId) return; // user switched tabs while we worked
      setTailored({ text: tailoredToPlainText(t), file });
    } catch {
      if (run === revision.current)
        onNotice('Could not prepare the résumé. Check Documents and AI settings, then try again.');
    } finally {
      setTailorBusy(false);
    }
  }, [activeTabGuard, currentTabId, selectedResumeId, onNotice]);

  const downloadTailored = useCallback(() => {
    if (!tailored) return;
    const url = URL.createObjectURL(tailored.file);
    const a = document.createElement('a');
    a.href = url;
    a.download = tailored.file.name;
    a.click();
    URL.revokeObjectURL(url);
  }, [tailored]);

  const attachTailored = useCallback(async () => {
    if (!tailored) return;
    const tabId = await activeTabGuard();
    if (tabId == null) return;
    const resumeField = resumeTarget(fields);
    if (!resumeField) {
      onNotice('No résumé upload field found on this page.');
      return;
    }
    const b64 = await fileToB64(tailored.file);
    const result = await sendToFrame(tabId, resumeField.frameId ?? 0, {
      type: 'FILL_FILE',
      uid: resumeField.uid,
      filename: tailored.file.name,
      mime: 'application/pdf',
      b64,
    }).catch(() => null);
    onNotice(
      result?.type === 'FIELD_FILLED' && result.ok
        ? 'Résumé attached. Check the upload on the page.'
        : 'Could not verify the upload.',
    );
  }, [tailored, fields, activeTabGuard, onNotice]);

  const saveTailoredToResumes = useCallback(async () => {
    if (!tailored) return;
    const blobId = await putBlob(tailored.file);
    const id = crypto.randomUUID();
    const profile = await getProfile();
    const doc = {
      id,
      blobId,
      filename: tailored.file.name,
      label: tailored.file.name.replace(/\.pdf$/i, ''),
      createdAt: Date.now(),
    };
    await saveProfile({
      ...profile,
      documents: { ...profile.documents, resumes: [...profile.documents.resumes, doc] },
    });
    onResumeSaved({ id, label: doc.label || doc.filename });
    onNotice('Saved to your résumés ✓');
  }, [tailored, onNotice, onResumeSaved]);

  return {
    tailored,
    tailorBusy,
    tailorResume,
    downloadTailored,
    attachTailored,
    saveTailoredToResumes,
    dismissTailored: useCallback(() => {
      revision.current++;
      setTailored(null);
    }, []),
  };
}
