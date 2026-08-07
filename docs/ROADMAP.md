# OneClick Apply — Product Roadmap

**Goal:** the extension fills any job application, on any career site, any ATS, any job
board — smoothly, without the user babysitting it.

**Companion file:** [`ACTION_PLAN.md`](./ACTION_PLAN.md) (engineering hardening, `T-01`–`T-26`).
This file is features and UX, `F-01`–`F-23`. IDs do not collide.

**Same rules apply:** one task = one PR. Gate suite green. The hard invariants in
`ACTION_PLAN.md` are still law — especially **never auto-submit** and **never fill
EEO/protected-class fields**.

---

## The strategic call this plan is built on

**Stop writing adapters. Make the generic path adapter-grade, and let users teach it.**

Competitors ship autofill across 20,000+ career pages with 1M+ installs on a free tier.
Twenty-eight hand-written adapters is not a moat and never will be — it is a treadmill that
gets slower as ATS vendors ship UI changes.

The winnable position is different:

| Their approach                                          | Ours                                                     |
| ------------------------------------------------------- | -------------------------------------------------------- |
| Hand-maintained coverage of N sites                     | Generic engine strong enough that N doesn't matter       |
| Coverage decays silently when a vendor ships a redesign | User corrects it once; the fix persists as a site recipe |
| Cloud profile, telemetry, subscription                  | Local-first, no account, no telemetry                    |
| Optimised for volume                                    | Optimised for **not getting auto-rejected**              |

Everything below serves one of four outcomes:

- **A. Works anywhere** — no adapter required (F-01 … F-05)
- **B. Handles the hard 60–70%** — custom widgets, not plain inputs (F-06 … F-12)
- **C. Removes the account wall** — the biggest unaddressed friction in enterprise ATS
  (F-13, F-14)
- **D. Makes review fast and safe** — because the human submits, review _is_ the product
  (F-15 … F-23)

### Research findings this plan responds to

| Finding                                                                                                                        | Source                              | Implication                                                 |
| ------------------------------------------------------------------------------------------------------------------------------ | ----------------------------------- | ----------------------------------------------------------- |
| Custom dropdowns + file uploads are 60–70% of a Workday form; native autofill sees none of it                                  | filliny.io analysis, Mar 2026       | Widget engine (F-06) matters more than adapter count        |
| Each employer runs a separate Workday tenant → new account every company; users abandon applications rather than sign up again | JobWizard, Blind, Glassdoor threads | Account manager (F-13) is the single biggest win            |
| Résumé upload parses badly; users retype everything anyway                                                                     | Blind, recurring complaint          | Post-parse repair (F-14)                                    |
| Knockout questions are the only true ATS auto-reject; work authorization is the classic one                                    | metaintro.com, Truffle, May 2026    | Critical-answers set (F-16), never LLM-guessed              |
| A stored dropdown value often isn't in _this_ site's option list                                                               | JobAppFiller README (open source)   | Ordered fallback answers (F-07)                             |
| Multi-select dropdowns typically fill only one value                                                                           | JobAppFiller changelog              | Explicit multi-value support (F-11)                         |
| Number inputs can look filled but fail at submit                                                                               | JobAppFiller changelog              | Existing verification read-back is load-bearing — extend it |

---

## Wave 1 — Works anywhere (the foundation)

This wave is the answer to "it should work on any career site." Ship it before anything else.

### F-01 · Site recipes — user-taught adapters

**Impact:** ★★★★★ · **Size:** L · **Depends on:** T-11 (fixtures)

**Problem:** On an unmatched site the user corrects the same six fields on every visit. That
correction effort is thrown away. Meanwhile the only way coverage grows is a developer
writing an adapter.

**Change:** Persist corrections as a **site recipe** — a per-hostname, per-form mapping
learned from what the user actually did.

Data shape (new `src/core/storage/recipeStore.ts`):

