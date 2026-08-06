# Permission justifications — OneClick Apply

For Chrome Web Store review. Each permission maps to a concrete, single-purpose need.

## `permissions`

| Permission      | Why it's needed                                                                                                                              |
| --------------- | -------------------------------------------------------------------------------------------------------------------------------------------- |
| `storage`       | Store the user's profile, settings, saved answers, and application history locally on the device.                                            |
| `sidePanel`     | The review surface. Detected fields + values are shown in the side panel for the user to review before filling.                              |
| `scripting`     | Inject the content script on demand into a generic/self-hosted career site when the user opens the panel there (see host_permissions below). |
| `activeTab`     | Grants host access to the current tab only when the user invokes the extension, so on-demand injection needs no broad grant.                 |
| `webNavigation` | Enumerate a tab's frames so the form can be detected/filled even when it lives inside an iframe (e.g. iCIMS, embedded Greenhouse).           |

### Why `webNavigation` is still here (reviewed 2026-08-06)

`webNavigation` is the broadest permission in the list, so it was reviewed for removal. It
has exactly one caller: `frameIds()` in `src/entrypoints/sidepanel/lib/messaging.ts`, which
calls `chrome.webNavigation.getAllFrames({ tabId })` to learn which frames to send `DETECT`
and `FILL` to. No navigation events are observed and no history is read.

Two replacements were considered.

**Frame self-registration** — each content-script instance announces itself on load and the
background keeps the list, keyed off the `sender.frameId` that Chrome already attaches to
every message. Rejected for now: the background is an MV3 service worker that is killed
after 30s idle, so the registry has to live in `chrome.storage.session` and be evicted on
tab close and on navigation. A stale or empty registry fails _closed_ — the panel finds no
frames and the user sees "no fields detected" on a page that works today.

**`chrome.scripting.executeScript` with `allFrames: true`** — the returned `InjectionResult[]`
carries a `frameId` per injected frame, and that API needs only `scripting` plus host access,
both of which we already hold. This is the promising option: it is a drop-in replacement for
the body of `frameIds()` and leaves the surrounding architecture untouched.

It is not adopted yet because it must first be verified on a real multi-frame ATS (iCIMS is
the canonical case) that (a) every frame holding form fields is returned, and (b) frames the
extension lacks host access to degrade to omission rather than a thrown error. That
verification needs the headed-browser E2E suite, which is currently non-blocking and covers
a single-frame fixture. Removing the permission on an unverified swap would trade a
store-review question for a silent failure in the product's core loop.

**Planned:** switch `frameIds()` to the `scripting` implementation, verify against an iCIMS
fixture in E2E, then drop `webNavigation` from the manifest. Tracked as T-08 in
`ACTION_PLAN.md`.

## `host_permissions` (enumerated ATS domains)

The declarative content script auto-runs **only** on known Applicant Tracking System domains
(greenhouse.io, lever.co, workday's myworkdayjobs.com, ashbyhq.com, icims.com, and ~30 more —
see `src/core/atsHosts.ts`). This is deliberately narrow so the install prompt lists
recognizable job sites, not "all your data on all websites."

**Single purpose:** read and fill **job-application form fields** on these sites, and only when
the user triggers it. The extension does not read page content beyond form fields, does not
touch passwords or payment fields, and never auto-submits.

## `optional_host_permissions: https://*/*` (opt-in, not requested at install)

Not part of the install-time grant. Generic / self-hosted career pages already work per-tab
via `activeTab` when the user opens the panel there. Power users who want the extension to
auto-run the passive observer on **any** career site can opt in from Settings → "Enable on
all websites", which calls `chrome.permissions.request({ origins: ['https://*/*'] })` — a
separate, revocable runtime grant the user must explicitly approve. It is never bundled into
the initial install prompt.

## Content Security Policy

`content_security_policy.extension_pages` is declared explicitly as:

```
script-src 'self'; object-src 'self'
```

Verified 2026-08-06: WXT emitted **no** `content_security_policy` key at all, so the built
extension was running on Chrome's MV3 default. That default happens to be exactly the string
above, so this is not a tightening — it is a lock. Declaring it in `wxt.config.ts` means a
future WXT or Vite upgrade cannot loosen the policy without the diff being visible, and
`scripts/check-manifest.mjs` (run as part of `pnpm build`) fails the build if the built
manifest drifts from it or gains `unsafe-eval`, `unsafe-inline`, or a remote script origin.

No remote code is loaded. The `pdfjs` worker is bundled as an extension asset, not fetched
from a CDN.

## What we do NOT request

No `tabs` (broad), no `history`, no `cookies`, no `webRequest`, no remote code. There is no
backend; the only optional network call is to the user's own AI provider (see PRIVACY.md).
