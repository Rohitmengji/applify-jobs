import { useCallback, useEffect, useRef, useState } from 'react';
import type { DetectedField, FillSource } from '@/core/types';
import type { FromContent, ResolvedFill } from '@/core/messages';
import type { ProfileKey, SavedAnswer } from '@/core/profile.schema';
import { getProfile } from '@/core/storage/profileStore';
import { getFile } from '@/core/storage/blobStore';
import { recordLearned, countLearned, touchLearned } from '@/core/storage/learnStore';
import { markSubmitted } from '@/core/storage/appTracker';
import { logActivity } from '@/core/storage/activityLog';
import { saveFillProgress, loadFillProgress } from '@/core/storage/fillProgress';
import {
  getVariants,
  getActiveVariantId,
  type ProfileVariant,
} from '@/core/storage/profileVariants';
import { learnableEntries } from '@/core/engine/learn';
import { computeProfileCompleteness } from '@/core/engine/completeness';
import { findDuplicateAnswer } from '@/core/llm/answerBank';
import { analyzeJobDescription, type JdAnalysis } from '@/core/engine/jdAnalysis';
import { sendToFrame, fileToB64, activeTabId, currentWindowId } from '../lib/messaging';
import { detectPage } from '../lib/detectPage';
import { fetchPageInfo, loadPageContext } from '../lib/pageContext';
import { findCoverLetterField, autoDraftCoverLetter } from '../lib/autoCoverLetter';
import { enrichWithLLM } from '../lib/enrich';
import { recordFillOutcome, verifyFilledValues, type PendingSubmit } from '../lib/fillRecord';
import { questionText, isSensitiveField } from '../lib/ui';
import { useWizard } from './useWizard';
import type { PanelShell } from './usePanelShell';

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
  const committedRef = useRef<Map<string, string>>(new Map()); // uid → last value auto-saved
  // Learn entries from the last bulk fill, held until the user confirms they submitted.
  const pendingLearnRef = useRef<{ fingerprint: string; key: ProfileKey | null; value: string }[]>(
    [],
  );
  // Frames touched by the most recent Fill/Fill&Next/wizard step — lets "Undo last fill"
  // target exactly the frames that were written to. Single-level: cleared after an undo, and
  // replaced (not appended) on the next fill so it never grows unbounded across a session.
  const lastFillFramesRef = useRef<Set<number> | null>(null);

  // fillAll's post-fill block reads these, but re-creating the callback whenever they
  // change would rebuild it on every FIELD_FILLED broadcast mid-fill. Refs keep the
  // callback stable while still reading what the fill actually produced.
  const filledMapRef = useRef(filledMap);
  filledMapRef.current = filledMap;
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
    setPendingSubmit(null);
    setSubmitted(false);
    setPriorSubmissions(null);
    pendingLearnRef.current = [];
    committedRef.current.clear();
    lastFillFramesRef.current = null; // fresh page/tab — the old undo snapshot no longer applies
    setCanUndo(false);

    const noContent = () => {
      setNotice(
        'No form fields found. Try: 1) Click the OneClick Apply icon in the toolbar (re-grants access), then click Detect again. 2) Make sure the form is visible on the page. 3) If prompted for permission, click Allow.',
      );

      setAdapterId(null);
      setMultiStep(false);
    };
    try {
      const tabId = await activeTabId(windowIdRef.current);
      tabIdRef.current = tabId;

      const profile = await getProfile();
      setThreshold(profile.settings.confidenceThreshold);
      setAnswerBank(profile.answerBank ?? []);
      // Populate resume picker from the multi-doc array
      const resOpts = (profile.documents.resumes ?? []).map((r) => ({
        id: r.id,
        label: r.label || r.filename,
      }));
      setResumeOptions(resOpts);
      setSelectedResumeId(profile.documents.defaultResumeId ?? resOpts[0]?.id);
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

      // AI features are only usable when the user enabled them AND saved an API key.
      // Surface that up front so the AI buttons don't fail silently later (see render).
      const { llmApiKey = '' } = await chrome.storage.local.get('llmApiKey');
      const aiUsable = profile.settings.llmEnabled && !!llmApiKey;
      setAiReady(aiUsable);

      // Detect every frame; don't gate on the top frame having a content script — the
      // form may live only inside an iframe (iCIMS). We fail only if NO frame responds (#4).
      const found = await detectPage(tabId);
      if (!found) {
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
      setFields(merged);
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
        // Restore saved fill progress (if the user revisits after a crash), then snapshot.
        try {
          const saved = await loadFillProgress(pageInfo.url);
          if (saved) {
            const savedMap = new Map(saved.fields.map((f) => [f.uid, f]));
            setFields((prev) =>
              prev.map((f) => {
                const s = savedMap.get(f.uid);
                if (s?.value && !f.value)
                  return { ...f, value: s.value, source: 'manual' as FillSource };
                return f;
              }),
            );
          }
          void saveFillProgress(pageInfo.url, merged);
        } catch {
          /* non-critical */
        }

        const ctx = await loadPageContext(pageInfo, found.adapterId, profile);
        if (!stale()) {
          setDuplicate(ctx.duplicate);
          setPriorSubmissions(ctx.priorSubmissions);
          setJobMatch(ctx.jobMatch);
        }
      }

      // Apply LLM mappings — wrapped in try/catch so LLM failures don't wipe fields
      try {
        const patches = await enrichWithLLM(merged);
        if (!stale() && patches.size > 0) {
          setFields((prev) =>
            prev.map((f) => {
              if (f.source === 'manual') return f;
              const p = patches.get(f.uid);
              return p
                ? {
                    ...f,
                    mappedKey: p.key,
                    source: 'llm' as FillSource,
                    confidence: p.confidence,
                    value: p.value,
                  }
                : f;
            }),
          );
        }
      } catch {
        // LLM enrichment failed (no key, network error) — continue with deterministic results
      }

      // Auto-generate a cover letter for an empty cover-letter box. Requires a saved API
      // key (aiUsable), not just llmEnabled, so we don't fire a call that will 401.
      if (aiUsable && pageInfo) {
        const target = findCoverLetterField(merged);
        if (target) {
          const text = await autoDraftCoverLetter(pageInfo);
          if (text && !stale()) {
            setFields((prev) =>
              prev.map((f) =>
                f.uid === target.uid
                  ? {
                      ...f,
                      value: text,
                      source: 'llm' as FillSource,
                      confidence: 0.85,
                      reason: 'AI-generated cover letter tailored to job',
                    }
                  : f,
              ),
            );
          }
        }
      }
    } catch {
      noContent();
    } finally {
      setBusy(false);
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
    const handler = (msg: FromContent, sender: chrome.runtime.MessageSender) => {
      if (tabIdRef.current != null && sender.tab?.id !== tabIdRef.current) return; // other tab (#5)
      const fid = sender.frameId ?? 0;
      if (msg.type === 'FIELD_FILLED') {
        setFilledMap((m) => ({ ...m, [msg.uid]: { ok: msg.ok, error: msg.error } }));
      } else if (msg.type === 'DETECTED') {
        // Replace this frame's fields, keep other frames'; preserve manual edits (#4).
        setFields((prev) => {
          const manual = new Map(prev.filter((f) => f.source === 'manual').map((f) => [f.uid, f]));
          const others = prev.filter((f) => (f.frameId ?? 0) !== fid);
          const incoming = msg.fields.map((f) => ({ ...(manual.get(f.uid) ?? f), frameId: fid }));
          return [...others, ...incoming];
        });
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
  }, [adapterFrameRef, applyWizardStatus, tabIdRef]);

  const applyResolved = useCallback(
    (uid: string, value: string, source: FillSource, confidence = 1) => {
      setFields((fs) => fs.map((f) => (f.uid === uid ? { ...f, value, source, confidence } : f)));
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
    if (tabIdRef.current !== active) {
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
      const tabId = await guardedTab();
      if (tabId == null) return;
      const profile = await getProfile();

      // 1) résumé first, routed to the frame that owns the file field.
      // Look for explicitly mapped resume fields OR any file input (most file inputs on
      // job applications ARE resume uploads).
      const resumeField =
        fields.find((f) => f.mappedKey === 'documents.resume') ??
        fields.find((f) => f.kind === 'file'); // fallback: first file input = resume
      let attachedResume = false;
      // Resolve the blob to attach: use the side-panel-selected resume (multi-doc) first,
      // then fall back to the default, then to legacy resumeBlobId (migration compat).
      const pickId = selectedResumeId ?? profile.documents.defaultResumeId;
      const resumeDoc = profile.documents.resumes?.find((r) => r.id === pickId);
      const resumeBlobId = resumeDoc?.blobId ?? profile.documents.resumeBlobId;
      if (resumeField && resumeBlobId) {
        const file = await getFile(resumeBlobId);
        if (file) {
          const b64 = await fileToB64(file);
          await sendToFrame(tabId, resumeField.frameId ?? 0, {
            type: 'FILL_FILE',
            uid: resumeField.uid,
            filename: file.name,
            mime: file.type,
            b64,
          });
          attachedResume = true;
        }
      }

      // Let a résumé-parse prefill settle before filling the rest, so our values win (§25, #18).
      if (attachedResume) await new Promise((r) => setTimeout(r, 1200));

      // 2) everything else, grouped per frame.
      const byFrame = new Map<number, ResolvedFill[]>();
      for (const f of fields) {
        if (f.value == null || f.mappedKey === 'documents.resume') continue;
        const fid = f.frameId ?? 0;
        const list = byFrame.get(fid) ?? [];
        list.push({ uid: f.uid, value: f.value });
        byFrame.set(fid, list);
      }
      for (const [fid, list] of byFrame) {
        await sendToFrame(tabId, fid, { type: 'FILL', fields: list });
      }
      // Remember exactly which frames this Fill touched, so "Undo last fill" can target
      // them precisely (and nothing else) — replaces any previous snapshot (single-level).
      rememberFrames(new Set(byFrame.keys()));

      // 3) repeatable sections (Work Experience / Education). Routed to the adapter frame;
      // a no-op on ATSs without a section spec. Bounded + timeout-guarded in the content
      // script, so this can't hang the fill. Best-effort — don't block the rest on it.
      try {
        const r = await sendToFrame(tabId, adapterFrameRef.current, { type: 'FILL_SECTIONS' });
        if (r.type === 'SECTIONS_RESULT') {
          setSections({
            exp: r.experience,
            edu: r.education,
            expFound: r.expFound,
            eduFound: r.eduFound,
          });
        }
      } catch {
        /* section fill failed / port closed — non-critical */
      }

      // Learning engine: remember how the user resolved custom/corrected fields so the
      // next form with that field auto-fills (source 'learned') without re-asking. Skip
      // fields already auto-saved on blur this session (committedRef) so their `uses` count
      // isn't double-incremented by this Fill.
      const notYetLearned = fields.filter(
        (f) => committedRef.current.get(f.uid) !== (f.value ?? '').trim(),
      );
      // Success-gated: a bulk fill is a *guess* until the user actually submits it. Writing
      // these now is how the store fills up with values nobody ever reviewed — which then
      // auto-fill confidently on the next form. Held until "Mark as submitted". Fields the
      // user edited by hand are already learned on blur (onCommit); those are reviewed by
      // definition and don't wait.
      pendingLearnRef.current = learnableEntries(notYetLearned, await getProfile());

      // An answer that just filled a field has proved itself useful; eviction goes by last
      // use, so this is what keeps a long-serving answer from being dropped for a recent one.
      void touchLearned(
        fields.filter((f) => f.source === 'learned' && f.learnedKey).map((f) => f.learnedKey!),
        // Bookkeeping only — losing a timestamp must never cost the user their fill.
      ).catch(() => {});

      // Application tracker + progress cleanup, keyed to THIS job's URL so clearing one
      // job's saved progress never wipes another open tab's job (#multitab).
      try {
        const pending = await recordFillOutcome({
          tabId,
          fields,
          adapterId,
          step: currentWizardStep(),
          threshold: thresholdRef.current,
          filled: filledMapRef.current,
        });
        if (pending) {
          setPendingSubmit(pending);
          setSubmitted(false);
        }
      } catch {
        /* page info extraction failed — non-critical */
      }

      // Post-fill verification: after a delay, read back DOM values to detect fills that
      // silently reverted (React re-render, framework override). Non-blocking; just warns.
      const filledUids = fields
        .filter((f) => f.value != null && f.kind !== 'file')
        .map((f) => f.uid);
      if (filledUids.length > 0 && tabIdRef.current != null) {
        const verifyTabId = tabIdRef.current;
        setTimeout(async () => {
          try {
            const rowErrors = await verifyFilledValues(verifyTabId, filledUids);
            if (Object.keys(rowErrors).length > 0) {
              setFilledMap((m) => ({ ...m, ...rowErrors }));
            }
          } catch {
            /* frame gone or extension reloaded — non-critical */
          }
        }, 1500);
      }
    } finally {
      setBusy(false);
    }
  }, [
    fields,
    adapterId,
    selectedResumeId,
    guardedTab,
    rememberFrames,
    adapterFrameRef,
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

  // Save an AI-drafted answer to the answer bank so it's reused next time.
  const saveToAnswerBank = useCallback(async (question: string, answer: string) => {
    if (!question || !answer) return;
    const profile = await getProfile();
    const already = profile.answerBank.some(
      (a) => a.questionPattern.toLowerCase() === question.toLowerCase(),
    );
    if (already) return;

    // Dedup: if a near-identical question already exists, update its answer instead of
    // creating a duplicate entry. This keeps the bank clean across slight label variants.
    const dup = findDuplicateAnswer(question, profile.answerBank, 0.85);
    let updatedBank;
    if (dup) {
      // Merge: update the existing entry's answer (latest wins)
      updatedBank = profile.answerBank.map((a) => (a.id === dup.id ? { ...a, answer } : a));
    } else {
      const entry = {
        id: crypto.randomUUID(),
        questionPattern: question,
        answer,
        tags: [],
      };
      updatedBank = [...profile.answerBank, entry];
    }
    const updated = { ...profile, answerBank: updatedBank };
    const { saveProfile } = await import('@/core/storage/profileStore');
    await saveProfile(updated);
    setAnswerBank(updated.answerBank);
  }, []);

  // The user confirms they submitted. This is the extension's only evidence that a fill was
  // actually right, so it's what promotes the tracker entry and commits the held learn
  // entries from that fill (§P5/P6).
  const confirmSubmitted = useCallback(async () => {
    if (!pendingSubmit) return;
    setSubmitted(true);
    try {
      await markSubmitted(pendingSubmit.url);
      if (pendingLearnRef.current.length) {
        await recordLearned(pendingLearnRef.current, adapterId, 'engine');
        pendingLearnRef.current = [];
        setLearnedCount(await countLearned());
      }
    } catch {
      /* non-critical — the tracker/learn store is best-effort */
    }
  }, [pendingSubmit, adapterId]);

  // Persist a user's answer/edit the MOMENT they commit it (blur after typing, or picking a
  // dropdown/checkbox), so it's reused on future forms even if they never click "Fill all".
  // - Learned store: every committed field (structured or custom) → auto-fills next time.
  // - Answer bank: free-text questions → reusable saved answers.
  // Protected/blank/search fields are filtered inside learnableEntries. Wizard steps are
  // covered too: an edit on step 1 is saved on blur, before the user ever advances.
  const onCommit = useCallback(
    async (field: DetectedField, value: string): Promise<boolean> => {
      const v = (value ?? '').trim();
      if (!v) return false;
      if (committedRef.current.get(field.uid) === v) return false; // already saved this exact value
      committedRef.current.set(field.uid, v);

      const edited: DetectedField = { ...field, value: v, source: 'manual' };
      let learned = false;
      try {
        const entries = learnableEntries([edited], await getProfile());
        if (entries.length) {
          // If this field was pre-filled from a learned answer, the edit is a *correction*:
          // the entry that produced the wrong value has to go, or it keeps fuzzy-matching
          // future forms and the user re-corrects it on every application.
          const superseded = field.learnedKey ? [field.learnedKey] : [];
          await recordLearned(entries, adapterId, 'user', superseded);
          setLearnedCount(await countLearned()); // reflect the newly-remembered answer live
          learned = true;
        }
      } catch {
        /* non-critical */
      }

      const isFreeText =
        field.mappedKey === 'freeText' ||
        field.mappedKey === 'documents.coverLetter' ||
        (field.mappedKey === null && (field.kind === 'textarea' || field.kind === 'text'));
      const label = questionText(field);
      // Only bank substantial free-text answers (short/structured values live in the learned
      // store, not the answer bank). saveToAnswerBank de-dups by question.
      // A protected disclosure is never banked: banking it would resurface it as a suggested
      // answer on every future form, which is the opposite of leaving it to the user.
      if (isFreeText && !isSensitiveField(field) && label.length >= 5 && v.length >= 15) {
        await saveToAnswerBank(label, v);
        learned = true;
      }
      return learned;
    },
    [adapterId, saveToAnswerBank],
  );

  return {
    // state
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
    // actions
    detect,
    fillAll,
    undoLastFill,
    analyzeMatch,
    applyResolved,
    onChange,
    onCommit,
    saveToAnswerBank,
    confirmSubmitted,
    wizard,
  };
}
