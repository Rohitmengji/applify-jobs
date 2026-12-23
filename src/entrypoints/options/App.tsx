import { useCallback, useEffect, useRef, useState, type ComponentType } from 'react';
import { ProfileSchema, type Profile } from '@/core/profile.schema';
import { getProfile, saveProfile } from '@/core/storage/profileStore';
import { getFile } from '@/core/storage/blobStore';
import { logError } from '@/core/errors';
import { parseResumeText, applyParsedResume, mergeExtractedResume } from '@/core/parser/resume';
import { computeProfileCompleteness } from '@/core/engine/completeness';
import { sendTypedToBackground } from '@/core/messages';
import { Button, type SectionProps } from './components/ui';
import { PersonalSection } from './sections/PersonalSection';
import { LinksSection } from './sections/LinksSection';
import { WorkAuthSection } from './sections/WorkAuthSection';
import { EeoSection } from './sections/EeoSection';
import { ExperienceSection } from './sections/ExperienceSection';
import { EducationSection } from './sections/EducationSection';
import { SkillsSection } from './sections/SkillsSection';
import { DocumentsSection } from './sections/DocumentsSection';
import { AnswerBankSection } from './sections/AnswerBankSection';
import { SettingsSection } from './sections/SettingsSection';
import { ApplicationsSection } from './sections/ApplicationsSection';
import { SalarySection } from './sections/SalarySection';
import { TrainingSection } from './sections/TrainingSection';
import { AnalyticsSection } from './sections/AnalyticsSection';
import { BugReportsSection } from './sections/BugReportsSection';
import { ReferencesSection } from './sections/ReferencesSection';
import { CoverLetterTemplatesSection } from './sections/CoverLetterTemplatesSection';
import { ProjectsSection } from './sections/ProjectsSection';
import {
  getVariants,
  saveVariant,
  switchVariant,
  deleteVariant,
  renameVariant,
  getActiveVariantId,
  type ProfileVariant,
} from '@/core/storage/profileVariants';

const TABS: { id: string; label: string; C: ComponentType<SectionProps> | null }[] = [
  { id: 'personal', label: 'Personal', C: PersonalSection },
  { id: 'links', label: 'Links', C: LinksSection },
  { id: 'work', label: 'Work auth', C: WorkAuthSection },
  { id: 'eeo', label: 'EEO', C: EeoSection },
  { id: 'experience', label: 'Experience', C: ExperienceSection },
  { id: 'education', label: 'Education', C: EducationSection },
  { id: 'skills', label: 'Skills', C: SkillsSection },
  { id: 'salary', label: 'Salary', C: SalarySection },
  { id: 'references', label: 'References', C: ReferencesSection },
  { id: 'projects', label: 'Projects', C: ProjectsSection },
  { id: 'documents', label: 'Documents', C: DocumentsSection },
  { id: 'answers', label: 'Answer bank', C: AnswerBankSection },
  { id: 'coverTemplates', label: 'Cover letters', C: CoverLetterTemplatesSection },
  { id: 'training', label: 'Training', C: TrainingSection },
  { id: 'applications', label: 'Applications', C: null }, // standalone component
  { id: 'analytics', label: 'Analytics', C: null }, // standalone component
  { id: 'bugReports', label: 'Bug Reports', C: null }, // standalone component
  { id: 'settings', label: 'Settings', C: SettingsSection },
];

import { Onboarding } from './components/Onboarding';

