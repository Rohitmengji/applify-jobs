import { defineContentScript } from 'wxt/utils/define-content-script';
import { ATS_MATCH_PATTERNS } from '@/core/atsHosts';
import { resolveAll } from '@/core/engine/resolve';
import {
  fillOne,
  fileFromB64,
  attachFile,
  applyConfidenceOverlay,
  snapshotFieldValue,
  revertFieldValue,
} from '@/core/engine/fill';
import { matchAdapter } from '@/core/engine/adapters';

import { fieldElement, hasExistingValue } from '@/core/engine/target';
import { excluded, resumeTarget } from '@/core/engine/policy';
import { extractSignals } from '@/core/engine/signals';
import { startObserver, pauseObserver, resumeObserver } from '@/core/engine/observer';
import { startAutoDetect, pauseAutoDetect, resumeAutoDetect } from '@/core/engine/autoDetect';

import type { ToContent, FromContent, ResolvedFill } from '@/core/messages';
import type { DetectedField } from '@/core/types';

// IMPLEMENTATION.md §15/§25 — runs inside the job page (and every iframe): detect,
// fill, drive the wizard. Each frame handles DETECT/FILL for ITS OWN document and
// returns its fields via sendResponse. The side panel enumerates frames
// (webNavigation.getAllFrames) and routes DETECT/FILL to each frameId explicitly, so
// iframe-embedded ATSes (iCIMS, embedded Greenhouse) are covered without any
// broadcast/merge race. The single-frame case is just "one frame, id 0".
export default defineContentScript({
  // Auto-inject only on known ATS domains (single source of truth: src/core/atsHosts.ts).
  // Generic / self-hosted career sites are injected on demand by the side panel via
  // chrome.scripting when the user opens the panel there (§7/§21).
  matches: ATS_MATCH_PATTERNS,
  allFrames: true,
  runAt: 'document_idle',

  main() {
    if (/(^|\.)(linkedin|indeed)\./i.test(location.hostname)) return;
    let lastFields: DetectedField[] = [];

    // Snapshot of {field, before-value} for the most recent FILL/FILL_AND_NEXT/WIZARD_NEXT
    // batch — consumed (and cleared) by REVERT_FILL. Single-level: each new fill replaces it.
    let lastFillSnapshot: { field: DetectedField; before: string }[] = [];

    // Wait for form elements to appear in the DOM (for SPA/Next.js sites that hydrate late).
    // Uses MutationObserver instead of polling — resolves immediately when any input/textarea/
    // select appears, or after timeoutMs.
    function waitForFormElements(timeoutMs: number): Promise<boolean> {
      return new Promise((resolve) => {
        const FORM_SEL =
          'input:not([type=hidden]), textarea, select, [role=combobox], [contenteditable]:not([contenteditable=false])';
        // Already present?
        if (document.querySelector(FORM_SEL)) {
          resolve(true);
          return;
        }
        let done = false;
        const finish = (found: boolean) => {
          if (done) return;
          done = true;
          obs.disconnect();
          clearTimeout(timer);
          resolve(found);
        };
        const obs = new MutationObserver(() => {
          if (document.querySelector(FORM_SEL)) finish(true);
        });
        const timer = setTimeout(() => finish(false), timeoutMs);
        obs.observe(document.body ?? document.documentElement, {
          childList: true,
          subtree: true,
        });
      });
    }

    // Start passively observing user interactions to learn field answers for future fills
    let reviewedUrl = '';
    startObserver((el) => {
      if (!reviewedUrl || location.href !== reviewedUrl) return;
      return lastFields.find(
        (f) =>
          f.uid === el.dataset.ocaUid ||
          (f.kind === 'radio-group' &&
            el instanceof HTMLInputElement &&
            el.type === 'radio' &&
            !!el.name &&
            el.name === f.signals.name),
      );
    });

    const broadcast = (msg: FromContent) => {
      // Guard against "Extension context invalidated" — happens when the extension
      // is reloaded while pages are still open. Silently stop all operations.
      if (!chrome.runtime?.id) return;
      chrome.runtime.sendMessage(msg).catch(() => {
        /* no listener (side panel closed) — fine */
      });
    };

    // Start auto-redetect: watches DOM changes and re-runs detection automatically.
    // This replaces the need for manual "Re-detect" clicks in most cases.
    let watching = false;
    function watchReviewedForm() {
      if (watching) return;
      watching = true;
      startAutoDetect(broadcast, (fields) => {
        if (reviewedUrl === location.href) lastFields = fields;
      });
    }

    // The matched adapter's per-field fill override (if any), for tricky custom controls.
    const adapterOverride = () => {
      const a = matchAdapter(new URL(location.href), document);
      return a?.fillField ? (f: DetectedField, v: string) => a.fillField!(f, v) : undefined;
    };

    // In-flight lock — prevent concurrent DETECT/FILL/WIZARD from overlapping
    let inFlight = false;
    chrome.runtime.onMessage.addListener((msg: ToContent, _sender, sendResponse) => {
      (async () => {
        // PING is always allowed (side panel health check)
        if (msg.type === 'PING') {
          sendResponse({ type: 'PONG' } satisfies FromContent);
          return;
        }
        // STOP must bypass the in-flight lock and never take it — the run it cancels is
        // exactly what holds the lock, so a guarded STOP could never be delivered.
        if (msg.type === 'WIZARD_STOP') {
          sendResponse({
            type: 'STATUS',
            status: { phase: 'stopped', step: -1 },
          } satisfies FromContent);
          return;
        }
        // Block concurrent operations (except PING and GET_PAGE_INFO)
        if (inFlight && msg.type !== 'GET_PAGE_INFO') {
          sendResponse({
            type: 'STATUS',
            status: { phase: 'error', message: 'busy' },
          } satisfies FromContent);
          return;
        }
        // GET_PAGE_INFO is a read that runs even during a WIZARD_RUN; it must NOT take or
        // release the lock, or it would clear inFlight mid-run and let a concurrent op in.
        if (msg.type !== 'GET_PAGE_INFO') inFlight = true;
        try {
          switch (msg.type) {
            case 'GET_PAGE_INFO': {
              const { extractCompany, extractRole, extractDescription } =
                await import('@/core/engine/pageInfo');
              sendResponse({
                type: 'PAGE_INFO',
                company: extractCompany(document),
                role: extractRole(document),
                url: location.href,
                description: extractDescription(document),
              } satisfies FromContent);
              break;
            }

            case 'DETECT': {
              reviewedUrl = location.href;
              watchReviewedForm();
              let { fields, adapterId, multiStep } = await resolveAll();

              // SPA/Next.js/Typeform: if 0 fields on first try, the page likely hasn't
              // hydrated yet. Use a MutationObserver to wait briefly for form elements.
              if (fields.length === 0) {
                const found = await waitForFormElements(400);
                if (found) {
                  const result = await resolveAll();
                  fields = result.fields;
                  adapterId = result.adapterId;
                  multiStep = result.multiStep;
                }
              }

              lastFields = fields;
              sendResponse({
                type: 'DETECTED',
                fields,
                adapterId,
                multiStep,
              } satisfies FromContent);
              break;
            }

            case 'FILL_FILE': {
              const f = resumeTarget(lastFields);
              const el = fieldElement(msg.uid);
              let ok = false;
              if (
                reviewedUrl === location.href &&
                f?.uid === msg.uid &&
                el instanceof HTMLInputElement &&
                el.type === 'file' &&
                !hasExistingValue(el) &&
                resumeTarget([{ ...f, signals: extractSignals(el) }])
              ) {
                const file = fileFromB64(msg.b64, msg.filename, msg.mime);
                attachFile(el, file);
                await new Promise((resolve) => setTimeout(resolve, 350));
                const retained = el.files?.[0];
                ok = el.isConnected && retained?.name === file.name && retained.size === file.size;
              }
              sendResponse({ type: 'FIELD_FILLED', uid: msg.uid, ok } satisfies FromContent);
              break;
            }
            case 'FILL': {
              pauseAutoDetect();
              try {
                const { snapshot, results } = await fillMany(
                  msg.fields,
                  lastFields,
                  reviewedUrl,
                  adapterOverride(),
                );
                lastFillSnapshot = snapshot;
                sendResponse({ type: 'FILL_RESULT', results } satisfies FromContent);
              } finally {
                resumeAutoDetect(true);
              }
              break;
            }

            case 'REVERT_FILL': {
              // Undo the most recent FILL/FILL_AND_NEXT/WIZARD_NEXT batch on THIS frame.
              // Single-level: the snapshot is consumed (cleared) whether or not every
              // field could be reverted, matching the panel's "undo last fill" semantics.
              pauseAutoDetect();
              pauseObserver(); // reverting isn't a user interaction — don't let it get learned
              const override = adapterOverride();
              let reverted = 0;
              let skipped = 0;
              for (const { field, before } of lastFillSnapshot) {
                try {
                  if (!matchesWrite(field)) {
                    skipped++;
                    continue;
                  }
                  await revertFieldValue(field, before, override);
                  reverted++;
                } catch {
                  skipped++;
                }
              }
              lastFillSnapshot = [];
              resumeObserver();
              resumeAutoDetect(true); // re-detect so the panel reflects the reverted values
              sendResponse({ type: 'REVERT_RESULT', reverted, skipped } satisfies FromContent);
              break;
            }

            case 'VERIFY': {
              // Read back DOM values of filled fields to verify they stuck.
              const mismatches: { uid: string; expected: string; actual: string }[] = [];
              for (const uid of msg.uids) {
                const f = lastFillSnapshot.find((s) => s.field.uid === uid)?.field;
                if (!f || !matchesWrite(f)) mismatches.push({ uid, expected: '', actual: '' });
              }
              sendResponse({ type: 'VERIFY_RESULT', mismatches } satisfies FromContent);
              break;
            }

            case 'FILL_SECTIONS': {
              // Legacy requests must never add rows outside the reviewed list.
              sendResponse({
                type: 'SECTIONS_RESULT',
                experience: 0,
                education: 0,
                expFound: false,
                eduFound: false,
              } satisfies FromContent);
              break;
            }

            case 'FILL_AND_NEXT':
            case 'WIZARD_NEXT':
            case 'WIZARD_RUN':
              sendResponse({
                type: 'STATUS',
                status: { phase: 'stopped', step: -1 },
              } satisfies FromContent);
              break;
          }
        } catch (e) {
          // Never leave the channel open (we `return true`) if a case throws before
          // responding — that would leak the port and hang the side panel.
          sendResponse({
            type: 'STATUS',
            status: { phase: 'error', message: String(e) },
          } satisfies FromContent);
        } finally {
          if (msg.type !== 'GET_PAGE_INFO') inFlight = false;
        }
      })();
      return true; // keep the channel open for the async sendResponse
    });
  },
});

