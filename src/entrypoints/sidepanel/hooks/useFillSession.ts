import { getPanelPreferences, sendEdit } from '@/core/messages';
import { useCallback, useEffect, useRef, useState } from 'react';
import type { DetectedField, FillSource } from '@/core/types';
import type { FromContent, ResolvedFill } from '@/core/messages';
import type { SavedAnswer } from '@/core/profile.schema';
import { getProfile } from '@/core/storage/profileStore';
import { getFile } from '@/core/storage/blobStore';
import { deleteLearnedEntry, countLearned, touchLearned } from '@/core/storage/learnStore';
import { markSubmitted } from '@/core/storage/appTracker';
import { logActivity } from '@/core/storage/activityLog';
import { canFill, excluded, resumeTarget } from '@/core/engine/policy';
import {
  getVariants,
  getActiveVariantId,
  type ProfileVariant,
} from '@/core/storage/profileVariants';

import { computeProfileCompleteness } from '@/core/engine/completeness';
import { safeAnswer } from '@/core/engine/memory';
import { isSensitiveLabel } from '@/core/engine/policy';
import { analyzeJobDescription, type JdAnalysis } from '@/core/engine/jdAnalysis';
import { sendToFrame, fileToB64, activeTabId, currentWindowId } from '../lib/messaging';
import { detectPage } from '../lib/detectPage';
import { fetchPageInfo, loadPageContext } from '../lib/pageContext';

import { enrichWithLLM } from '../lib/enrich';
import { recordFillOutcome, type PendingSubmit } from '../lib/fillRecord';

import { useWizard } from './useWizard';
import type { PanelShell } from './usePanelShell';

function preserveEdits(previous: DetectedField[], incoming: DetectedField[]) {
  const manual = new Map(previous.filter((f) => f.source === 'manual').map((f) => [f.uid, f]));
  return incoming.map((f) => {
    const old = manual.get(f.uid);
    if (
      !old ||
      f.existing ||
      excluded(f) ||
      f.kind !== old.kind ||
      (f.frameId ?? 0) !== (old.frameId ?? 0) ||
      JSON.stringify(old.signals) !== JSON.stringify(f.signals)
    )
      return f;
    return { ...f, source: 'manual' as const, value: old.value, confidence: 1 };
  });
}
export type FilledMap = Record<string, { ok: boolean; error?: string }>;

interface Options {
  shell: PanelShell;
  /** Detect resets the panel; a stale cover letter from the previous job must go with it. */
  onClearCoverLetter: () => void;
}

/**
 * Everything about the current page's fill session: detection, the review table's fields,
 * the fill itself, undo, and the learning writes a fill produces.
 *
 * This is one hook rather than several because `detect` resets every piece of it at once —
 * splitting the state across hooks would mean a reset fan-out that could go half-applied
 * and leave the panel showing one job's fields next to another job's status. The wizard is
 * constructed here (not by the caller) so the guard/busy cycle between the two closes
 * inside a single module.
 */
