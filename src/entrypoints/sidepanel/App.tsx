import { useEffect, useState } from 'react';
import { switchVariant } from '@/core/storage/profileVariants';
import { usePanelShell } from './hooks/usePanelShell';
import { useFillSession } from './hooks/useFillSession';
import { useLlmDrafting } from './hooks/useLlmDrafting';
import { useTailoredResume } from './hooks/useTailoredResume';
import { useCoverLetter } from './hooks/useCoverLetter';
import { StatusBar } from './components/StatusBar';
import { ReviewTable } from './components/ReviewTable';
import { FillButton } from './components/FillButton';
import { JobMatchCard } from './components/JobMatchCard';
import { WizardBanners } from './components/WizardBanners';
import { SessionNotices } from './components/SessionNotices';
import { AiToolsDrawer } from './components/AiToolsDrawer';
import { PreFillFooter } from './components/PreFillFooter';
import { resumeTarget } from '@/core/engine/policy';
import { fillTier } from './lib/ui';

export function App() {
  const shell = usePanelShell();
  const { busy, setBusy, notice, setNotice, aiError, setAiError } = shell;
  const [showReport, setShowReport] = useState(false);
  const [showTools, setShowTools] = useState(false); // secondary AI tools drawer (footer)

  // Cover letter is constructed before the session because `detect` clears it, and after
  // the shell because it needs the tab guard — see usePanelShell for why that works.
  const { coverLetter, genCoverLetter, clearCoverLetter } = useCoverLetter({
    onError: setAiError,
    activeTabGuard: shell.activeTabGuard,
    currentTabId: shell.currentTabId,
    onBusyChange: setBusy,
  });

  const session = useFillSession({ shell, onClearCoverLetter: clearCoverLetter });
  const { fields, filledMap, adapterId, multiStep, detect, fillAll, wizard } = session;
  const target = resumeTarget(fields);
  const locked = busy || wizard.isRunning;

  const {
    tailored,
    tailorBusy,
    tailorResume,
    downloadTailored,
    attachTailored,
    saveTailoredToResumes,
    dismissTailored,
  } = useTailoredResume({
    fields,
    activeTabGuard: shell.activeTabGuard,
    currentTabId: shell.currentTabId,
    selectedResumeId: session.selectedResumeId,
    onNotice: setNotice,
    onResumeSaved: session.addResumeOption,
  });

  useEffect(() => dismissTailored(), [session.pageRevision, dismissTailored]);
  const { onDraft, draftAllAnswers, hasDraftable } = useLlmDrafting({
    fields,
    activeTabGuard: shell.activeTabGuard,
    applyResolved: session.applyResolved,
    onBusyChange: setBusy,
    setAiError,
  });

  // Post-fill summary derived from live FIELD_FILLED broadcasts + the section result.
  const okCount = Object.values(filledMap).filter((f) => f.ok).length;
  const failCount = Object.values(filledMap).filter((f) => !f.ok).length;
  const showSummary = okCount + failCount > 0 || session.sections !== null;

  // Required fields the user still hasn't given a value — surfaced as a pre-submit warning
  // so a real applicant doesn't hit "Fill" and then get the form rejected on the page for a
  // blank mandatory field they never saw. Files are excluded (the résumé attaches on Fill).
  const requiredEmpty = fields.filter(
    (f) =>
      !f.existing && f.signals.required && f.kind !== 'file' && (f.value == null || f.value === ''),
  );

  // What the extension is about to do, in the user's terms — shown before they click Fill so
  // nothing is written to their page that they haven't already seen a plain summary of.
  const plan = fields.reduce(
    (acc, f) => {
      if (f.existing || f.kind === 'file') return acc;
      const tier = fillTier(f, session.threshold);
      if (tier === 'sensitive') acc.sensitive++;
      else if (tier === 'input') acc.input++;
      else acc.fill++;
      return acc;
    },
    { fill: 0, input: 0, sensitive: 0 },
  );

  // Adapter-fallback diagnostic (churn-reduction #2): we recognize this ATS (adapterId is
  // set — the tenant matched a known domain/pattern) but almost nothing actually resolved
  // via the tuned adapter, meaning the page's real markup doesn't match what the adapter
  // expects (a tenant redesign, a non-standard build) and everything fell through to the
  // generic heuristic/LLM layers. Silent fallback is the #1 "it just doesn't work" churn
  // moment — name it instead of leaving the user to guess.
  const adapterMappedCount = fields.filter((f) => f.source === 'adapter').length;
  const adapterFallback =
    adapterId != null && fields.length >= 4 && adapterMappedCount / fields.length < 0.25 && !busy;

  // Generated output lives inside the collapsed tools drawer — open it so it isn't hidden.
  useEffect(() => {
    if (coverLetter || tailored || showReport) setShowTools(true);
  }, [coverLetter, tailored, showReport]);

  // --- Keyboard shortcuts (power-user speed + accessibility) ---
  useEffect(() => {
    const handler = (e: KeyboardEvent) => {
      const mod = e.ctrlKey || e.metaKey;
      if (!mod) return;
      switch (e.key.toLowerCase()) {
        case 'd': // Ctrl/Cmd+D → Detect
          if (!e.shiftKey && !locked) {
            e.preventDefault();
            detect();
          }
          break;
      }
    };
    document.addEventListener('keydown', handler);
    return () => document.removeEventListener('keydown', handler);
  }, [detect, locked]);

  return (
    <div className="review-panel h-full overflow-y-auto bg-slate-900 text-sm text-slate-100">
      <StatusBar
        adapterId={adapterId}
        count={fields.length}
        busy={locked}
        learnedCount={session.learnedCount}
        completeness={session.completeness}
        variants={session.variants}
        activeVariantId={session.activeVariantId}
        onSwitchVariant={async (id) => {
          const profile = await switchVariant(id);
          if (profile) {
            session.setActiveVariantId(id || null);
            detect(); // re-detect with the new profile
          }
        }}
        onRedetect={detect}
      />

      <main>
        <div className="mx-3 my-2 rounded-lg border border-slate-700 bg-slate-800 p-3 text-xs">
          <label className="flex items-center gap-2 font-medium text-slate-100">
            <input
              type="checkbox"
              checked={session.rememberEdits}
              disabled={locked}
              onChange={(e) => void session.toggleRemember(e.target.checked)}
            />
            <span className="flex-1">Remember my answers on this device</span>
          </label>
          <details className="mt-1 text-slate-300">
            <summary className="text-indigo-200">
              {session.rememberEdits
                ? 'On · Review or forget in Training'
                : 'Off · How memory works'}
            </summary>
            <p className="mt-2">
              Reuse matching answers from detected applications and panel edits in this profile.
              Sensitive questions are skipped. The local tracker also keeps verified answers while
              memory is on. Turning it off pauses reuse without deleting history.
            </p>
          </details>
          {session.aiReady &&
            fields.some(
              (f) => !f.value && !f.existing && fillTier(f) === 'input' && f.kind !== 'file',
            ) && (
              <button
                disabled={locked}
                className="mt-2 text-indigo-300 underline"
                onClick={() => void session.mapWithAI()}
              >
                Send unanswered questions to AI for suggestions
              </button>
            )}
        </div>
        <WizardBanners
          status={wizard.status}
          crossStep={wizard.crossStep}
          onDismissCrossStep={(uid) => void wizard.dismissCrossStep(uid)}
        />

        <SessionNotices
          duplicate={session.duplicate}
          adapterId={adapterId}
          priorSubmissions={session.priorSubmissions}
          adapterFallback={adapterFallback}
          onReportSite={() => setShowReport(true)}
          okCount={okCount}
          failCount={failCount}
          sections={session.sections}
          showSummary={showSummary}
          busy={busy}
          hasFields={plan.fill > 0 || !!(target && session.selectedResumeId)}
        />

        {/* A notice only takes over the panel when there is genuinely nothing to show.
            Transient messages (undo result, save confirmation, tab switch) used to replace
            the whole review table, hiding every field at the moment the user needed to
            check them. */}
        {busy && !fields.length ? (
          <p role="status" className="p-6 text-center">
            Looking for application fields…
          </p>
        ) : notice && fields.length === 0 ? (
          <div
            role="status"
            className="mx-3 my-5 rounded-lg border border-slate-700 p-4 text-sm leading-relaxed text-slate-200"
          >
            {notice}
          </div>
        ) : (
          <>
            {notice && (
              <div className="mx-3 mt-2 flex shrink-0 items-start gap-2 rounded-lg border border-slate-600 bg-slate-800 px-3 py-2 text-[11px] text-slate-300">
                <span role="status" className="flex-1">
                  {notice}
                </span>
                <button
                  onClick={() => setNotice(null)}
                  aria-label="Dismiss message"
                  className="shrink-0 text-slate-500 transition hover:text-slate-300"
                >
                  ✕
                </button>
              </div>
            )}
            <ReviewTable
              aiReady={session.aiReady}
              resumePicker={
                target && session.resumeOptions.length
                  ? {
                      field: target,
                      options: session.resumeOptions,
                      selected: session.selectedResumeId,
                      onSelect: session.setSelectedResumeId,
                      disabled: locked,
                    }
                  : undefined
              }
              fields={fields}
              filledMap={filledMap}
              threshold={session.threshold}
              answerBank={session.answerBank}
              onChange={session.onChange}
              onForget={session.forgetAnswer}
              onCommit={session.onCommit}
              onDraft={onDraft}
              onSaveAnswer={session.saveToAnswerBank}
            />
          </>
        )}
      </main>
      <div className="border-t border-slate-700">
        {fields.length > 0 && (
          <JobMatchCard
            analysis={session.jobMatch}
            loading={busy}
            onAnalyze={session.analyzeMatch}
          />
        )}

        <AiToolsDrawer
          key={session.pageRevision}
          open={showTools}
          onToggle={() => setShowTools((v) => !v)}
          aiReady={session.aiReady}
          locked={locked}
          busy={busy}
          coverLetter={coverLetter}
          onGenCoverLetter={genCoverLetter}
          onClearCoverLetter={clearCoverLetter}
          tailored={tailored}
          tailorBusy={tailorBusy}
          onTailorResume={tailorResume}
          onDismissTailored={dismissTailored}
          onDownloadTailored={downloadTailored}
          onAttachTailored={attachTailored}
          onSaveTailored={saveTailoredToResumes}
          onBatchNavigate={(url) => chrome.tabs.update({ url })}
          showReport={showReport}
          onShowReport={setShowReport}
          adapterId={adapterId}
          fields={fields}
          filledMap={filledMap}
        />

        {/* Draft All Answers — stays outside the drawer: it's a primary action on any page
            with open questions. */}
        {session.aiReady && hasDraftable && (
          <div className="px-3 pb-1">
            <button
              onClick={draftAllAnswers}
              disabled={locked}
              className="w-full rounded-lg border border-indigo-500/40 bg-indigo-950/60 px-3 py-2 text-[12px] font-semibold text-indigo-200 transition hover:bg-indigo-900/60 disabled:cursor-not-allowed disabled:opacity-50"
            >
              {busy ? '⏳ Drafting…' : '🚀 Draft All with AI'}
            </button>
          </div>
        )}

        {/* Outcome of the last AI draft — success count or the actual reason it failed. */}
        {aiError && (
          <div className="mx-3 mt-2 flex items-start gap-2 rounded-lg border border-amber-600/40 bg-amber-950/40 px-3 py-2 text-[11px] text-amber-200">
            <span role="status" className="flex-1">
              {aiError}
            </span>
            <button
              onClick={() => setAiError(null)}
              className="shrink-0 text-amber-400 hover:text-amber-200"
              aria-label="Dismiss"
            >
              ✕
            </button>
          </div>
        )}

        <PreFillFooter
          noticeShown={notice != null}
          requiredEmptyCount={requiredEmpty.length}
          fieldCount={fields.length}
          plan={plan}
          pendingSubmit={session.pendingSubmit}
          submitted={session.submitted}
          onConfirmSubmitted={() => void session.confirmSubmitted()}
        />
      </div>
      {(fields.length > 0 || session.canUndo) && (
        <footer className="sticky bottom-0 border-t border-slate-700 bg-slate-900">
          <FillButton
            busy={locked}
            hasFields={plan.fill > 0 || !!(target && session.selectedResumeId)}
            multiStep={multiStep}
            canUndo={session.canUndo}

            onFill={fillAll}
            onUndo={session.undoLastFill}
          />

          {!multiStep && (
            <p className="px-3 pb-2 text-center text-xs text-slate-300">
              Review and submit on the job site.
            </p>
          )}
        </footer>
      )}
    </div>
  );
}
