# OneClick Apply — Engineering Action Plan

**Repo version:** 0.3.0 · **Branch base:** `fix/learning-engine-and-trust-layer` · **Written:** 2026-08-06
**Derived from:** [`REVIEW_BRIEF.md`](./REVIEW_BRIEF.md) (Parts 1–6)

---

## How to use this file

This file is written to be consumed **one task at a time**.

- Each `### T-xx` heading is a **single PR**. Do not combine tasks in one PR.
- Every task has **Files**, **Change**, **Acceptance criteria**, and **Out of scope**. Treat
  "Out of scope" as binding — it exists to stop scope creep, not as a suggestion.
- Tasks marked **`[HUMAN]`** require a product/legal decision and must not be implemented by an
  agent. Open a discussion instead.
- Tasks marked **`[INVESTIGATE]`** may conclude with "no change needed" plus a written finding.
  That is a valid, complete outcome.
- Work phases in order. Phase 1 deletes code that later phases would otherwise waste effort on.

### Definition of done (applies to every task)

A task is done only when the full gate suite is green:

```bash
pnpm compile        # wxt prepare + tsc --noEmit + fixture-drift check
pnpm test           # vitest run
pnpm lint           # eslint .    → 0 errors
pnpm format:check   # prettier
pnpm build          # wxt build   → must stay under 7 MiB
```

Plus:

- No new `@ts-ignore`, `eslint-disable`, or `: any` in `src/`. Current count is 0 and stays 0.
- No new `.catch(() => {})`. See T-02.
- New behaviour has a test. New adapter behaviour has an HTML fixture.
- If the change alters user-visible copy, behaviour, or permissions, update `README.md`,
  `CLAUDE.md`, and the relevant file in `docs/` in the same PR.

---

## Hard invariants — never violate

These are product law. A PR that breaks one of these is rejected regardless of quality.

| #   | Invariant                                                                                                       |
| --- | --------------------------------------------------------------------------------------------------------------- |
| 1   | The engine stops at the review step. The human clicks Submit. Never auto-submit.                                |
| 2   | Profile is the single source of truth; one record fills every ATS.                                              |
| 3   | Deterministic matching (adapter → heuristic) runs before any LLM call.                                          |
| 4   | EEO / protected-class fields are left blank by design. Never infer race, gender, veteran, or disability status. |
| 5   | API keys never enter a web page or content script. `llm/client.ts` is imported only by `background.ts`.         |
| 6   | Data is local by default. No telemetry without explicit, off-by-default opt-in.                                 |
| 7   | Never `el.value = x` on a React input — use `setReactInputValue`.                                               |
| 8   | Option matching stays exact-first with `MIN_SUBSTR = 3`. Blank value returns a miss, not the first option.      |
| 9   | Adapter `fillField` overrides **throw** on a genuine miss. Returning `false` re-runs the generic path.          |
| 10  | The engine never clicks delete/remove controls in repeatable sections.                                          |

---

## Phase 0 — Small, high-value fixes (target: 1 week)

All of these are hours, not days. Ship them first.

### T-01 · Add global `:focus-visible` styling

**Priority:** P0 · **Size:** S · **Gap:** X1 · **Status:** ✅ done

**Files:** `src/assets/tailwind.css`, spot-check `src/entrypoints/options/components/ui.tsx`

**Problem:** There are no `focus-visible` ring styles anywhere in the codebase. Keyboard users
cannot see where focus is. This is a WCAG 2.4.7 failure and blocks a credible store launch.

**Change:** Add a base-layer rule giving every focusable element a visible focus ring. Use a
single token so it is themeable later.

```css
@layer base {
  :where(
    a,
    button,
    input,
    select,
    textarea,
    summary,
    [tabindex]:not([tabindex='-1'])
  ):focus-visible {
    outline: 2px solid var(--focus-ring);
    outline-offset: 2px;
    border-radius: 2px;
  }
}
```

Define `--focus-ring` alongside the existing theme variables. It must have ≥ 3:1 contrast against
every background it appears on (panel, options, admin, modal).

**Acceptance criteria:**

- Tabbing through the side panel, every options tab, and the onboarding modal shows a visible
  ring on every stop.
- No ring appears on mouse click (that is the point of `:focus-visible` over `:focus`).
- Custom `ui.tsx` primitives that suppress outlines are fixed rather than exempted.

**Out of scope:** The rest of the WCAG work (T-24). Focus trap (T-24). Light mode (do not).

---

### T-02 · Eliminate silent failure swallowing

