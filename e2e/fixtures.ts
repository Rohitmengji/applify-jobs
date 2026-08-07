import { test as base, chromium, type BrowserContext } from '@playwright/test';
import { createHash } from 'node:crypto';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const dir = path.dirname(fileURLToPath(import.meta.url));
// The built, unpacked extension. Run `pnpm build` first.
const EXTENSION_PATH = path.resolve(dir, '../.output/chrome-mv3');

// A Playwright fixture that launches a persistent Chromium with the OneClick Apply extension
// loaded, and exposes its extension id (parsed from the MV3 service worker URL).
//
// Headless by default so a run doesn't throw a window in front of whatever you're doing.
// `channel: 'chromium'` is load-bearing: plain `headless: true` gives Playwright's headless
// SHELL, which cannot load extensions at all — every test then hangs waiting for a service
// worker that never starts. The channel selects full Chromium in new-headless mode instead.
// HEADED=1 to watch a run.
const HEADED = process.env.HEADED === '1';

export const test = base.extend<{ context: BrowserContext; extensionId: string }>({
  context: async ({}, use) => {
    const context = await chromium.launchPersistentContext('', {
      channel: 'chromium',
      headless: !HEADED,
      args: [
        `--disable-extensions-except=${EXTENSION_PATH}`,
        `--load-extension=${EXTENSION_PATH}`,
      ],
    });
    await use(context);
    await context.close();
  },
  extensionId: async ({ context }, use) => {
    // Derived from the extension's absolute path, exactly as Chrome does it for an unpacked
    // load. Waiting on the `serviceworker` event instead is a race: in headless the MV3
    // worker often doesn't start until something addresses the extension, so the wait and
    // the thing that would end it deadlock. Opening a page below is what wakes it.
    const hash = createHash('sha256').update(EXTENSION_PATH).digest('hex');
    const extensionId = [...hash.slice(0, 32)]
      .map((c) => String.fromCharCode(97 + parseInt(c, 16)))
      .join('');

    if (context.serviceWorkers().length === 0) {
      // Addressing the extension is what starts its MV3 worker. Poll rather than awaiting
      // the `serviceworker` event: if the worker started before we attached, that event has
      // already fired and waiting on it just burns the timeout.
      const probe = await context.newPage();
      await probe.goto(`chrome-extension://${extensionId}/options.html`).catch(() => {});
      const deadline = Date.now() + 15_000;
      while (context.serviceWorkers().length === 0 && Date.now() < deadline) {
        await probe.waitForTimeout(100);
      }
      await probe.close();
    }
    await use(extensionId);
  },
});

export const expect = test.expect;
