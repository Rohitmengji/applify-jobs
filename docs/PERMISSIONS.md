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
