# OneClick Apply ("Applify") — External Review Brief

**Prepared:** 2026-08-06 · **Version reviewed:** 0.3.0 · **Branch:** `fix/learning-engine-and-trust-layer`

**Audience:** Senior/Staff Software Engineer · Product Manager · DevOps/Release Engineer ·
Browser-Extension Specialist · UI/UX Designer · Accessibility Specialist · Security Engineer ·
Backend/Platform Architect

**Purpose:** Give reviewers everything needed to critique the product end-to-end and return a
prioritised list of improvements. Part 1–4 is the dossier. Part 5 is our own honest gap list
(use it as a starting point, not a boundary). Part 6 is how to run it.

> Every fact below was verified against the source tree on the date above. Where something
> could not be verified it is marked **[unverified]**.

---

# PART 1 — Product

## 1.1 What it is

A **Manifest V3 Chrome extension** that fills job-application forms across every major ATS
(Applicant Tracking System) with one click, **human-in-the-loop**. The user keeps one master
profile; the extension detects the fields on any application page, maps them to that profile,
fills them, advances multi-step wizards to the review screen, and stops. **The human submits.**

- **Local-first.** No backend is required. Profile lives in `chrome.storage.local`; résumé and
  cover-letter blobs live in IndexedDB (Dexie). The only outbound network call is an optional
  LLM request, made **only** from the background service worker.
- **Deterministic before probabilistic.** Site adapter → heuristic matcher → LLM fallback.
- **Never auto-submits.** This is a hard product rule: it sidesteps CAPTCHA/ToS issues and keeps
  a human eye on every application.

## 1.2 Hard product invariants (do not "improve" these away)

| #   | Invariant                                                         | Why                                                         |
| --- | ----------------------------------------------------------------- | ----------------------------------------------------------- |
| 1   | The engine stops at the review step; the human clicks Submit      | ToS/CAPTCHA safety, user trust                              |
| 2   | Profile is the single source of truth; one record fills every ATS | Core value proposition                                      |
| 3   | Deterministic matching runs before the LLM                        | Cost, latency, determinism, offline capability              |
| 4   | EEO / protected-class fields are **left blank by design**         | Legal + ethical; never guess race/gender/veteran/disability |
| 5   | API keys never enter a web page or content script                 | Key exfiltration risk                                       |
| 6   | Data is local by default; no telemetry                            | Privacy positioning                                         |

## 1.3 Target user & job-to-be-done

Active job seekers filling 10–100+ applications, repeatedly retyping the same 40 fields into
Workday/Greenhouse/Lever/etc. The JTBD is "stop retyping; keep control of what gets submitted."

## 1.4 Feature surface (shipped today)

**Core fill engine**

- Field detection across DOM, Shadow DOM, and **all iframes** (`allFrames: true`, frames
  enumerated via `webNavigation.getAllFrames`, every field tagged with its `frameId`).
- 28 hand-written site adapters + a generic heuristic detector fallback.
- Fill primitives for React-controlled inputs, native selects, custom dropdowns, radio groups,
  checkboxes, searchable multi-selects (Workday skills), file inputs, and drag-drop upload zones.
- Repeatable-section filling (Work Experience / Education rows) with a hard row cap of 8 and a
  bounded add-row wait — never clicks delete/remove controls.
- Multi-step wizard state machine, capped at 15 steps, MutationObserver-based DOM-settle waits.
- Single-level **Undo** of the last fill batch, plus post-fill **verification** read-back that
  detects silent React reverts.

**Intelligence layer**

- Weighted synonym matcher with confidence scoring, WeakMap-cached per detect pass.
- Learning engine: passive observer records what the user types (fingerprinted by field kind +
  normalised label), scoped per-ATS with a global fallback; user-typed answers are never
  demoted by bulk engine fills; capped at 4000 entries.
- Answer bank with Jaccard question matching (avoids re-asking the LLM the same question).
- Optional LLM (OpenAI / Anthropic / Google Gemini / local Ollama) for: unmapped-field mapping,
  free-text answer drafting, résumé text → structured profile extraction, cover-letter
  generation, and résumé tailoring against a job description.
- Job-description analysis / skill-gap card.

**User surfaces**

- **Side panel** (React): review table with per-field confidence tier, provenance ("why this?"),
  inline edit, AI draft, filter, live per-field fill status, wizard controls, tools drawer.
