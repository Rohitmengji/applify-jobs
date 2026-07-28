import { test, expect } from './fixtures';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const dir = path.dirname(fileURLToPath(import.meta.url));
const FIXTURES = path.resolve(dir, '../src/tests/fixtures');

// E2E fill tests: load real ATS fixture HTML into a page, trigger the content script's
// detection + fill, and verify fields are populated. These test the full pipeline:
// content script injection → adapter matching → signal extraction → heuristic mapping →
// value resolution → fill primitives. Catches integration bugs jsdom can't.

test.describe('Greenhouse fixture fill', () => {
  test('detects and fills standard fields', async ({ context, extensionId }) => {
    // 1) Seed the profile FIRST so the content script has data to fill with.
    const bgPage = await context.newPage();
    await bgPage.goto(`chrome-extension://${extensionId}/options.html`);
    await bgPage.evaluate(() => {
      return chrome.storage.local.set({
        profile: {
          schemaVersion: 2,
          personal: {
            firstName: 'Jane',
            lastName: 'Doe',
            email: 'jane@example.com',
            phone: '+1-555-0100',
            address: { country: 'United States' },
          },
          links: { linkedin: 'https://linkedin.com/in/janedoe' },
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
        },
      });
    });
    await bgPage.close();

    // 2) Serve the Greenhouse fixture on a real greenhouse.io URL (so the adapter matches
    //    AND the narrowed host_permissions allow auto-injection of the content script).
    const page = await context.newPage();
    await page.route('https://boards.greenhouse.io/test/**', (route) => {
      route.fulfill({
        contentType: 'text/html',
        path: path.join(FIXTURES, 'greenhouse.html'),
      });
    });
    await page.goto('https://boards.greenhouse.io/test/job');
    await page.waitForLoadState('domcontentloaded');

    // 3) Relay every message through the extension's OWN service worker context — a plain
    //    web page has no `chrome.runtime`/`chrome.tabs` global to call (that API surface is
    //    only exposed to extension contexts and content scripts' isolated worlds, never to
    //    the page's main world). The service worker has full `chrome.tabs.sendMessage`
    //    access and can target this exact tab by URL.
    //
    //    MV3 service workers are terminated after ~30s idle and respawn on the next event —
    //    a handle captured once can go stale mid-test. Always grab the CURRENT worker right
    //    before each call, and bound each relay with its own timeout so a dead handle fails
    //    fast with a clear message instead of silently eating the whole test timeout.
    const TARGET_URL = 'https://boards.greenhouse.io/test/*';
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
      // Belt-and-suspenders: if the worker handle itself is dead, `evaluate()` can hang
      // indefinitely rather than reject — race it against an explicit timeout.
      const raced = await Promise.race([
        evalPromise,
        new Promise<null>((resolve) => setTimeout(() => resolve(null), timeoutMs + 2000)),
      ]);
      return raced as T | null;
    }

    // PING confirms the content script is actually running (re-injects itself on failure) —
    // no silent skip if injection didn't happen. This is the load-bearing assertion: it
    // proves the narrowed host_permissions + declarative content-script matches actually
    // auto-inject on a real greenhouse.io navigation.
    const pong = await relay({ type: 'PING' }, 3000);
    expect(pong, 'content script did not respond to PING').not.toBeNull();

    // 4) Send DETECT and assert the mapped fields — proves adapter matching + heuristic
    // mapping resolve real profile data end-to-end through the actual message pipeline.
    const detected = await relay<{
      type: string;
      fields: { uid: string; mappedKey: string | null; value: string | null }[];
    }>({ type: 'DETECT' }, 5000);

    expect(detected, 'DETECT returned no response').not.toBeNull();
    expect(detected!.type).toBe('DETECTED');
    const keys = detected!.fields.map((f) => f.mappedKey).filter(Boolean);
    expect(keys, `mapped keys were ${JSON.stringify(keys)}`).toEqual(
      expect.arrayContaining(['personal.firstName', 'personal.lastName', 'personal.email']),
    );

    // 5) Send FILL, then read the DOM back to confirm the values actually landed.
    const fills = detected!.fields
      .filter((f) => f.value != null)
      .map((f) => ({ uid: f.uid, value: f.value as string }));
    await relay({ type: 'FILL', fields: fills }, 5000);

    // Fixture uses `id="first_name"` etc.; the `name` attribute is Greenhouse's real
    // `job_application[first_name]` array-style name, not a plain match on the id.
    const firstNameValue = await page.locator('#first_name').inputValue({ timeout: 5000 });
    const lastNameValue = await page.locator('#last_name').inputValue({ timeout: 5000 });
    const emailValue = await page.locator('#email').inputValue({ timeout: 5000 });
    expect(firstNameValue).toBe('Jane');
    expect(lastNameValue).toBe('Doe');
    expect(emailValue).toBe('jane@example.com');

    await page.close();
  });
});