export function useFillSession({ shell, onClearCoverLetter }: Options) {
  const { setBusy, setNotice, setAiError, tabIdRef, windowIdRef, guardRef } = shell;
  // The guard is called through the shell's stable wrapper, never through `shell` itself:
  // depending on the shell object would rebuild every callback below on each render.
  const guardedTab = shell.activeTabGuard;

  const [fields, setFields] = useState<DetectedField[]>([]);
  const latestFields = useRef(fields);
  latestFields.current = fields;
  const [pageRevision, setPageRevision] = useState(0);
  const pageKey = useRef('');
  const [adapterId, setAdapterId] = useState<string | null>(null);
  const [multiStep, setMultiStep] = useState(false);
  const [filledMap, setFilledMap] = useState<FilledMap>({});
  const [duplicate, setDuplicate] = useState<string | null>(null); // "Applied on Jun 15"
  const [threshold, setThreshold] = useState(0.6);
  const [answerBank, setAnswerBank] = useState<SavedAnswer[]>([]);
  const [jobMatch, setJobMatch] = useState<JdAnalysis | null>(null);
  const [aiReady, setAiReady] = useState(false); // llmEnabled AND an API key is saved
  // Multi-resume: list + currently selected resume for this fill session
  const [resumeOptions, setResumeOptions] = useState<{ id: string; label: string }[]>([]);
  const [selectedResumeId, setSelectedResumeId] = useState<string | undefined>(undefined);
  const [learnedCount, setLearnedCount] = useState(0); // answers remembered (shown in header)
  const [completeness, setCompleteness] = useState<number | null>(null);
  const [variants, setVariants] = useState<ProfileVariant[]>([]);
  const [activeVariantId, setActiveVariantId] = useState<string | null>(null);
  // Set after a fill: the job the user can confirm they submitted (success signal, §P6).
  const [pendingSubmit, setPendingSubmit] = useState<PendingSubmit | null>(null);
  const [submitted, setSubmitted] = useState(false);
  // Confirmed submissions on this ATS — null until checked; 0 means first time here.
  const [priorSubmissions, setPriorSubmissions] = useState<number | null>(null);
  // Result of the last section fill (Work Experience / Education), for the post-fill summary.
  const [sections, setSections] = useState<{
    exp: number;
    edu: number;
    expFound: boolean; // section was present on the page (→ warn if present but 0 filled)
    eduFound: boolean;
  } | null>(null);
  const [canUndo, setCanUndo] = useState(false);

  const detectIdRef = useRef(0); // increments each detect() so a slow run can't clobber a newer one
  const [rememberEdits, setRememberEdits] = useState(false);
  // Frames touched by the most recent Fill/Fill&Next/wizard step — lets "Undo last fill"
  // target exactly the frames that were written to. Single-level: cleared after an undo, and
  // replaced (not appended) on the next fill so it never grows unbounded across a session.
  const lastFillFramesRef = useRef<Set<number> | null>(null);

  const thresholdRef = useRef(threshold);
  thresholdRef.current = threshold;

  const rememberFrames = useCallback((frames: Set<number>) => {
    lastFillFramesRef.current = frames;
    setCanUndo(frames.size > 0);
  }, []);

  /** A résumé saved mid-session (e.g. a tailored one) joins the picker immediately. */
  const addResumeOption = useCallback(
    (doc: { id: string; label: string }) => setResumeOptions((prev) => [...prev, doc]),
    [],
  );

  const wizard = useWizard({
    activeTabGuard: guardedTab,
    onBusyChange: setBusy,
    onFramesTouched: rememberFrames,
    pendingUrl: pendingSubmit?.url,
  });
  const { adapterFrameRef } = wizard;
  const resetWizard = wizard.reset;
  const applyWizardStatus = wizard.applyStatus;
  const currentWizardStep = wizard.currentStep;

  // Detect across every frame of the tab (iframe ATSes), tagging each field with its
  // frameId so fills route back to the right frame. Single-frame pages = just frame 0.
  const detect = useCallback(async () => {
    // Tag this run so a slow detect (e.g. LLM enrichment) for a tab the user has since
    // left can't overwrite the newer tab's results (multi-tab race, #switch).
    const previous = latestFields.current;
    const runId = ++detectIdRef.current;
    const stale = () => runId !== detectIdRef.current;

    setBusy(true);
    setNotice(null);
    setAiError(null);
    // Reset per-tab UI state up front so the previous job's data never lingers while we
    // switch tabs (blank → new job), and a stuck wizard flag can't disable Re-detect.
    setFields([]);
    setFilledMap({});
    setSections(null);
    setAdapterId(null);
    setMultiStep(false);
    setDuplicate(null);
    setJobMatch(null);
    onClearCoverLetter();
    resetWizard();
    setPriorSubmissions(null);
    lastFillFramesRef.current = null; // fresh page/tab — the old undo snapshot no longer applies
    setCanUndo(false);

    const noContent = (internal = false) => {
      setNotice(
        internal
          ? 'Open a job application in a website tab. Chrome settings and extension pages cannot be scanned.'
          : 'Open the application questions, then choose Detect. If nothing appears, click the toolbar icon to allow access and refresh the job page.',
      );
      setAdapterId(null);
      setMultiStep(false);
    };
    try {
      const tabId = await activeTabId(windowIdRef.current);
      if (stale()) return;
      tabIdRef.current = tabId;

      const [profile, variant, tab] = await Promise.all([
        getProfile(),
        getActiveVariantId(),
        chrome.tabs.get(tabId),
      ]);
      if (stale()) return;
      const key = JSON.stringify([tabId, tab.url, variant]);
      const reuse = !!tab.url && pageKey.current === key;
      pageKey.current = key;
      setActiveVariantId(variant);
      if (!reuse) {
        setPageRevision((n) => n + 1);
        setPendingSubmit(null);
        setSubmitted(false);
      }
      setThreshold(profile.settings.confidenceThreshold);
      setAnswerBank(profile.answerBank ?? []);
      // Populate resume picker from the multi-doc array
      const resOpts = (profile.documents.resumes ?? []).map((r) => ({
        id: r.id,
        label: r.label || r.filename,
      }));
      setResumeOptions(resOpts);
      setSelectedResumeId(undefined);
      void countLearned().then((n) => {
        if (!stale()) setLearnedCount(n);
      });
      setCompleteness(computeProfileCompleteness(profile).score);
      // Load profile variants for the switcher
      void Promise.all([getVariants(), getActiveVariantId()]).then(([vs, activeId]) => {
        if (!stale()) {
          setVariants(vs);
          setActiveVariantId(activeId);
        }
      });

      const settings = await getPanelPreferences();
      if (stale()) return;
      setRememberEdits(settings.rememberEdits);
      setAiReady(profile.settings.llmEnabled && settings.providerReady);
      // Detect every frame; don't gate on the top frame having a content script — the
      // form may live only inside an iframe (iCIMS). We fail only if NO frame responds (#4).
      if (tab.url?.startsWith('chrome')) {
        noContent(true);
        return;
      }
      const found = await detectPage(tabId);
      if (stale()) return;
      if (!found) {
        if (!tab.url) {
          setNotice(
            'Open a job application in a website tab. Chrome settings and extension pages cannot be scanned. On a job site, click the extension icon to allow access, then choose Detect.',
          );
          return;
        }
        noContent();
        return;
      }
      if (stale()) return; // user switched tabs while we were detecting — abandon this run

      const merged = found.fields;
      adapterFrameRef.current = found.adapterFrame;
      setFilledMap({});
      setSections(null); // clear the previous fill summary
      setAdapterId(found.adapterId);
      setMultiStep(found.multiStep);
      setFields(reuse ? preserveEdits(previous, merged) : merged);
      setDuplicate(null);

      void logActivity(
        'detect',
        location.href,
        found.adapterId ?? 'generic',
        `Detected ${merged.length} fields (${merged.filter((f) => f.mappedKey).length} mapped)`,
        merged.length,
        // Failure to log must not cascade into a second failure to log.
      ).catch(() => {});

      // Fetch page info (company/role/description/url) ONCE and reuse it for progress
      // restore, duplicate detection, the job-match pre-check, and cover-letter drafting.
      const pageInfo = await fetchPageInfo(tabId);

      if (pageInfo) {
        const ctx = await loadPageContext(pageInfo, found.adapterId, profile);
        if (!stale()) {
          setDuplicate(ctx.duplicate);
          setPriorSubmissions(ctx.priorSubmissions);
          setJobMatch(ctx.jobMatch);
        }
      }
    } catch {
      if (!stale()) noContent();
    } finally {
      if (!stale()) setBusy(false);
    }
  }, [
    onClearCoverLetter,
    resetWizard,
    adapterFrameRef,
    setBusy,
    setNotice,
    setAiError,
    tabIdRef,
    windowIdRef,
  ]);

  // Detect once on open. Guard against React StrictMode's double-invoke (#20).
  const didMount = useRef(false);
  useEffect(() => {
    if (didMount.current) return;
    didMount.current = true;
    void (async () => {
      windowIdRef.current = await currentWindowId(); // bind to THIS panel's window first
      void detect();
    })();
  }, [detect, windowIdRef]);

  // Multi-tab: the side panel is a SINGLE instance shared across the window's tabs. Re-detect
  // whenever the user switches to another tab, or the bound tab navigates to a new job (SPA or
  // full load), so the panel always reflects the job the user is looking at — never a stale one.
  // Debounced so rapid tab-flipping only detects the tab they actually land on.
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | undefined;
    const schedule = () => {
      pageKey.current = '';
      if (timer) clearTimeout(timer);
      timer = setTimeout(() => void detect(), 120);
    };
    const onActivated = (info: chrome.tabs.TabActiveInfo) => {
      // onActivated fires for EVERY window; only react to switches in our own window so a
      // second window's panel doesn't rebind us to the wrong tab (#multi-window).
      if (windowIdRef.current != null && info.windowId !== windowIdRef.current) return;
      schedule();
    };
    const onUpdated = (tabId: number, changeInfo: chrome.tabs.TabChangeInfo) => {
      // Only when the tab THIS panel is bound to navigates to a new URL (new job on same tab).
      if (tabId === tabIdRef.current && changeInfo.url) schedule();
    };
    chrome.tabs.onActivated.addListener(onActivated);
    chrome.tabs.onUpdated.addListener(onUpdated);
    return () => {
      if (timer) clearTimeout(timer);
      chrome.tabs.onActivated.removeListener(onActivated);
      chrome.tabs.onUpdated.removeListener(onUpdated);
    };
  }, [detect, tabIdRef, windowIdRef]);

  // Live updates broadcast by the content script during fill / wizard runs.
  useEffect(() => {
    const handler = (
      msg: FromContent | { type: 'EDIT_SAVED'; tabId: number; uid: string },
      sender: chrome.runtime.MessageSender,
    ) => {
      if (msg.type === 'EDIT_SAVED') {
        if (msg.tabId === tabIdRef.current) {
          void countLearned().then(setLearnedCount);
          setFields((fs) =>
            fs.map((f) =>
              f.uid === msg.uid
                ? {
                    ...f,
                    value: null,
                    existing: true,
                    learnedKey: f.memoryKey,
                    reason: 'Remembered on this device',
                  }
                : f,
            ),
          );
        }
        return;
      }
      if (tabIdRef.current != null && sender.tab?.id !== tabIdRef.current) return; // other tab (#5)
      const fid = sender.frameId ?? 0;
      if (msg.type === 'FIELD_FILLED') {
        setFilledMap((m) => ({ ...m, [msg.uid]: { ok: msg.ok, error: msg.error } }));
      } else if (msg.type === 'DETECTED') {
        // Replace this frame's fields, keep other frames'; preserve manual edits (#4).
        setFields((prev) => {
          const others = prev.filter((f) => (f.frameId ?? 0) !== fid);
          const incoming = preserveEdits(
            prev,
            msg.fields.map((f) => ({ ...f, frameId: fid })),
          );
          return [...others, ...incoming];
        });
        if (msg.fields.length && !latestFields.current.length) setNotice(null);
        const changed = latestFields.current.filter(
          (f) =>
            (f.frameId ?? 0) === fid &&
            !msg.fields.some((n) => f.uid === n.uid && f.signals.label === n.signals.label),
        );
        if (changed.length) {
          setFilledMap((old) =>
            Object.fromEntries(
              Object.entries(old).filter(([uid]) => !changed.some((f) => f.uid === uid)),
            ),
          );
          if (changed.some((f) => f.kind === 'file')) setSelectedResumeId(undefined);
        }
        if (msg.adapterId) {
          setAdapterId(msg.adapterId);
          setMultiStep(msg.multiStep);
          adapterFrameRef.current = fid;
        } else if (fid === adapterFrameRef.current) {
          // The adapter frame no longer matches an ATS — clear stale wizard state (#11).
          setAdapterId(null);
          setMultiStep(false);
          adapterFrameRef.current = 0;
        }
      } else if (msg.type === 'STATUS') {
        applyWizardStatus(msg.status);
      }
    };
    chrome.runtime.onMessage.addListener(handler);
    return () => chrome.runtime.onMessage.removeListener(handler);
  }, [adapterFrameRef, applyWizardStatus, tabIdRef, setNotice]);

  const applyResolved = useCallback(
    (target: string | DetectedField, value: string, source: FillSource, confidence = 1) => {
      if (typeof target !== 'string' && (!latestFields.current.includes(target) || !value.trim()))
        return false;
      setFields((fs) =>
        fs.map((f) =>
          (typeof target === 'string' ? f.uid === target : f === target)
            ? { ...f, value, source, confidence }
            : f,
        ),
      );
      return true;
    },
    [],
  );

  const onChange = useCallback(
    (uid: string, value: string) => applyResolved(uid, value, 'manual', 1),
    [applyResolved],
  );

  // Before any action that touches the page, confirm the panel is still bound to the ACTIVE
  // tab. Tab-switch auto-detect keeps these in sync; this guards the race where the user
  // switches tabs right before clicking Fill. Returns the tab id to act on, or null (and
  // kicks off a re-detect of the now-active tab) so a fill can NEVER land on the wrong job.
  const activeTabGuard = useCallback(async (): Promise<number | null> => {
    const active = await activeTabId(windowIdRef.current).catch(() => null);
    if (active == null) return null;
    const tab = await chrome.tabs.get(active).catch(() => null);
    if (
      !tab ||
      tabIdRef.current !== active ||
      pageKey.current !== JSON.stringify([active, tab.url, await getActiveVariantId()])
    ) {
      tabIdRef.current = active;
      setNotice('You switched tabs — re-detecting this page…');
      void detect();
      return null;
    }
    return active;
  }, [detect, setNotice, tabIdRef, windowIdRef]);
  guardRef.current = activeTabGuard;

  const fillAll = useCallback(async () => {
    setBusy(true);
    try {
      const revision = detectIdRef.current;
      const tabId = await guardedTab();
      if (tabId == null) return;
      const profile = await getProfile();

      if ((await getActiveVariantId()) !== activeVariantId) {
        setNotice('The active profile changed. Detect again to review the correct answers.');
        return;
      }
      const resumeField = resumeTarget(fields);
      let attachedResume = false;
      const resumeBlobId = profile.documents.resumes.find((r) => r.id === selectedResumeId)?.blobId;
      if (resumeField && resumeBlobId) {
        const file = await getFile(resumeBlobId);
        if (file) {
          const b64 = await fileToB64(file);
          const response = await sendToFrame(tabId, resumeField.frameId ?? 0, {
            type: 'FILL_FILE',
            uid: resumeField.uid,
            filename: file.name,
            mime: file.type,
            b64,
          });
          attachedResume = response?.type === 'FIELD_FILLED' && response.ok;
        }
      }

      if (revision !== detectIdRef.current) return;
      if (selectedResumeId)
        setNotice(
          attachedResume
            ? 'Résumé attached. Check the upload on the page.'
            : 'Could not verify the résumé. Attach it on the page.',
        );
      if (attachedResume) {
        setSelectedResumeId(undefined);
        setFields((current) =>
          current.map((f) => (f === resumeField ? { ...f, existing: true } : f)),
        );
        await new Promise((r) => setTimeout(r, 1200));
        if ((await guardedTab()) !== tabId) return;
      }

      if (revision !== detectIdRef.current) return;
      // 2) everything else, grouped per frame.
      const byFrame = new Map<number, ResolvedFill[]>();
      for (const f of fields) {
        if (!canFill(f, thresholdRef.current) || !f.value) continue;
        const fid = f.frameId ?? 0;
        const list = byFrame.get(fid) ?? [];
        list.push({ uid: f.uid, value: f.value, reviewedLabel: f.signals.label });
        byFrame.set(fid, list);
      }
      const results: FilledMap = {};
      await Promise.all(
        Array.from(byFrame, async ([fid, list]) => {
          const r = await sendToFrame(tabId, fid, { type: 'FILL', fields: list }).catch(() => null);
          for (const { uid } of list)
            results[uid] = (r?.type === 'FILL_RESULT' && r.results[uid]) || {
              ok: false,
              error: 'Could not verify. Check the page.',
            };
        }),
      );
      if (revision !== detectIdRef.current || tabIdRef.current !== tabId) return;
      setFilledMap(results);
      setFields((current) =>
        current.map((f) =>
          fields.includes(f) && results[f.uid]?.ok ? { ...f, existing: true, value: null } : f,
        ),
      );
      rememberFrames(
        new Set(
          [...byFrame]
            .filter(([, list]) => list.some((r) => results[r.uid]?.ok))
            .map(([fid]) => fid),
        ),
      );
      if (!Object.values(results).some((r) => r.ok) && !attachedResume) return;

      // An answer that just filled a field has proved itself useful; eviction goes by last
      // use, so this is what keeps a long-serving answer from being dropped for a recent one.
      void touchLearned(
        fields
          .filter((f) => results[f.uid]?.ok && f.source === 'learned' && f.learnedKey)
          .map((f) => f.learnedKey!),
        // Bookkeeping only — losing a timestamp must never cost the user their fill.
      ).catch(() => {});

      // Application tracker + progress cleanup, keyed to THIS job's URL so clearing one
      // job's saved progress never wipes another open tab's job (#multitab).
      try {
        const pending = await recordFillOutcome({
          tabId,
          fields,
          rememberEdits,
          adapterId,
          step: currentWizardStep(),
          threshold: thresholdRef.current,
          filled: results,
        });
        if (pending && revision === detectIdRef.current) {
          setPendingSubmit(pending);
          setSubmitted(false);
        }
      } catch {
        /* page info extraction failed — non-critical */
      }
    } catch {
      setNotice('Fill interrupted. Check the page before trying again.');
    } finally {
      setBusy(false);
    }
  }, [
    fields,
    adapterId,
    selectedResumeId,
    activeVariantId,
    rememberEdits,
    guardedTab,
    rememberFrames,
    setNotice,
    currentWizardStep,
    setBusy,
    tabIdRef,
  ]);

  // "Undo last fill" — restores every field touched by the most recent Fill/Fill&Next/wizard
  // step to its pre-fill value. Single-level: once used (or once a new Fill/detect happens),
  // there's nothing left to undo. Best-effort per field — a handful of custom controls (e.g.
  // some custom dropdowns) may not be perfectly revertible, so we report how many actually
  // reverted rather than promising all-or-nothing.
  const undoLastFill = useCallback(async () => {
    const frames = lastFillFramesRef.current;
    if (!frames || frames.size === 0) return;
    setBusy(true);
    try {
      const tabId = await activeTabGuard();
      if (tabId == null) return;
      let reverted = 0;
      let skipped = 0;
      for (const fid of frames) {
        try {
          const r = await sendToFrame(tabId, fid, { type: 'REVERT_FILL' });
          if (r.type === 'REVERT_RESULT') {
            reverted += r.reverted;
            skipped += r.skipped;
          }
        } catch {
          /* frame gone / port closed — continue with the others */
        }
      }
      lastFillFramesRef.current = null; // single-level — nothing left to undo after this
      setCanUndo(false);
      setNotice(
        reverted > 0
          ? `Undid ${reverted} field${reverted === 1 ? '' : 's'}.${skipped > 0 ? ` (${skipped} couldn't be reverted automatically.)` : ''}`
          : "Nothing could be undone automatically — you'll need to clear those fields by hand.",
      );
      void detect(); // reflect the reverted values in the review table
    } finally {
      setBusy(false);
    }
  }, [activeTabGuard, detect, setBusy, setNotice]);

  const analyzeMatch = useCallback(async () => {
    setBusy(true);
    try {
      const tabId = await guardedTab();
      if (tabId == null) return;
      const info = await sendToFrame(tabId, 0, { type: 'GET_PAGE_INFO' }).catch(() => null);
      const description = info?.type === 'PAGE_INFO' ? info.description : '';
      if (description) {
        const profile = await getProfile();
        const result = analyzeJobDescription(description, profile);
        if (tabIdRef.current === tabId) setJobMatch(result); // ignore if user switched tabs
      }
    } finally {
      setBusy(false);
    }
  }, [guardedTab, setBusy, tabIdRef]);

  // Saving to the profile is explicit and independent of local edit memory.
  const saveToAnswerBank = async (question: string, answer: string) => {
    if (!question || isSensitiveLabel(question) || !safeAnswer(answer)) {
      setNotice('This answer cannot be saved to the profile.');
      return;
    }
    try {
      if ((await getActiveVariantId()) !== activeVariantId) {
        setNotice('The profile changed. Detect again before saving.');
        return;
      }
      const profile = await getProfile();
      const match = profile.answerBank.find(
        (a) => a.questionPattern.trim().toLowerCase() === question.trim().toLowerCase(),
      );
      const updatedBank = match
        ? profile.answerBank.map((a) => (a.id === match.id ? { ...a, answer } : a))
        : [
            ...profile.answerBank,
            { id: crypto.randomUUID(), questionPattern: question, answer, tags: [] },
          ];
      const { saveProfile } = await import('@/core/storage/profileStore');
      await saveProfile({ ...profile, answerBank: updatedBank });
      setAnswerBank(updatedBank);
      setNotice('Saved to your profile answer bank.');
    } catch {
      setNotice('Could not save this answer. Complete and save your profile first.');
    }
  };

  const confirmSubmitted = async () => {
    if (!pendingSubmit) return;
    try {
      if (!(await markSubmitted(pendingSubmit.url))) throw new Error('Application unavailable');
      setSubmitted(true);
    } catch {
      setNotice('Could not save the submission. Please try again.');
    }
  };
  const forgetAnswer = async (field: DetectedField) => {
    const key = field.learnedKey;
    if (!key?.startsWith('manual/')) return;
    try {
      await deleteLearnedEntry(key);
      setFields((fs) =>
        fs.map((f) =>
          f.learnedKey === key
            ? {
                ...f,
                learnedKey: undefined,
                reason: undefined,
                value: null,
                source: 'none',
                confidence: 0,
              }
            : f,
        ),
      );
      setLearnedCount(await countLearned());
      setNotice('Forgot this answer. Existing page values and tracker history are unchanged.');
    } catch {
      setNotice('Could not forget this answer. Please retry in Training.');
    }
  };
  const onCommit = async (field: DetectedField, value: string) => {
    if (!rememberEdits || !field.memoryKey || excluded(field) || !value.trim()) return false;
    const r = await sendEdit({
      type: 'REMEMBER_EDIT',
      key: field.memoryKey,
      value,
      uid: field.uid,
    }).catch(() => null);
    if (r?.saved) {
      setLearnedCount(await countLearned());
      setFields((fs) =>
        fs.map((f) =>
          f.uid === field.uid && f.memoryKey === field.memoryKey
            ? { ...f, learnedKey: field.memoryKey }
            : f,
        ),
      );
    }
    return !!r?.saved;
  };
  const toggleRemember = async (enabled: boolean) => {
    // The switch reflects the click immediately. Lock actions until storage and
    // the page agree on whether edits may be remembered.
    setRememberEdits(enabled);
    setBusy(true);
    try {
      await chrome.storage.local.set({ rememberEdits: enabled });
    } catch {
      setRememberEdits(rememberEdits);
      setBusy(false);
      setNotice('Unable to update answer memory. The previous setting is still active.');
      return;
    }
    await detect();
  };
  const mapWithAI = async () => {
    if (!aiReady) return;
    setBusy(true);
    try {
      const patches = await enrichWithLLM(fields);
      setFields((fs) =>
        fs.map((f) => {
          const p = patches.get(f.uid);
          return p && fields.includes(f) && !f.existing && !f.value && f.source !== 'manual'
            ? {
                ...f,
                mappedKey: p.key,
                value: p.value,
                confidence: p.confidence,
                source: 'llm',
                reason: 'AI suggestion. Review before using.',
              }
            : f;
        }),
      );
      if (!patches.size) setNotice('No new AI suggestions.');
    } catch {
      setNotice('AI could not map the questions. Check Settings.');
    } finally {
      setBusy(false);
    }
  };

  return {
    rememberEdits,
    toggleRemember,
    mapWithAI,
    fields,
    adapterId,
    multiStep,
    filledMap,
    duplicate,
    threshold,
    answerBank,
    jobMatch,
    aiReady,
    resumeOptions,
    selectedResumeId,
    setSelectedResumeId,
    addResumeOption,
    learnedCount,
    completeness,
    variants,
    activeVariantId,
    setActiveVariantId,
    pendingSubmit,
    submitted,
    priorSubmissions,
    sections,
    canUndo,
    pageRevision,
    // actions
    detect,
    fillAll,
    undoLastFill,
    analyzeMatch,
    applyResolved,
    onChange,
    forgetAnswer,
    onCommit,
    saveToAnswerBank,
    confirmSubmitted,
    wizard,
  };
}
