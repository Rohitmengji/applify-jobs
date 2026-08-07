import { describe, it, expect, vi } from 'vitest';
import { renderHook, act } from '@testing-library/react';

const sendToFrame = vi.fn(async () => ({ type: 'PAGE_INFO' }));
vi.mock('@/entrypoints/sidepanel/lib/messaging', () => ({
  sendToFrame: (...a: unknown[]) => sendToFrame(...(a as [])),
  fileToB64: async () => 'b64',
}));
vi.mock('@/core/messages', () => ({ sendTypedToBackground: vi.fn() }));
vi.mock('@/core/storage/profileStore', () => ({
  getProfile: vi.fn(),
  saveProfile: vi.fn(),
}));
vi.mock('@/core/storage/blobStore', () => ({ getFile: vi.fn(), putBlob: vi.fn() }));

const { useTailoredResume } = await import('@/entrypoints/sidepanel/hooks/useTailoredResume');

const activeTabGuard = vi.fn(async () => 1 as number | null);

function setup() {
  return renderHook(() =>
    useTailoredResume({
      fields: [],
      activeTabGuard,
      currentTabId: () => 1,
      selectedResumeId: undefined,
      onNotice: vi.fn(),
      onResumeSaved: vi.fn(),
    }),
  );
}

/**
 * The extraction (T-18) is meant to be behaviour-neutral, so what is worth pinning is the
 * guard every action shares: before anything has been tailored there is no file, and each
 * of these would otherwise dereference null.
 */
describe('useTailoredResume', () => {
  it('starts with nothing tailored and not busy', () => {
    const { result } = setup();
    expect(result.current.tailored).toBeNull();
    expect(result.current.tailorBusy).toBe(false);
  });

  it('every action is a no-op until a résumé has been tailored', async () => {
    const { result } = setup();
    await act(async () => {
      result.current.downloadTailored();
      await result.current.attachTailored();
      await result.current.saveTailoredToResumes();
    });
    // attachTailored must bail before it asks which tab it is on, or a stray FILL_FILE
    // could reach the page with no file behind it.
    expect(sendToFrame).not.toHaveBeenCalled();
    expect(result.current.tailored).toBeNull();
  });

  it('dismissing clears the result', async () => {
    const { result } = setup();
    await act(async () => result.current.dismissTailored());
    expect(result.current.tailored).toBeNull();
  });
});