```ts
type SiteRecipe = {
  host: string; // anchored, e.g. "careers.acme.com"
  formFingerprint: string; // stable hash: field count + ordered signal tokens
  version: number;
  fields: Array<{
    selectorStrategies: string[]; // ordered, most→least stable
    profileKey: ProfileKey | null; // null = "never fill this here"
    fallbackValues?: string[]; // see F-07
    confirmedAt: number;
    confirmCount: number;
  }>;
};
```

Selector strategy must be **ordered and resilient** — try in sequence, use the first that
resolves to exactly one element:

1. `data-automation-id` / `data-qa` / `data-testid` (Workday and most modern ATS expose
   these and they are stable across tenants)
2. `name` attribute
3. `id`, if it does not look generated (reject `/^:r[0-9a-z]+:$/`, `/^mui-\d+$/`, long hex)
4. `aria-labelledby` target text
5. Label text + input type + ordinal within the form

A recipe field is applied at **adapter-tier confidence** only after `confirmCount >= 2`;
first correction is provisional.

Recipes export/import as JSON via Settings, so a user can share a recipe for a niche site
with a friend. No backend, no remote fetch.

**Acceptance criteria:**

- Correcting a field on an unmatched site, reloading, and re-filling produces the corrected
  value automatically.
- A recipe survives a cosmetic DOM change (class rename) because strategy 1 or 2 still
  resolves.
- When every strategy fails, the recipe field is marked stale, silently skipped, and
  re-learnable — it never fills the _wrong_ element.
- Fingerprint mismatch (site redesign) invalidates the recipe rather than misapplying it.
- Recipe export/import round-trips; imported recipes are marked as imported and start
  unconfirmed.

**Out of scope:** Any central recipe registry or remote sync. Manual file share only.

---

### F-02 · "Teach this field" picker

**Impact:** ★★★★★ · **Size:** M · **Depends on:** F-01

**Problem:** F-01 is useless without a two-second way to teach it.

**Change:** A **Teach** button in the side panel puts the page into pick mode: hovering
highlights the field under the cursor, clicking selects it, and the side panel opens a
searchable profile-key list ("Phone", "LinkedIn URL", "Notice period"…). Selecting one
writes a recipe entry and fills it immediately so the user sees it work.

Also in pick mode:

- **"Never fill this here"** — writes `profileKey: null`.
- **"This value, always"** — a literal site-specific constant not in the profile (e.g. a
  referral source).
- **Esc** exits; the page is left untouched.

Reachable from three places: the Teach button, right-click on a wrong value in the review
table, and the provenance popover.

**Acceptance criteria:**

- Teach → click → pick → filled, in under five seconds with no page reload.
- Pick mode works inside iframes and Shadow DOM (reuse the existing all-frames detection).
- Highlight overlay never blocks a click on the underlying page after exit.

---

### F-03 · Enrich generic field signals

**Impact:** ★★★★★ · **Size:** M · **Status:** ✅ done — corpus coverage 85% → 94%,
unmatched-site fixture 73% → 100%

**Problem:** The generic detector weights `autocomplete` 0.98, `label` 0.9, `nearbyText`
0.4. Modern ATS forms often expose none of those cleanly — but they do expose several
signals the matcher currently ignores. This is the cheapest large coverage gain available.

**Change:** Extend `FieldSignals` extraction and the matcher weights:

| New signal                                                  | Weight | Note                                                                                         |
| ----------------------------------------------------------- | ------ | -------------------------------------------------------------------------------------------- |
| `data-automation-id` / `data-qa` / `data-testid`, tokenised | 0.92   | Workday's own stable IDs — near-adapter quality, free                                        |
| `aria-labelledby` → resolved text                           | 0.90   | Already folded into `label` by `getLabelText`                                                |
| `aria-label`                                                | 0.88   |                                                                                              |
| `name` / `id`, token-split                                  | 0.75   | Split camelCase, snake_case, kebab, and known prefixes (`cand_`, `applicant_`, `txt`, `ddl`) |
| `placeholder`                                               | 0.65   |                                                                                              |
| `<fieldset><legend>`                                        | 0.60   | Critical for radio/checkbox groups                                                           |
| Table `<th>` header association                             | 0.60   | Skills matrices, experience grids                                                            |
| `aria-describedby` → help text                              | 0.50   |                                                                                              |

