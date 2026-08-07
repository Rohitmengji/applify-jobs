# Chrome Web Store submission checklist — OneClick Apply

Work top-to-bottom. Nothing here should be a surprise; the ✅ items are already done in code.

## Code / build

Re-verified 2026-08-07 against the built manifest, not against this file's memory of it.

- [x] `host_permissions` is 33 enumerated ATS domains (`src/core/atsHosts.ts`).
      `optional_host_permissions: https://*/*` is declared but never granted at install —
      the user opts in from Settings → "Enable on all websites", which calls
      `chrome.permissions.request` at runtime and is revocable.
- [x] `permissions`: `storage`, `sidePanel`, `scripting`, `activeTab`, `webNavigation`,
      `alarms`. Each justified in `docs/PERMISSIONS.md`, including why `webNavigation` is
      still present and the exact precondition for removing it (T-08).
- [x] **No unlinked or undisclosed pages.** The password-gated admin page was removed
      (T-09) — undisclosed functionality in a submitted bundle is a common rejection
      reason, and it was the only page not reachable from the UI.
- [x] No shared/bundled API key. Bring-your-own-key only, so nothing ships a credential.
- [x] No remote code. The only outbound call is to the AI provider the user configured
      (OpenAI, Anthropic, Google Gemini) over HTTPS, or a local Ollama instance. The
      `pdfjs` worker is bundled, not CDN-loaded.
- [x] `content_security_policy` declared explicitly and asserted post-build by
      `scripts/check-manifest.mjs` (T-05).
- [x] Never auto-submits — covered by unit tests and by an E2E spec that asserts no submit
      event fires.
- [x] Version single-sourced from `package.json`; the build fails on drift (T-25).
      Currently `0.3.0`.
- [x] Icons 16/32/48/128 present in the built output.
- [x] `pnpm compile && pnpm test && pnpm lint && pnpm format:check && pnpm build` green —
      **0 lint errors and 0 warnings**.
- [x] `pnpm e2e` green: 13 specs against the real built extension, now a required CI check
      (T-16).
- [x] `pnpm zip` → `.output/oneclick-apply-0.3.0-chrome.zip`, 980 KB.

## Live verification (do NOT skip — automated coverage is fixture-based)

The E2E suite serves local fixtures, so it proves the plumbing and never proves that a
live ATS still looks the way the fixture does.

- [ ] Manually fill a live posting for each adapter that survived T-11: Greenhouse, Lever,
      Workable, Ashby, SmartRecruiters, JazzHR, Jobvite, Naukri, Workday, iCIMS,
      SuccessFactors, Oracle. Confirm each: fields fill, résumé attaches, **stops at
      review**, multi-tab switching shows the right job.
- [ ] Fill a career site with **no adapter at all** — the generic path is now the strategy,
      not the fallback (F-03), and nothing automated exercises it against a real site.
- [ ] Workday specifically: Work Experience / Education repeatable rows, and the cross-step
      "Before you submit" summary listing something filled on an earlier step (T-12).
- [ ] Verify the AI path with a real key: cover letter and "Draft with AI" produce sane
      output; **confirm a protected question offers no Draft button** (F-16).
- [ ] With AI disabled, confirm no outbound request is made at all.
- [ ] Settings → Danger zone → delete all data, then confirm the extension returns to
      first-run onboarding (T-04).
- [ ] Keyboard-only pass of the side panel and options with a visible focus ring at every
      stop, plus a screen-reader pass (NVDA + VoiceOver) — the one part of T-24 that source
      inspection cannot cover.

## Store listing

- [ ] Privacy policy hosted at a public URL (content in `docs/PRIVACY.md`).
- [ ] Listing copy from `docs/STORE_LISTING.md` (name, summary, description, category).
- [ ] 5 screenshots (1280×800) captured per `STORE_LISTING.md`.
- [ ] Permission justifications from `docs/PERMISSIONS.md` pasted into the review form.
- [ ] Data-usage disclosures: declare "does not sell/share data"; "collects personal info
      stored locally"; no data transmitted except user-initiated AI calls to the user's
      own provider. There is no telemetry and no backend to disclose.
- [ ] Single-purpose statement (from `STORE_LISTING.md`).

## Post-submit

- [ ] Test the published build on a **fresh Chrome profile** (no dev state) end-to-end.
- [ ] Resolve D-01 in `docs/DECISIONS.md` — the LinkedIn/Indeed adapters are already
      removed, but the legal reading behind it is still unwritten (T-17).
