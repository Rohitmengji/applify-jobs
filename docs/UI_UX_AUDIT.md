# Application experience review

Baseline 0.4.1. This extends the earlier review and its follow-up on consent, memory and Naukri.

| Priority | Evidence and user impact                                                                                                                     | Acceptance check                                                                  |
| -------- | -------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------- |
| P0       | useFillSession clears edits on Detect and copies by input ID alone after changing memory. A reused editor could inherit an unrelated answer. | Preserve edits only for the same page, profile and question.                      |
| P0       | signals requires a 40px editor and autoDetect misses replaced prompt text. A chatbot can appear empty or keep the last prompt.               | Exercise delayed questions and a reused compact editor.                           |
| P1       | Options has a fixed rail, long action row and floating bug control. Errors appear below long forms.                                          | Check all sections at compact width, save feedback and draft recovery.            |
| P1       | Panel header, memory explanation and footer compete with fields. Chrome settings pages suggest retrying permissions.                         | Check small panels, keyboard controls, empty and review states.                   |
| P1       | Six-step onboarding promises universal fills. Training requires scanning long lists.                                                         | Shorten setup, clarify memory controls and support question search.               |
| P1       | File selection and AI results can change asynchronously.                                                                                     | Check destination, retained file, manual edits, missing key and provider failure. |
| P2       | Small labels, dim text and inconsistent help across tools, tracker and analytics.                                                            | Review screenshots and navigation, improve shared styling and instructions.       |

## Changes in 0.5.0

- The initial dialog offers contact details, résumé upload and skip. Keyboard users can cycle through the choices and dismiss with Escape. The profile view shows unsaved changes, announces errors and focuses the selected section. Imported JSON is a draft until saved.
- All 18 sections use the responsive navigation and save controls. Narrow layouts switch to a section selector. Common Training questions have their own search. Profile-specific remembered answers are filtered to the current profile. Legacy unscoped entries remain available for review. Exports of remembered data include all profiles.
- The panel puts questions ahead of secondary tools. A résumé chooser appears on the single recognized destination and starts with no attachment. The extension checks whether the browser still has the file after a short delay. The employer's server may still reject it later.
- Re-detection checks tab, URL, profile, frame, control and signals before restoring a panel edit. A changed chatbot prompt invalidates the prior label. Sensitive and eligibility questions remain manual. A stale AI result cannot replace a newer manual answer. Errors from Ask AI can be retried with the original question.
- Applications and Analytics distinguish loading, failure and empty data. Tracker notes use a native dialog with keyboard dismissal. Recording a submission in the tracker does not submit an application.

## Verification and limits

Run the checks from the repository root with pnpm. Use a clean Chromium profile and synthetic fixtures. Set UX_DIR to an existing private directory for local screenshots.

```sh
pnpm compile
pnpm lint
pnpm test
pnpm build
pnpm e2e
```

- The baseline screenshot showed the navigation rail displacing most of Personal and a floating control covering Save. The layout regression visits every section at 1152 × 800 and 360 × 680 with 125% CSS zoom on the narrow view. The panel test uses 320 × 620 at 100% and 125%. The empty state uses 320 × 540.
- The built MV3 extension runs in Chromium. Tests open its options and side panel documents, with active-tab routing simulated for controlled job pages. Naukri fixtures exercise a delayed dialog, a 28px editable control, prompt replacement, a single editor below a bot message, a stale fill and navigation. Tests also cover a cleared file selection, successful retry, untouched portfolio input, notes, analytics, paused memory, profile switching, missing credentials, simulated AI errors and delayed drafts.
- Release verification compares all unpacked files to the ZIP and checks the manifest version. Smoke checks launch the unpacked folder and a separate extraction in Chromium. Credentials and local job data are excluded from these test profiles.
- Live Naukri and employer behavior, real provider quality, assistive technology and native browser zoom require separate verification. The layout simulations do not establish screen-reader conformance. There is no real job submission in these checks.