Plus **type constraints as disambiguators, not matches**: `type`, `inputmode`, `maxlength`,
`pattern`, `min`/`max`. A `maxlength="5"` field labelled "Code" is a postal code, not a
country code. These adjust confidence; they never assign a key alone.

**Acceptance criteria:**

- Measurable improvement on the fixture corpus — report before/after mapped-field
  percentage in the PR.
- No regression on any existing adapter fixture.
- Token splitting is unit-tested against a table of real-world attribute names.

---

### F-04 · Multilingual form comprehension

**Impact:** ★★★★ · **Size:** M

**Problem:** Synonym matching is English-only. Personio (DE), Keka and Naukri (IN),
Recruitee and Teamtailor (EU) all serve non-English forms, as does any European or Indian
company careers page. This is a large coverage unlock that costs one data file per language.

**Note:** This is **form comprehension, not UI translation.** Full UI i18n is explicitly
rejected in `ACTION_PLAN.md`. Keep them separate — this task adds no `_locales` directory
and no `chrome.i18n`.

**Change:** Add synonym packs for German, French, Spanish, Dutch, Portuguese, and
Hindi/Hinglish (Indian career sites frequently mix scripts). Detect page language from
`<html lang>`, falling back to a character-set and stopword heuristic on collected label
text. Load the matching pack plus English (many non-English forms use English field names).

Structure packs as data (`src/core/engine/synonyms/{de,fr,es,nl,pt,hi}.ts`) so contributors
can add a language without touching engine code.

**Acceptance criteria:** A German Personio fixture and an Indian Keka fixture map ≥ 80% of
standard fields. English coverage is unchanged.

---

### F-05 · Confidence-honest fill mode

**Impact:** ★★★★ · **Size:** S

**Problem:** On an unknown site a wrong value is far worse than a blank one, because a blank
is visible at review and a plausible-but-wrong value is not. The user's mental model is "the
extension handled it."

**Change:** Add a per-site fill posture, defaulting to **Careful** on unmatched hosts and
**Standard** where an adapter or a confirmed recipe exists:

- **Careful** — fill only above the high-confidence threshold; everything below is left
  blank and listed as "needs you," with the best guess offered as a one-click accept.
- **Standard** — current behaviour.
- **Aggressive** — fill best guesses everywhere; opt-in per site, for users who prefer to
  correct than to type.

Show the current posture in the side panel with a one-click switch. Remember per host.

**Acceptance criteria:** On a fixture with deliberately ambiguous labels, Careful mode
leaves them blank and flags them; Aggressive fills them. Posture persists per host.

---

## Wave 2 — The hard 60–70%

Plain `<input>` elements are the easy part. This wave is everything else.

### F-06 · ARIA-pattern combobox and listbox engine

**Impact:** ★★★★★ · **Size:** L

**Problem:** Custom dropdowns are the majority of an enterprise application form and each
ATS builds them differently. Solving them per-adapter is 28× the work of solving them once
by pattern.

**Change:** A pattern-driven handler in `src/core/engine/widgets/combobox.ts`, keyed on ARIA
roles rather than vendor:

1. Detect `role="combobox"` / `role="listbox"` / a button that owns a popup via
   `aria-controls` or `aria-haspopup="listbox"`.
2. Open the popup (click, or `ArrowDown` if click does nothing).
3. If the control accepts text, type the target value and wait for options — debounced,
   MutationObserver-driven, bounded timeout. Async option loading is the norm; a fixed sleep
   is not acceptable.
4. Match options exact-first with the existing `MIN_SUBSTR = 3` rule (invariant 8).
5. Select by click; fall back to `ArrowDown` × n + `Enter` when the option element rejects
   synthetic clicks.
