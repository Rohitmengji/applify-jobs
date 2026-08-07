import { describe, it, expect, beforeEach, vi } from 'vitest';
import type { TrackedApplication, SubmittedAnswer } from '@/core/storage/blobStore';

// In-memory stand-in for the Dexie applications table.
let rows: TrackedApplication[] = [];

const table = {
  where: (field: keyof TrackedApplication) => ({
    equals: (val: unknown) => ({
      filter: (fn: (a: TrackedApplication) => boolean) => ({
        first: async () => rows.filter((r) => r[field] === val).find(fn) ?? undefined,
      }),
      first: async () => rows.find((r) => r[field] === val),
      toArray: async () => rows.filter((r) => r[field] === val),
    }),
  }),
  put: async (a: TrackedApplication) => {
    rows = [...rows.filter((r) => r.id !== a.id), a];
  },
  update: async (id: string, patch: Partial<TrackedApplication>) => {
    rows = rows.map((r) => (r.id === id ? { ...r, ...patch } : r));
  },
  toArray: async () => rows,
};

vi.mock('@/core/storage/blobStore', () => ({ db: { applications: table } }));

const { logApplication } = await import('@/core/storage/appTracker');

const JOB = {
  company: 'Acme',
  role: 'Senior Engineer',
  url: 'https://boards.greenhouse.io/acme/jobs/1?utm_source=x',
  atsType: 'greenhouse',
};

const answer = (label: string, value: string): SubmittedAnswer => ({ label, value });

describe('submitted-answer snapshot', () => {
  beforeEach(() => {
    rows = [];
  });

  it('records what was put in the form', async () => {
    await logApplication({
      ...JOB,
      answers: [answer('Expected salary', '£95,000'), answer('Notice period', '2 months')],
    });
    expect(rows[0].answers).toHaveLength(2);
    expect(rows[0].answers?.find((a) => a.label === 'Expected salary')?.value).toBe('£95,000');
  });

  // A wizard logs on each step. Keeping only the last screen would lose the salary the
  // user gave on step 2, which is the exact question this feature exists to answer.
  it('merges answers across steps of the same application', async () => {
    await logApplication({ ...JOB, answers: [answer('Expected salary', '£95,000')] });
    await logApplication({ ...JOB, answers: [answer('Notice period', '2 months')] });

    expect(rows).toHaveLength(1);
    const labels = rows[0].answers?.map((a) => a.label);
    expect(labels).toContain('Expected salary');
    expect(labels).toContain('Notice period');
  });

  it('lets a re-fill correct an earlier answer', async () => {
    await logApplication({ ...JOB, answers: [answer('Expected salary', '£95,000')] });
    await logApplication({ ...JOB, answers: [answer('Expected salary', '£105,000')] });
    expect(rows[0].answers).toHaveLength(1);
    expect(rows[0].answers?.[0].value).toBe('£105,000');
  });

  // Pre-v3 rows have no `answers` key at all; reading them must not throw.
  it('tolerates an application stored before the snapshot existed', async () => {
    rows = [
      {
        id: 'old',
        company: 'Acme',
        role: 'Engineer',
        url: 'https://boards.greenhouse.io/acme/jobs/1',
        atsType: 'greenhouse',
        status: 'applied',
        appliedAt: Date.now(),
        updatedAt: Date.now(),
        notes: '',
      } as TrackedApplication,
    ];
    await logApplication({ ...JOB, answers: [answer('Notice period', '1 month')] });
    expect(rows[0].answers?.map((a) => a.label)).toEqual(['Notice period']);
  });
});