**Priority:** P1 · **Size:** M · **Gap:** U1 · **Status:** ✅ done

**Files:** `src/entrypoints/sidepanel/App.tsx`, `src/entrypoints/options/App.tsx` (~8 sites: LLM
enrichment, duplicate detection, job match, session autosave, PDF text extraction)

**Problem:** `.catch(() => {})` makes failures invisible to both the user and the developer. In a
product with no external error reporting, this is the difference between a bug report and a
mystery.

**Change:** Every swallowed catch becomes one of three explicit shapes:

1. **User-visible failure** — surface it in the existing error UI, in plain language ("Couldn't
   read that PDF — try uploading it again"). Preferred for anything the user initiated.
2. **Non-blocking optional feature** — write to the session error ring
   (`chrome.storage.session`) and log to the local activity log with the feature name. Use for
   enrichment, job match, duplicate detection.
3. **Genuinely ignorable** — keep the empty catch, but add a one-line comment stating why. Should
   be rare; justify each one in the PR description.

Add an ESLint rule or a `pnpm lint` check that flags new empty catch handlers so this does not
regress.

**Acceptance criteria:**

- Zero `.catch(() => {})` without an adjacent justifying comment.
- Failures in PDF extraction and résumé parse produce a visible message.
- Optional-feature failures appear in the local activity log with enough detail to diagnose.

**Out of scope:** External error reporting (T-22).

---

### T-03 · Profile save confirmation

**Priority:** P1 · **Size:** S · **Gap:** U2 · **Status:** ✅ done

**Files:** `src/entrypoints/options/App.tsx`

**Problem:** Saving the profile produces no success signal — errors clear and the button returns
to neutral. Users cannot tell whether their data persisted, which is corrosive in an app whose
whole value rests on one trusted profile record.

**Change:** After a successful write, show a transient confirmation ("Saved" + timestamp) near
the save button for ~3s, and set the button to a completed state during that window. Announce it
to screen readers via the existing `role="status"` / `aria-live="polite"` pattern already used
for fill updates. Follow the same pattern for answer-bank and settings saves.

**Acceptance criteria:**

- Successful save shows visible confirmation; failed save shows the error and no confirmation.
- Confirmation is announced by a screen reader without stealing focus.
- Pattern is consistent across profile, settings, and answer-bank saves.

---

### T-04 · "Delete all my data" action

**Priority:** P0 · **Size:** M · **Gap:** S10 · **Status:** ✅ done (wholesale clear rather than a key registry — see commit)

**Files:** new `src/core/storage/wipe.ts`,
`src/entrypoints/options/sections/SettingsSection.tsx`, `docs/PRIVACY.md`

**Problem:** Only individual clears exist. A single irreversible wipe is a store-listing
expectation and a user-trust baseline for a product holding a full PII profile plus résumé bytes.

**Change:** Implement `wipeAllData()` that clears, in order: `chrome.storage.local`,
`chrome.storage.session`, every Dexie table (blobs, applications, bug reports), then re-seeds
first-run state so the extension returns to a clean install.

Surface it in Settings under a "Danger zone" heading, behind a typed-confirmation dialog (user
types `DELETE`). Offer an export first: "Download a backup before deleting."

Enumerate storage keys from a single exported constant so a future store cannot be silently
missed. Add a unit test asserting every module listed in the storage inventory is covered.

**Acceptance criteria:**

- After wipe, `chrome.storage.local`, `.session`, and all IndexedDB tables are empty; reopening
  the extension shows first-run onboarding.
- Test fails if a new storage module is added without being registered in the wipe list.
- `docs/PRIVACY.md` documents the action.

**Out of scope:** Encryption at rest (explicitly not doing — see "Do not build").

---

### T-05 · Verify and pin the Content Security Policy `[INVESTIGATE]`

**Priority:** P1 · **Size:** S · **Gap:** S5 (marked unverified in the brief) · **Status:** ✅ done

**Files:** `wxt.config.ts`, `.output/chrome-mv3/manifest.json`

**Change:** Build, then read the generated manifest and record the actual
`content_security_policy` value in the PR description. If WXT's default is already
`script-src 'self'; object-src 'self'`, declare it explicitly in `wxt.config.ts` anyway so a
framework upgrade cannot loosen it silently. Add an assertion to the build gate that the built
manifest contains the expected CSP string.

**Acceptance criteria:** CSP is explicit in source, asserted in CI, and the finding is written
into `docs/PERMISSIONS.md`.

---

### T-06 · Move the Gemini API key out of the query string

**Priority:** P1 · **Size:** S · **Gap:** S4 · **Status:** ✅ done

**Files:** `src/core/llm/client.ts`

**Problem:** The key travels in `?key=`, where it can land in proxy logs and server access logs.

**Change:** Google's Generative Language API accepts the key via the `x-goog-api-key` request
header. Confirm against current Google documentation, then send it as a header and remove it from
the URL. Keep `safeBase()` HTTPS enforcement in front of it.

If the header form turns out not to be supported, do not build a proxy — instead surface a
one-line warning in Settings next to the Gemini provider option and record the finding.

**Acceptance criteria:** No provider places a credential in a URL. A test asserts the constructed
Gemini request has no `key` search param and does have the header.

---

### T-07 · Fix hardcoded `'en'` date locale

**Priority:** P1 · **Size:** S · **Gap:** I2 · **Status:** ✅ done

**Files:** Analytics and Applications sections under `src/entrypoints/options/sections/`

**Change:** Replace `toLocaleDateString('en', …)` with `toLocaleDateString(undefined, …)` so
dates follow the browser locale. Do the same for number and currency formatting where a locale is
hardcoded.

**Acceptance criteria:** No hardcoded locale string in date/number formatting. This is the entire
i18n scope for now — see "Do not build".

---

### T-08 · Can we drop the `webNavigation` permission? `[INVESTIGATE]`

**Priority:** P1 · **Size:** M · **Gap:** review question 11 · **Status:** 🔍 investigated —
finding recorded in `docs/PERMISSIONS.md`; permission kept pending E2E verification of the
`chrome.scripting` replacement against a multi-frame (iCIMS) fixture

**Files:** `wxt.config.ts`, `src/entrypoints/background.ts`, `src/entrypoints/content.ts`,
`src/entrypoints/sidepanel/App.tsx`

**Problem:** `webNavigation` is a broad permission that draws Chrome Web Store review attention.
It is currently used to enumerate frames via `getAllFrames`.

**Change:** The content script already runs in all frames. Each frame can self-report its
identity — `sender.frameId` is populated on every message a frame sends to the background.
Investigate replacing frame enumeration with frame self-registration: on load, each
content-script instance announces itself; the background maintains the frame list.

If it works, remove `webNavigation` from the manifest. If a genuine gap remains (e.g. frames that
load after detect), document exactly what it is before keeping the permission.

**Acceptance criteria:** Either the permission is removed with multi-iframe fill still passing
E2E, or the PR contains a written justification that goes into `docs/PERMISSIONS.md` for store
review.

---

## Phase 1 — Deletions (target: 2 weeks)

The cheapest improvements here are removals. Do these before Phase 2.

### T-09 · Remove the admin panel, credit system, and shared API key

**Priority:** P0 · **Size:** L · **Gaps:** S2 (partial), S6, S7, A7 · **Status:** ✅ done

**Files:** delete `src/entrypoints/admin/` (~870 lines), `src/core/storage/adminConfig.ts`,
`src/core/storage/credits.ts`; edit `wxt.config.ts` (drop `admin.html`),
`src/entrypoints/background.ts`, options Settings

**Problem:** The credit system is enforced entirely client-side, and any user can read
`sharedApiKey` directly out of `chrome.storage.local`. There is no trust boundary, so the
password gate, the lockout, and any audit log built on top of it are decorative. Separately, an
unlinked password-gated page in the bundle is a store-review liability — undisclosed
functionality gets submissions bounced.

**Change:** Delete the whole subsystem. The extension becomes bring-your-own-key only: the user
supplies their own provider key in Settings, and per-user credit accounting disappears with the
shared key it was invented to protect.

Keep and preserve:

- The per-user rate limiter and daily budget (they protect the _user's own_ spend — see T-16).
- `llmUsage` tracking (useful local cost visibility).
- The AI kill switch, relocated to Settings as a plain user-facing toggle.

Add a one-time migration: if `adminConfig.sharedApiKey` exists, do **not** silently carry it into
the user key field. Delete it and show a Settings notice explaining that a personal key is now
required.

**Acceptance criteria:**

- No references to `adminConfig`, `credits`, or `admin.html` remain in `src/` or the built output.
- Existing users with a shared key get a clear, non-destructive prompt rather than a broken AI
  feature.
- Bundle size drops; the build gate still passes.
- `docs/API_KEY_GUIDE.md` and `docs/STORE_LISTING.md` updated to describe BYO-key only.

**Out of scope:** Any replacement backend or key proxy. See "Do not build".

---

### T-10 · Refresh stale documentation

**Priority:** P1 · **Size:** M · **Gap:** C1 · **Status:** ✅ done

**Files:** `CLAUDE.md`, `README.md`

**Problem:** Both claim React 18 (actual 19), Tailwind 3 (actual 4), 10 adapters (actual 28),
65 tests (actual 237). Stale orientation docs mislead every future contributor and every AI agent
working in this repo — including whoever picks up the next task in this file.

**Change:** Correct all version and count claims. Replace hand-counted numbers with a pointer to
how to derive them (`pnpm test` output, adapter directory listing) so they cannot rot the same way
again. Reflect the Phase 1 deletions. Add a short "Adding an adapter" section to `CLAUDE.md` and
link it from `README.md` (addresses C3 cheaply).

**Acceptance criteria:** No factual claim in either file contradicts the source tree. Do this task
_after_ T-09 lands.

---

## Phase 2 — The trust layer (target: 3 weeks)

This is the phase the branch name promises. Everything here protects the human-in-the-loop
guarantee.

### T-11 · Fixture-or-cut the untested adapters

**Priority:** P0 · **Size:** L · **Gap:** T1 · **Status:** ✅ done — 14 cut, 12 kept, all fixtured

**Files:** `src/core/engine/adapters/*`, `src/tests/fixtures/`, `scripts/check-fixtures.mjs`

**Problem:** 20 of 28 adapters have no HTML fixture and no fill test — only hostname-match
coverage. An adapter that fills the _wrong_ value is worse than no adapter at all, because the
user's mental model is "the extension handled it," and a submitted job application is
irreversible. The existing post-fill verification catches React reverts, not wrong-but-stable
values.

**Change:** For each of the 20 unfixtured adapters, take one path:

- **Fixture it.** Capture a real application page as a static HTML fixture, add a fill test
  asserting correct field mapping.
- **Cut it.** Remove the adapter and let the hostname fall through to the generic heuristic
  detector, which is already the designed fallback.

Prioritise by likely usage: `workday`, `icims`, `successfactors`, `oracle` are high-volume
enterprise ATS and should be fixtured, not cut. Long-tail regional adapters are cut candidates.

Then tighten `scripts/check-fixtures.mjs` from warn to **fail** when an adapter has no fixture, so
this cannot regress.

**Acceptance criteria:**

- Every remaining adapter in `src/core/engine/adapters/` has a fixture and a fill test asserting
  values, not just detection.
- `pnpm compile` exits non-zero if an adapter lacks a fixture.
- Cut adapters are recorded in `CHANGELOG.md` with the reason, and the generic path is verified
  against at least one of their fixtures.

**Note:** Shipping 12 trustworthy adapters beats shipping 28 unverified ones. "Supports 28 ATS" is
not a claim worth making if a third of them might mis-fill.

---

### T-12 · Cross-step review summary

**Priority:** P0 · **Size:** L · **Gap:** not in Part 4 — new finding · **Status:** ✅ done

**Files:** `src/core/engine/wizard.ts`, `src/entrypoints/sidepanel/App.tsx`,
`src/core/storage/fillProgress.ts`

**Problem:** The wizard advances up to 15 steps and stops at review. Confidence tiers and
provenance badges only cover fields **currently visible**. If step 3 filled something wrong and
the final review screen does not display that field, the user submits it unseen. This is the
single largest hole in the human-in-the-loop guarantee — the product's core promise.

**Change:** Accumulate every filled field across all wizard steps into the session `fillProgress`
record: field label, step number, value written, confidence tier, and source.

When the wizard halts at the review step, the side panel shows a **"Before you submit"** summary
listing every field that was AI-drafted, low-confidence, or learned-answer-derived, across all
steps — with the step number and a jump-back control.

Fields the user typed or explicitly confirmed do not appear. The list should usually be short; if
it is long, that is the signal the user needs.

**Acceptance criteria:**

- E2E test: a multi-step fixture where an AI-drafted field on step 2 appears in the final summary.
- Jumping back to a step and correcting a field removes it from the summary.
- Summary state survives the MV3 service-worker idle kill (it lives in session storage, not
  memory).

---

### T-13 · Make answer-bank writes durable

**Priority:** P1 · **Size:** M · **Gap:** A2 (reframed) · **Status:** ✅ done

**Files:** `src/entrypoints/background.ts`, `src/core/llm/rateLimiter.ts`

**Problem:** The brief frames A2 as "rate limits can be reset by waiting." After T-09 that no
longer matters — a user resetting their own limit against their own key is fine. The real bug in
that item is different and worse: **the answer-save promise chain lives in service-worker memory,
so a mid-flight write is lost when MV3 kills the worker after 30s idle.** That is silent user data
loss.

**Change:** Make answer-bank writes write-through rather than queued-in-memory. Either persist the
pending-write queue to `chrome.storage.session` so a restarted worker drains it, or make each
write independently atomic with a compare-and-set retry, dropping the serialising chain entirely.
Prefer the second — it is less machinery.

Separately and trivially: move the rate-limiter counter to `chrome.storage.session` so it survives
the same kill. This is a two-line afterthought, not the point of the task.

**Acceptance criteria:**

- Test simulating worker teardown mid-write shows no lost answer.
- Concurrent writes to the answer bank do not clobber each other.

---

### T-14 · Learning-engine correction and decay

**Priority:** P1 · **Size:** M · **Gap:** not in Part 4 — new finding · **Status:** ✅ done

**Files:** `src/core/storage/learnStore.ts`, `src/core/engine/learn.ts`, `src/core/types.ts`,
`src/entrypoints/options/sections/TrainingSection.tsx`

**Problem:** The learning engine stores up to 4000 entries with no TTL, no decay, and no wrongness
signal. The only correction surface is the Training tab, which is already flagged as unusable
(U4). A single wrong learned answer propagates silently into every future application.

**Change:**

1. Record `lastUsedAt` and `useCount` per entry; evict by least-recently-used rather than
   insertion order when the cap is hit.
2. When the user edits a field in the review table that was pre-filled from a learned answer,
   treat that as a correction: overwrite the learned entry with the new value rather than adding a
   competing one.
3. Add a lightweight "this was wrong" affordance in the review table's provenance popover that
   deletes the offending learned entry inline — so correction does not require finding the
   Training tab.

**Acceptance criteria:** Editing a learned-source field updates the stored answer. A test covers
correction-overwrites-rather-than-duplicates. Existing "user-typed answers are never demoted by
bulk engine fills" behaviour is preserved.

**How points 1 and 2 landed.** Both needed the same missing fact: _which_ stored entry filled
a given field. `applyLearned` now records it on the field as `learnedKey`.

That turned out to matter more than the plan implies. The correction case the plan describes —
overwrite instead of duplicating — already worked for an exact fingerprint match. The broken
case was the **fuzzy** match: the correction was written under the _edited_ field's
fingerprint while the wrong entry survived untouched, still able to fuzzy-match the next
lookalike form. The user re-corrected the same answer on every application and never got rid
of it. `recordLearned` now takes the superseded key and removes it, skipping the delete when
the rewrite lands on that same key.

For point 1, `touchLearned` is deliberately separate from `recordLearned`: using an answer is
not the same event as learning one, and must not touch `updatedAt`, `origin` or the value —
otherwise a read looks like a write and eviction loses the very distinction it needs.

**Note for whoever picks up point 3:** the passive observer used to stamp the engine's own
fills with `origin: 'user'`, so on any store that predates that fix the origin field cannot be
fully trusted. Do not assume it.

---

### T-15 · Snapshot submitted values in the application tracker

**Priority:** P1 · **Size:** M · **Gap:** not in Part 4 — new finding · **Status:** ✅ done

**Files:** `src/core/storage/appTracker.ts` (Dexie v3 migration),
`src/entrypoints/options/sections/ApplicationsSection.tsx`

**Problem:** After 80 applications a user cannot answer "what salary figure did I give company
X?" — a question that comes up in literally every negotiation. The tracker records that an
application happened, not what was said.

**Change:** On the transition to the review step, snapshot the filled field set (label, value,
step) into the application record. Store it as a compact JSON blob. Add a Dexie v3 migration.
Surface it in the Applications table as an expandable "What you submitted" detail row.

Exclude EEO fields entirely (invariant 4 — they are never filled, and must never be recorded
either).

**Acceptance criteria:** Migration runs cleanly on an existing v2 database. Snapshot is present
for new applications, absent-but-non-breaking for old ones. Wipe (T-04) clears it.

---

### T-16 · Make the fixture-based E2E suite blocking

**Priority:** P1 · **Size:** M · **Gaps:** T7, review question 32 · **Status:** ✅ done — whole
suite made required; no split needed, every spec was already fixture-served

**Files:** `.github/workflows/ci.yml`, `e2e/`

**Problem:** The entire value of this product is live-page behaviour, and the only test of that
behaviour is non-blocking. A regression in the fill engine can merge to `main` green.

**Change:** Split E2E into two suites:

- **`e2e:fixtures`** — runs the real built extension against the static HTML fixtures from T-11.
  Deterministic, fast, no network. **Make this blocking on every PR**, added to the `ci-gate`
  aggregation.
- **`e2e:live`** — the existing headed run against real pages. Stays non-blocking, nightly only,
  traces on failure. Live ATS pages are too flaky to gate a PR on.

**Acceptance criteria:** A deliberate regression in `fill.ts` fails a PR. `ci-gate` includes
`e2e:fixtures`. Total required CI time stays under ~10 minutes.

---

### T-17 · LinkedIn and Indeed adapters — keep or cut? `[HUMAN]`

**Priority:** P1 · **Size:** decision only · **Gap:** not in Part 4 — new finding ·
**Status:** ⚠️ adapters already removed; rationale recorded as D-01 in `docs/DECISIONS.md`
but the legal reading is **still pending a human**

**Problem:** Both platforms have aggressive terms around automated interaction, and both are
substantially more likely than any ATS vendor to issue a takedown or trigger a store delisting.
The human-submit invariant helps but is not obviously sufficient — their terms tend to restrict
automated _interaction_, not just automated submission.

**Required output:** A written decision recorded in `docs/` covering: what each platform's current
terms say about automated form interaction; whether human-in-the-loop is a recognised carve-out;
and the delisting blast radius if it is not.

Cutting both costs two adapters out of 28 and removes the loudest legal exposure before store
submission. That is the recommendation absent a strong finding otherwise.

**Do not implement either outcome until this decision is recorded.**

---

## Phase 3 — Post-launch

Do not let these block submission.

### T-18 · Decompose `sidepanel/App.tsx`

**Priority:** P1 · **Size:** L · **Gap:** A1 · **Status:** ✅ done — `App.tsx` is 317 lines,
down from 1,826.

**Files:** `src/entrypoints/sidepanel/App.tsx`

**Change:** Extract **feature hooks** — `useFillSession`, `useWizard`, `useFieldReview`,
`useLlmDrafting`, `useToolsDrawer` — one per PR, each mechanical and independently reviewable.
Move presentational chunks into `components/`.

Do **not** migrate to Zustand as part of this. Extract first; reach for a store only if
prop-drilling demonstrably hurts afterward. Zustand being an unused dependency is not a reason to
use it — if it is still unused when this task completes, remove it from `package.json`.

**Acceptance criteria:** `App.tsx` under 400 lines. No behaviour change. Each hook has at least one
test.

**How it actually landed.** The named split did not survive contact: `useFieldReview` and
`useToolsDrawer` were not real seams, and `useFillSession`/`useWizard` could not be separated
along state lines because `detect` resets both at once. What worked instead:

- `usePanelShell` — busy/notice/aiError, the bound tab, and the guard **ref**. This exists to
  break a genuine cycle: the session defines the guard, but cover letter, tailoring and the
  wizard all need to call it and two of them are constructed first.
- `useFillSession` — the page session, constructing `useWizard` itself so the guard/busy cycle
  closes inside one module.
- `useLlmDrafting`, plus five pure `lib/` modules (`detectPage`, `pageContext`, `fillRecord`,
  `autoCoverLetter`, `enrich`) that carry the bulk of what used to be inline in `detect` and
  `fillAll`.

Two small behaviour corrections came out of it, both noted in the commit: the "Draft All" button
and the batch run now share one `isDraftable` predicate (they had drifted, so the button could
appear on a page where every candidate was a protected question), and the résumé picker's label
is now actually associated with its `<select>`.

Apply the same treatment to `TrainingSection.tsx` (1,135 lines) as a follow-up.

---

### T-19 · Minimum viable storage versioning

**Priority:** P1 · **Size:** M · **Gap:** A3 · **Status:** ✅ done

**Files:** `src/core/storage/*`

**Change:** Do not build a migration framework. Add a `__v: number` field to each unversioned
store's persisted shape and a single shared helper that, on read, either passes the value through
or resets it to a safe default when the version is unrecognised. For caches and logs
(`llmUsage`, `fillStats`, `activityLog`, `errors`), "reset on version mismatch" is a completely
acceptable migration.

Reserve real migrations for the two stores holding irreplaceable user data: `learnStore` and
`profileVariants`.

**Acceptance criteria:** Every store reports a version. Unknown versions degrade to default
without throwing. Test covers the mismatch path.

---

### T-20 · Remove legacy untyped messaging helpers

**Priority:** P1 · **Size:** M · **Gap:** A4 · **Status:** ✅ done

**Files:** `src/entrypoints/sidepanel/lib/messaging.ts`

**Change:** Migrate remaining callers to the typed helpers and delete the untyped
`sendToContent` / `sendToBackground`. Two parallel messaging paths is exactly how an untyped call
sneaks back in.

**Acceptance criteria:** One messaging path. All messages flow through the discriminated unions in
`src/core/messages.ts`.

---

### T-21 · Redesign the Training tab

**Priority:** P1 · **Size:** M · **Gap:** U4 · **Status:** ✅ done — render capped at 200 rather
than virtualised; see the commit for why

**Files:** `src/entrypoints/options/sections/TrainingSection.tsx`

**Change:** Replace the plain div list with a real `<table>` (proper `<th>` scope, caption,
sortable columns). Add virtualisation only if profiling shows a problem at 4000 entries — the cap
is the ceiling, so measure first. Add search and per-ATS filtering. Add bulk delete.

**Acceptance criteria:** Screen reader announces column headers when navigating cells. 4000-row
render stays interactive.

---

### T-22 · Bug reports → prefilled GitHub issue, then opt-in error reporting

**Priority:** P1 · **Size:** M · **Gaps:** O1, O2, O3 · **Status:** ✅ step 1 done — step 2
(opt-in telemetry) deliberately not started; it needs evidence from real usage first

**Change:** Two steps, in this order.

**Step 1 (do first, cheap):** Bug reports currently sit in local IndexedDB and require the user to
manually create a GitHub issue. Add a "Report on GitHub" button that opens a prefilled issue URL —
extension version, browser version, ATS hostname, sanitised error text, and the user's
description. **No field values, no PII.** One click, no infrastructure, and it will teach you more
in the first month than aggregate counters would.

**Step 2 (only after real usage):** Opt-in, off-by-default, anonymous error reporting. Error
events and per-ATS fill-success rates only. No field values, no URLs beyond hostname, no
identifiers. A visible on/off indicator in the UI whenever it is active, and the setting reachable
in one click from the side panel.

The tension the brief names is real — "no telemetry" is both a privacy feature and an operational
blind spot. Explicit opt-in with a hard scope limit resolves it without compromising the
positioning. Do not ship Step 2 before Step 1 has produced evidence about what actually breaks.

---

### T-23 · Tests for the untested core

**Priority:** P1 · **Size:** L · **Gaps:** T2, T3, T4 · **Status:** ✅ done — router, cache,
rate limiter, `parser/pdf.ts` and `renderResumePdf` all covered.

**Change:** In priority order:

1. `background.ts` message router — every message type, including the error paths.
2. `llm/client.ts`, `llm/cache.ts`, `llm/rateLimiter.ts` — mock fetch; assert no key ever appears
   in a URL (locks in T-06) and that provider isolation holds.
3. `parser/pdf.ts` and `resume/renderResumePdf.ts` — including malformed PDF input.

**Acceptance criteria:** Each file has a test file. Add coverage reporting to CI with thresholds
set at **current measured coverage**, ratcheting upward — never set an aspirational threshold that
immediately fails the build.

**On the PDF pair:** tested together, with real bytes and no mocks — the renderer produces a
document and the parser reads it back. A mocked jsPDF would happily "render" a résumé no
reader could open, which is precisely the failure worth catching. Malformed input is covered
three ways: not-a-PDF, empty, and truncated-but-valid-header (the realistic corruption, and
the one a magic-byte sniff would wave through).

Two environment accommodations are documented in the test file: pdf.js resolves its worker
through a Vite `?url` import Node cannot load, and jsdom's `File` has no `arrayBuffer()`.
Neither weakens an assertion. Writing them also surfaced that pdf.js **transfers** the buffer
it is handed, leaving the caller's copy detached — harmless in the browser, where `File`
mints a new buffer per call.

---

### T-24 · Complete the WCAG 2.1 AA pass

**Priority:** P1 · **Size:** L · **Gaps:** X2–X7 · **Status:** ✅ code done — manual NVDA /
VoiceOver testing in a Chrome side panel still outstanding

**Change:** After T-01, work through the remainder:

- Onboarding modal: focus trap, autofocus first control, restore focus on close.
- Options validation error list → `role="alert"`.
- Wizard error alerts → `aria-live="assertive"` for errors, `polite` for progress.
- Disabled controls → `aria-disabled` plus a non-colour state change (not `opacity-50` alone).
- Move focus to the tab panel on Options tab change.
- Document keyboard shortcuts (Ctrl/Cmd+D, Ctrl/Cmd+Shift+F, Ctrl/Cmd+Enter) in a `?` affordance
  in the side panel (also closes U7).

Then run manual screen-reader testing — NVDA and VoiceOver at minimum — specifically inside a
Chrome **side panel**, which has known focus-management quirks distinct from a normal page.

**Keep the existing baseline:** `role="list"`/`listitem`, `role="search"`, `role="status"` +
`aria-live="polite"`, `role="alert"` on field errors, `aria-pressed`/`aria-expanded`,
`aria-label` on icon-only buttons, `sr-only` filter label, ~18:1 text contrast. That baseline is
good — do not regress it.

---

### T-25 · Single-source the version and add a CHANGELOG

**Priority:** P1 · **Size:** S · **Gap:** D1 · **Status:** ✅ done

**Change:** Read the version from `package.json` inside `wxt.config.ts` so it is defined once. Add
a hand-written `CHANGELOG.md` in Keep a Changelog format.

Do **not** add `semantic-release`. Store review gates every release regardless of tagging
automation, so the machinery buys nothing here.

---

### T-26 · Dependency update automation

**Priority:** P2 · **Size:** S · **Gap:** D3 · **Status:** ✅ done

**Change:** Add a Renovate or Dependabot config: weekly for `pdfjs-dist` and `jspdf` (both parse
untrusted input — these are the ones that matter), monthly grouped for everything else, security
alerts immediate. Auto-merge patch-level dev dependencies only when CI is green.

---

## Do not build

Rejecting these is a decision, not an oversight. Reopen only with new evidence.

| Proposal                                            | Why not                                                                                                                                                                                                                                                                                                                                                                               |
| --------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Passphrase-derived encryption at rest** (S1, S3)  | Other extensions cannot read your storage. Malware with disk access can also keylog the passphrase. A stolen laptop is covered by FileVault/BitLocker. You would spend a prompt-on-every-restart against a threat the OS already handles — in a product whose entire proposition is _one click_. Document the OS-level-encryption reality in `docs/PRIVACY.md` and ship T-04 instead. |
| **A backend** (review Qs 37–39)                     | With T-09 done, there is nothing left for it to enforce. Revisit only if a paid tier becomes real, and then build a key proxy — a real trust boundary — not a sync service.                                                                                                                                                                                                           |
| **E2E-encrypted sync** (Q38)                        | Manual JSON export plus the 14-day nudge is adequate at current scale. Sync is a large, permanent surface for a problem no user has reported.                                                                                                                                                                                                                                         |
| **Remotely-updatable adapter rule bundles** (Q5)    | Remote behaviour change invites store policy trouble, and it is a large architecture bet against a problem currently handled by 28 small files plus a drift detector. Extract shared helpers instead.                                                                                                                                                                                 |
| **Full i18n infrastructure** (I1, I3)               | Zero users, no non-English market signal, a refactor across 40+ components. T-07 is the whole justified scope. Revisit on request.                                                                                                                                                                                                                                                    |
| **Big-bang Zustand migration** (A1)                 | See T-18. Extract hooks first; adopt a store only if pain persists.                                                                                                                                                                                                                                                                                                                   |
| **`semantic-release`** (D1)                         | See T-25.                                                                                                                                                                                                                                                                                                                                                                             |
| **Light mode / `prefers-color-scheme`** (U5)        | Forced dark mode is a defensible product identity, not a bug. Only revisit if contrast or a specific accessibility need demands it — and T-01 does not.                                                                                                                                                                                                                               |
| **Typed `Result` for adapter `fillField`** (A5, Q4) | The throw-on-miss contract is subtle, but it is documented, has zero live defects, and is covered once T-11 lands. Not worth touching 28 files.                                                                                                                                                                                                                                       |
| **Multi-level undo** (U8)                           | Single-level undo covers the realistic case. T-12 addresses the actual risk — unseen wrong values — far more directly.                                                                                                                                                                                                                                                                |

---

## Sequencing summary

| Phase           | Tasks       | Blocks store submission?                        |
| --------------- | ----------- | ----------------------------------------------- |
| 0 — quick fixes | T-01 … T-08 | T-01 and T-04 yes                               |
| 1 — deletions   | T-09, T-10  | T-09 yes (unlinked admin page is a review risk) |
| 2 — trust layer | T-11 … T-17 | T-11, T-12 yes · T-17 must be decided           |
| 3 — post-launch | T-18 … T-26 | No                                              |

**Store submission gate:** T-01, T-04, T-09, T-11, T-12 complete; T-17 decided;
`docs/SUBMISSION_CHECKLIST.md` reverified against the post-deletion permission set.