- **Options page** (React): 17-tab profile editor, résumé upload + parse, answer bank, training
  QA, applications history, analytics, bug reports, settings; 6-step first-run onboarding;
  profile variants; import/export; 14-day backup nudge.
- **Admin page** (`admin.html`, password-gated, unlinked): shared API key, per-user monthly
  credit allocation, usage analytics, global AI kill switch.

**Operational**

- Local activity log, fill statistics per ATS, LLM usage/token tracking, local bug reports with
  optional screenshot. All capped and all local-only.

## 1.5 Supported ATS (28 adapters)

`greenhouse` · `lever` · `workable` · `ashby` · `smartrecruiters` · `jobvite` · `linkedin` ·
`bamboohr` · `recruitee` · `teamtailor` · `breezyhr` · `comeet` · `pinpoint` · `personio` ·
`rippling` · `wellfound` · `naukri` · `joincom` · `zohorecruit` · `keka` · `dice` ·
`ziprecruiter` · `jazzhr` · `indeed` · `workday` · `icims` · `successfactors` · `oracle`

Matched most-specific-first; anchored hostname regexes (`/(^|\.)host\.com$/`). Anything
unmatched falls through to the generic detector.

---

# PART 2 — Technical architecture

## 2.1 Stack

| Layer               | Choice                                                                                    |
| ------------------- | ----------------------------------------------------------------------------------------- |
| Language            | TypeScript, strict (`noUnusedLocals`, `noUnusedParameters`, `noFallthroughCasesInSwitch`) |
| Extension framework | WXT 0.20 (generates the MV3 manifest)                                                     |
| UI                  | React 19 + Tailwind CSS 4 (no external component library — bespoke `ui.tsx` primitives)   |
| Schema              | Zod 3                                                                                     |
| Storage             | `chrome.storage.local` / `.session` + IndexedDB via Dexie 4                               |
| Docs/PDF            | `pdfjs-dist` (parse), `jspdf` (render, lazy-imported)                                     |
| State               | React `useState` (Zustand is a dependency but effectively unused)                         |
| Test                | Vitest 3 + jsdom + Testing Library; Playwright for E2E                                    |
| Package manager     | pnpm 11.9 via corepack; Node ≥ 22.13                                                      |

## 2.2 Component map (MV3, 5 pieces)

```
┌──────────────┐   DETECT / FILL / WIZARD_*     ┌───────────────────────────┐
│  Side panel  │ ─────────────────────────────► │  Content script           │
│  (React)     │ ◄───────────────────────────── │  (runs in ALL frames)     │
└──────┬───────┘  DETECTED / FIELD_FILLED /     └───────────┬───────────────┘
       │           STATUS / VERIFY_RESULT                    │ DOM read/write
       │ LLM_* / GET_PROFILE                                 ▼
       ▼                                              [ the live job page ]
┌──────────────────────┐   https (ONLY egress)   ┌──────────────────────────┐
│ Background SW        │ ──────────────────────► │ OpenAI / Anthropic /     │
│ (router + sole LLM   │                         │ Google / local Ollama    │
│  caller, alarms      │                         └──────────────────────────┘
│  keepalive)          │
└──────┬───────────────┘
       │
       ▼
┌──────────────────────────────────────────────────────────────────────────┐
│ Storage: chrome.storage.local (profile, learned, credits, logs, config)  │
│          chrome.storage.session (fill progress, error ring, drafts)      │
│          IndexedDB/Dexie (résumé + cover-letter blobs, applications)     │
└──────────────────────────────────────────────────────────────────────────┘

  Options page (React) ──── edits profile ────► same storage
  Admin page  (React) ──── edits admin config / credits ────► same storage
```

## 2.3 The fill pipeline (`src/core/engine/`)

```
resolveAll(root)
 ├─ 1. detectFields()      adapter.detectFields() OR generic DOM walk
 │                         → assigns stable data-oca-uid, collapses radio groups,
 │                           traverses Shadow DOM, extracts FieldSignals
 ├─ 2. matchField()        weighted synonym scoring (autocomplete 0.98 authoritative,
 │                           label 0.9 … nearbyText 0.4) → ProfileKey + confidence
 ├─ 3. valueForKey()       dot-path profile lookup, bool→Yes/No, salary/currency,
 │                           derived values (full name, total years of experience)
 ├─ 4. applyLearned()      per-ATS learned answers override, then global fallback
 └─ 5. LLM enrichment      (side panel, optional) unmapped fields only
       ↓
    fillOne(field, value)  adapter override first (returns true=handled / false=fall
                           through / THROWS on genuine miss) → generic primitives
```

