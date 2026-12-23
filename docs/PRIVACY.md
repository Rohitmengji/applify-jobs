# Privacy Policy — OneClick Apply

_Last updated: 2026-07-28_

OneClick Apply is a **local-first** browser extension. Your data stays on your device. We do
not run a server that receives your personal data, we do not sell or share your data, and we
do not include analytics or tracking.

## What the extension stores, and where

- **Your profile** (name, contact details, work authorization, experience, education, skills,
  saved answers) — stored in `chrome.storage.local` **on your device only**. It is never
  synced to our servers (we have none).
- **Your résumé / cover letter files** — stored as bytes in your browser's IndexedDB
  (via Dexie), **on your device only**.
- **Answer memory** is off by default. Once enabled it stores eligible edits made in the panel or on detected job applications. Entries include a normalized question, control type, profile, answer and usage metadata. Some answers also include the posting origin and path. Pause using the side panel. Review, edit or forget answers in Training.
- **Application history** stores the company, role, URL and status of jobs you fill. With memory enabled the tracker can also keep verified answers. Deleting a remembered answer leaves the separate application record intact.

## What leaves your browser

Only two things ever leave your browser, and only when you initiate them:

1. **Résumé/field data → the job application page** when you click **Fill**. This goes to the
   employer's own application form (the page you're on), exactly as if you had typed it.
2. **Optional AI assist → your chosen AI provider.** If — and only if — you enable AI features
   and configure a provider, the extension may send a field's label/question plus relevant
   profile context, résumé text, contact details and job descriptions for actions you request.
   - **OpenAI, Anthropic, or Google Gemini** — requires your **own** API key, sent only to
     that provider's official HTTPS endpoint.
   - **Ollama (local)** — runs entirely on your own machine (`http://localhost:11434` by
     default); no data leaves your device at all for this option.

   This call is made only from the background service worker, only over HTTPS (or to your
   local Ollama instance), and only for fields you ask it to help with. Your API key is
   stored locally and never sent anywhere except your chosen provider. If you don't enable
   AI, no external calls are made.

## Sensitive data

The extension filters recognized sensitive fields, including EEO disclosures, government IDs, financial accounts, salary, work authorization and consent. You handle these on the application page. Detection uses labels and control metadata. Avoid entering secrets into free-text answers. Review all steps and submit yourself.

## Deleting your data

Settings → **Danger zone** → **Delete all my data** removes everything in one action:
profile and every saved variant, résumés and cover letters, remembered answers, saved
answers, application history, activity and usage logs, bug reports, and your AI key. Both
extension storage areas are cleared wholesale and the IndexedDB database is dropped, so
the operation is irreversible. Profile JSON excludes files, other profiles, remembered answers, history and keys. Training has a separate export for remembered answers. Deletion cannot recall submissions, provider requests or downloaded exports.

## Local data

The extension adds no separate storage encryption. Protect access to your device and browser profile. Trusted extension pages manage credentials and the worker handles provider requests.

## Contact

Questions: rohitmengjih@gmail.com
