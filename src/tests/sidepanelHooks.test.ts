import { describe, it, expect, vi, beforeEach } from 'vitest';
import { renderHook, act } from '@testing-library/react';
import type { DetectedField, FieldSignals } from '@/core/types';

// The panel's lib layer talks to chrome; the hooks under test do not. Mock the transport
// so these stay unit tests of the logic rather than of the extension messaging.
const sendToFrame = vi.fn();
const frameIds = vi.fn();
const injectContentScript = vi.fn();
vi.mock('@/entrypoints/sidepanel/lib/messaging', () => ({
  sendToFrame: (...args: unknown[]) => sendToFrame(...args),
  frameIds: (...args: unknown[]) => frameIds(...args),
  injectContentScript: (...args: unknown[]) => injectContentScript(...args),
  fileToB64: vi.fn(),
  activeTabId: vi.fn(),
  currentWindowId: vi.fn(),
}));

const { usePanelShell } = await import('@/entrypoints/sidepanel/hooks/usePanelShell');
const { useWizard } = await import('@/entrypoints/sidepanel/hooks/useWizard');
const { detectPage } = await import('@/entrypoints/sidepanel/lib/detectPage');
const { isDraftable, isNumericQuestion } =
  await import('@/entrypoints/sidepanel/hooks/useLlmDrafting');
const { findCoverLetterField } = await import('@/entrypoints/sidepanel/lib/autoCoverLetter');

function field(
  over: Omit<Partial<DetectedField>, 'signals'> & { signals?: Partial<FieldSignals> } = {},
) {
  const { signals, ...rest } = over;
  return {
    uid: 'u1',
    kind: 'textarea',
    signals: {
      label: '',
      name: '',
      id: '',
      placeholder: '',
      ariaLabel: '',
      autocomplete: '',
      nearbyText: '',
      required: false,
      ...signals,
    },
    mappedKey: null,
    confidence: 0,
    value: null,
    source: 'none',
    filled: false,
    ...rest,
  } as DetectedField;
}

beforeEach(() => {
  sendToFrame.mockReset();
  frameIds.mockReset();
  injectContentScript.mockReset();
});

describe('usePanelShell', () => {
  // The whole reason the shell exists: consumers get a stable guard identity on the very
  // first render, before the session has defined the real one.
  it('gives a stable guard that resolves null until the session installs one', async () => {
    const { result, rerender } = renderHook(() => usePanelShell());
    const first = result.current.activeTabGuard;

    await expect(first()).resolves.toBeNull();

    act(() => {
      result.current.guardRef.current = async () => 42;
    });
    rerender();

    // Same function object, new behaviour — no consumer had to be rebuilt.
    expect(result.current.activeTabGuard).toBe(first);
    await expect(first()).resolves.toBe(42);
  });
});

describe('useWizard', () => {
  function setup(guard: () => Promise<number | null> = async () => 1) {
    const onBusyChange = vi.fn();
    const onFramesTouched = vi.fn();
    const view = renderHook(() =>
      useWizard({
        activeTabGuard: guard,
        onBusyChange,
        onFramesTouched,
        pendingUrl: undefined,
      }),
    );
    return { ...view, onBusyChange, onFramesTouched };
  }

  it('treats only filling and ready as a run still in flight', () => {
    const { result } = setup();
    // 'ready' means the step is filled and waiting to advance — the run has not ended, so
    // Re-detect must stay gated or the user can wipe a half-finished multi-step run.
    for (const s of [
      { phase: 'filling', step: 0 },
      { phase: 'ready', step: 1 },
    ] as const) {
      act(() => result.current.applyStatus(s));
      expect(result.current.isRunning).toBe(true);
    }
    for (const s of [
      { phase: 'review', step: 2 },
      { phase: 'stopped', step: 2 },
      { phase: 'error', message: 'boom' },
    ] as const) {
      act(() => result.current.applyStatus(s));
      expect(result.current.isRunning).toBe(false);
    }
  });

  it('reports the current step, defaulting to 0 for phases that have none', () => {
    const { result } = setup();
    expect(result.current.currentStep()).toBe(0);
    act(() => result.current.applyStatus({ phase: 'filling', step: 3 }));
    expect(result.current.currentStep()).toBe(3);
    // 'error' carries a message, not a step — a fill recorded here belongs to step 0.
    act(() => result.current.applyStatus({ phase: 'error', message: 'x' }));
    expect(result.current.currentStep()).toBe(0);
  });

  it('reset drops the status, the running flag and the adapter frame', () => {
    const { result } = setup();
    act(() => result.current.applyStatus({ phase: 'filling', step: 4 }));
    result.current.adapterFrameRef.current = 7;

    act(() => result.current.reset());

    expect(result.current.status).toBeNull();
    expect(result.current.isRunning).toBe(false);
    expect(result.current.adapterFrameRef.current).toBe(0);
  });

  it('routes a run to the adapter frame and reports that frame as touched', async () => {
    const { result, onFramesTouched, onBusyChange } = setup();
    result.current.adapterFrameRef.current = 3;
    sendToFrame.mockResolvedValue({ type: 'OK' });

    await act(async () => {
      await result.current.runStep();
    });

    expect(sendToFrame).toHaveBeenCalledWith(1, 3, { type: 'WIZARD_NEXT' });
    expect(onFramesTouched).toHaveBeenCalledWith(new Set([3]));
    expect(onBusyChange).toHaveBeenNthCalledWith(1, true);
    expect(onBusyChange).toHaveBeenLastCalledWith(false);
  });

  it('does not report a touched frame when the tab guard rejects the run', async () => {
    const { result, onFramesTouched } = setup(async () => null);

    await act(async () => {
      await result.current.fillAndNext();
    });

    // The user switched tabs. Nothing was written, so "Undo last fill" must not light up
    // and offer to revert a fill that never happened.
    expect(sendToFrame).not.toHaveBeenCalled();
    expect(onFramesTouched).not.toHaveBeenCalled();
  });

  it('stop clears the running flag even when the send fails', async () => {
    const { result } = setup();
    act(() => result.current.applyStatus({ phase: 'filling', step: 1 }));
    sendToFrame.mockRejectedValue(new Error('port closed'));

    await act(async () => {
      await result.current.stopRun();
    });

    // Stop is the escape hatch; it must never leave the UI locked because the page went away.
    expect(result.current.isRunning).toBe(false);
  });
});

