import { classifyKind, extractSignals } from './signals';
import { fieldFingerprint, shouldLearn } from './learn';
import { logError } from '../errors';
import type { DetectedField } from '../types';

// Passive interaction observer — watches the user fill fields manually (typing, selecting,
// clicking radios/checkboxes) and records those values so future visits to similar forms
// auto-fill using the learned entries. Runs in the content script.
//
// NOTE: We do NOT import Dexie/learnStore here — that would pull Dexie's U+FFFF constant
// into the content script bundle, which Chrome rejects as "not UTF-8". Instead, we send
// a message to the background worker which does the actual storage write.

const DEBOUNCE_MS = 1500; // wait for user to stop typing before recording
const timers = new Map<HTMLElement, ReturnType<typeof setTimeout>>();
// Last value we actually persisted for an element — NOT a "seen it once" flag. Correcting a
// field is the single most valuable thing a user can teach us, and it is by definition the
// second write to that element; a WeakSet would drop every one of them.
const recorded = new WeakMap<HTMLElement, string>();
// What the element held when the user focused it. A blur with no change is not an answer —
// without this, tabbing through a field we filled re-learns our own guess as the user's.
const focusValue = new WeakMap<HTMLElement, string>();

// Flag: set to true while OUR code is programmatically filling fields.
// When true, the observer ignores events to avoid recording our own fills.
let filling = false;

/** Call before programmatic fill operations */
export function pauseObserver(): void {
  filling = true;
}
/** Call after programmatic fill operations */
export function resumeObserver(): void {
  filling = false;
}

function getAdapterId(): string | null {
  // Use hostname as a rough ATS identifier for non-adapter sites
  return location.hostname.replace(/^www\./, '');
}

function elementToDetectedField(el: HTMLElement): DetectedField | null {
  const kind = classifyKind(el);
  if (kind === 'unknown' || kind === 'file') return null;
  const uid = el.getAttribute('data-oca-uid') ?? '';
  return {
    uid,
    kind,
    signals: extractSignals(el),
    mappedKey: null,
    confidence: 0,
    value: null,
    source: 'manual',
    filled: false,
  };
}

function getValue(el: HTMLElement): string | null {
  if (el instanceof HTMLInputElement) {
    if (el.type === 'checkbox') return el.checked ? 'Yes' : 'No';
    if (el.type === 'radio') {
      // For radio, get the label of the selected option
      const lbl = el.id ? document.querySelector(`label[for="${el.id}"]`) : el.closest('label');
      return (lbl?.textContent ?? el.value).trim();
    }
    return el.value.trim();
  }
  if (el instanceof HTMLTextAreaElement) return el.value.trim();
  if (el instanceof HTMLSelectElement) {
    return el.selectedOptions[0]?.text?.trim() ?? el.value;
  }
  // Custom dropdown — check aria-label or text content after selection
  const selected = el.getAttribute('aria-label') ?? el.textContent?.trim() ?? '';
  return selected || null;
}

function shouldRecord(el: HTMLElement): boolean {
  // Don't record password fields or hidden inputs
  if (el instanceof HTMLInputElement) {
    if (el.type === 'password' || el.type === 'hidden') return false;
  }
  // Only record if the element has a label we can fingerprint
  const field = elementToDetectedField(el);
  if (!field) return false;
  const fp = fieldFingerprint(field);
  const label = fp.split('|')[1] ?? '';
  return label.length > 1;
}