**Two load-bearing correctness rules:**

1. Never `el.value = x` on a React input — use `setReactInputValue` (native setter + `input`/
   `change`/`blur` events) or React reverts the value on submit.
2. Option matching is **exact-first with `MIN_SUBSTR = 3`**, so short tokens like `"No"` / `"US"`
   match only exactly (`"No"` ≠ `"Norway"`), and a blank value returns a miss rather than the
   first option.

## 2.4 Message contract (`src/core/messages.ts`)

Typed discriminated unions in four directions.

- **To content:** `DETECT`, `FILL`, `FILL_FILE`, `FILL_AND_NEXT`, `FILL_SECTIONS`, `REVERT_FILL`,
  `GET_PAGE_INFO`, `WIZARD_NEXT`, `WIZARD_RUN`, `WIZARD_STOP`, `VERIFY`, `PING`
- **From content:** `DETECTED`, `STATUS`, `FIELD_FILLED`, `PAGE_INFO`, `SECTIONS_RESULT`,
  `VERIFY_RESULT`, `REVERT_RESULT`, `PONG`
- **To background:** `LLM_MAP_FIELDS`, `LLM_DRAFT_ANSWER`, `LLM_EXTRACT_RESUME`,
  `LLM_COVER_LETTER`, `LLM_TAILOR_RESUME`, `LLM_TEST`, `GET_PROFILE`, `CAPTURE_TAB`
- **From background:** matching `*_RESULT` messages, each carrying an optional `error` string.

Concurrency control: the content script holds a single **in-flight lock** (`PING` and
`WIZARD_STOP` bypass it); the background serialises answer-bank writes through a promise chain.

## 2.5 Storage inventory

| Module                    | Backend     | Contents                                                                                     | Cap / TTL     | Versioned          |
| ------------------------- | ----------- | -------------------------------------------------------------------------------------------- | ------------- | ------------------ |
| `profileStore`            | local       | Zod-validated `Profile` (PII, work history, education, skills, salary, links, EEO, settings) | —             | ✅ v1→v2 migration |
| `blobStore`               | IndexedDB   | résumé / cover-letter bytes                                                                  | browser quota | ✅ Dexie v2        |
| `learnStore`              | local       | learned answers, per-ATS + global scope                                                      | 4000 entries  | ❌                 |
| `answerBank` (in profile) | local       | saved Q&A pairs                                                                              | —             | via profile        |
| `credits`                 | local       | monthly AI credit config + usage                                                             | monthly reset | ❌                 |
| `adminConfig`             | local       | shared API key, users, credit allocations, AI kill switch, SHA-256 password hash + lockout   | —             | ❌                 |
| `llmUsage`                | local       | call type, tokens, cache hit/miss                                                            | 1000 records  | ❌                 |
| `fillStats`               | local       | per-ATS fill/mapped/fail rates                                                               | 500 entries   | ❌                 |
| `activityLog`             | local       | detect/fill/draft/wizard/error events (URL stripped of query+hash)                           | 500 entries   | ❌                 |
| `appTracker`              | IndexedDB   | submitted applications, duplicate detection                                                  | pruned > 1 yr | ✅ v2              |
| `bugReports`              | IndexedDB   | user reports + optional screenshot                                                           | 50            | ❌                 |
| `profileVariants`         | local       | named profile snapshots                                                                      | —             | ❌                 |
| `fillProgress`            | **session** | per-URL in-progress fill state                                                               | 1 h / session | ❌                 |
| `errors` ring             | **session** | last 50 errors                                                                               | session       | ❌                 |

Typical total in `chrome.storage.local`: **~3 MB** against a ~10 MB quota.

## 2.6 LLM subsystem (`src/core/llm/`)

- **Providers:** OpenAI, Anthropic, Google Gemini, Ollama (localhost, keyless). Two model tiers
  (`default` / `cheap`) per provider.
- **Isolation:** `client.ts` is imported only by `background.ts`. The content script never
  imports it, never fetches, and never sees a key.
- **URL safety:** `safeBase()` requires HTTPS (localhost exempted for Ollama) before a key is
  ever attached.
- **Prompt-injection posture:** every system prompt explicitly fences page-derived content as
  untrusted data; model-returned profile keys are validated against the `PROFILE_KEYS`
  allowlist; résumé-extraction output is shape-validated at merge time.
