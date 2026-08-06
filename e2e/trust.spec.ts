import { test, expect } from './fixtures';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const dir = path.dirname(fileURLToPath(import.meta.url));
const FIXTURES = path.resolve(dir, '../src/tests/fixtures');

// Verification for the three paths this branch rewrote that unit tests can't reach:
// the learned-store prune (real chrome.storage + real options UI), the wizard stop
// control (real content script holding its in-flight lock), and the guarantee that a
// halted run never advances the page.

const PROFILE = {
  schemaVersion: 2,
  personal: {
    firstName: 'Jane',
    lastName: 'Doe',
    email: 'jane@example.com',
    phone: '+1-555-0100',
    address: { country: 'United States' },
  },
  links: {},
  workAuth: {
    authorizedToWork: true,
    needsSponsorship: false,
    requiresVisa: false,
    authorizedCountries: [],
  },
  eeo: {},
  experience: [],
  education: [],
  skills: [],
  salary: { period: 'year', marketExpectations: {} },
  documents: { resumes: [], coverLetters: [] },
  answerBank: [],
  references: [],
  coverLetterTemplates: [],
  projects: [],
  settings: { llmEnabled: false, autoAdvanceWizard: true, confidenceThreshold: 0.6 },
};

test.describe('Learned-store prune', () => {
  test('removes only entries the profile already answers', async ({ context, extensionId }) => {
    const page = await context.newPage();
    await page.goto(`chrome-extension://${extensionId}/options.html`);
    await page.waitForLoadState('domcontentloaded');

    // A store shaped like one polluted by the old learn-on-every-fill path: two entries
    // that merely restate the profile, one real correction, one free-text answer, and one
    // redundant-looking entry the user actually typed.
    await page.evaluate((profile) => {
      const now = Date.now();
      return chrome.storage.local.set({
        profile,
        onboardingDone: true,
        learnedFields: {
          'global::text|first name': { key: 'personal.firstName', value: 'Jane', uses: 3, updatedAt: now },
          'greenhouse::text|first name': { key: 'personal.firstName', value: 'Jane', uses: 3, updatedAt: now },
          'global::text|preferred name': { key: 'personal.firstName', value: 'Janey', uses: 1, updatedAt: now },
          'global::textarea|why do you want this role': { key: null, value: 'I like compilers.', uses: 1, updatedAt: now },
          'global::text|legal first name': { key: 'personal.firstName', value: 'Jane', uses: 1, updatedAt: now, origin: 'user' },
        },
      });
    }, PROFILE);

    await page.reload();
    await page.waitForLoadState('domcontentloaded');
    await page.getByRole('button', { name: 'Settings' }).first().click();

    const prune = page.getByRole('button', { name: 'Clean up redundant answers' });
    await expect(prune).toBeVisible();
    await prune.click();

    await expect(page.getByText(/Removed 2 redundant entries; kept 3\./)).toBeVisible();

    const remaining = await page.evaluate(async () => {
      const r = await chrome.storage.local.get('learnedFields');
      // Seeded raw above (the pre-versioning shape); the store rewrites it inside a
      // {__v, data} envelope on first write. Accept either so this asserts the answers,
      // not the wrapper.
      const v = r.learnedFields as { __v?: number; data?: unknown } | undefined;
      const map = (v && '__v' in (v ?? {}) ? v.data : v) ?? {};
      return Object.keys(map as Record<string, unknown>).sort();
    });
    expect(remaining).toEqual([
      'global::textarea|why do you want this role', // free text, no profile key
      'global::text|legal first name', // typed by the user — kept despite matching
      'global::text|preferred name', // a real correction
    ]);

    await page.close();
  });

  test('is idempotent — a second run finds nothing left to remove', async ({
    context,
    extensionId,
  }) => {
    const page = await context.newPage();
    await page.goto(`chrome-extension://${extensionId}/options.html`);
    await page.waitForLoadState('domcontentloaded');

    await page.evaluate((profile) => {
      return chrome.storage.local.set({
        profile,
        onboardingDone: true,
        learnedFields: {
          'global::text|first name': {
            key: 'personal.firstName',
            value: 'Jane',
            uses: 1,
            updatedAt: Date.now(),
          },
        },
      });
    }, PROFILE);

    await page.reload();
    await page.waitForLoadState('domcontentloaded');
    await page.getByRole('button', { name: 'Settings' }).first().click();

    const prune = page.getByRole('button', { name: 'Clean up redundant answers' });
    await prune.click();
    await expect(page.getByText(/Removed 1 redundant entry/)).toBeVisible();

    await prune.click();
    await expect(page.getByText(/Nothing to clean up/)).toBeVisible();

    await page.close();
  });
});