function matchesWrite(field: DetectedField) {
  const el = fieldElement(field.uid);
  if (!el || !field.value) return false;
  const norm = (s: string) => s.trim().toLowerCase();
  const wanted = norm(field.value);
  if (el instanceof HTMLSelectElement && norm(el.selectedOptions[0]?.text ?? '') === wanted)
    return true;
  if (field.kind === 'radio-group') {
    const selected = Array.from(
      (el.getRootNode() as ParentNode).querySelectorAll<HTMLInputElement>(
        'input[type=radio]:checked',
      ),
    ).find((r) => r.name === field.signals.name);
    if (selected && norm(selected.labels?.[0]?.textContent ?? '') === wanted) return true;
  }
  const actual = snapshotFieldValue(field);
  if (field.kind === 'tel')
    return !!actual && actual.replace(/\D/g, '') === wanted.replace(/\D/g, '');
  return !!actual && norm(actual) === wanted;
}

async function fillMany(
  resolved: ResolvedFill[],
  fields: DetectedField[],
  url: string,
  override?: (f: DetectedField, value: string) => Promise<boolean>,
) {
  const results: Record<string, { ok: boolean; error?: string }> = {};
  const snapshot: { field: DetectedField; before: string }[] = [];
  for (const { uid, value, reviewedLabel } of resolved) {
    const f = fields.find((x) => x.uid === uid);
    const el = fieldElement(uid);
    results[uid] = {
      ok: false,
      error: 'This field is unavailable or needs your input. Check it on the page.',
    };
    if (
      !el ||
      !f ||
      url !== location.href ||
      (reviewedLabel !== undefined && f.signals.label !== reviewedLabel) ||
      (el.closest('[class*=chatbot i]') &&
        f.kind !== 'radio-group' &&
        extractSignals(el).label !== f.signals.label)
    ) {
      results[uid] = { ok: false, error: 'The question changed. Detect again before filling.' };
      continue;
    }
    if (f.existing || hasExistingValue(el)) {
      results[uid] = { ok: false, error: 'An answer is already on the page. Review it there.' };
      continue;
    }
    if (
      f.kind === 'file' ||
      excluded(f) ||
      !value?.trim() ||
      el.matches(
        'button[type=submit],form button:not([type]),input[type=submit],input[type=image]',
      ) ||
      excluded({ ...f, signals: extractSignals(el) })
    )
      continue;
    const field = { ...f, value };
    const before = snapshotFieldValue(field);
    try {
      await fillOne(field, undefined, override);
      snapshot.push({ field, before });
    } catch {
      /* leave the row marked for review */
    }
  }
  if (snapshot.length) await new Promise((resolve) => setTimeout(resolve, 500));
  for (const { field } of snapshot) {
    if (matchesWrite(field)) {
      results[field.uid] = { ok: true };
      applyConfidenceOverlay(field);
    } else
      results[field.uid] = { ok: false, error: 'Could not verify this answer. Check the page.' };
  }
  return { snapshot, results };
}