- **Cost controls, triple-layered:** rate limiter (20 calls/min, in-memory), daily budget
  (500 calls/day, session storage), monthly per-user credits (local storage). Plus a 2000-entry
  / 30-day FNV-1a-keyed mapping cache and the answer bank, both of which suppress calls.
- **SW lifetime:** an `alarms`-based keepalive (~24 s period) is armed while any LLM call is in
  flight so MV3's 30 s idle kill doesn't strand a 15–60 s tailoring request.

## 2.7 Permissions

```
permissions:            storage, sidePanel, scripting, activeTab, webNavigation, alarms
host_permissions:       36 enumerated ATS match patterns (src/core/atsHosts.ts)
optional_host_permissions: https://*/*   ← runtime opt-in from Settings, revocable
```

Generic/self-hosted career pages are handled on demand via `activeTab` + `chrome.scripting`
(`files:` array only — never a dynamic code string).

## 2.8 Current metrics

| Metric                                    | Value                                                               |
| ----------------------------------------- | ------------------------------------------------------------------- |
| Source files (`.ts`/`.tsx` under `src/`)  | 137                                                                 |
| Lines of source                           | 22,410                                                              |
| Largest file                              | `sidepanel/App.tsx` — 1,797 lines                                   |
| Adapters                                  | 28                                                                  |
| Adapter HTML fixtures                     | 8                                                                   |
| Unit test files / cases                   | 20 / **237 passing**                                                |
| E2E specs                                 | 2 (smoke + Greenhouse fill), non-blocking                           |
| Production bundle                         | **3.4 MB** against a 7 MiB CI budget (CLAUDE.md's 0.5 MiB is stale) |
| `@ts-ignore` / `eslint-disable` in `src/` | **0**                                                               |
| `: any` in `src/`                         | effectively 0 (rule is `warn` at cross-context message boundaries)  |

## 2.9 CI/CD

`.github/workflows/ci.yml` — on push/PR to `main`, nightly 06:00 UTC, and manual dispatch:

- **Required, blocking:** `lint-type-check` (`wxt prepare` + `tsc --noEmit` + fixture-drift
  check + eslint + prettier), `test` (vitest), `build` (`wxt build` + 7 MiB `du -sb` budget gate,
  artifact retained 7 days), aggregated by a `ci-gate` job.
- **Optional, non-blocking:** `e2e` — Playwright headed Chromium under xvfb, loads the **real
  built unpacked extension**, path-filtered to engine/entrypoint/e2e changes, traces uploaded on
  failure.

`.github/workflows/security.yml` — CodeQL + secret scanning on push/PR and weekly.

`scripts/check-fixtures.mjs` (runs inside `pnpm compile`): every fixture must map to an adapter
and be referenced by a test (exit 1), and warns (exit 2) when an adapter file is > 60 days newer
than its fixture — a snapshot-rot detector.

`push.sh` runs the full gate suite, creates a feature branch, and opens a PR. Merges are manual
unless `--merge` is passed. `main` is branch-protected.

---

# PART 3 — What each reviewer should focus on

Concrete questions per discipline. Please answer these directly plus anything else you see.

### Staff/Senior Software Engineer

1. Is a 1,797-line `App.tsx` holding ~25 `useState` hooks the right shape, or should state move
   into Zustand (already a dependency) / reducers / feature hooks? What's the migration order?
2. The background service worker keeps the rate limiter and answer-save chain **in memory**.
   MV3 kills the worker after 30 s idle. What breaks, and what should be durable?
3. Only `profileStore` and the Dexie DB have migrations. Ten other stores have none. What's the
   minimum viable versioning strategy before the schema changes again?
4. Adapter `fillField` overrides must **throw** on a genuine miss (returning `false` re-runs the
   generic path against the same control). Is that contract too subtle? Should it be a typed
   `Result` instead?
5. 28 adapters against ATS vendors that ship UI changes continuously. Is there a better
   abstraction (declarative selector packs? remotely-updatable rule bundles? a shared
   `detectFields` DSL) than 28 hand-written TypeScript files?

### Product Manager

6. Is the value proposition sharp enough given competitors (Simplify, Teal, LazyApply, Jobscan)?
   What's the actual wedge — the human-in-the-loop guarantee, the learning engine, or the ATS breadth?
7. Onboarding is 6 modal steps inside the Options page. Is that the right first-run, or should
   first-run happen contextually on the first job page?
8. 17 options tabs. Which of these are real user needs vs. developer conveniences that should be
   collapsed, merged, or hidden behind "Advanced"?
9. The credit/admin system implies a multi-user or paid model, but everything is enforced
   client-side. What is the actual business model, and does the architecture support it?
10. What is the activation metric, and how would we measure it without violating the no-telemetry stance?

### Browser-Extension Specialist

11. Will Chrome Web Store review pass with `optional_host_permissions: https://*/*` plus 36 host
    patterns plus `scripting` + `activeTab` + `webNavigation`? What gets flagged?
12. Is the MV3 service-worker keepalive-via-`alarms` pattern acceptable, or is it a policy risk?
    Should long LLM calls instead be resumable/idempotent?
13. Is `allFrames: true` content-script injection on 36 hosts a performance or review concern?
14. Firefox build scripts exist but there's no store presence. What's needed for Firefox/Edge parity?
15. Anything in the fill primitives that will break on Chrome's upcoming changes?

### UI/UX Designer

16. The review table uses four confidence tiers (Ready / Check / Needs you / 🔒 Yours) plus seven
    source badges (adapter / heuristic / saved / AI / learned / you / —). Is that too many signals
    for a 400 px panel? What's the minimum set that preserves trust?
17. Dark mode is **forced globally** — no light mode, no `prefers-color-scheme` respect. Is that
    a deliberate strength or a barrier?
18. Jargon leaking into the UI: "adapter", "heuristic", "mapped". Rewrite suggestions?
19. Profile save has **no success confirmation** — errors clear and the button returns to neutral.
    What's the right confirmation pattern here?
20. The Training tab renders 100+ rows in a plain div list with no table semantics and no
    virtualisation. How should this be redesigned?
21. Is the tools drawer (cover letter / tailor résumé / ask AI / batch queue / bug report) the
    right home for those features, or are they buried?

### Accessibility Specialist

22. Please run a **WCAG 2.1 AA** conformance pass. Known gaps we've already found:
    - No explicit `focus-visible` ring styles anywhere.
    - The onboarding modal has no focus trap, no autofocus, no focus restoration.
    - Wizard error alerts lack `aria-live`.
    - The Options validation error list is a plain `<div>`, not `role="alert"`.
    - Disabled buttons rely on `opacity-50` with no `aria-disabled` and no text change.
    - Keyboard shortcuts (Ctrl/Cmd+D, Ctrl/Cmd+Shift+F, Ctrl/Cmd+Enter) are undocumented in-app.
    - No focus movement to the tab panel when an Options tab changes.
23. What already works: `role="list"`/`listitem` on the field table, `role="search"` on the
    filter, `role="status"` + `aria-live="polite"` on fill updates and summaries, `role="alert"`
    on field errors, `aria-pressed` / `aria-expanded` on toggles, `aria-label` on icon-only
    buttons, `sr-only` label on the filter input, ~18:1 text contrast. Is that the right baseline?
24. Screen-reader testing across NVDA/JAWS/VoiceOver — what breaks in a Chrome side panel specifically?

### Security Engineer

25. **Everything is unencrypted at rest**: full PII profile and LLM API keys in
    `chrome.storage.local`, résumé bytes in IndexedDB, shared admin API key in
    `chrome.storage.local`. Is passphrase-derived WebCrypto encryption worth the UX cost, or is
    documenting the OS-level-encryption reality sufficient?
26. Google Gemini requires the API key in the `?key=` **query string**, so it can land in proxy
    and server logs. Accept, warn the user, or route through a proxy that moves it to a header?
27. The admin panel is password-only (SHA-256 + constant-time compare + exponential lockout),
    with **no audit log** of who changed which user's credits. If the credit system is meant to
    protect a shared key, note that any user of the extension can read `sharedApiKey` straight
    out of `chrome.storage.local` — is client-side enforcement viable at all?
28. Review the prompt-injection posture: untrusted labels/options/JD text go to the model,
    fenced with "treat as data only"; returned keys are allowlist-validated; résumé JSON is
    shape-validated at merge. Cover-letter output is returned as a raw string with no
    sanitisation — is that exploitable through the fill path?
29. No explicit `content_security_policy` in the manifest (relying on the WXT/Vite default).
    Please verify the built `manifest.json`. **[unverified in source]**
30. `pdfjs-dist` parses untrusted user-uploaded PDFs on the options page main thread. Sandbox it?
    Pin + monitor advisories?
31. Confirmed clean: no `eval`, no `Function()`, no `innerHTML` outside test fixtures, no
    `dangerouslySetInnerHTML`, no `window.addEventListener('message')` in the content script, no
    fetch from the content script, `executeScript` uses `files:` only, and all 28 adapter
    hostname regexes are anchored. Anything else you'd add to that checklist?

### DevOps / Release Engineer

32. E2E is deliberately **non-blocking**. Is nightly-only live-page verification enough for a
    product whose entire value is live-page behaviour?
33. No version bump automation, no CHANGELOG, no Chrome Web Store upload automation. What's the
    right release pipeline (semantic-release? `wxt zip` + CWS API in CI? staged rollout?).
34. No coverage reporting or coverage thresholds in CI. What thresholds would you set given the
    engine/UI split?
35. There is no Dependabot/Renovate config — dependency updates are fully manual. What's the
    right cadence and automation for a project carrying `pdfjs-dist` and `jspdf`?
36. Source maps are not checked in the build gate. Should they be uploaded, stripped, or
    published?

### Backend / Platform Architect

37. There is **no backend**. If the credit system, shared keys, multi-device sync, or a team/paid
    tier are real goals, what's the minimum backend? (Key-proxy only? Auth + entitlement +
    sync?) What is the smallest step that doesn't break the local-first promise?