6. **Verify**: confirm `aria-activedescendant`, the rendered chip, or the control's
   displayed text reflects the selection. If not, report a miss rather than a success.

Handle the three real failure shapes explicitly: options that load only after typing;
options that virtualise (scroll to load); and controls that reset on blur.

**Acceptance criteria:**

- Fixtures for at least four distinct combobox implementations (Workday, a MUI-style one, a
  react-select-style one, a plain ARIA one) all fill and verify.
- A failed selection reports a miss — never a false success.
- No vendor names in the engine file; vendor quirks stay in adapters.

---

### F-07 · Ordered fallback answers

**Impact:** ★★★★★ · **Size:** M

**Problem:** The stored value frequently isn't in _this_ site's option list. "Bachelor's
Degree" vs "Bachelors" vs "Bachelor's (BA/BS)" vs "Undergraduate Degree" are the same answer
to a human and four different strings to a matcher. This is the single most common cause of
a dropdown being left empty, and it is a solved problem in open-source prior art.

**Change:** Any profile field that commonly feeds a constrained list stores an **ordered
list** of acceptable values, not one. The fill engine tries each in order and takes the first
that matches an available option.

Ship sensible defaults for: degree level, field of study, country, state/province, work
authorization phrasing, years-of-experience buckets, notice period, source/referral,
gender-neutral title, employment type.

When no fallback matches, log the actual option list to the local activity log and surface a
one-click "add this site's wording to my fallbacks" in the review table — so the list
improves by use.

**Acceptance criteria:** A fixture whose degree dropdown offers only "Undergraduate" fills
correctly from a profile storing "Bachelor's Degree." Unmatched cases capture the option list
for one-click learning.

---

### F-08 · Date field engine

**Impact:** ★★★★ · **Size:** M

**Problem:** Graduation dates, employment ranges, and availability appear in at least five
incompatible shapes, and repeatable Work Experience sections hit all of them.

**Change:** `src/core/engine/widgets/date.ts` handling:

- Three separate selects (day / month / year), in any order, with month as name,
  abbreviation, or number
- A single text input — infer format from `placeholder`, `pattern`, or a nearby format hint
- `<input type="date">` and `type="month">`
- Calendar-widget-only pickers (navigate by month, click the day cell)
- Month-and-year-only fields
- "I currently work here" / "Present" checkboxes that disable the end date — check the box
  rather than filling a date

**Acceptance criteria:** Fixtures for all six shapes. Date fills verify by read-back. A
"present" role checks the box and leaves the end date empty.

---

### F-09 · Address, phone, and locale normalisation

**Impact:** ★★★★ · **Size:** M

**Change:**

- **Phone:** detect a separate country-code selector versus a single combined field; split
  or join accordingly; strip or add the `+`; handle inputs with an enforced mask.
- **Address:** single-line versus split fields; Google Places / algolia-style autocomplete
  widgets (type, wait for suggestions, pick the exact match, verify the dependent fields
  populated, then correct any it got wrong).
- **State/province and country:** try full name, ISO code, and common variants ("USA" /
  "United States" / "United States of America") via the F-07 fallback mechanism.
- **Postal code:** validate against the selected country's format before filling; skip
  rather than fill an invalid one.

**Acceptance criteria:** Fixtures for a split-phone form, a Places-autocomplete address, and
a country-dependent state list. Autocomplete widgets verify the resulting field values, not
just that a suggestion was clicked.

---

### F-10 · Conditional and revealed fields

**Impact:** ★★★★ · **Size:** M

**Problem:** Answering "Do you require sponsorship?" spawns three new required fields. If the
engine has already finished its pass, they stay blank and the user hits a validation wall at
submit — the most demoralising possible failure, because it happens at the finish line.

**Change:** After each fill batch, watch for DOM mutations for a bounded settle window. Any
newly appeared, unfilled, mappable field triggers a second bounded pass. Cap at three cascade
rounds to prevent loops. Newly revealed fields are marked as such in the review table so the
user notices the form grew.

