import { useEffect, useState } from 'react';
import { readOpenAIKey } from '@/core/llm/importKey';
import type { Profile } from '@/core/profile.schema';
import { clearLearned, countLearned, pruneRedundantLearned } from '@/core/storage/learnStore';
import { getProfile } from '@/core/storage/profileStore';
import { wipeAllData } from '@/core/storage/wipe';
import { sendTypedToBackground } from '@/core/messages';
import { Section, Field, TextInput, Toggle, Button, type SectionProps } from '../components/ui';

export function SettingsSection({ draft, setDraft }: SectionProps) {
  const s = draft.settings;
  const setS = (patch: Partial<Profile['settings']>) =>
    setDraft((d) => ({ ...d, settings: { ...d.settings, ...patch } }));

  // The LLM key + base URL + provider live in chrome.storage.local (never in the profile, never synced).
  const [importStatus, setImportStatus] = useState('');
  const [apiKey, setApiKey] = useState('');
  const [baseUrl, setBaseUrl] = useState('');
  type ProviderId = 'openai' | 'anthropic' | 'google' | 'ollama' | '';
  const [provider, setProvider] = useState<ProviderId>('');
  const [model, setModel] = useState('');
  const [modelCheap, setModelCheap] = useState('');
  useEffect(() => {
    void chrome.storage.local
      .get(['llmApiKey', 'llmBaseUrl', 'llmProvider', 'llmModel', 'llmModelCheap'])
      .then((r) => {
        setApiKey((r.llmApiKey as string) ?? '');
        setBaseUrl((r.llmBaseUrl as string) ?? '');
        setProvider((r.llmProvider as ProviderId) ?? '');
        setModel((r.llmModel as string) ?? '');
        setModelCheap((r.llmModelCheap as string) ?? '');
      });
  }, []);
  const saveKey = (k: string) => {
    setApiKey(k);
    void chrome.storage.local.set({ llmApiKey: k });
  };
  const saveBase = (b: string) => {
    setBaseUrl(b);
    void chrome.storage.local.set({ llmBaseUrl: b });
  };
  const saveProvider = (p: string) => {
    setProvider(p as ProviderId);
    void chrome.storage.local.set({ llmProvider: p });
  };
  const saveModel = (m: string) => {
    setModel(m);
    void chrome.storage.local.set({ llmModel: m });
  };
  const saveModelCheap = (m: string) => {
    setModelCheap(m);
    void chrome.storage.local.set({ llmModelCheap: m });
  };

  // Provider defaults — shown as placeholders for base URL + model fields so users
  // know exactly what will be used when they leave a field blank.
  const providerDefaults: Record<
    Exclude<ProviderId, ''>,
    { base: string; model: string; cheap: string; keyPh: string }
  > = {
    openai: {
      base: 'https://api.openai.com',
      model: 'gpt-5.4-mini',
      cheap: 'gpt-5.4-mini',
      keyPh: 'sk-…',
    },
    anthropic: {
      base: 'https://api.anthropic.com',
      model: 'claude-opus-4-7',
      cheap: 'claude-haiku-4-20250414',
      keyPh: 'sk-ant-…',
    },
    google: {
      base: 'https://generativelanguage.googleapis.com',
      model: 'gemini-2.5-pro',
      cheap: 'gemini-2.5-flash',
      keyPh: 'AIza…',
    },
    ollama: {
      base: 'http://localhost:11434',
      model: 'llama3.1',
      cheap: 'llama3.1',
      keyPh: '(not required)',
    },
  };
  const activeProvider: Exclude<ProviderId, ''> =
    provider ||
    (apiKey.startsWith('sk-ant-') ? 'anthropic' : apiKey.startsWith('AIza') ? 'google' : 'openai');
  const pd = providerDefaults[activeProvider];

  // Learning engine: how many field corrections/answers the extension has remembered.
  const [learnedCount, setLearnedCount] = useState(0);
  useEffect(() => {
    void countLearned().then(setLearnedCount);
  }, []);

  const [testing, setTesting] = useState(false);
  const [testResult, setTestResult] = useState<{
    ok: boolean;
    provider: string;
    model: string;
    error?: string;
  } | null>(null);
  useEffect(() => {
    setTestResult(null);
  }, [apiKey, provider, baseUrl, model, modelCheap]);
  const runTest = async () => {
    if (!apiKey.trim() && provider !== 'ollama') {
      setTestResult({
        ok: false,
        provider: provider || 'Auto',
        model: model || 'Default',
        error:
          'Add an API key above or choose local Ollama. You can fill from your profile without AI.',
      });
      return;
    }
    setTesting(true);
    setTestResult(null);
    try {
      const res = await sendTypedToBackground({ type: 'LLM_TEST' });
      setTestResult(res);
    } catch (e) {
      setTestResult({
        ok: false,
        provider: '(unreachable)',
        model: '(unreachable)',
        error: e instanceof Error ? e.message : String(e),
      });
    } finally {
      setTesting(false);
    }
  };

  // Credit system
  const [pruneResult, setPruneResult] = useState<string | null>(null);
  const [showKeyGuide, setShowKeyGuide] = useState(false);

  // One-time cleanup for anyone who was on the removed shared-key/credit system. The
  // shared key is deleted rather than adopted into the user's own field: it was never
  // theirs to keep, and silently inheriting someone else's billing would be worse than
  // asking for a key.
  const [sharedKeyRemoved, setSharedKeyRemoved] = useState(false);
  useEffect(() => {
    void chrome.storage.local.get(['adminConfig', 'creditConfig']).then(async (r) => {
      if (!r.adminConfig && !r.creditConfig) return;
      const hadSharedKey = Boolean((r.adminConfig as { sharedApiKey?: string })?.sharedApiKey);
      await chrome.storage.local.remove([
        'adminConfig',
        'adminPasswordHash',
        'adminLockoutState',
        'creditConfig',
        'creditUsage',
        'userId',
      ]);
      if (hadSharedKey) setSharedKeyRemoved(true);
    });
  }, []);

  // Wholesale delete — two-step, because it is the one action here with no recovery path.
  const [wiping, setWiping] = useState(false);
  const [wipeConfirm, setWipeConfirm] = useState('');
  const downloadBackup = () => {
    const blob = new Blob([JSON.stringify(draft, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = 'oneclick-apply-profile.json';
    a.click();
    URL.revokeObjectURL(url);
  };

  // Optional broad host permission — lets the passive observer run on ANY career site
  // (not just the enumerated ATS list). Requested at runtime, revocable at any time.
  const BROAD_ORIGIN = 'https://*/*';
  const [broadAccess, setBroadAccess] = useState(false);
  useEffect(() => {
    void chrome.permissions
      ?.contains?.({ origins: [BROAD_ORIGIN] })
      .then(setBroadAccess)
      .catch(() => setBroadAccess(false));
  }, []);
  const toggleBroadAccess = async () => {
    if (broadAccess) {
      const ok = await chrome.permissions.remove({ origins: [BROAD_ORIGIN] }).catch(() => false);
      if (ok) setBroadAccess(false);
    } else {
      const ok = await chrome.permissions.request({ origins: [BROAD_ORIGIN] }).catch(() => false);
      if (ok) setBroadAccess(true);
    }
  };

  return (
    <Section title="Settings" description="Engine behavior and optional AI assist.">
      <p className="text-xs text-slate-500">
        The toggles and threshold below are part of your profile — click <b>Save profile</b> at the
        bottom to keep them. AI provider details and the site-access toggle save the moment you
        change them.
      </p>
      <Toggle
        checked={s.llmEnabled}
        onChange={(v) => setS({ llmEnabled: v })}
        label="Enable AI assist (field mapping + answer drafting)"
      />
      <Field
        label={`Confidence threshold — ${Math.round(s.confidenceThreshold * 100)}%`}
        hint="Fields below this are flagged for review before filling."
      >
        <input
          type="range"
          min={0}
          max={1}
          step={0.05}
          value={s.confidenceThreshold}
          onChange={(e) => setS({ confidenceThreshold: Number(e.target.value) })}
          className="w-full"
        />
      </Field>

      <h3 className="pt-2 text-sm font-semibold text-slate-300">AI provider</h3>
      <p className="text-xs text-slate-500">
        Provider credentials stay in this browser. AI actions send the relevant questions, résumé or
        job information to the selected provider. Detection runs locally.
      </p>
      {sharedKeyRemoved && (
        <div
          role="alert"
          className="rounded-lg border border-amber-700/60 bg-amber-950/30 p-3 text-xs text-amber-200"
        >
          AI features now use your own provider key. The shared key this extension used to ship with
          has been removed, along with the monthly credit allowance — add a key below to keep using
          AI assist. Everything else works exactly as before.
        </div>
      )}
      <Field label="Provider">
        <select
          value={provider}
          onChange={(e) => saveProvider(e.target.value)}
          className="w-full rounded border border-slate-600 px-3 py-2 text-sm"
        >
          <option value="">Auto-detect from key</option>
          <option value="openai">OpenAI (gpt-5.4-mini)</option>
          <option value="anthropic">Anthropic (Haiku → Opus)</option>
          <option value="google">Google Gemini (2.5 Flash → Pro)</option>
          <option value="ollama">Ollama (local, no key required)</option>
        </select>
      </Field>
      <label className="block text-xs text-slate-300">
        Import OpenAI key from a local .env file
        <input
          type="file"
          className="mt-1 block max-w-full"
          onChange={async (e) => {
            const file = e.currentTarget.files?.[0];
            e.currentTarget.value = '';
            if (!file) return;
            try {
              const key = file.size <= 65536 ? readOpenAIKey(await file.text()) : null;
              if (!key) {
                setImportStatus(
                  'Select a small .env file with one OpenAIKey or OPENAI_API_KEY entry.',
                );
                return;
              }
              await chrome.storage.local.set({
                llmProvider: 'openai',
                llmBaseUrl: '',
                llmModel: '',
                llmModelCheap: '',
                llmApiKey: key,
              });
              setProvider('openai');
              setBaseUrl('');
              setModel('');
              setModelCheap('');
              setApiKey(key);
              setImportStatus(
                'OpenAI key saved locally. Enable AI assist and save your profile to use it.',
              );
            } catch {
              setImportStatus('Could not save the key.');
            }
          }}
        />
        <span role="status">{importStatus}</span>
        Only the OpenAI key is imported. This replaces the current key and restores the OpenAI
        defaults.
      </label>
      <Field label="API key">
        <TextInput
          type="password"
          value={apiKey}
          onChange={saveKey}
          placeholder={pd.keyPh}
          autoComplete="off"
        />
      </Field>
      <Field
        label="Base URL"
        hint={
          activeProvider === 'ollama'
            ? `Default: ${pd.base} — local only. http is permitted for localhost.`
            : `Default: ${pd.base}.`
        }
      >
        <TextInput type="url" value={baseUrl} onChange={saveBase} placeholder={pd.base} />
      </Field>
      <Field
        label="Model override (default tier)"
        hint={`Blank uses ${pd.model} — override only if you need a specific model (creative tasks: cover letters, résumé tailoring).`}
      >
        <TextInput value={model} onChange={saveModel} placeholder={pd.model} />
      </Field>
      <Field
        label="Model override (cheap tier)"
        hint={`Blank uses ${pd.cheap} — override only if you need a specific model (classification: field mapping).`}
      >
        <TextInput value={modelCheap} onChange={saveModelCheap} placeholder={pd.cheap} />
      </Field>

      {/* Deterministic answer to "why did nothing happen?" — runs the real request path. */}
      <div className="space-y-2">
        <Button onClick={runTest} disabled={testing}>
          {testing ? 'Testing…' : 'Test AI connection'}
        </Button>
        {testResult && (
          <div
            role="status"
            className={`rounded-lg border p-3 text-xs ${
              testResult.ok
                ? 'border-emerald-600/50 bg-emerald-950/40 text-emerald-300'
                : 'border-red-600/50 bg-red-950/40 text-red-300'
            }`}
          >
            <div className="font-semibold">
              {testResult.ok ? '✓ AI is working' : '✕ AI call failed'}
            </div>
            <div className="mt-1 text-slate-400">
              provider: {testResult.provider} · model: {testResult.model}
            </div>
            {testResult.error && <div className="mt-1">{testResult.error}</div>}
          </div>
        )}
      </div>

      {/* API Key Guide (inline) */}
      {showKeyGuide && (
        <div className="rounded-lg border border-blue-700/50 bg-blue-900/20 p-4 space-y-3">
          <h4 className="font-semibold text-blue-300">Get Your Own API Key</h4>
          <div className="space-y-2 text-xs text-slate-300">
            <p className="font-medium text-white">Option 1: OpenAI (Recommended)</p>
            <ol className="list-decimal pl-4 space-y-1">
              <li>
                Go to{' '}
                <a
                  href="https://platform.openai.com/signup"
                  target="_blank"
                  rel="noopener"
                  className="text-blue-400 underline"
                >
                  platform.openai.com/signup
                </a>
              </li>
              <li>Create account → Add payment method ($5-10/month is plenty)</li>
              <li>
                Go to{' '}
                <a
                  href="https://platform.openai.com/api-keys"
                  target="_blank"
                  rel="noopener"
                  className="text-blue-400 underline"
                >
                  API Keys
                </a>{' '}
                → Create new key
              </li>
              <li>
                Copy the key (starts with <code className="bg-slate-700 px-1 rounded">sk-</code>)
              </li>
              <li>Paste it in the "API key" field above</li>
              <li>
                Set a{' '}
                <a
                  href="https://platform.openai.com/account/limits"
                  target="_blank"
                  rel="noopener"
                  className="text-blue-400 underline"
                >
                  monthly spending limit
                </a>{' '}
                to protect your wallet
              </li>
            </ol>
            <p className="mt-2 font-medium text-white">Option 2: Anthropic (Better quality)</p>
            <ol className="list-decimal pl-4 space-y-1">
              <li>
                Go to{' '}
                <a
                  href="https://console.anthropic.com/"
                  target="_blank"
                  rel="noopener"
                  className="text-blue-400 underline"
                >
                  console.anthropic.com
                </a>
              </li>
              <li>Create account → Add $5-10 credits</li>
              <li>
                Go to{' '}
                <a
                  href="https://console.anthropic.com/settings/keys"
                  target="_blank"
                  rel="noopener"
                  className="text-blue-400 underline"
                >
                  Settings → API Keys
                </a>{' '}
                → Create key
              </li>
              <li>
                Copy the key (starts with <code className="bg-slate-700 px-1 rounded">sk-ant-</code>
                )
              </li>
              <li>Select "Anthropic" above, paste the key</li>
            </ol>
            <p className="mt-2 text-slate-500">
              Typical cost: $2-5/month for active job searching.
            </p>
          </div>
          <button
            onClick={() => setShowKeyGuide(false)}
            className="text-xs text-slate-400 hover:text-white"
          >
            Close guide
          </button>
        </div>
      )}

      <h3 className="pt-2 text-sm font-semibold text-slate-300">Site access</h3>
      <p className="text-xs text-slate-500">
        Known job sites are supported by default. On other career pages, click the extension icon
        for temporary access. Only enable broader access if you want automatic detection on other
        sites.
      </p>
      <Toggle
        checked={broadAccess}
        onChange={() => void toggleBroadAccess()}
        label="Allow detection on all supported websites"
      />

      <h3 className="pt-2 text-sm font-semibold text-slate-300">Remembered answers</h3>
      <p className="text-xs text-slate-500">
        Turn on “Remember my answers” in the panel to reuse matching answers in this profile. Turn
        it off to pause. Review individual answers in Training. These totals and cleanup controls
        cover this browser.
      </p>
      <div className="flex items-center gap-3">
        <span className="text-sm text-slate-400">{learnedCount} fields remembered</span>
        <Button
          onClick={async () => {
            const { removed, kept } = await pruneRedundantLearned(await getProfile());
            setLearnedCount(await countLearned());
            setPruneResult(
              removed === 0
                ? 'Nothing to clean up — every remembered answer adds something.'
                : `Removed ${removed} redundant ${removed === 1 ? 'entry' : 'entries'}; kept ${kept}.`,
            );
          }}
        >
          Clean up redundant answers
        </Button>
        <Button
          variant="danger"
          onClick={async () => {
            await clearLearned();
            setLearnedCount(0);
            setPruneResult(null);
          }}
        >
          Forget learned fields
        </Button>
      </div>
      <p className="text-xs text-slate-500">
        Cleaning up removes only entries that repeat an answer your profile already gives — they
        change nothing except marking the field as “learned”, which hides it from review. Answers
        you typed and anything that differs from your profile are kept.
      </p>
      {pruneResult && <p className="text-xs text-teal-400">{pruneResult}</p>}

      <h3 className="pt-6 text-sm font-semibold text-red-400">Danger zone</h3>
      <div className="rounded-lg border border-red-900/60 bg-red-950/20 p-3 space-y-3">
        <p className="text-xs text-slate-400">
          Deletes everything stored on this device: your profile and every variant, résumés and
          cover letters, remembered answers, saved answers, application history, activity and usage
          logs, bug reports, and your AI key. It cannot be undone, and there is no copy anywhere
          else — nothing is synced to a server.
        </p>
        <Button onClick={downloadBackup}>Download current profile JSON</Button>
        <p className="text-xs">
          This excludes file contents, other profiles, remembered answers, history and API keys.
          Export answers separately from Training.
        </p>
        {!wiping ? (
          <div>
            <Button variant="danger" onClick={() => setWiping(true)}>
              Delete all my data…
            </Button>
          </div>
        ) : (
          <div className="space-y-2">
            <label htmlFor="oca-wipe-confirm" className="block text-xs text-slate-300">
              Type <code className="rounded bg-slate-800 px-1">DELETE</code> to confirm.
            </label>
            <input
              id="oca-wipe-confirm"
              value={wipeConfirm}
              onChange={(e) => setWipeConfirm(e.target.value)}
              autoComplete="off"
              className="w-48 rounded-md border border-slate-600 bg-slate-800 px-3 py-2 text-sm text-slate-100"
            />
            <div className="flex items-center gap-2">
              <Button
                variant="danger"
                disabled={wipeConfirm !== 'DELETE'}
                onClick={async () => {
                  await wipeAllData();
                  // Everything this page is holding is now gone; reload so the user lands
                  // on genuine first-run state rather than a stale in-memory draft.
                  location.reload();
                }}
              >
                Delete everything
              </Button>
              <Button
                variant="ghost"
                onClick={() => {
                  setWiping(false);
                  setWipeConfirm('');
                }}
              >
                Cancel
              </Button>
            </div>
          </div>
        )}
      </div>
    </Section>
  );
}
