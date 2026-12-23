import { test, expect } from './fixtures';
import type { DetectedField } from '../src/core/types';

test('opt-in manual answers survive a different posting, corrections, pause and profile switching', async ({
  context,
  extensionId,
}) => {
  const control = await context.newPage();
  await control.goto('chrome-extension://' + extensionId + '/options.html');
  const page = await context.newPage();
  await page.route('https://boards.greenhouse.io/**', (r) =>
    r.fulfill({
      contentType: 'text/html',
      body: `
   <form id="application">
   <p><label>Preferred office schedule<input id="schedule"></label></p>
   <p><label>Expected salary<input id="salary"></label></p>
   <p><label>First name<input id="first"></label></p>
   <p><label>Portfolio<input type="file" id="portfolio"></label></p>
   <p><label>I agree to the terms<input type="checkbox" id="agree"></label></p>
   <button onclick="document.body.dataset.clicked='yes';return false">Next and submit</button></form>`,
    }),
  );
  const open = async (id: number) => {
    await page.goto('https://boards.greenhouse.io/demo/jobs/' + id);
    await expect(page.locator('#schedule')).toBeVisible();
  };
  await open(1);
  const send = (msg: Record<string, unknown>) =>
    control.evaluate(async (m) => {
      const [tab] = await chrome.tabs.query({ url: 'https://boards.greenhouse.io/*' });
      return chrome.tabs.sendMessage(tab.id!, m, { frameId: 0 }).catch(() => null);
    }, msg);
  const detect = async () => {
    await expect.poll(async () => (await send({ type: 'PING' }))?.type).toBe('PONG');
    const reply = await send({ type: 'DETECT' });
    expect(reply?.type).toBe('DETECTED');
    return (id: string) => (reply.fields as DetectedField[]).find((f) => f.signals.id === id)!;
  };
  const memory = async () =>
    control.evaluate(async () =>
      Object.values(
        (await chrome.storage.local.get('learnedFields')).learnedFields?.data ?? {},
      ).map((x: any) => x.value),
    );
  const enter = async (id: string, value: string) => {
    await page.locator('#' + id).fill(value);
    await page.locator('#' + id).blur();
  };
  let fields = await detect();
  expect(fields('schedule')?.memoryKey).toBeUndefined();
  await enter('schedule', 'Off');
  await control.evaluate(() => chrome.storage.local.set({ rememberEdits: true }));
  fields = await detect();
  expect(fields('schedule').memoryKey).toBeTruthy();
  await enter('schedule', 'Hybrid');
  await enter('salary', '123456');
  await expect.poll(memory).toEqual(['Hybrid']);
  await open(2);
  fields = await detect();
  expect(fields('schedule')).toMatchObject({ source: 'learned', value: 'Hybrid' });
  await page.locator('#first').fill('Existing');
  const result = await send({
    type: 'FILL',
    fields: ['schedule', 'salary', 'first', 'agree'].map((id) => ({
      uid: fields(id).uid,
      value: id === 'schedule' ? 'Hybrid' : 'yes',
    })),
  });
  expect(result.results[fields('schedule').uid].ok).toBe(true);
  await expect(page.locator('#schedule')).toHaveValue('Hybrid');
  await expect(page.locator('#first')).toHaveValue('Existing');
  await expect(page.locator('#salary')).toHaveValue('');
  await expect(page.locator('#agree')).not.toBeChecked();
  expect(
    (
      await send({
        type: 'FILL_FILE',
        uid: fields('portfolio').uid,
        filename: 'demo.pdf',
        mime: 'application/pdf',
        b64: 'QQ==',
      })
    ).ok,
  ).toBe(false);
  for (const type of ['WIZARD_RUN', 'WIZARD_NEXT', 'FILL_AND_NEXT'])
    expect((await send({ type })).status.phase).toBe('stopped');
  await expect(page.locator('body')).not.toHaveAttribute('data-clicked', 'yes');
  await enter('schedule', 'Remote');
  await expect.poll(memory).toContain('Remote');
  await open(3);
  expect((await detect())('schedule').value).toBe('Remote');
  await control.evaluate(() => chrome.storage.local.set({ activeVariant: 'other' }));
  expect((await detect())('schedule').value).toBeNull();
  await control.evaluate(() =>
    chrome.storage.local.set({ activeVariant: null, rememberEdits: false }),
  );
  expect((await detect())('schedule').value).toBeNull();
  await enter('schedule', 'Do not store');
  expect(await memory()).not.toContain('Do not store');
});

