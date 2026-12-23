import { test, expect } from './fixtures';
test('profile sections fit compact windows and keyboard onboarding', async ({
  context,
  extensionId,
}) => {
  const p = await context.newPage();
  await p.goto('chrome-extension://' + extensionId + '/options.html');
  const snap = async (name: string) => {
    if (process.env.UX_DIR) await p.screenshot({ path: process.env.UX_DIR + '/' + name + '.png' });
  };
  await expect(p.getByRole('dialog')).toBeVisible();
  await snap('intro');
  const start = p.getByRole('button', { name: 'Start with contact details' });
  await expect(start).toBeFocused();
  await p.keyboard.press('Shift+Tab');
  await expect(p.getByRole('button', { name: 'Skip setup' })).toBeFocused();
  await p.keyboard.press('Escape');
  await expect(p.getByRole('dialog')).toBeHidden();
  await p.reload();
  await p.locator('nav button').first().waitFor();
  const tabs = await p.locator('nav > button').allTextContents();
  expect(tabs).toHaveLength(18);
  const broken = [];
  for (const label of tabs) {
    await p.setViewportSize({ width: 1152, height: 800 });
    await p.getByRole('navigation').getByRole('button', { name: label, exact: true }).click();
    await expect(p.locator('main')).toBeFocused();
    await expect(p.locator('nav [aria-current]')).toHaveText(label);
    await snap(label);
    await p.setViewportSize({ width: 360, height: 680 });
    await p.evaluate(() => {
      document.documentElement.style.zoom = '1.25';
    });
    await snap(label + '-small');
    if (await p.evaluate(() => document.documentElement.scrollWidth > innerWidth + 1))
      broken.push(label);
    await p.evaluate(() => {
      document.documentElement.style.zoom = '';
    });
  }
  expect(broken).toEqual([]);
});

test('restore a draft, find Training questions and recover from missing or failed AI credentials', async ({
  context,
  extensionId,
}) => {
  const p = await context.newPage();
  await p.goto('chrome-extension://' + extensionId + '/options.html');
  await p.getByRole('button', { name: 'Start with contact details' }).click();
  await p.getByRole('button', { name: 'Save profile' }).click();
  await expect(p.getByRole('alert')).toBeFocused();
  const name = p.getByLabel('First name', { exact: true });
  await name.fill('Ava');
  await expect(p.getByText('Unsaved changes')).toBeVisible();
  await expect
    .poll(() =>
      p.evaluate(
        async () =>
          (await chrome.storage.session.get('profileDraft')).profileDraft?.draft.personal.firstName,
      ),
    )
    .toBe('Ava');
  p.on('dialog', (d) => d.accept());
  await p.reload();
  await expect(name).toHaveValue('Ava');
  await p.getByRole('button', { name: 'Training', exact: true }).click();
  const search = p.getByLabel('Find common questions');
  await search.fill('zz-no-match');
  await expect(p.getByText(/No common questions/)).toBeVisible();
  await search.clear();
  await expect(p.getByPlaceholder('Your answer...').first()).toBeVisible();
  await p.getByRole('button', { name: 'Settings', exact: true }).click();
  await p.evaluate(() => {
    const original = chrome.runtime.sendMessage.bind(chrome.runtime);
    chrome.runtime.sendMessage = ((m: any) =>
      m.type === 'LLM_TEST'
        ? Promise.resolve({
            type: 'LLM_TEST_RESULT',
            ok: false,
            provider: 'mock',
            model: 'test',
            error: 'Mock provider unavailable',
          })
        : original(m)) as typeof chrome.runtime.sendMessage;
  });
  const check = p.getByRole('button', { name: 'Test AI connection' });
  await check.click();
  await expect(p.getByText(/Add an API key above/)).toBeVisible();
  await p.getByLabel('API key', { exact: true }).fill('dummy-test');
  await check.click();
  await expect(p.getByText('Mock provider unavailable')).toBeVisible();
  await p.getByRole('button', { name: 'Personal', exact: true }).click();
  await expect(name).toHaveValue('Ava');
});

