interface Props {
  busy: boolean;
  hasFields: boolean;
  multiStep: boolean;
  canUndo: boolean;
  onFill: () => void;
  onUndo: () => void;
}
export function FillButton({ busy, hasFields, multiStep, canUndo, onFill, onUndo }: Props) {
  return (
    <div className="px-3 py-2">
      <button
        className="w-full rounded-lg bg-indigo-600 p-2 text-sm font-semibold text-white hover:bg-indigo-500 disabled:opacity-50 disabled:cursor-not-allowed"
        disabled={busy || !hasFields}
        onClick={onFill}
      >
        {busy ? 'Working…' : 'Fill reviewed fields'}
      </button>
      {canUndo && (
        <button
          className="mt-2 w-full text-xs text-indigo-300 underline"
          disabled={busy}
          onClick={onUndo}
        >
          Undo last fill (except files)
        </button>
      )}
      {multiStep && (
        <p className="mt-1 text-xs text-slate-300">
          Check this step and continue on the application page.
        </p>
      )}
    </div>
  );
}
