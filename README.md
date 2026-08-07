# OneClick Apply

**A Manifest V3 Chrome extension that fills job application forms across every major ATS with one click — you review and submit.**

Built per [`IMPLEMENTATION.md`](./IMPLEMENTATION.md) (the single source of truth). North-star product vision lives in [`implemenation2.txt`](./implemenation2.txt).

---

## What it does

You're on an application page (Workday, Greenhouse, Lever, Workable, Ashby, SmartRecruiters, JazzHR, iCIMS, SuccessFactors, Oracle/Taleo, or an arbitrary company career site). You click **Fill**. The extension detects every field, maps each to your saved profile, fills it, and — for multi-step wizards — advances through the steps until the review screen. You review everything in a side panel, fix anything wrong, and **click Submit yourself**.

### Hard product rules

- **Never auto-submits.** It stops at review. The human submits. (Sidesteps CAPTCHAs, avoids ToS violations, keeps a human eye on every application.)
- **The profile is the single source of truth.** One master record fills every ATS.
- **Deterministic before probabilistic.** Hand-tuned adapters first, generic heuristics second, LLM only for what's left.
- **Data is local by default.** No backend. The only network call is to the AI provider whose
  key you supply, and only when AI assist is enabled.

## Architecture

Five components, standard MV3 shape:

- **Content script** — detects fields, applies fill primitives to the live DOM, drives the wizard state machine.
- **Side panel (React)** — the review table; per-field overrides; Fill / Next / Run-to-review.
- **Background service worker** — message router; the **only** caller of the LLM (API keys never enter a web page).
- **Options page (React)** — full profile editor, résumé upload, answer-bank editor, settings.
- **Storage** — `chrome.storage.local` for the JSON profile; IndexedDB (Dexie) for résumé/cover-letter blobs.

The field engine is three layers, deterministic-first: **site adapter → heuristic matcher → LLM fallback**.

## Tech stack

TypeScript (strict) · [WXT](https://wxt.dev) 0.20 (MV3 framework) · React 19 + Tailwind 4 · Zod 3
(schema) · Dexie 4 (IndexedDB) · Vitest 3 + Testing Library · Playwright (E2E). pnpm via
corepack, Node ≥ 22.13.

## Getting started

```bash
corepack enable                  # provides pnpm
pnpm install                     # installs deps + runs `wxt prepare`
pnpm dev                         # dev build with HMR; opens a dev browser profile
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

Your profile and résumé never leave the browser except: (a) résumé bytes go to the active job
page when you click Fill; (b) field labels + profile context go to your AI provider **only when
AI assist is enabled and you have supplied a key**. Protected/EEO questions are never sent at
all. No analytics, no telemetry, no servers of ours. The key lives in `chrome.storage.local`
only — never synced, never committed. **Settings → Danger zone → Delete all my data** removes
everything in one action. See [`docs/PRIVACY.md`](docs/PRIVACY.md).

## AI assist (bring your own key)

AI is optional and off until you configure it. The extension is **bring-your-own-key**: you
add an OpenAI, Anthropic, Google or local Ollama key in Settings, and calls are billed to
your own provider account.

- **Cost protection** — rate limiter (20/min) and a daily call budget (500/day), plus a
  30-day mapping cache and an answer bank that suppress repeat calls. Set a spending cap on
  the provider side too.
- **Key security** — the key lives in `chrome.storage.local`, is read only by the background
  service worker, and travels over HTTPS directly to the provider you chose. It is never
  exposed to a web page, a content script, or another extension.
- **Ollama** — runs locally and needs no key at all.

See [`docs/SETUP_GUIDE.md`](docs/SETUP_GUIDE.md) for installation and
[`docs/API_KEY_GUIDE.md`](docs/API_KEY_GUIDE.md) for step-by-step key setup.

## Status / roadmap

Milestones (see `IMPLEMENTATION.md` §22):

| Milestone | Scope                                                                       | Status     |
| --------- | --------------------------------------------------------------------------- | ---------- |
| **M0**    | WXT/React/TS/Tailwind scaffold                                              | ✅ done    |
| **M1**    | Profile schema + storage + full options editor (import/export)              | ✅ done    |
| **M2**    | Field engine + fill primitives + Greenhouse/Lever + side-panel review       | ✅ done    |
| **M3**    | Custom dropdowns + Workable, Ashby, SmartRecruiters, JazzHR                 | ✅ done    |
| **M4**    | Multi-step wizard + Workday                                                 | ✅ done    |
| **M5**    | iframe routing + iCIMS, SuccessFactors, Oracle                              | ✅ done    |
| **M6**    | Heuristic hardening (synonym coverage)                                      | ✅ done    |
| **M7**    | LLM field-mapping fallback + answer bank + AI drafting                      | ✅ done    |
| **M8**    | Résumé parsing (PDF + text + AI) + learning engine · backend/dashboard/sync | 🟡 partial |

All 10 ATS adapters are registered. Engine, fill primitives, matcher, and adapter
detection are unit-tested (74 tests). Per `IMPLEMENTATION.md` §23, **live-page behavior**
(React reversion, real custom dropdowns, multi-step navigation, iframe forms) still needs
manual verification — track it in [`src/tests/manual-checklist.md`](src/tests/manual-checklist.md).
The build went through two rounds of adversarial multi-dimension review (34 findings
total, all confirmed-real ones fixed).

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