test('panel opt-in saves a typed answer and shows it again before filling', async ({
  context,
  extensionId,
}) => {
  const page = await context.newPage();
  await page.route('https://boards.greenhouse.io/**', (r) =>
    r.fulfill({
      contentType: 'text/html',
      body: '<form id="application"><label>Favorite programming language<input id="language"></label></form>',
    }),
  );
  await page.goto('https://boards.greenhouse.io/demo/jobs/panel');
  const panel = await context.newPage();
  await panel.setViewportSize({ width: 350, height: 780 });
  await panel.addInitScript(() => {
    if (!location.href.startsWith('chrome-extension:')) return;
    const query = chrome.tabs.query.bind(chrome.tabs);
    chrome.tabs.query = (async (q: chrome.tabs.QueryInfo) =>
      query(q.active ? { url: 'https://boards.greenhouse.io/*' } : q)) as typeof chrome.tabs.query;
  });
  await panel.goto('chrome-extension://' + extensionId + '/sidepanel.html');
  const check = panel.getByRole('checkbox', { name: /Remember my answers/ });
  await expect(check).not.toBeChecked();
  await check.check();
  await expect(check).toBeEnabled();
  await expect(check).toBeChecked();
  const question = panel.getByRole('textbox', { name: /Favorite programming language/i });
  await question.fill('TypeScript');
  await question.blur();
  await expect
    .poll(() =>
      panel.evaluate(
        async () =>
          Object.keys((await chrome.storage.local.get('learnedFields')).learnedFields?.data ?? {})
            .length,
      ),
    )
    .toBe(1);
  await panel.getByRole('button', { name: 'Detect fields', exact: true }).click();
  await expect(question).toHaveValue('TypeScript');
  await expect(page.locator('#language')).toHaveValue('');
  await panel.getByRole('button', { name: 'Fill reviewed fields' }).click();
  await expect(page.locator('#language')).toHaveValue('TypeScript');
  await expect(panel.getByRole('button', { name: /Undo last fill/ })).toBeVisible();
  await panel.getByRole('button', { name: /Undo last fill/ }).click();
  await expect(page.locator('#language')).toHaveValue('');
  await panel.getByRole('button', { name: 'Forget this answer' }).click();
  await expect(question).toHaveValue('');
  await expect
    .poll(() =>
      panel.evaluate(
        async () =>
          Object.keys((await chrome.storage.local.get('learnedFields')).learnedFields?.data ?? {})
            .length,
      ),
    )
    .toBe(0);
  await panel.getByRole('button', { name: 'Detect fields', exact: true }).click();
  await expect(question).toHaveValue('');
});

test('Settings imports only the selected dummy OpenAI key without enabling AI', async ({
  context,
  extensionId,
}) => {
  const options = await context.newPage();
  await options.goto('chrome-extension://' + extensionId + '/options.html');
  await options.evaluate(() => chrome.storage.local.set({ onboardingDone: true }));
  await options.reload();
  await options.getByRole('button', { name: 'Settings' }).first().click();
  const fake = 'sk-' + 'testing'.repeat(5);
  await options.getByLabel(/Import OpenAI key/).setInputFiles({
    name: '.env',
    mimeType: 'text/plain',
    buffer: Buffer.from('OTHER=discard\nOpenAIKey=' + fake + '\n'),
  });
  await expect(options.getByText(/OpenAI key saved locally/)).toBeVisible();
  const result = await options.evaluate(async (expected) => {
    const v = await chrome.storage.local.get(null);
    return {
      matched: expected === v.llmApiKey,
      provider: v.llmProvider,
      enabled: !!v.profile?.settings?.llmEnabled,
      other: 'OTHER' in v,
    };
  }, fake);
  expect(result).toEqual({ matched: true, provider: 'openai', enabled: false, other: false });
});

