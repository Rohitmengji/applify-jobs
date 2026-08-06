# Decisions

Durable record of choices that are expensive to revisit. One entry per decision, with the
reasoning at the time — so a future reader can tell a deliberate call from an accident.

---

## D-01 · LinkedIn and Indeed adapters removed

**Status:** ⚠️ **Executed, rationale pending human sign-off** ·
**Tracked as:** T-17 in [`ACTION_PLAN.md`](./ACTION_PLAN.md)

### What changed

`src/core/engine/adapters/linkedin.ts` and `indeed.ts` were deleted and their host patterns
removed from `src/core/atsHosts.ts`. The extension no longer auto-runs on either site, and
no longer ships site-specific handling for them.

### Why it was raised

Both are job boards rather than ATS vendors, and both carry terms that restrict automated
_interaction_ with the site — not merely automated submission. The extension's central
guarantee is that a human clicks Submit, which addresses automated **submission**. Whether
that is a recognised carve-out from a broader restriction on automated interaction is the
open question, and it is a legal reading rather than an engineering one.

The asymmetry drove the call: cutting two adapters out of twenty-eight costs little, while
a takedown or a store delisting affects the whole product.

### What is still outstanding

T-17 asks for a written decision covering three points. **None of them is settled, and none
should be settled by an engineer or an agent:**

1. What each platform's current terms actually say about automated form interaction.
2. Whether human-in-the-loop is a recognised carve-out from that.
3. The blast radius if it is not — specifically, whether exposure is limited to those two
   integrations or extends to the listing.

Until someone qualified answers those, this entry records the action and its
cost/benefit reasoning, not a legal conclusion.

### If the decision comes back the other way

Restoring them is not simply a revert. Both would re-enter under the T-11 rule — an adapter
needs a fixture and a fill test, or the generic path handles the site — and neither had
either when it was cut.

---

## D-02 · No shared API key, no credit system

**Status:** ✅ Settled · **Tracked as:** T-09

The extension shipped with a bundled shared provider key, a client-side credit meter, and a
password-gated admin page to administer them.

Removed, because the design had no trust boundary anywhere in it: the shared key sat in
`chrome.storage.local`, where any user of the extension could read it, so the credit meter
metered only users who had not looked. A backend could enforce it, but a backend to protect
a key that exists only to avoid asking users for their own key is a poor trade — it is on
the "do not build" list until a paid tier is real.

Separately, an unlinked password-gated page inside a submitted extension is undisclosed
functionality, which is a common reason for store review to reject a submission.

The extension is now bring-your-own-key. Rate limiting and the daily budget were kept:
those protect the user's own bill rather than a shared pool.

---

## D-03 · Fourteen adapters cut in favour of the generic matcher

**Status:** ✅ Settled · **Tracked as:** T-11

Fourteen adapters were `name` attribute lookup tables for the same canonical fields. After
F-03 taught the generic matcher to token-split attributes, their only contribution over the
generic path was a higher confidence score — while each carried an independent risk of
mis-filling a form nobody had a fixture for.

The claim was tested rather than asserted: `src/tests/adapterRedundancy.test.ts` checks the
union of every mapping those adapters declared against the generic matcher. It stays in the
suite so the claim keeps being verified.

Every remaining adapter does something the generic path cannot — multi-step wizard
navigation — and `check-fixtures.mjs` now fails the build if one ships without a fixture.

---

## D-04 · Storage is not encrypted at rest

**Status:** ✅ Settled · **Tracked as:** the "do not build" list

Chrome isolates extension storage from other extensions and from web pages, and the disk is
covered by the operating system's own encryption. A passphrase would add a prompt on every
browser restart while defending only against an attacker who already has code execution or
physical access — at which point they can capture the passphrase too.

For a product whose entire proposition is _one click_, that is the wrong trade. Documented
in [`PRIVACY.md`](./PRIVACY.md), with a wholesale delete action (T-04) shipped instead.