**Acceptance criteria:** A fixture where answering Yes reveals two required fields ends with
all fields filled in a single user action. Cascade cap is tested and cannot loop.

---

### F-11 · Multi-select and skills matrices

**Impact:** ★★★ · **Size:** M

**Change:** Fill _all_ stored values into a multi-select rather than the first (prior art in
this space consistently fills only one — an easy differentiator). Handle chip/tag inputs,
checkbox groups presented as a list, and "rate your years of experience per skill" grids by
matching each row label against the profile's skills list.

**Acceptance criteria:** A five-skill multi-select fills five values and verifies five chips
exist. A skills grid fills per-row values with unknown rows left blank rather than guessed.

---

### F-12 · Document locker and smart attach

**Impact:** ★★★★ · **Size:** M

**Problem:** One résumé does not fit every role, and the upload step is where automation
usually stops.

**Change:**

- Store multiple résumé variants tagged by role family ("Frontend", "Full-stack", "Data") in
  the existing blob store.
- On an application, suggest the best-matching variant using the existing JD analysis,
  showing why ("matches 8 of 11 listed skills"). The user confirms; never silently swapped.
- Attach to file inputs _and_ drag-drop-only zones (synthesise a `DataTransfer` drop event).
- Generate a cover letter as a PDF via the existing `jspdf` path and attach it inline, rather
  than making the user download and re-upload.
- Record which documents went to which company in the application record.

**Acceptance criteria:** A drag-drop-only upload zone accepts a programmatic attach and shows
the filename. Variant suggestion is advisory and always overridable.

---

## Wave 3 — The account wall

This is the highest-friction, least-addressed part of enterprise applying. No competitor
handles it well.

### F-13 · ATS account manager

**Impact:** ★★★★★ · **Size:** L

**Problem:** Every employer runs its own Workday/iCIMS/Taleo tenant, so the user creates yet
another account, forgets which tenants they already have accounts on, creates duplicates, and
frequently abandons the application entirely rather than sign up again.

**Change:** A tenant registry (`src/core/storage/tenantStore.ts`) keyed by tenant host:

```ts
type Tenant = {
  host: string; // "acme.wd1.myworkdayjobs.com"
  ats: AtsId;
  companyName: string | null;
  accountEmail: string | null;
  hasAccount: boolean;
  firstSeenAt: number;
  lastAppliedAt: number | null;
  applicationCount: number;
};
```

Behaviour:

- Detect signup and login gates by form shape (password + confirm-password ⇒ signup;
  password alone ⇒ login).
- On a **known** tenant, the side panel says: _"You already have an account here
  (name@example.com) — sign in instead of creating a new one."_ This alone prevents the most
  common duplicate-account mistake.
- On a **new** tenant, fill the signup form's email and any profile-derived fields, then hand
  off to the browser's own credential manager for the password.
- Prompt the browser to save the credential by ensuring the form is a real, submittable
  `<form>` interaction — do not intercept it.

**Security rule — non-negotiable:** the extension **never stores ATS passwords**. It records
the tenant, the email used, and whether an account exists. Password custody belongs to the
browser's credential manager or the user's password manager. Building a credential vault here
would create a far larger security surface than the entire rest of the product.

**Acceptance criteria:**

- Revisiting a tenant surfaces the "you already have an account" notice before any fill.
- No password value is ever written to `chrome.storage` or IndexedDB — asserted by a test.
- T-04 (delete all data) wipes the tenant registry.

---

### F-14 · Post-parse résumé repair

**Impact:** ★★★★★ · **Size:** M

**Problem:** The universal enterprise-ATS complaint: you upload a résumé, the ATS parses it
badly, and you spend ten minutes fixing forty fields by hand — exactly the work the upload was
supposed to save.

**Change:** After a résumé upload that triggers server-side parsing, wait for the form to
settle, then **diff** what the ATS populated against the user's profile. Present the
differences as a single review list — "12 fields don't match your profile" — with **Fix all**,
plus per-field accept/reject. Empty fields the parser missed are included as fills.

