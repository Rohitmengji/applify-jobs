# Changelog

All notable changes to OneClick Apply are documented here.

The format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and this project
adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

The version lives in `package.json` and is read from there by `wxt.config.ts` — bump it in one
place.

## [Unreleased]

### Added

- **Before you submit** — a cross-step summary in the side panel listing every uncertain or
  AI-drafted answer filled on earlier wizard steps, which the review table could not show.
- **What you submitted** — the application tracker now snapshots the label/value pairs that
  were actually filled, merged across wizard steps. Protected fields are never recorded.
- **Delete all my data** (Settings → Danger zone). Clears both extension storage areas and
  drops the IndexedDB database in one irreversible action, with a backup offered first.
- Explicit `content_security_policy` in the manifest, plus a post-build check that fails if it
  drifts or gains `unsafe-eval` / `unsafe-inline` / a remote script origin.
- Visible keyboard focus rings (`:focus-visible`) across the side panel, options and modals —
  previously there were none anywhere, a WCAG 2.4.7 failure.
- Save confirmation in the options page, timestamped, transient and announced to screen
  readers.
- Generic-matcher signals: vendor test hooks (`data-automation-id` / `-qa` / `-testid`),
  `<fieldset><legend>`, table row headers and `aria-describedby` help text. Machine attributes
  are token-split before matching, and generated ids (`:r3a:`, `mui-4821`) are ignored rather
  than scored. Generic-path coverage across the fixture corpus rose 85% → 94%.
- Coverage, empty-catch, focus-ring and hardcoded-locale regression guards in the test suite.

### Changed

- **Bring-your-own-key only.** The admin panel, the credit system and the bundled shared API
  key are removed. Rate limiting, the daily budget and local usage tracking remain. Existing
  installs get a one-time notice; the shared key is deleted rather than adopted.
- Every store now stamps a schema version. Logs, stats and caches reset on an unrecognised
  version; learned answers and profile variants migrate instead, since the user cannot
  regenerate them.
- The learned-answers list is a real sortable table with a per-site filter, rather than a
  div list a screen reader could not navigate.
- The side panel is decomposed: `App.tsx` is 317 lines, down from 1,826. Behaviour is
  unchanged; the fill session, wizard, drafting and page-inspection logic now live in hooks
  and pure `lib/` modules that can be tested without a browser.
- One typed messaging path. The untyped `sendToContent` / `sendToBackground` helpers and the
  three raw `chrome.runtime.sendMessage` callers that had appeared alongside them are gone.
- The E2E suite is now a required CI check rather than nightly and non-blocking.
- The Gemini API key is sent in the `x-goog-api-key` header instead of a `?key=` query
  parameter, keeping it out of proxy and server access logs.
- Failures that were silently swallowed now either surface to the user, land in the local
  error log, or carry a comment explaining why they are ignorable.
- Dates follow the browser locale instead of a hardcoded `'en'`.

### Fixed

- Protected/EEO questions phrased as free text could be drafted by AI, swept into "Draft all",
  and written to the answer bank. They are now excluded at every entry point, including
  `onDraft` itself.
- Bug reports exported to GitHub carried the full application URL, publishing which role the
  user was applying for. Reduced to the hostname; screenshots are no longer implied to be
  attached.
- Correcting an answer the extension had learned now removes the entry that produced the
  wrong value. Previously that only worked when the label matched exactly; a fuzzy match left
  the wrong answer in place, so the same correction had to be made on every application.
- Learned answers are evicted by when they were last _used_, not last written, so an answer
  typed once and relied on ever since is no longer discarded ahead of a recent one-off.
- The onboarding modal had no focus management, so Tab walked out of it into the page
  underneath. It is now a labelled, focus-trapped dialog that restores focus on close.
- Validation errors and wizard failures are announced to screen readers rather than only
  turning red. Disabled controls no longer signal state with opacity alone.
- Answer-bank auto-saves were queued on an in-memory promise chain and never awaited, so a
  write in flight when the MV3 service worker was killed was silently lost. Writes are now
  read-back-verified with retry, and awaited before the response is sent.
- Fill statistics recorded near-zero filled/failed counts, and every cross-step review entry
  was labelled step 1. Both read state captured on first render; they now read the values the
  fill actually produced.
- "Draft All with AI" could appear on a page where every open question was a protected one,
  then report it had nothing to draft — the button's visibility test and the batch run's
  filter had drifted apart. Both now use one predicate.
- The résumé picker's label was not associated with its `<select>`, so a screen reader
  announced an unlabelled combo box.
- The version no longer has to be kept in sync by hand between `package.json` and
  `wxt.config.ts`; the build fails on drift.

### Removed

- `zustand`, a dependency since the scaffold that was never imported.
- Fourteen adapters whose only behaviour was a `name` attribute lookup table the generic
  matcher now handles unaided (26 → 12). `check-fixtures.mjs` now fails the build if any
  remaining adapter lacks a fixture.
- `src/entrypoints/admin/`, `adminConfig`, `credits` (~1,700 lines). Bundle 3.47 MB → 3.3 MB.

## [0.3.0]

Initial documented baseline: field detection across all frames, site adapters plus a generic
heuristic matcher, repeatable-section filling, the multi-step wizard, optional LLM assist, the
learning engine, and the local application tracker.