38. Local-only means a browser-profile reset destroys everything. Today the mitigation is a
    manual JSON export nudged every 14 days. Is that acceptable, or is optional E2E-encrypted
    sync table stakes?
39. If a proxy is introduced, where should rate limiting, credits, and abuse prevention live?

---

# PART 4 — Known gaps (our own list — please extend and re-prioritise)

Grouped by dimension. **P0** = blocks a public store launch, **P1** = should fix soon,
**P2** = strategic.

## Security & privacy

| #   | P   | Gap                                                                       | File(s)                                             |
| --- | --- | ------------------------------------------------------------------------- | --------------------------------------------------- |
| S1  | P0  | Full PII profile stored unencrypted in `chrome.storage.local`             | `src/core/storage/profileStore.ts`                  |
| S2  | P0  | LLM API keys (user + shared admin) stored plaintext                       | `src/core/storage/adminConfig.ts`, options Settings |
| S3  | P0  | Résumé/cover-letter bytes unencrypted in IndexedDB                        | `src/core/storage/blobStore.ts`                     |
| S4  | P1  | Gemini key travels in the URL query string                                | `src/core/llm/client.ts`                            |
| S5  | P1  | No explicit CSP in the manifest — verify build output                     | `wxt.config.ts`                                     |
| S6  | P1  | Credit/quota enforcement is entirely client-side and trivially bypassable | `src/core/storage/credits.ts`                       |
| S7  | P1  | Admin panel has no audit log of credit/key changes                        | `src/entrypoints/admin/App.tsx`                     |
| S8  | P2  | Cover-letter LLM output used as a raw string, unsanitised                 | `src/core/llm/client.ts`                            |
| S9  | P2  | `pdfjs` parses untrusted PDFs on the main thread                          | `src/core/parser/pdf.ts`                            |
| S10 | P2  | No single "delete all my data" action (individual clears only)            | options                                             |