Treat the ATS's version as untrusted: never overwrite a value the user typed manually in this
session.

**Acceptance criteria:** A fixture simulating a mis-parsed résumé produces a diff list and a
working Fix all. User-typed values are preserved (existing learning-engine precedence rule).

---

## Wave 4 — Review speed and safety

The human submits. That makes review the product's real interface, and its bottleneck.

### F-15 · Keyboard-first review flow

**Impact:** ★★★★ · **Size:** M

**Problem:** A user doing 20–30 applications a week should never touch the mouse during
review.

**Change:** Vim-style single-key navigation in the side panel, active when the panel has
focus:

| Key       | Action                                  |
| --------- | --------------------------------------- |
| `j` / `k` | Next / previous field needing attention |
| `Enter`   | Accept and advance                      |
| `e`       | Edit inline                             |
| `a`       | AI-draft this answer                    |
| `t`       | Teach this field (F-02)                 |
| `n`       | Wizard: next step                       |
| `?`       | Shortcut help overlay                   |

Skip confirmed and locked fields by default — jump straight to what needs a human. Show the
current position ("3 of 7 need you"). Scroll the corresponding page element into view and
highlight it as focus moves.

Pairs with T-24, which documents shortcuts for accessibility. Ship the `?` overlay here.

**Acceptance criteria:** A full review of a 40-field form is completable without the mouse.
Shortcuts do not fire while an input has focus. Screen-reader focus follows keyboard focus.

---

### F-16 · Critical answers — knockout question safety net

**Impact:** ★★★★★ · **Size:** M · **Status:** 🟡 rule 1 shipped — protected questions are
never drafted, batched or banked. The Critical answers profile section, the cross-application
consistency check and the fifth review tier are still to do.

**Problem:** Research is unambiguous: a knockout question is the only place an ATS truly
auto-rejects you. Everything else is ranking. That makes a wrong-but-plausible autofill on
work authorization the most damaging thing this product can do — the user is silently,
permanently removed and never learns why.

**Change:** A dedicated **Critical answers** section in the profile, configured deliberately
once:

- Work authorization (per country)
- Requires visa sponsorship — now, and in the future
- Willing to relocate
- Notice period / earliest start date
- Salary expectation (with currency and period)
- Security clearance
- Driver's licence / required certifications
- Willing to undergo background check / drug screening

Rules for these fields:

1. **Never LLM-drafted.** Deterministic fill from the stored answer only. If no stored answer
   exists, leave blank and flag — never guess.
2. **Always surfaced** in the pre-submit summary (T-12), even when confidence is high, with
   the exact wording that will be submitted.
3. **Consistency check:** if this company previously received a different answer to the same
   question, warn. Inconsistent answers across applications to one employer are a real
   credibility risk.
4. **Visually distinct tier** in the review table — a fifth tier above "Ready."

**Critical distinction — do not conflate with invariant 4.** EEO fields (race, gender,
veteran status, disability) stay blank forever, by design. Work authorization and sponsorship
are _not_ EEO fields — they are legitimate eligibility questions the user must answer
accurately. Implement these as two separate categories with separate handling.

**Acceptance criteria:** Critical fields are never sent to the LLM (asserted by test). A
missing critical answer blocks nothing but is prominently flagged. Answering differently from
a prior application to the same company raises a warning.

---

### F-17 · Answer templates with variables

**Impact:** ★★★ · **Size:** M

**Problem:** "Why do you want to work here?" gets either a generic saved answer or a fresh
LLM call every time. The first is obvious to recruiters; the second is slow and costs money.

**Change:** Saved answers support `{{company}}`, `{{role}}`, `{{team}}`, `{{location}}` slots,
filled from the page context the extension already extracts. Respect the field's `maxlength`
and any visible character counter — truncate intelligently at a sentence boundary and show
remaining characters. Offer two or three tone presets. Show a template preview with
substitutions applied before filling.