describe('detectPage', () => {
  it('merges every frame and tags each field with the frame that owns it', async () => {
    frameIds.mockResolvedValue([0, 2]);
    sendToFrame.mockImplementation(async (_tab: number, fid: number) => ({
      type: 'DETECTED',
      fields: [field({ uid: `f${fid}` })],
      adapterId: fid === 2 ? 'greenhouse' : null,
      multiStep: fid === 2,
    }));

    const got = await detectPage(1);

    expect(got?.fields.map((f) => [f.uid, f.frameId])).toEqual([
      ['f0', 0],
      ['f2', 2],
    ]);
    expect(got?.adapterId).toBe('greenhouse');
    expect(got?.adapterFrame).toBe(2);
    expect(got?.multiStep).toBe(true);
  });

  it('prefers an adapter frame that actually has fields', async () => {
    frameIds.mockResolvedValue([0, 1]);
    sendToFrame.mockImplementation(async (_tab: number, fid: number) => ({
      type: 'DETECTED',
      // Frame 0 is the parent page: it matches the adapter but merely embeds the form.
      fields: fid === 0 ? [] : [field({ uid: 'real' })],
      adapterId: 'workday',
      multiStep: true,
    }));

    const got = await detectPage(1);

    expect(got?.adapterFrame).toBe(1);
  });

  it('retries a page whose form renders late, then gives up and returns null', async () => {
    frameIds.mockResolvedValue([0]);
    sendToFrame.mockResolvedValue({
      type: 'DETECTED',
      fields: [],
      adapterId: null,
      multiStep: false,
    });
    injectContentScript.mockResolvedValue(false);

    await expect(detectPage(1, [0, 0, 0])).resolves.toBeNull();

    // One initial pass plus one per rung of the ladder — a frame that answers with zero
    // fields is not success, or a lazily-rendered form would report "no form found".
    expect(sendToFrame).toHaveBeenCalledTimes(4);
  });

  it('stops retrying as soon as a frame yields fields', async () => {
    frameIds.mockResolvedValue([0]);
    sendToFrame
      .mockResolvedValueOnce({ type: 'DETECTED', fields: [], adapterId: null, multiStep: false })
      .mockResolvedValue({
        type: 'DETECTED',
        fields: [field({ uid: 'late' })],
        adapterId: null,
        multiStep: false,
      });
    injectContentScript.mockResolvedValue(false);

    const got = await detectPage(1, [0, 0, 0]);

    expect(got?.fields).toHaveLength(1);
    expect(sendToFrame).toHaveBeenCalledTimes(2); // did not burn the remaining rungs
  });
});

describe('isNumericQuestion', () => {
  it('never treats a textarea as numeric, however the question is worded', () => {
    // A textarea asking "how many years…" wants prose. Answering it with a bare "3" was
    // the bug this guard exists for.
    expect(
      isNumericQuestion(field({ kind: 'textarea', signals: { label: 'How many years?' } })),
    ).toBe(false);
  });

  it('accepts a numeric-typed field and a text field asking for a count', () => {
    expect(isNumericQuestion(field({ kind: 'number' }))).toBe(true);
    expect(
      isNumericQuestion(field({ kind: 'text', signals: { label: 'Years of experience' } })),
    ).toBe(true);
    expect(isNumericQuestion(field({ kind: 'text', signals: { label: 'Your full name' } }))).toBe(
      false,
    );
  });
});

describe('isDraftable', () => {
  const open = { kind: 'textarea' as const, signals: { label: 'Why do you want this role?' } };

  it('accepts an empty open question', () => {
    expect(isDraftable(field(open))).toBe(true);
  });

  it('refuses a protected question (invariant 4)', () => {
    // The same predicate drives the button and the batch run, so this one assertion covers
    // both entry points.
    expect(
      isDraftable(field({ kind: 'textarea', mappedKey: 'eeo.gender', signals: open.signals })),
    ).toBe(false);
  });

  it('refuses fields that already have a value, and structured ones', () => {
    expect(isDraftable(field({ ...open, value: 'already answered' }))).toBe(false);
    expect(isDraftable(field({ ...open, mappedKey: 'personal.firstName' }))).toBe(false);
  });

  it('refuses a short label, which is a search or name box rather than a question', () => {
    expect(isDraftable(field({ kind: 'text', signals: { label: 'Search' } }))).toBe(false);
  });
});

describe('findCoverLetterField', () => {
  it('finds an empty cover-letter box and ignores one already written', () => {
    const empty = field({ uid: 'cl', signals: { label: 'Cover letter' } });
    expect(findCoverLetterField([empty])?.uid).toBe('cl');
    expect(findCoverLetterField([{ ...empty, value: 'Dear hiring manager' }])).toBeUndefined();
  });

  it('matches the motivation-letter phrasings too', () => {
    for (const label of ['Motivation letter', 'Tell us why you want to join', 'Covering letter']) {
      expect(findCoverLetterField([field({ signals: { label } })])).toBeDefined();
    }
  });
});