## Architecture & code health

| #   | P   | Gap                                                                                                                      | File(s)                                                        |
| --- | --- | ------------------------------------------------------------------------------------------------------------------------ | -------------------------------------------------------------- |
| A1  | P1  | `sidepanel/App.tsx` is 1,797 lines with ~25 local state hooks; Zustand is installed but unused                           | `src/entrypoints/sidepanel/App.tsx`                            |
| A2  | P1  | Rate limiter + answer-save chain live in SW memory; lost on the 30 s idle kill, so limits can be reset by simply waiting | `src/core/llm/rateLimiter.ts`, `src/entrypoints/background.ts` |
| A3  | P1  | 10 of 13 storage modules have no schema version or migration path                                                        | `src/core/storage/*`                                           |
| A4  | P1  | Legacy untyped `sendToContent` / `sendToBackground` coexist with the typed helpers                                       | `src/entrypoints/sidepanel/lib/messaging.ts`                   |
| A5  | P2  | Adapter `fillField` "throw on miss, return false to fall through" contract is subtle and unenforced by types             | `src/core/engine/fill.ts`, adapters                            |
| A6  | P2  | 28 hand-written adapters is a linear maintenance cost against continuous ATS UI churn                                    | `src/core/engine/adapters/`                                    |
| A7  | P2  | `TrainingSection.tsx` (1,135 lines) and `admin/App.tsx` (870 lines) are also oversized                                   | options, admin                                                 |