function recordField(el: HTMLElement) {
  const value = getValue(el);
  if (!value) return;
  if (recorded.get(el) === value) return; // unchanged since our last write — nothing new
  // Only persist what the user actually changed during this interaction. Everything else on
  // the page at this moment is our own fill, and re-learning it would stamp our guess with
  // user provenance, which outranks the profile and can never be pruned.
  const at = focusValue.get(el);
  if (at !== undefined && at === value) return;

  const field = elementToDetectedField(el);
  if (!field) return;

  // Apply the SAME protected-field filter the sidebar path uses, so EEO / DOB / SSN /
  // financial answers the user types on the page are never persisted to the learned store.
  field.value = value;
  if (!shouldLearn(field)) return;

  const fingerprint = fieldFingerprint(field);
  const label = fingerprint.split('|')[1] ?? '';
  if (label.length <= 1) return;

  recorded.set(el, value);
  const adapterId = getAdapterId();
  // Send to background for storage (avoids pulling Dexie into content script).
  // Guard: if extension context is invalidated (reloaded), silently no-op.
  if (!chrome.runtime?.id) return;
  chrome.runtime
    .sendMessage({
      type: 'LEARN_FIELD',
      entries: [{ fingerprint, key: null, value }],
      adapterId,
    })
    .catch((e) => {
      // A dropped answer is invisible to the user until it fails to autofill weeks later.
      void logError({ component: 'content', message: `learn dispatch failed: ${String(e)}` });
    });
}

function handleChange(e: Event) {
  // Skip events fired during our programmatic fills
  if (filling) return;
  const el = e.target as HTMLElement;
  if (!el || !shouldRecord(el)) return;

  // For radios/checkboxes/selects, record immediately
  if (el instanceof HTMLInputElement && (el.type === 'radio' || el.type === 'checkbox')) {
    recordField(el);
    return;
  }
  if (el instanceof HTMLSelectElement) {
    recordField(el);
    return;
  }

  // For text inputs, debounce
  const prev = timers.get(el);
  if (prev) clearTimeout(prev);
  timers.set(
    el,
    setTimeout(() => {
      timers.delete(el);
      recordField(el);
    }, DEBOUNCE_MS),
  );
}

function handleFocus(e: Event) {
  const el = e.target as HTMLElement;
  if (!el) return;
  focusValue.set(el, getValue(el) ?? '');
}

function handleBlur(e: Event) {
  if (filling) return; // skip our programmatic blur events
  const el = e.target as HTMLElement;
  if (!el || !shouldRecord(el)) return;
  // On blur, record immediately (user moved on)
  const prev = timers.get(el);
  if (prev) {
    clearTimeout(prev);
    timers.delete(el);
  }
  recordField(el);
  focusValue.delete(el); // next focus re-baselines, so a later correction is still learnable
}

let observing = false;

/**
 * Start passively observing user interactions on the page.
 * Call once per content-script lifecycle. Captures:
 * - Text typed into inputs/textareas (debounced)
 * - Select/dropdown changes
 * - Radio button selections
 * - Checkbox toggles
 */
export function startObserver(): void {
  if (observing) return;
  observing = true;

  // Use capture phase to catch events before frameworks stop propagation
  document.addEventListener('focus', handleFocus, { capture: true, passive: true });
  document.addEventListener('change', handleChange, { capture: true, passive: true });
  document.addEventListener('input', handleChange, { capture: true, passive: true });
  document.addEventListener('blur', handleBlur, { capture: true, passive: true });

  // Also observe clicks on custom dropdown options (for frameworks that don't fire change)
  document.addEventListener(
    'click',
    (e) => {
      const target = e.target as HTMLElement;
      if (!target) return;
      // If the clicked element is a dropdown option, find the trigger and record
      const option = target.closest('[role=option], [data-automation-id*="promptOption"]');
      if (option) {
        // Find the associated combobox/trigger
        const listbox = option.closest('[role=listbox], ul');
        const controlledBy = listbox?.id;
        const trigger = controlledBy
          ? document.querySelector<HTMLElement>(
              `[aria-controls="${controlledBy}"], [aria-owns="${controlledBy}"]`,
            )
          : null;
        if (trigger && shouldRecord(trigger)) {
          // Wait for the framework to update the trigger's display value
          setTimeout(() => recordField(trigger), 200);
        }
      }
    },
    { capture: true, passive: true },
  );
}
