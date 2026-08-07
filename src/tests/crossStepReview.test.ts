import { describe, it, expect, beforeEach, vi } from 'vitest';

const store: Record<string, unknown> = {};
vi.stubGlobal('chrome', {
  storage: {
    session: {
      get: async (key: string) => ({ [key]: store[key] }),
      set: async (obj: Record<string, unknown>) => {
        Object.assign(store, obj);
      },
      remove: async (key: string) => {
        delete store[key];
      },
    },
  },
});

const { addReviewItems, getReviewItems, resolveReviewItem, clearFillProgress } =
  await import('@/core/storage/fillProgress');

const URL_A = 'https://acme.wd5.myworkdayjobs.com/job/1?utm_source=x';
const URL_B = 'https://acme.wd5.myworkdayjobs.com/job/2';

const item = (uid: string, label: string, step: number, source = 'llm') => ({
  uid,
  label,
  value: `value-${uid}`,
  step,
  source,
});

/**
 * T-12: the wizard advances up to fifteen steps, and the review table only ever shows the
 * step on screen. Without this list, a wrong value filled on step 2 is submitted unseen.
 */
describe('cross-step review list', () => {
  beforeEach(async () => {
    for (const k of Object.keys(store)) delete store[k];
  });

  it('accumulates across steps instead of replacing', async () => {
    await addReviewItems(URL_A, [item('a', 'Why this company?', 0)]);
    await addReviewItems(URL_A, [item('b', 'Notice period', 1)]);

    const items = await getReviewItems(URL_A);
    expect(items.map((i) => i.uid).sort()).toEqual(['a', 'b']);
    expect(items.find((i) => i.uid === 'b')?.step).toBe(1);
  });

  it('updates a field rather than listing it twice when it is re-filled', async () => {
    await addReviewItems(URL_A, [item('a', 'Salary', 0)]);
    await addReviewItems(URL_A, [{ ...item('a', 'Salary', 0), value: 'corrected' }]);

    const items = await getReviewItems(URL_A);
    expect(items).toHaveLength(1);
    expect(items[0].value).toBe('corrected');
  });

  it('drops a field once the user has checked it', async () => {
    await addReviewItems(URL_A, [item('a', 'Salary', 0), item('b', 'Notice', 1)]);
    await resolveReviewItem(URL_A, 'a');
    expect((await getReviewItems(URL_A)).map((i) => i.uid)).toEqual(['b']);
  });

  it('keeps separate jobs apart', async () => {
    await addReviewItems(URL_A, [item('a', 'Salary', 0)]);
    await addReviewItems(URL_B, [item('c', 'Salary', 0)]);
    expect((await getReviewItems(URL_A)).map((i) => i.uid)).toEqual(['a']);
    expect((await getReviewItems(URL_B)).map((i) => i.uid)).toEqual(['c']);
  });

  // It lives in session storage precisely so it outlives the service worker; the panel
  // reads it back at the review step rather than holding it in component state.
  it('survives a reload of the module that wrote it', async () => {
    await addReviewItems(URL_A, [item('a', 'Salary', 0)]);
    vi.resetModules();
    const reloaded = await import('@/core/storage/fillProgress');
    expect((await reloaded.getReviewItems(URL_A)).map((i) => i.uid)).toEqual(['a']);
  });

  it('is cleared with the rest of a job’s progress', async () => {
    await addReviewItems(URL_A, [item('a', 'Salary', 0)]);
    await clearFillProgress(URL_A);
    expect(await getReviewItems(URL_A)).toEqual([]);
  });
});