export function App() {
  const [draft, setDraft] = useState<Profile | null>(null);
  const [active, setActive] = useState('personal');
  const [errors, setErrors] = useState<string[]>([]);
  const baseline = useRef(new Set<string>());
  const [saved, setSaved] = useState(false);
  // Separate from `saved`, which tracks "no unsaved changes" and gates the unload guard.
  // This one is the transient confirmation and has to clear itself without re-arming that guard.
  const [savedAt, setSavedAt] = useState<number | null>(null);
  useEffect(() => {
    if (savedAt === null) return;
    const t = setTimeout(() => setSavedAt(null), 3000);
    return () => clearTimeout(t);
  }, [savedAt]);
  const [info, setInfo] = useState('');
  const [variants, setVariants] = useState<ProfileVariant[]>([]);
  const [activeVariant, setActiveVariant] = useState<string | null>(null);
  const [showOnboarding, setShowOnboarding] = useState(false);
  const [working, setWorking] = useState(false);
  const main = useRef<HTMLElement>(null);
  const alert = useRef<HTMLUListElement>(null);
  useEffect(() => {
    if (errors.length && !working) alert.current?.focus();
  }, [errors, working]);
  useEffect(() => {
    if (!showOnboarding) {
      main.current?.focus({ preventScroll: true });
      window.scrollTo(0, 0);
    }
  }, [active, showOnboarding]);
  async function runAction(action: () => Promise<void>) {
    const transfer = main.current?.querySelector<HTMLDetailsElement>('.save-bar details');
    if (transfer) transfer.open = false;
    setWorking(true);
    setInfo('');
    try {
      await action();
    } catch {
      setErrors([
        'Could not finish. Check browser storage and try again. Your edits are still here.',
      ]);
    } finally {
      setWorking(false);
    }
  }
  // Backup-nudge (churn-reduction #5): last time the user exported their profile as JSON.
  // Losing chrome.storage.local (reinstall, profile reset, new machine) is a cliff-shaped
  // churn event with zero warning — a periodic "back this up" nudge is the cheapest guard
  // against it without introducing chrome.storage.sync (explicitly avoided — see profileStore.ts).
  const [lastBackupAt, setLastBackupAt] = useState<number | null>(null);
  const [backupDismissedAt, setBackupDismissedAt] = useState<number | null>(null);

  useEffect(() => {
    let mounted = true;
    void Promise.all([
      getProfile(),
      getActiveVariantId(),
      chrome.storage.session.get('profileDraft'),
    ])
      .then(([profile, id, session]) => {
        if (!mounted) return;
        const snapshot = session.profileDraft;
        const available = snapshot?.draft && snapshot.id === id;
        const restore = available && confirm('Restore your unsaved changes for this profile?');
        if (available && !restore) void chrome.storage.session.remove('profileDraft');
        baseline.current = new Set(profile.answerBank.map((a) => a.id));
        setActiveVariant(id);
        setDraft(restore ? snapshot.draft : profile);
        setSaved(!restore);
      })
      .catch(() => {
        if (mounted) setErrors(['Could not open your profile. Check browser storage and retry.']);
      });
    void getVariants().then(setVariants);

    // Show onboarding on first visit
    void chrome.storage.local.get('onboardingDone').then((r) => {
      if (!r.onboardingDone) setShowOnboarding(true);
    });
    void chrome.storage.local.get(['lastBackupAt', 'backupDismissedAt']).then((r) => {
      setLastBackupAt((r.lastBackupAt as number) ?? null);
      setBackupDismissedAt((r.backupDismissedAt as number) ?? null);
    });
    return () => {
      mounted = false;
    };
  }, []);

  // Data-loss prevention: warn before navigating away with unsaved changes
  const savedRef = useRef(saved);
  savedRef.current = saved;
  useEffect(() => {
    const handler = (e: BeforeUnloadEvent) => {
      if (!savedRef.current && draft) {
        e.preventDefault();
      }
    };
    window.addEventListener('beforeunload', handler);
    return () => window.removeEventListener('beforeunload', handler);
  }, [draft]);

  // Auto-save draft to session storage (debounced) so accidental tab close doesn't
  // lose work-in-progress. The user still needs to click "Save" for the real persistent save.
  const autoSaveTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(() => {
    if (!draft || saved) return;
    if (autoSaveTimer.current) clearTimeout(autoSaveTimer.current);
    autoSaveTimer.current = setTimeout(() => {
      // Silently losing this means crash recovery has stopped working while still being
      // advertised, so record it rather than shrug.
      chrome.storage.session.set({ profileDraft: { id: activeVariant, draft } }).catch((e) => {
        void logError({ component: 'options', message: `draft autosave failed: ${String(e)}` });
      });
    }, 350);
    return () => {
      if (autoSaveTimer.current) clearTimeout(autoSaveTimer.current);
    };
  }, [draft, saved, activeVariant]);

  const profileRef = useRef(activeVariant);
  profileRef.current = activeVariant;
  const update = useCallback(
    (fn: (d: Profile) => Profile) => {
      // A document or extraction started under a different profile may finish later.
      if (profileRef.current !== activeVariant) return;
      setSavedAt(null);
      setErrors((old) => (old.length ? [] : old));
      setInfo('');
      setSaved(false);
      setDraft((d) => (d ? fn(d) : d));
    },
    [activeVariant],
  );

  const save = useCallback(async () => {
    if (!draft) return;
    const res = ProfileSchema.safeParse(draft);
    if (!res.success) {
      const contact: Record<string, string> = {
        firstName: 'Enter your first name.',
        lastName: 'Enter your last name.',
        email: 'Enter a valid email address.',
        phone: 'Enter your phone number.',
      };
      setErrors(
        res.error.issues.map(
          (i) =>
            (i.path[0] === 'personal' && contact[String(i.path[1])]) ||
            i.path.join(' › ') + ' — ' + i.message,
        ),
      );
      setSaved(false);
      return;
    }
    setErrors([]);
    if ((await getActiveVariantId()) !== activeVariant) {
      setErrors(['Profile switched. Reopen this profile before saving.']);
      return;
    }
    const previous = await getProfile();
    // Preserve entries saved from another open panel since this draft was opened.
    const additions = previous.answerBank.filter(
      (a) =>
        !baseline.current.has(a.id) &&
        !res.data.answerBank.some((b) => b.id === a.id || b.questionPattern === a.questionPattern),
    );
    const merged = { ...res.data, answerBank: [...res.data.answerBank, ...additions] };
    if (autoSaveTimer.current) clearTimeout(autoSaveTimer.current);
    await saveProfile(merged);
    baseline.current = new Set(merged.answerBank.map((a) => a.id));
    setDraft(merged);
    await chrome.storage.session.remove('profileDraft');
    void import('@/core/storage/blobStore')
      .then((m) => m.cleanupRemovedDocuments(previous, res.data))
      .catch(() => undefined);
    setSaved(true);
    setSavedAt(Date.now());
  }, [draft, activeVariant]);

  const exportJson = useCallback(() => {
    if (!draft) return;
    const blob = new Blob([JSON.stringify(draft, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = 'oneclick-apply-profile.json';
    a.click();
    URL.revokeObjectURL(url);
    const now = Date.now();
    setLastBackupAt(now);
    void chrome.storage.local.set({ lastBackupAt: now });
  }, [draft]);

  const importJson = useCallback(async (file: File | undefined) => {
    if (!file) return;
    try {
      const parsed = JSON.parse(await file.text());
      const res = ProfileSchema.safeParse(parsed);
      if (!res.success) {
        setErrors([
          'Import failed:',
          ...res.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`),
        ]);
        return;
      }
      setErrors([]);
      setDraft(res.data);
      setSaved(false);
      setSavedAt(null);
      setInfo('Imported for review. Save profile to keep these changes.');
    } catch (e) {
      setErrors([`Import failed: ${String(e)}`]);
    }
  }, []);

  // Import Experience/Education/Skills (+ contact) from the uploaded résumé.
  const importFromResume = useCallback(async () => {
    // Use default resume from multi-doc array, fall back to legacy blobId
    const defaultDoc =
      draft?.documents.resumes?.find((r) => r.id === draft?.documents.defaultResumeId) ??
      draft?.documents.resumes?.[0];
    const id = defaultDoc?.blobId ?? draft?.documents.resumeBlobId;
    if (!id) {
      setErrors(['Upload a résumé in the Documents tab first.']);
      return;
    }
    setErrors([]);
    setInfo('Reading résumé…');
    const file = await getFile(id);
    if (file && /\.docx?$/i.test(file.name)) {
      setInfo('');
      setErrors(['For Word files, paste résumé text in Documents or use a PDF for extraction.']);
      return;
    }
    if (!file) {
      setErrors(['Could not read the stored résumé — re-upload it in Documents.']);
      setInfo('');
      return;
    }
    let text = '';
    let readError = '';
    const looksPdf = file.type === 'application/pdf' || file.name.toLowerCase().endsWith('.pdf');
    try {
      text = looksPdf
        ? await (await import('@/core/parser/pdf')).extractPdfText(file)
        : await file.text();
    } catch (e) {
      readError = e instanceof Error ? e.message : String(e);
    }
    if (!text.trim()) {
      // Distinguish "we could not open it" from "we opened it and it had no text" — the
      // scanned-image guess is wrong and unactionable for an encrypted or corrupt file.
      setErrors([
        readError
          ? `Couldn't read ${file.name}: ${readError}. Try re-uploading it, or paste the text into your profile directly.`
          : `No text could be extracted from ${file.name} — it may be a scanned image rather than a text PDF.`,
      ]);
      setInfo('');
      return;
    }
    // Basic deterministic pass (contact/links/skills).
    setDraft((d) => (d ? applyParsedResume(d, parseResumeText(text)) : d));
    if (
      !draft?.settings.llmEnabled ||
      !confirm('Send résumé text to your AI provider to extract work history and education?')
    ) {
      setInfo('Imported contact details and skills locally. Review before saving.');
      setSaved(false);
      return;
    }
    setInfo('Extracting experience & education with AI…');
    try {
      const res = await sendTypedToBackground({ type: 'LLM_EXTRACT_RESUME', text });
      if (res?.type === 'LLM_EXTRACT_RESULT' && res.data) {
        setDraft((d) => (d ? mergeExtractedResume(d, res.data) : d));
        setInfo('Imported from résumé — review the sections, then Save profile ✓');
      } else if (res?.error) {
        setInfo(`Imported contact/skills. AI failed: ${res.error}`);
      } else {
        setInfo(
          'Imported contact/skills. (Enable AI assist + key in Settings for experience & education.)',
        );
      }
    } catch (e) {
      setInfo(`Imported contact/skills. (AI extraction failed: ${String(e)})`);
    }
    setSaved(false);
  }, [draft]);

  if (!draft && errors.length)
    return (
      <div role="alert" className="p-8">
        {errors[0]} <Button onClick={() => location.reload()}>Retry</Button>
      </div>
    );
  if (!draft)
    return (
      <div role="status" className="p-8 text-slate-400">
        Loading profile…
      </div>
    );

  const activeTab = TABS.find((t) => t.id === active);
  const ActiveSection = activeTab?.C ?? PersonalSection;
  const completeness = computeProfileCompleteness(draft);

  // Show the backup nudge only once the profile has real data worth losing, and only
  // when the last export (or dismissal) is stale — never on a brand-new/empty profile.
  const BACKUP_STALE_MS = 14 * 24 * 60 * 60 * 1000; // 14 days
  const hasRealData = !!(draft.personal.firstName && draft.personal.email);
  const backupAge = lastBackupAt ? Date.now() - lastBackupAt : Infinity;
  const dismissedRecently =
    backupDismissedAt != null && Date.now() - backupDismissedAt < BACKUP_STALE_MS;
  const showBackupNudge = hasRealData && backupAge > BACKUP_STALE_MS && !dismissedRecently;

  return (
    <>
      {showOnboarding && (
        <Onboarding
          onComplete={() => {
            setShowOnboarding(false);
            void chrome.storage.local.set({ onboardingDone: true });
          }}
          onNavigate={(tab) => setActive(tab)}
        />
      )}
      <div
        inert={showOnboarding || working}
        aria-busy={working}
        className="workspace mx-auto flex min-h-screen max-w-6xl gap-8 p-6"
      >
        <nav aria-label="Profile sections" className="w-56 shrink-0 space-y-1">
          <h1 className="mb-3 text-lg font-bold text-indigo-200">OneClick Apply</h1>

          {/* Profile completeness meter (churn-reduction #4) — a quiet nudge toward the
              highest-impact missing fields, not a nag. */}
          <div className="mb-3 rounded-lg border border-slate-700 bg-slate-800/60 p-2.5">
            <div className="mb-1 flex items-center justify-between text-[11px]">
              <span className="font-medium text-slate-300">Profile complete</span>
              <span
                className={`font-semibold ${completeness.score >= 80 ? 'text-green-400' : completeness.score >= 50 ? 'text-amber-400' : 'text-orange-400'}`}
              >
                {completeness.score}%
              </span>
            </div>
            <div className="h-1.5 w-full overflow-hidden rounded-full bg-slate-700">
              <div
                className={`h-full rounded-full transition-all ${completeness.score >= 80 ? 'bg-green-500' : completeness.score >= 50 ? 'bg-amber-500' : 'bg-orange-500'}`}
                style={{ width: `${completeness.score}%` }}
              />
            </div>
            {completeness.missing.length > 0 && (
              <div className="mt-1.5 flex flex-wrap gap-1">
                {completeness.missing.slice(0, 3).map((m) => (
                  <button
                    key={m.key}
                    onClick={() => setActive(m.tab)}
                    className="rounded-full bg-slate-700 px-2 py-0.5 text-[10px] text-slate-300 hover:bg-indigo-900/60 hover:text-indigo-300"
                    title={`Add ${m.label} to unlock more fills`}
                  >
                    + {m.label}
                  </button>
                ))}
              </div>
            )}
          </div>

          {/* Profile variant switcher */}
          <div className="mb-3 space-y-1">
            <div className="flex items-center gap-1">
              <select
                aria-label="Active profile"
                value={activeVariant ?? ''}
                onChange={async (e) => {
                  const id = e.target.value;
                  if (!saved) {
                    setErrors(['Save your changes before switching profiles.']);
                    return;
                  }
                  const p = await switchVariant(id);
                  if (p) {
                    baseline.current = new Set(p.answerBank.map((a) => a.id));
                    setDraft(p);
                    setActiveVariant(id || null);
                    setSaved(true);
                  }
                }}
                className="flex-1 rounded border border-slate-600 bg-slate-800 px-1.5 py-1 text-[11px] text-slate-200"
              >
                <option value="">Default profile</option>
                {variants.map((v) => (
                  <option key={v.id} value={v.id}>
                    {v.name}
                  </option>
                ))}
              </select>
              <button
                onClick={async () => {
                  if (!saved) {
                    setErrors(['Save your changes before creating a variant.']);
                    return;
                  }
                  const name = prompt('Profile name (e.g. "Frontend", "Fullstack"):');
                  if (!name?.trim()) return;
                  if (variants.length >= 20) {
                    setErrors(['Remove a profile before creating another one.']);
                    return;
                  }
                  const v = await saveVariant(name.trim());
                  setVariants((prev) => [...prev, v]);
                  await switchVariant(v.id);
                  setActiveVariant(v.id);
                }}
                className="shrink-0 rounded bg-slate-700 px-1.5 py-1 text-[11px] text-slate-200 hover:bg-slate-600"
                title="Save current profile as a new variant"
              >
                +
              </button>
            </div>
            {activeVariant && (
              <div className="flex items-center gap-2">
                <button
                  onClick={async () => {
                    const v = variants.find((x) => x.id === activeVariant);
                    const name = prompt('Rename variant:', v?.name ?? '');
                    if (!name?.trim()) return;
                    await renameVariant(activeVariant, name.trim());
                    setVariants((prev) =>
                      prev.map((x) => (x.id === activeVariant ? { ...x, name: name.trim() } : x)),
                    );
                  }}
                  className="text-[10px] text-indigo-500 hover:underline"
                >
                  Rename
                </button>
                <button
                  onClick={async () => {
                    if (!saved) {
                      setErrors(['Save your changes before deleting a profile.']);
                      return;
                    }
                    if (!confirm('Delete this profile variant?')) return;
                    try {
                      await deleteVariant(activeVariant);
                    } catch {
                      setErrors(['Could not restore the default profile. Your variant was kept.']);
                      return;
                    }
                    setVariants((prev) => prev.filter((v) => v.id !== activeVariant));
                    setActiveVariant(null);
                    const restored = await getProfile();
                    baseline.current = new Set(restored.answerBank.map((a) => a.id));
                    setDraft(restored);
                  }}
                  className="text-[10px] text-red-500 hover:underline"
                >
                  Delete
                </button>
              </div>
            )}
          </div>

          <select
            aria-label="Profile section"
            className="section-picker w-full rounded-lg border p-2 text-sm"
            value={active}
            onChange={(e) => setActive(e.target.value)}
          >
            {TABS.map((t) => (
              <option key={t.id} value={t.id}>
                {t.label}
              </option>
            ))}
          </select>
          {TABS.map((t) => (
            <button
              key={t.id}
              aria-current={active === t.id ? 'page' : undefined}
              onClick={() => (active === t.id ? main.current?.focus() : setActive(t.id))}
              className={`block w-full rounded-md px-3 py-2 text-left text-sm ${
                active === t.id
                  ? 'bg-indigo-900/50 font-medium text-indigo-300'
                  : 'text-slate-400 hover:bg-slate-800'
              }`}
            >
              {t.label}
            </button>
          ))}
        </nav>

        <main
          ref={main}
          aria-label={activeTab?.label}
          tabIndex={-1}
          className="min-w-0 flex-1 space-y-6"
        >
          {showBackupNudge && (
            <div className="flex items-center justify-between gap-3 rounded-lg border border-amber-600/40 bg-amber-950/30 px-3 py-2 text-xs text-amber-300">
              <span>
                <span className="font-semibold">Back up your profile.</span>{' '}
                {lastBackupAt
                  ? `Last backup was ${Math.floor(backupAge / (24 * 60 * 60 * 1000))} days ago.`
                  : "You've never exported a backup."}{' '}
                Your data lives only in this browser — reinstalling or clearing site data would lose
                it.
              </span>
              <span className="flex shrink-0 gap-2">
                <button
                  onClick={exportJson}
                  className="rounded-md bg-amber-600 px-2.5 py-1 font-medium text-white hover:bg-amber-500"
                >
                  Download profile JSON
                </button>
                <button
                  onClick={() => {
                    const now = Date.now();
                    setBackupDismissedAt(now);
                    void chrome.storage.local.set({ backupDismissedAt: now });
                  }}
                  className="text-amber-400 hover:text-amber-200"
                  aria-label="Dismiss backup reminder"
                >
                  Dismiss
                </button>
              </span>
            </div>
          )}

          {active === 'applications' ? (
            <ApplicationsSection />
          ) : active === 'analytics' ? (
            <AnalyticsSection />
          ) : active === 'bugReports' ? (
            <BugReportsSection />
          ) : (
            <ActiveSection
              key={activeVariant ?? 'default'}
              profileId={activeVariant}
              draft={draft}
              setDraft={update}
            />
          )}

          {errors.length > 0 && (
            <ul
              ref={alert}
              tabIndex={-1}
              role="alert"
              aria-live="assertive"
              className="rounded-md border border-red-700/50 bg-red-900/30 p-3 text-xs text-red-300"
            >
              {active !== 'personal' && (
                <li>
                  <button className="underline" onClick={() => setActive('personal')}>
                    Check contact details
                  </button>
                </li>
              )}
              {errors.map((e, i) => (
                <li key={i}>{e}</li>
              ))}
            </ul>
          )}

          <div className="save-bar sticky bottom-0 flex flex-wrap items-center gap-2 border-t border-slate-700 bg-slate-900 py-3">
            <Button onClick={() => void runAction(save)}>
              {working ? 'Working…' : 'Save profile'}
            </Button>
            {!saved && <span className="text-xs text-amber-200">Unsaved changes</span>}
            <details className="relative">
              <summary className="cursor-pointer rounded-md border border-slate-600 px-3 py-1.5 text-sm">
                Import or export
              </summary>
              <div className="transfer-menu absolute bottom-full mb-2 grid gap-2 rounded-lg border border-slate-600 bg-slate-800 p-3 text-center shadow-lg">
                <p className="text-xs text-slate-300">
                  Profile JSON includes personal answers. Store it privately. Uploaded files and API
                  keys are excluded.
                </p>
                <Button variant="ghost" onClick={exportJson}>
                  Export JSON
                </Button>
                <label className="cursor-pointer rounded-md border border-slate-600 px-3 py-1.5 text-sm font-medium text-slate-300 hover:bg-slate-700 focus-within:ring-2">
                  Import JSON
                  <input
                    type="file"
                    accept="application/json"
                    className="sr-only"
                    onChange={(e) => {
                      const file = e.target.files?.[0];
                      e.target.value = '';
                      if (file && (saved || confirm('Replace unsaved edits with this import?')))
                        void runAction(() => importJson(file));
                    }}
                  />
                </label>
                <Button variant="ghost" onClick={() => void runAction(importFromResume)}>
                  Import from résumé
                </Button>
              </div>
            </details>
            {/* Always mounted: a live region inserted at the same time as its text is
              unreliably announced. */}
            <span role="status" aria-live="polite" className="text-sm">
              {saved && savedAt !== null && (
                <span className="text-green-400">
                  Saved ✓{' '}
                  <span className="text-slate-400">
                    {new Date(savedAt).toLocaleTimeString(undefined, {
                      hour: '2-digit',
                      minute: '2-digit',
                    })}
                  </span>
                </span>
              )}
              {info && <span className="text-indigo-400">{info}</span>}
            </span>
          </div>
        </main>
      </div>
    </>
  );
}
