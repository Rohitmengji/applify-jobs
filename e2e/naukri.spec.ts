import { test, expect } from './fixtures';
test('Naukri questions appear after opening a dialog and refresh on a reused editor', async ({
  context,
  extensionId,
}) => {
  const control = await context.newPage();
  await control.goto('chrome-extension://' + extensionId + '/options.html');
  const page = await context.newPage();
  await page.route('https://www.naukri.com/**', (r) =>
    r.fulfill({
      contentType: 'text/html',
      body: `
 <button id="open">Open questions</button><div id="mount"></div>
 <script>document.querySelector('#open').onclick=()=>{
 document.querySelector('#mount').innerHTML='<div role="dialog" class="chatbot"><div id="question">Preferred office schedule</div><div id="answer" contenteditable="plaintext-only" aria-labelledby="question" style="width:300px;height:28px"></div></div>';
 };</script>`,
    }),
  );
  await page.goto('https://www.naukri.com/job-listings-fixture');
  const send = (msg: Record<string, unknown>) =>
    control.evaluate(async (m) => {
      const [t] = await chrome.tabs.query({ url: 'https://www.naukri.com/*' });
      return chrome.tabs.sendMessage(t.id!, m, { frameId: 0 }).catch(() => null);
    }, msg);
  await expect.poll(async () => (await send({ type: 'PING' }))?.type).toBe('PONG');
  await send({ type: 'DETECT' });
  await control.evaluate(() => {
    (window as any).detected = [];
    chrome.runtime.onMessage.addListener((m) => {
      if (m.type === 'DETECTED') (window as any).detected = m.fields;
    });
  });
  await page.locator('#open').click();
  const detected = () => control.evaluate(() => (window as any).detected);
  await expect
    .poll(
      async () =>
        (await detected()).find((f: any) => f.signals.label === 'Preferred office schedule')?.kind,
    )
    .toBe('textarea');
  const fields = await detected();
  const uid = fields.find((f: any) => f.signals.label === 'Preferred office schedule').uid;
  const reply = await send({ type: 'FILL', fields: [{ uid, value: 'Hybrid' }] });
  expect(reply.results[uid].ok).toBe(true);
  await expect(page.locator('#answer')).toHaveText('Hybrid');
  await page.evaluate(() => {
    document.querySelector('#question')!.textContent = 'Preferred programming language';
    document.querySelector('#answer')!.textContent = '';
  });
  await expect
    .poll(async () => (await detected()).find((f: any) => f.uid === uid)?.signals.label)
    .toBe('Preferred programming language');
  const stale = await send({
    type: 'FILL',
    fields: [{ uid, value: 'Hybrid', reviewedLabel: 'Preferred office schedule' }],
  });
  expect(stale.results[uid].ok).toBe(false);
  expect(stale.results[uid].error).toContain('question changed');
  await expect(page.locator('#answer')).toHaveText('');
  await page.locator('#answer').fill('JavaScript');
  const redetect = await send({ type: 'DETECT' });
  expect(redetect.fields.find((f: any) => f.uid === uid).existing).toBe(true);
});