test.describe('Learned-answer triage', () => {
  test('filters by source and forgets the whole filtered set', async ({ context, extensionId }) => {
    const page = await context.newPage();
    await page.goto(`chrome-extension://${extensionId}/options.html`);
    await page.waitForLoadState('domcontentloaded');

    // The shape a store ends up in after the observer bug: answers the user really typed,
    // mixed with the engine's own fills that were wrongly stamped as user-typed.
    await page.evaluate((profile) => {
      const now = Date.now();
      return chrome.storage.local.set({
        profile,
        onboardingDone: true,
        learnedFields: {
          'global::text|preferred name': {
            key: null,
            value: 'Janey',
            uses: 4,
            updatedAt: now,
            origin: 'user',
          },
          'global::textarea|why do you want this role': {
            key: null,
            value: 'I like compilers.',
            uses: 1,
            updatedAt: now,
            origin: 'user',
          },
          'global::text|first name': {
            key: 'personal.firstName',
            value: 'Jane',
            uses: 9,
            updatedAt: now,
            origin: 'engine',
          },
          'lever::text|given name': {
            key: 'personal.firstName',
            value: 'Jane',
            uses: 2,
            updatedAt: now,
            origin: 'engine',
          },
        },
      });
    }, PROFILE);

    await page.reload();
    await page.waitForLoadState('domcontentloaded');
    await page.getByRole('button', { name: 'Training' }).first().click();

    // Every entry is listed, and each says where it came from. Scoped to the row badges so
    // the filter dropdown's own option labels can't satisfy the assertion.
    const rows = page.getByRole('listitem');
    await expect(rows.getByText('you typed it', { exact: true }).first()).toBeVisible();
    await expect(rows.getByText('auto-captured', { exact: true }).first()).toBeVisible();

    // Narrowing to auto-captured is what makes the bulk action safe to offer.
    await page.getByLabel('Filter by where the answer came from').selectOption('engine');
    const forget = page.getByRole('button', { name: /Forget all 2 shown/ });
    await expect(forget).toBeVisible();

    page.once('dialog', (d) => d.accept());
    await forget.click();

    await expect(page.getByRole('button', { name: /Forget all/ })).toBeHidden();

    const remaining = await page.evaluate(async () => {
      const r = await chrome.storage.local.get('learnedFields');
      // Seeded raw above (the pre-versioning shape); the store rewrites it inside a
      // {__v, data} envelope on first write. Accept either so this asserts the answers,
      // not the wrapper.
      const v = r.learnedFields as { __v?: number; data?: unknown } | undefined;
      const map = (v && '__v' in (v ?? {}) ? v.data : v) ?? {};
      return Object.keys(map as Record<string, unknown>).sort();
    });
    expect(remaining).toEqual([
      'global::textarea|why do you want this role',
      'global::text|preferred name',
    ]);

    await page.close();
  });
});

test.describe('Wizard stop', () => {
  test('STOP is answered while a run holds the in-flight lock, and never advances the page', async ({
    context,
  }) => {
    const page = await context.newPage();
    await page.route('https://company.wd5.myworkdayjobs.com/**', (route) => {
      route.fulfill({ contentType: 'text/html', path: path.join(FIXTURES, 'workday.html') });
    });
    await page.goto('https://company.wd5.myworkdayjobs.com/en-US/External/job/test/apply');
    await page.waitForLoadState('domcontentloaded');

    // Count Next-button clicks in the page itself, so "never advanced" is observed rather
    // than inferred from status messages.
    await page.evaluate(() => {
      (window as unknown as { __next: number }).__next = 0;
      for (const b of Array.from(document.querySelectorAll('button'))) {
        if (/save and continue|continue|next/i.test(b.textContent ?? '')) {
          b.addEventListener('click', () => {
            (window as unknown as { __next: number }).__next++;
          });
        }
      }
    });

    const TARGET_URL = 'https://company.wd5.myworkdayjobs.com/*';
    async function currentWorker() {
      const workers = context.serviceWorkers();
      if (workers.length > 0) return workers[workers.length - 1];
      return context.waitForEvent('serviceworker', { timeout: 5000 });
    }
    async function relay<T>(msg: Record<string, unknown>, timeoutMs = 5000): Promise<T | null> {
      const sw = await currentWorker();
      const evalPromise = sw.evaluate(
        async ({ targetUrl, msg, timeoutMs }) => {
          const [tab] = await chrome.tabs.query({ url: targetUrl });
          if (!tab?.id) return null;
          return new Promise((resolve) => {
            chrome.tabs.sendMessage(tab.id!, msg, (r: unknown) => resolve(r ?? null));
            setTimeout(() => resolve(null), timeoutMs);
          });
        },
        { targetUrl: TARGET_URL, msg, timeoutMs },
      );
      return (await Promise.race([
        evalPromise,
        new Promise<null>((resolve) => setTimeout(() => resolve(null), timeoutMs + 2000)),
      ])) as T | null;
    }

    expect(await relay({ type: 'PING' }, 3000), 'content script not injected').not.toBeNull();

    // Start the autonomous run, then immediately ask it to stop. WIZARD_RUN acknowledges
    // straight away and keeps `inFlight` held for the whole multi-step run.
    await relay({ type: 'WIZARD_RUN' }, 5000);
    const stopAck = await relay<{ type: string; status: { phase: string } }>(
      { type: 'WIZARD_STOP' },
      3000,
    );

    // The load-bearing assertion: a guarded STOP would have come back {phase:'error',
    // message:'busy'} — or not at all — because the run it cancels is what holds the lock.
    expect(stopAck, 'STOP was never answered').not.toBeNull();
    expect(stopAck!.status.phase).toBe('stopped');

    await page.waitForTimeout(1500);
    const advanced = await page.evaluate(() => (window as unknown as { __next: number }).__next);
    expect(advanced, 'the run advanced the page after Stop').toBe(0);

    await page.close();
  });
});