**Acceptance criteria:** A templated answer substitutes correctly and never exceeds
`maxlength`. Templates suppress the LLM call entirely (verified by the existing usage
tracking).

---

### F-18 · Durable resume-later progress

**Impact:** ★★★★ · **Size:** M

**Problem:** `fillProgress` is session-scoped with a one-hour TTL. Enterprise ATS sessions
time out constantly, logins redirect mid-flow, and long applications get abandoned and
returned to. Losing the work is a product-defining failure.

**Change:** Move in-progress state to durable storage keyed by tenant + job ID, retained seven
days. On revisit: _"You started this application 2 days ago and reached step 3 of 6 —
resume?"_ Survive login redirects by matching the job ID rather than the full URL. Show
in-progress applications on the Applications tab as a distinct status.

**Acceptance criteria:** Closing the tab mid-wizard and reopening the next day offers resume
with the correct step. A login redirect and return does not lose state. T-04 wipes it.

---

### F-19 · Auto-capture the submitted application

**Impact:** ★★★★ · **Size:** M

**Problem:** The tracker requires the user to remember to log the application — right at the
moment they are relieved to be finished. Nobody does this reliably.

**Change:** After the human submits, detect success by URL transition to a confirmation route
plus confirmation-text matching, then auto-log: company, role, tenant, JD text snapshot,
documents attached, answers snapshot (T-15), timestamp. Show a small confirmation with an
undo. Offer a follow-up reminder date.

Detection must be conservative — a false "applied" is worse than a miss. When uncertain, ask
rather than assume.

**Acceptance criteria:** Submitting on a fixture auto-creates the application record. An
ambiguous outcome prompts rather than guessing. Nothing is recorded if the user never submits.

---

### F-20 · Pre-flight check

**Impact:** ★★★ · **Size:** S

**Change:** Before the first fill, a short readiness line in the side panel covering only what
is actionable:

- "You have an account on this tenant" / "This will require creating an account" (F-13)
- "3 required fields have no value in your profile" — with jump links
- "No résumé variant set for this role type" (F-12)
- "You applied to this company 3 weeks ago for _Senior Engineer_"
- "This form is in German — using German field matching" (F-04)

Silent when there is nothing to say. Never blocks.

**Acceptance criteria:** Zero-issue forms show nothing. Each warning links to the fix.

---

### F-21 · Profile completeness driven by real forms

**Impact:** ★★★ · **Size:** S

**Problem:** A generic completeness checklist tells the user to fill fields nobody asks for,
and stays silent about the one field fourteen forms have asked for.

**Change:** Derive completeness from the local record of what forms actually requested: _"14
applications asked for a portfolio URL you haven't set."_ Rank suggestions by observed
frequency. Purely local, from existing `fillStats` plus a new unmapped-field frequency
counter. No telemetry implications.

**Acceptance criteria:** Suggestions are ordered by real observed frequency and disappear once
the field is filled.

---

### F-22 · Batch queue, properly

**Impact:** ★★★★ · **Size:** L

**Problem:** A tools-drawer batch queue exists but the real workflow — apply to fifteen jobs
in one sitting — is not supported end to end.

**Change:** Paste or collect a list of job URLs. The extension processes them with bounded
concurrency (2–3 background tabs), filling each to the review step and queueing it. The user
then works a review rhythm: review, submit, `n` for next — keyboard-driven via F-15.

Non-negotiable: **nothing auto-submits.** The queue prepares; the human still clicks Submit on
every single one. Applications requiring account creation are surfaced separately rather than
silently stalling. The queue is pausable, resumable, and survives a service-worker restart.

**Acceptance criteria:** A ten-URL queue fills all ten to review. Zero submissions occur
without a human click. Killing the service worker mid-queue resumes correctly.

---

### F-23 · Local success dashboard

**Impact:** ★★★ · **Size:** M

**Change:** Surface the local `fillStats` the extension already collects, for the user's
benefit: fill rate per ATS, average corrections per form, which fields the user always has to
fix, and time saved. Add a per-site "this site needed 6 corrections — teach it?" prompt
linking to F-02.