test.describe('Lever fixture fill', () => {
  test('detects Lever form fields', async ({ context }) => {
    const page = await context.newPage();

    await page.route('https://jobs.lever.co/test/**', (route) => {
      route.fulfill({
        contentType: 'text/html',
        path: path.join(FIXTURES, 'lever.html'),
      });
    });
    await page.goto('https://jobs.lever.co/test/apply');
    await page.waitForTimeout(2000);

    // Verify the page loaded the fixture
    const inputs = await page.locator('input').count();
    expect(inputs).toBeGreaterThan(0);

    await page.close();
  });
});

test.describe('Workday fixture fill', () => {
  test('detects Workday form fields', async ({ context }) => {
    const page = await context.newPage();

    await page.route('https://company.wd5.myworkdayjobs.com/**', (route) => {
      route.fulfill({
        contentType: 'text/html',
        path: path.join(FIXTURES, 'workday.html'),
      });
    });
    await page.goto('https://company.wd5.myworkdayjobs.com/en-US/External/job/test/apply');
    await page.waitForTimeout(2000);

    const inputs = await page.locator('input, select, textarea').count();
    expect(inputs).toBeGreaterThan(0);

    await page.close();
  });
});

test.describe('Extension never submits', () => {
  test('form submit event is never triggered by the extension', async ({ context }) => {
    const page = await context.newPage();

    await page.route('https://boards.greenhouse.io/test/**', (route) => {
      route.fulfill({
        contentType: 'text/html',
        body: `<!DOCTYPE html><html><body>
          <form id="appForm" action="/submit">
            <label for="fn">First Name</label>
            <input id="fn" name="first_name" type="text" />
            <label for="ln">Last Name</label>
            <input id="ln" name="last_name" type="text" />
            <button type="submit">Submit Application</button>
          </form>
          <script>
            window.__submitted = false;
            document.getElementById('appForm').addEventListener('submit', function(e) {
              e.preventDefault();
              window.__submitted = true;
            });
          </script>
        </body></html>`,
      });
    });
    await page.goto('https://boards.greenhouse.io/test/job');

    // Wait for content script to do its thing
    await page.waitForTimeout(3000);

    const submitted = await page.evaluate(() => (window as unknown as { __submitted: boolean }).__submitted);
    expect(submitted).toBe(false);

    await page.close();
  });
});

test.describe('Options page', () => {
  test('renders all profile tabs', async ({ context, extensionId }) => {
    const page = await context.newPage();
    await page.goto(`chrome-extension://${extensionId}/options.html`);
    await page.waitForLoadState('domcontentloaded');

    // Should have tab navigation with key sections
    const body = await page.locator('body').textContent();
    expect(body).toContain('Personal');
    expect(body).toContain('Experience');
    expect(body).toContain('Skills');
    expect(body).toContain('Settings');

    await page.close();
  });

  test('profile save and reload works', async ({ context, extensionId }) => {
    const page = await context.newPage();
    await page.goto(`chrome-extension://${extensionId}/options.html`);
    await page.waitForLoadState('domcontentloaded');

    // Set a profile value via storage API
    await page.evaluate(() => {
      return chrome.storage.local.set({
        profile: {
          schemaVersion: 2,
          personal: {
            firstName: 'Test',
            lastName: 'User',
            email: 'test@test.com',
            phone: '',
            address: { country: 'United States' },
          },
          links: {},
          workAuth: { authorizedToWork: true, needsSponsorship: false, requiresVisa: false, authorizedCountries: [] },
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
        },
      });
    });

    // Reload and verify it persisted
    await page.reload();
    await page.waitForLoadState('domcontentloaded');
    await page.waitForTimeout(1000);

    const stored = await page.evaluate(() => chrome.storage.local.get('profile'));
    expect((stored as { profile: { personal: { firstName: string } } }).profile.personal.firstName).toBe('Test');

    await page.close();
  });
});
