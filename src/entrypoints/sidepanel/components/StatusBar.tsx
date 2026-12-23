import { useState } from 'react';

interface VariantOption {
  id: string;
  name: string;
}

// The shortcuts already existed and were undiscoverable, which made them shortcuts for
// whoever wrote them and nobody else.
const SHORTCUTS: [string, string][] = [
  ['⌘/Ctrl + D', 'Detect fields'],
  ['⌘/Ctrl + ⇧ + F', 'Review application'],
];

interface Props {
  adapterId: string | null;
  count: number;
  busy: boolean;
  learnedCount?: number;
  completeness?: number | null;
  variants?: VariantOption[];
  activeVariantId?: string | null;
  onSwitchVariant?: (id: string) => void;
  onRedetect: () => void;
}

export function StatusBar({
  adapterId,
  count,
  busy,
  learnedCount = 0,
  completeness = null,
  variants = [],
  activeVariantId,
  onSwitchVariant,
  onRedetect,
}: Props) {
  const [showShortcuts, setShowShortcuts] = useState(false);
  return (
    <header className="bg-linear-to-r from-indigo-600 to-purple-600 px-4 py-3 text-white shadow-md">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-2">
          <div className="flex h-7 w-7 items-center justify-center rounded-lg bg-white/20 text-xs font-bold">
            OC
          </div>
          <div>
            <div className="text-sm font-semibold leading-tight">OneClick Apply</div>
            <div className="flex flex-wrap items-center gap-1.5 text-[10px] text-indigo-100">
              {adapterId ? (
                <span className="rounded-full bg-white/20 px-2 py-0.5">{adapterId}</span>
              ) : (
                <span className="rounded-full bg-white/15 px-2 py-0.5">generic</span>
              )}
              <span>{count} fields</span>
              {learnedCount > 0 && (
                <span title="Stored answers across profiles. Manage in Training.">
                  · 🧠 {learnedCount} learned
                </span>
              )}
              {completeness != null && completeness < 100 && (
                <button
                  onClick={() => chrome.runtime.openOptionsPage()}
                  title="Your profile is missing fields real ATS forms commonly ask for — click to fill them in"
                  className="rounded-full bg-white/15 px-2 py-0.5 font-medium hover:bg-white/25"
                >
                  Profile {completeness}%
                </button>
              )}
            </div>
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-1.5">
          {variants.length > 0 && onSwitchVariant && (
            <select
              className="rounded-lg bg-white/15 px-2 py-1 text-[11px] font-medium text-white backdrop-blur transition hover:bg-white/25"
              aria-label="Active profile"
              disabled={busy}
              value={activeVariantId ?? ''}
              onChange={(e) => onSwitchVariant(e.target.value)}
            >
              <option value="" className="text-gray-800">
                Default
              </option>
              {variants.map((v) => (
                <option key={v.id} value={v.id} className="text-gray-800">
                  {v.name}
                </option>
              ))}
            </select>
          )}
          <button
            onClick={onRedetect}
            disabled={busy}
            aria-disabled={busy}
            aria-label={busy ? 'Detecting fields…' : 'Detect fields'}
            className="rounded-lg bg-white/15 px-2.5 py-1.5 text-[11px] font-medium backdrop-blur transition hover:bg-white/25 disabled:cursor-not-allowed disabled:opacity-50"
          >
            {busy ? <span className="inline-block animate-spin">↻</span> : '↻ Detect'}
          </button>
          <button
            onClick={() => setShowShortcuts((s) => !s)}
            aria-expanded={showShortcuts}
            aria-label="Keyboard shortcuts"
            title="Keyboard shortcuts"
            className="rounded-lg bg-white/15 px-2.5 py-1.5 text-[11px] font-medium backdrop-blur transition hover:bg-white/25"
          >
            ?
          </button>
          <button
            onClick={() => chrome.runtime.openOptionsPage()}
            title="Edit profile"
            aria-label="Edit profile"
            className="rounded-lg bg-white/15 px-2.5 py-1.5 text-[11px] font-medium backdrop-blur transition hover:bg-white/25"
          >
            ⚙
          </button>
        </div>
      </div>
      {showShortcuts && (
        <dl className="mt-2 rounded-lg bg-black/25 px-3 py-2 text-[10px] text-white/85">
          {SHORTCUTS.map(([keys, what]) => (
            <div key={keys} className="flex justify-between gap-3 py-0.5">
              <dt className="font-mono text-white/70">{keys}</dt>
              <dd>{what}</dd>
            </div>
          ))}
        </dl>
      )}
    </header>
  );
}