## UX & product

| #   | P   | Gap                                                                                                                                            | File(s)                                |
| --- | --- | ---------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------- |
| U1  | P1  | ~8 `.catch(() => {})` blocks silently swallow failures (LLM enrichment, duplicate detection, job match, session autosave, PDF text extraction) | `sidepanel/App.tsx`, `options/App.tsx` |
| U2  | P1  | Profile save gives no success confirmation                                                                                                     | `options/App.tsx`                      |
| U3  | P1  | 17 options tabs — information architecture overload                                                                                            | `options/App.tsx`                      |
| U4  | P1  | Training tab renders 100+ rows unvirtualised, no table semantics                                                                               | `TrainingSection.tsx`                  |
| U5  | P2  | Dark mode forced; no light mode, no `prefers-color-scheme`                                                                                     | `src/assets/tailwind.css`              |
| U6  | P2  | Jargon in UI copy: "adapter", "heuristic", "mapped"                                                                                            | sidepanel                              |
| U7  | P2  | Keyboard shortcuts exist but are undiscoverable (no help affordance)                                                                           | sidepanel                              |
| U8  | P2  | Undo is single-level only; no multi-step or per-field undo                                                                                     | `content.ts`, `fill.ts`                |
| U9  | P2  | Empty state for the Applications table is an implicit blank table                                                                              | `ApplicationsSection.tsx`              |

## Accessibility

| #   | P   | Gap                                                                      |
| --- | --- | ------------------------------------------------------------------------ |
| X1  | P0  | No `focus-visible` styling anywhere — keyboard users cannot see focus    |
| X2  | P1  | Onboarding modal: no focus trap, no autofocus, no focus restoration      |
| X3  | P1  | Options validation error list is not `role="alert"`                      |
| X4  | P1  | Wizard error alerts lack `aria-live`                                     |
| X5  | P1  | Disabled controls have no `aria-disabled` and no non-visual state change |
| X6  | P2  | No focus movement to the panel when an Options tab changes               |
| X7  | P2  | Full WCAG 2.1 AA audit and SR testing has never been performed           |

## Internationalisation

| #   | P   | Gap                                                                                                                            |
| --- | --- | ------------------------------------------------------------------------------------------------------------------------------ |
| I1  | P1  | **Zero i18n infrastructure.** All strings hardcoded English across 40+ components; no `_locales`, no `chrome.i18n`, no library |
| I2  | P1  | Dates hardcoded to the `'en'` locale in Analytics and Applications                                                             |
| I3  | P2  | Manifest name/description not localisable; blocks non-English store listings                                                   |

## Testing & QA

| #   | P   | Gap                                                                                                        |
| --- | --- | ---------------------------------------------------------------------------------------------------------- |
| T1  | P1  | 20 of 28 adapters have **no HTML fixture and no fill test** — only hostname-match coverage                 |
| T2  | P1  | No unit tests for `background.ts` (the entire message router)                                              |
| T3  | P1  | No unit tests for `llm/client.ts`, `llm/cache.ts`, `llm/rateLimiter.ts`                                    |
| T4  | P1  | No tests for `parser/pdf.ts` or `resume/renderResumePdf.ts`                                                |
| T5  | P2  | No React component tests for side panel / options / admin (helper functions only)                          |
| T6  | P2  | No tests for `autoDetect.ts`, `observer.ts`, `pageInfo.ts`, `resolve.ts`, `appTracker.ts`, `batchQueue.ts` |
| T7  | P2  | E2E is non-blocking and covers one ATS (Greenhouse)                                                        |
| T8  | P2  | No coverage reporting or thresholds in CI                                                                  |

## DevOps & release

| #   | P   | Gap                                                                                                                             |
| --- | --- | ------------------------------------------------------------------------------------------------------------------------------- |
| D1  | P1  | Version is hand-edited in two places (`package.json` + `wxt.config.ts`); no automation, no CHANGELOG                            |
| D2  | P1  | No Chrome Web Store upload automation; `pnpm zip` + manual console upload                                                       |
| D3  | P2  | No Dependabot/Renovate config — `.github/` contains only `ci.yml` and `security.yml`, so dependency updates are entirely manual |
| D4  | P2  | Source maps not addressed in the build gate                                                                                     |
| D5  | P2  | No staged-rollout or kill-switch mechanism for a bad release (the AI kill switch is local-only)                                 |