test('does not save synthetic events, duplicated questions or unrelated forms and flags reverted writes', async ({
  context,
  extensionId,
}) => {
  const control = await context.newPage();
  await control.goto('chrome-extension://' + extensionId + '/options.html');
  await control.evaluate(() => chrome.storage.local.set({ rememberEdits: true }));
  const page = await context.newPage();
  await page.route('https://boards.greenhouse.io/**', (r) =>
    r.fulfill({
      contentType: 'text/html',
      body: `
 <form id="application"><p><label>Technology<input id="tech" oninput="setTimeout(()=>this.value='',50)"></label></p>
 <p><label>Office<input id="a"></label></p><p><label>Office<input id="b"></label></p>
 <p><label>Upload résumé<input type="file" id="resume"></label></p></form>
 <form id="newsletter"><label>Subscription address<input id="address"></label></form>`,
    }),
  );
  await page.goto('https://boards.greenhouse.io/demo/jobs/events');
  const send = (msg: Record<string, unknown>) =>
    control.evaluate(async (m) => {
      const [tab] = await chrome.tabs.query({ url: 'https://boards.greenhouse.io/*' });
      return chrome.tabs.sendMessage(tab.id!, m, { frameId: 0 }).catch(() => null);
    }, msg);
  await expect.poll(async () => (await send({ type: 'PING' }))?.type).toBe('PONG');
  const reply = await send({ type: 'DETECT' });
  const fields = (id: string) =>
    (reply.fields as DetectedField[]).find((f) => f.signals.id === id)!;
  expect(fields('a').memoryKey).toBeUndefined();
  expect(fields('b').memoryKey).toBeUndefined();
  expect(fields('address').memoryKey).toBeUndefined();
  const uid = fields('tech').uid;
  await page.locator('#tech').evaluate((el: HTMLInputElement) => {
    el.value = 'synthetic';
    el.dispatchEvent(new Event('change', { bubbles: true }));
    el.value = '';
  });
  await page.locator('#address').fill('skip');
  await page.locator('#address').blur();
  const result = await send({ type: 'FILL', fields: [{ uid, value: 'JavaScript' }] });
  expect(result.results[uid].ok).toBe(false);
  expect(
    (
      await send({
        type: 'FILL_FILE',
        uid: fields('resume').uid,
        filename: 'demo.pdf',
        mime: 'application/pdf',
        b64: 'QQ==',
      })
    ).ok,
  ).toBe(true);
  expect(
    await control.evaluate(async () =>
      Object.keys((await chrome.storage.local.get('learnedFields')).learnedFields?.data ?? {}),
    ),
  ).toHaveLength(0);
});

test('real profile saves preserve Training and switching back restores the default', async ({
  context,
  extensionId,
}) => {
  const options = await context.newPage();
  await options.goto('chrome-extension://' + extensionId + '/options.html');
  await options.evaluate(() => chrome.storage.local.set({ onboardingDone: true }));
  await options.reload();
  const name = options.getByLabel('First name', { exact: true });
  await name.fill('Sam');
  await options.getByLabel('Phone', { exact: true }).fill('5550101234');
  await options.getByLabel('Last name', { exact: true }).fill('Applicant');
  await options.getByLabel('Email', { exact: true }).fill('sam@example.org');
  const save = options.getByRole('button', { name: 'Save profile', exact: true });
  await save.click();
  const storedName = () =>
    options.evaluate(
      async () => (await chrome.storage.local.get('profile')).profile?.personal?.firstName,
    );
  await expect.poll(storedName).toBe('Sam');
  await options.getByRole('button', { name: 'Training', exact: true }).click();
  await options.getByPlaceholder('Your answer...').first().fill('Example answer');
  await options.getByRole('button', { name: 'Save All Answers' }).click();
  await expect(options.getByText(/Training answers saved/)).toBeVisible();
  await save.click();
  await expect
    .poll(() =>
      options.evaluate(async () => (await chrome.storage.session.get('profileDraft')).profileDraft),
    )
    .toBeUndefined();
  await options.getByRole('button', { name: 'Personal', exact: true }).click();
  options.once('dialog', (d) => d.accept('Second'));
  await options.getByTitle('Save current profile as a new variant').click();
  await expect(options.getByLabel('Active profile')).not.toHaveValue('');
  await name.fill('Jo');
  await save.click();
  await expect.poll(storedName).toBe('Jo');
  await options.getByLabel('Active profile').selectOption('');
  await expect(name).toHaveValue('Sam');
  await options.reload();
  await options.getByRole('button', { name: 'Training', exact: true }).click();
  await expect(options.getByPlaceholder('Your answer...').first()).toHaveValue('Example answer');
});
