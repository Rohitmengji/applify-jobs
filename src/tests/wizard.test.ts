import { describe, it, expect, vi } from 'vitest';
import { runWizard } from '@/core/engine/wizard';
import type { SiteAdapter } from '@/core/engine/adapters/types';
import type { WizardStatus } from '@/core/types';

function adapter(over: Partial<SiteAdapter> = {}): SiteAdapter {
  const next = document.createElement('button');
  return {
    id: 'test',
    matches: () => true,
    isReviewStep: () => false,
    findNextButton: () => next,
    ...over,
  };
}

describe('runWizard — stop control', () => {
  it('halts before filling when stop is already requested', async () => {
    const fillStep = vi.fn(async () => {});
    const seen: WizardStatus[] = [];
    await runWizard(
      adapter(),
      (s) => seen.push(s),
      fillStep,
      15,
      () => true,
    );

    expect(fillStep).not.toHaveBeenCalled();
    expect(seen).toEqual([{ phase: 'stopped', step: 0 }]);
  });

  it('does not advance to the next page when stop lands mid-step', async () => {
    let stop = false;
    const next = document.createElement('button');
    const click = vi.fn();
    next.addEventListener('click', click);
    const fillStep = vi.fn(async () => {
      stop = true; // user hits Stop while this step is filling
    });
    const seen: WizardStatus[] = [];

    await runWizard(
      adapter({ findNextButton: () => next }),
      (s) => seen.push(s),
      fillStep,
      15,
      () => stop,
    );

    expect(fillStep).toHaveBeenCalledTimes(1); // the in-flight step finishes
    expect(click).not.toHaveBeenCalled(); // but the page is never advanced
    expect(seen.at(-1)).toEqual({ phase: 'stopped', step: 0 });
  });

  it('runs to the review step when never stopped', async () => {
    let step = 0;
    const seen: WizardStatus[] = [];
    await runWizard(
      adapter({ isReviewStep: () => step >= 2 }),
      (s) => seen.push(s),
      async () => {
        step++;
      },
    );

    expect(seen.at(-1)).toEqual({ phase: 'review', step: 2 });
  });
});
