# OneClick Apply

**A Chrome extension for reviewing and filling job applications.**

## Version 0.5.0

Start with **Personal** or **Documents**. In a narrow window, use the section menu below the profile name. Select **Save profile** to keep edits. Use **Import or export** for profile JSON or extraction from your stored PDF. A JSON import opens for review before saving. It does not back up uploaded files, remembered answers, history or API credentials.

See the [UI review and verification checklist](docs/UI_UX_AUDIT.md) for browser coverage and limitations.

## Apply with fewer repeated answers

Open the extension on a job application. Review the suggested values, choose a résumé if the panel identifies one clear upload destination, then select **Fill reviewed fields**. The applicant handles consent, personal disclosures, salary, work authorization, step changes and submission. Use **Undo last fill** to revert supported controls. Check uploads on the page.

**Remember my answers on this device** is optional. Enable it once, then type in the panel or directly into a detected application. The next time the same question and control type appear, check the **Remembered** answer in the preview. Editing it updates the saved answer. Switching profiles separates answers. Employer-specific wording can restrict reuse to one posting. Repeated or ambiguous labels and incompatible choices can require a fresh answer.

Pause reuse with the same switch. In **Options → Training → Learned answers** you can edit, delete and export saved answers. Legacy answers without a profile remain available there for review. Explicit Training answers are part of your profile and remain available independently of the switch.

## Architecture

- The content script detects controls, observes applicant edits on reviewed forms, fills empty controls and verifies the results in the same frame.
- The side panel previews answers and lets the applicant choose each fill. The job queue opens one link at a time.
- The background worker stores manual edits, scopes retrieval and handles requested AI calls.
- Options manages profiles, documents, Training and provider settings. Chrome extension storage holds profile data. IndexedDB holds files and application history.

## Tech stack

TypeScript (strict) · [WXT](https://wxt.dev) 0.20 (MV3 framework) · React 19 + Tailwind 4 · Zod 3
(schema) · Dexie 4 (IndexedDB) · Vitest 3 + Testing Library · Playwright (E2E). pnpm via
corepack, Node ≥ 22.13.

## Getting started

```bash
corepack enable                  # provides pnpm
pnpm install                     # installs deps + runs `wxt prepare`
pnpm build                       # build the unpacked Chrome extension
```

Load unpacked: `chrome://extensions` → enable _Developer mode_ → _Load unpacked_ → select `.output/chrome-mv3/`.

### Scripts

| Command        | What                                                 |
| -------------- | ---------------------------------------------------- |
| `pnpm dev`     | Dev build + HMR                                      |
| `pnpm build`   | Production build → `.output/chrome-mv3/`             |
| `pnpm zip`     | Zip for the Chrome Web Store                         |
| `pnpm compile` | `wxt prepare` + `tsc --noEmit` + fixture-drift check |
| `pnpm test`    | Run the Vitest suite                                 |
| `pnpm lint`    | ESLint                                               |
| `pnpm format`  | Prettier write                                       |

## Privacy

Filling sends your selected information to the employer’s page. AI actions can send questions, job details, profile context or résumé text to your selected provider. The local tracker records jobs you fill and, with memory enabled, verified field values. A profile JSON export omits document bytes, other profiles, learned answers, tracker data and credentials. See [Privacy](docs/PRIVACY.md).

## Optional AI

Use **Settings → Import OpenAI key** to select a local .env file with a single OpenAIKey or OPENAI_API_KEY entry. This replaces the provider key and resets model overrides. Enable **AI assist**, save the profile and choose **Test AI connection** if you want a live request. The key stays out of the build. Detection and answer memory work without AI.

- **Cost protection** — rate limiter (20/min) and a daily call budget (500/day), plus a
  30-day mapping cache and an answer bank that suppress repeat calls. Set a spending cap on
  the provider side too.
- **Provider keys** stay in local extension storage. The background worker sends them to the selected provider's official HTTPS endpoint.
- **Ollama** — runs locally and needs no key at all.

See [`docs/SETUP_GUIDE.md`](docs/SETUP_GUIDE.md) for installation and
[`docs/API_KEY_GUIDE.md`](docs/API_KEY_GUIDE.md) for step-by-step key setup.

## Verification

Run pnpm compile, pnpm lint, pnpm test and pnpm build. Install the test browser with pnpm e2e:install and run pnpm e2e against the build. The tests in e2e/memory.spec.ts use local fixtures and fake credentials. Live employer widgets and provider accounts need separate verification. See the [manual checklist](src/tests/manual-checklist.md).

## Contributing

Run `pnpm compile && pnpm test && pnpm lint && pnpm build` before pushing. See `push.sh` for the gated push-to-PR flow.

## Documentation

| Document                                         | Purpose                                                     |
| ------------------------------------------------ | ----------------------------------------------------------- |
| [`docs/SETUP_GUIDE.md`](docs/SETUP_GUIDE.md)     | Installation & first-time setup guide for users             |
| [`docs/API_KEY_GUIDE.md`](docs/API_KEY_GUIDE.md) | Step-by-step guide to get your own OpenAI/Anthropic API key |
| [`docs/PERMISSIONS.md`](docs/PERMISSIONS.md)     | Extension permissions explained                             |
| [`docs/PRIVACY.md`](docs/PRIVACY.md)             | Privacy policy                                              |
| [`IMPLEMENTATION.md`](IMPLEMENTATION.md)         | Full technical specification (single source of truth)       |
| [`CLAUDE.md`](CLAUDE.md)                         | Agent orientation / codebase map                            |