test('compact panel preserves edits only for the same question and job, and attaches the selected résumé', async ({
  context,
  extensionId,
}) => {
  const p = await context.newPage();
  await p.goto('chrome-extension://' + extensionId + '/options.html');
  await p.getByRole('button', { name: 'Start with contact details' }).click();
  for (const [label, value] of Object.entries({
    'First name': 'Ava',
    'Last name': 'Test',
    Email: 'ava@example.org',
    Phone: '5550101234',
  }))
    await p.getByLabel(label, { exact: true }).fill(value);
  await p.getByRole('button', { name: 'Documents', exact: true }).click();
  for (const file of ['first.doc', 'second.doc']) {
    await p.getByLabel('Add Résumés').setInputFiles({
      name: file,
      mimeType: 'application/msword',
      buffer: Buffer.from('mock content'),
    });
    await expect(p.getByText(file, { exact: false })).toBeVisible();
  }
  await p.getByRole('button', { name: 'Save profile', exact: true }).click();
  await expect(p.getByText(/Saved ✓/)).toBeVisible();
  const job = await context.newPage();
  await job.route('https://www.naukri.com/**', (r) =>
    r.fulfill({
      contentType: 'text/html; charset=utf-8',
      body: '<form id="application"><div class="chatbot"><p class="botMsg">Preferred programming language</p><input id="answer"></div><label>Upload résumé<input type="file" id="cv"></label><label>Portfolio<input type="file" id="portfolio"></label></form>',
    }),
  );
  await job.goto('https://www.naukri.com/job-listings-1');
  const panel = await context.newPage();
  await panel.setViewportSize({ width: 320, height: 620 });
  await panel.addInitScript(() => {
    const query = chrome.tabs.query.bind(chrome.tabs);
    chrome.tabs.query = (async (q: chrome.tabs.QueryInfo) =>
      query(q.active ? { url: 'https://www.naukri.com/*' } : q)) as typeof chrome.tabs.query;
  });
  await panel.goto('chrome-extension://' + extensionId + '/sidepanel.html');
  const question = panel.getByRole('textbox', { name: /Preferred programming language/ });
  await question.fill('TypeScript');
  await panel.getByRole('button', { name: 'Detect fields' }).click();
  await expect(question).toHaveValue('TypeScript');
  for (const zoom of ['1', '1.25']) {
    await panel.evaluate((z) => {
      document.documentElement.style.zoom = z;
      window.scrollTo(0, 0);
    }, zoom);
    if (process.env.UX_DIR)
      await panel.screenshot({
        path: process.env.UX_DIR + '/panel' + zoom + '.png',
        fullPage: true,
      });
    expect(await panel.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(
      321,
    );
  }
  await panel.getByRole('button', { name: /AI tools/ }).click();
  await expect(panel.getByText('AI features are off.')).toBeVisible();
  await panel.getByRole('button', { name: /AI tools/ }).click();
  await job.locator('.botMsg').evaluate((el) => (el.textContent = 'Preferred office schedule'));
  const next = panel.getByRole('textbox', { name: /Preferred office schedule/ });
  await expect(next).toHaveValue('');
  await next.fill('Remote');
  await job.evaluate(() => history.pushState({}, '', '/job-listings-2'));
  await expect(next).toHaveValue('');
  const picker = panel.getByRole('combobox', { name: /Attach to Upload résumé/i });
  await expect(picker).toHaveValue('');
  await picker.selectOption({ label: 'first.doc' });
  await job.locator('#cv').evaluate((el) =>
    el.addEventListener(
      'change',
      () =>
        setTimeout(() => {
          (el as HTMLInputElement).value = '';
        }, 50),
      { once: true },
    ),
  );
  await panel.getByRole('button', { name: 'Fill reviewed fields' }).click();
  await expect(panel.getByText(/Could not verify the résumé/)).toBeVisible();
  await expect(panel.getByRole('button', { name: /I submitted this/ })).toHaveCount(0);
  await picker.selectOption({ label: 'second.doc' });
  await panel.getByRole('button', { name: 'Fill reviewed fields' }).click();
  await expect(panel.getByText(/Résumé attached/)).toBeVisible();
  expect(await job.locator('#cv').evaluate((e: HTMLInputElement) => e.files?.[0].name)).toBe(
    'second.doc',
  );
  expect(await job.locator('#portfolio').evaluate((e: HTMLInputElement) => e.files?.length)).toBe(
    0,
  );

  await expect(panel.getByRole('button', { name: /I submitted this/ })).toBeVisible();
  await p.getByRole('button', { name: 'Applications', exact: true }).click();
  await p.getByRole('button', { name: 'List', exact: true }).click();
  await p.getByRole('button', { name: 'Edit notes' }).click();
  await p.getByLabel('Application notes').fill('Follow up next week');
  await p.getByRole('dialog').getByRole('button', { name: 'Save', exact: true }).click();
  await expect(p.getByText('Follow up next week')).toBeVisible();
  await p.getByRole('button', { name: 'Analytics', exact: true }).click();
  await expect(p.getByText('Application status')).toBeVisible();
  await panel.evaluate(async () => {
    const { profile } = await chrome.storage.local.get('profile');
    await chrome.storage.local.set({
      profile: { ...profile, settings: { ...profile.settings, llmEnabled: true } },
      llmApiKey: 'mock-key',
    });
    const original = chrome.runtime.sendMessage.bind(chrome.runtime);
    chrome.runtime.sendMessage = ((m: any) =>
      m.type === 'LLM_DRAFT_ANSWER'
        ? new Promise((resolve) =>
            setTimeout(
              () => resolve({ type: 'LLM_DRAFT_RESULT', source: 'llm', answer: 'Example draft' }),
              450,
            ),
          )
        : original(m)) as typeof chrome.runtime.sendMessage;
  });
  await panel.getByRole('button', { name: 'Detect fields' }).click();
  await panel.getByRole('button', { name: /Draft with AI/ }).click();
  await next.fill('Keep this edit');
  await expect(panel.getByRole('button', { name: /Drafting/ })).toHaveCount(0);
  await panel.getByRole('button', { name: /AI tools/ }).click();
  const ask = panel.getByLabel('Application question for AI');
  await ask.fill('What is your salary?');
  await expect(panel.getByRole('button', { name: 'Generate Answer' })).toBeDisabled();
  await ask.fill('Describe a project');
  await panel.getByRole('button', { name: 'Generate Answer' }).click();
  await expect(panel.getByText('Example draft', { exact: true })).toBeVisible();
  await expect(next).toHaveValue('Keep this edit');
  await expect(job.locator('#answer')).toHaveValue('');
});
test('extension pages explain where to start without offering a fill', async ({
  context,
  extensionId,
}) => {
  const p = await context.newPage();
  await p.setViewportSize({ width: 320, height: 540 });
  await p.bringToFront();
  await p.goto('chrome-extension://' + extensionId + '/sidepanel.html');
  await expect(p.getByText(/Chrome settings and extension pages/)).toBeVisible();
  await expect(p.getByRole('button', { name: 'Fill reviewed fields' })).toHaveCount(0);
  if (process.env.UX_DIR) await p.screenshot({ path: process.env.UX_DIR + '/empty.png' });
});