## Observability

| #   | P   | Gap                                                                                                                     |
| --- | --- | ----------------------------------------------------------------------------------------------------------------------- |
| O1  | P1  | Zero external error reporting — a crash in a user's browser is invisible to the team                                    |
| O2  | P1  | Fill-success rate per ATS is recorded locally but never aggregated, so adapter rot is only discovered by user complaint |
| O3  | P2  | Bug reports are stored locally and require the user to manually create a GitHub issue                                   |
| O4  | P2  | No anomaly alerting (error spikes, LLM token overage)                                                                   |

> The tension to resolve: **"no telemetry" is a privacy feature and an operational blind spot.**
> A likely answer is explicit opt-in, fully anonymous, aggregate-only diagnostics. Reviewers,
> please weigh in.

## Documentation

| #   | P   | Gap                                                                                                                                                                            |
| --- | --- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| C1  | P1  | `CLAUDE.md` and `README.md` are stale: they claim React 18 (actual 19), Tailwind 3 (actual 4), 10 adapters (actual 28), 65 tests (actual 237), ~0.5 MiB bundle (actual 3.4 MB) |
| C2  | P2  | No architecture decision records; rationale lives in a 2,000+ line `IMPLEMENTATION.md`                                                                                         |
| C3  | P2  | No public contribution guide for adding an adapter (the process exists only in `CLAUDE.md`)                                                                                    |

---

# PART 5 — Deliverable requested from reviewers

Please return, per discipline:

1. **Findings** — severity (P0/P1/P2), file/area, one-sentence description, why it matters.
2. **Recommendation** — the concrete change, and the cheapest version of it that still works.
3. **Effort/impact** — rough sizing so we can sequence.
4. **Anything we mis-prioritised in Part 4** — especially anything we called P2 that is really P0.
5. **Anything we should NOT do** — over-engineering we should cut. The project follows
   KISS/YAGNI; "add a backend" needs to earn its place.

---

# PART 6 — How to run and review it

```bash
corepack enable
pnpm install            # also runs `wxt prepare`

pnpm dev                # dev build + HMR, opens a dev browser profile
pnpm build              # production build → .output/chrome-mv3/
```

Load unpacked: `chrome://extensions` → **Developer mode** → **Load unpacked** →
select `.output/chrome-mv3/`.

**Gate suite** (all must be green before any commit; CI enforces the same):

```bash
pnpm compile        # wxt prepare + tsc --noEmit + fixture-drift check
pnpm test           # vitest run  → 237 tests
pnpm lint           # eslint .    → 0 errors
pnpm format:check   # prettier
pnpm build          # wxt build   → must stay under 7 MiB (currently 3.4 MB)
pnpm e2e            # playwright, headed Chromium, loads the real built extension
```

**Where to start reading**

| To review…            | Read                                                                      |
| --------------------- | ------------------------------------------------------------------------- |
| The contract          | `src/core/profile.schema.ts`, `src/core/types.ts`, `src/core/messages.ts` |
| The brain             | `src/core/engine/heuristic.ts`, `synonyms.ts`, `values.ts`                |
| The hands             | `src/core/engine/fill.ts`, `sections.ts`, `wizard.ts`                     |
| Orchestration         | `src/core/engine/resolve.ts`, `src/entrypoints/content.ts`                |
| The only network path | `src/core/llm/client.ts`, `src/entrypoints/background.ts`                 |
| The main UI           | `src/entrypoints/sidepanel/App.tsx` + `components/`                       |
| Profile editing       | `src/entrypoints/options/App.tsx` + `sections/`                           |
| An adapter example    | `src/core/engine/adapters/greenhouse.ts` (simple), `workday.ts` (hard)    |
| Full spec / rationale | `IMPLEMENTATION.md`                                                       |
| Agent/dev orientation | `CLAUDE.md` (note: stale, see C1)                                         |

**Docs already written:** `docs/SETUP_GUIDE.md`, `docs/API_KEY_GUIDE.md`, `docs/PERMISSIONS.md`,
`docs/PRIVACY.md`, `docs/STORE_LISTING.md`, `docs/SUBMISSION_CHECKLIST.md`,
`src/tests/manual-checklist.md` (live-page manual UAT script).
