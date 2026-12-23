import { useEffect, useRef } from 'react';

interface Props {
  onComplete: () => void;
  onNavigate?: (tab: string) => void;
}

export function Onboarding({ onComplete, onNavigate }: Props) {
  const start = (section: string) => {
    onNavigate?.(section);
    onComplete();
  };
  const dialogRef = useRef<HTMLDivElement>(null);
  const returnFocusTo = useRef<Element | null>(null);

  useEffect(() => {
    returnFocusTo.current = document.activeElement;
    dialogRef.current?.querySelector<HTMLElement>('button, [href], input')?.focus();
    // Restore focus on unmount, or the user lands back at the top of the document with no
    // idea where they were.
    return () => (returnFocusTo.current as HTMLElement | null)?.focus?.();
  }, []);

  // Focus trap. Without it, Tab walks out of the modal and into a page the overlay is
  // covering — controls a sighted user can see are unreachable, and a keyboard user is
  // left interacting with something invisible.
  const onKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === 'Escape') onComplete();
    if (e.key !== 'Tab') return;
    const focusable = dialogRef.current?.querySelectorAll<HTMLElement>(
      'button:not([disabled]), [href], input:not([disabled]), select, textarea, [tabindex]:not([tabindex="-1"])',
    );
    if (!focusable?.length) return;
    const first = focusable[0];
    const last = focusable[focusable.length - 1];
    if (e.shiftKey && document.activeElement === first) {
      e.preventDefault();
      last.focus();
    } else if (!e.shiftKey && document.activeElement === last) {
      e.preventDefault();
      first.focus();
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 backdrop-blur-sm">
      <div
        ref={dialogRef}
        onKeyDown={onKeyDown}
        role="dialog"
        aria-modal="true"
        aria-labelledby="oca-onboarding-title"
        className="mx-4 max-h-[90vh] overflow-auto w-full max-w-md rounded-2xl bg-slate-800 p-6 shadow-2xl border border-slate-700"
      >
        <p className="text-xs font-semibold text-teal-300">OneClick Apply</p>
        <h1 id="oca-onboarding-title" className="mt-2 text-xl font-semibold">
          Set up your first application
        </h1>
        <p className="my-4 text-sm leading-relaxed text-slate-300">
          Save your contact details once. On a job page, open the extension to review answers before
          filling. You decide what to submit.
        </p>
        <button
          className="w-full rounded-lg bg-indigo-600 p-3 text-sm font-semibold text-white"
          onClick={() => start('personal')}
        >
          Start with contact details
        </button>
        <button
          className="my-2 w-full rounded-lg border border-slate-500 p-3 text-sm"
          onClick={() => start('documents')}
        >
          Upload a résumé first
        </button>
        <p className="mt-2 text-xs text-slate-300">
          Your profile stays in this browser. AI and remembering new answers are optional.
        </p>
        <button className="mt-4 text-sm text-indigo-300 underline" onClick={onComplete}>
          Skip setup
        </button>
      </div>
    </div>
  );
}