This closes the loop: the dashboard shows where coverage is weak, F-02 lets the user fix it,
F-01 makes the fix permanent. That loop is the product's real engine, and it runs entirely
locally.

**Acceptance criteria:** Dashboard reflects real recorded stats. The teach prompt appears only
above a correction threshold. No data leaves the device.

---

## Do not build

| Proposal                                               | Why not                                                                                                                                               |
| ------------------------------------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Auto-submit / fully automated applying**             | Invariant 1. It is also what gets tools banned and users blacklisted, and it destroys the one guarantee competitors cannot copy from you.             |
| **CAPTCHA solving or bypass**                          | Immediate store removal and clear ToS violation. When a CAPTCHA appears, stop and hand to the human.                                                  |
| **Storing ATS passwords**                              | See F-13. Delegate to the browser credential manager. A vault here would be a larger security surface than the entire rest of the product.            |
| **A job board / discovery feed**                       | Competitors' territory, enormous scope, requires a backend, and not your wedge. Fill forms brilliantly; let users find jobs wherever they already do. |
| **Inflating or fabricating answers**                   | A knockout question answered falsely is fraud, and it will surface at offer stage. Draft the user's real answer well; never invent a credential.      |
| **Writing 100 more adapters**                          | The whole point of Wave 1. Each new adapter should now be justified against "why can't a site recipe do this?"                                        |
| **Remote recipe registry / cloud sync**                | Same reasoning as the rejected remote adapter bundles — remote behaviour change is a store-policy risk. Manual JSON share is enough.                  |
| **Auto-swapping résumé variants without confirmation** | Suggest, never decide. Sending the wrong résumé is unrecoverable.                                                                                     |

---

## Sequencing

| Wave | Tasks                              | Theme                    | Why this order                                                                                                                |
| ---- | ---------------------------------- | ------------------------ | ----------------------------------------------------------------------------------------------------------------------------- |
| 1    | F-01, F-02, F-03, F-05, F-16       | Works anywhere, safely   | F-03 is the cheapest coverage win; F-01/F-02 make coverage self-healing; F-16 is small and prevents the only true auto-reject |
| 2    | F-06, F-07, F-08, F-09, F-10, F-11 | The hard 60–70%          | F-06 and F-07 together fix the majority of empty-field complaints                                                             |
| 3    | F-13, F-14, F-12, F-18             | Account wall + documents | Biggest unaddressed friction; nothing else differentiates as sharply                                                          |
| 4    | F-15, F-17, F-19, F-20, F-22       | Speed and flow           | Only worth optimising once fills are reliable                                                                                 |
| 5    | F-04, F-21, F-23                   | Reach and insight        | F-04 unlocks non-English markets; F-23 closes the improvement loop                                                            |

**Dependency notes:**

- F-02 requires F-01. F-05 is better after F-03. F-15 pairs with T-24. F-19 builds on T-15.
  F-16 feeds T-12's pre-submit summary. F-20 reads from F-12, F-13, and F-04.
- Every widget task in Wave 2 needs a fixture, which means **T-11 should land first** — its
  fixture corpus becomes the regression harness for all of Wave 2.

---

## How to measure whether this worked

Locally, with no telemetry:

| Metric                                          | Source                           | Target                                             |
| ----------------------------------------------- | -------------------------------- | -------------------------------------------------- |
| Fields mapped per form, unmatched sites         | `fillStats` / `coverage.test.ts` | 60% → 85%                                          |
| User corrections per application                | `fillStats`                      | Falls to near zero on the second visit to any site |
| Applications abandoned at an account wall       | tenant store (F-13)              | Near zero                                          |
| Time from page load to review-ready             | activity log                     | Under 30 seconds                                   |
| Critical answers submitted with no stored value | F-16                             | Zero                                               |

The second row is the one that matters. If a site needs six corrections the first time and
zero the second, the product works — regardless of how many adapters exist.
