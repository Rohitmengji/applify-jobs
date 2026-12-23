import { sendEdit } from '@/core/messages';
import type { DetectedField } from '../types';
import { excluded } from './policy';
import { safeAnswer } from './memory';
import { classifyKind, extractSignals } from './signals';

let paused = false;
let installed = false;
const pending = new Map<HTMLElement, ReturnType<typeof setTimeout>>();
const recorded = new WeakMap<HTMLElement, string>();
export function pauseObserver() {
  paused = true;
  for (const timer of pending.values()) clearTimeout(timer);
  pending.clear();
}
export function resumeObserver() {
  paused = false;
}

function read(el: HTMLElement) {
  if (el instanceof HTMLSelectElement) return el.value ? el.selectedOptions[0]?.text.trim() : '';
  if (el instanceof HTMLInputElement && el.type === 'radio')
    return el.checked ? el.labels?.[0]?.textContent?.trim() || el.value : '';
  if (el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement) return el.value.trim();
  return el.isContentEditable ? el.innerText.trim() : '';
}

export function startObserver(
  lookup: (el: HTMLElement) => DetectedField | undefined,
  isUserEvent: (event: Event) => boolean = (e) => e.isTrusted,
) {
  if (installed) return;
  installed = true;
  const onEvent = (e: Event) => {
    if (paused || !isUserEvent(e)) return;
    const el = e.composedPath()[0];
    if (!(el instanceof HTMLElement)) return;
    const timer = pending.get(el);
    if (timer) clearTimeout(timer);
    pending.delete(el);
    if (e.type === 'blur' && !timer) return;
    const field = lookup(el);
    if (
      !field?.memoryKey ||
      excluded(field) ||
      el.closest('nav,header,[role=search],[role=navigation],form:has(input[type=password])')
    )
      return;
    const save = () => {
      pending.delete(el);
      if (
        paused ||
        lookup(el)?.memoryKey !== field.memoryKey ||
        !el.isConnected ||
        !chrome.runtime?.id
      )
        return;
      if (classifyKind(el) === 'unknown' || excluded({ ...field, signals: extractSignals(el) }))
        return;
      const value = read(el);
      if (el instanceof HTMLInputElement && !el.validity.valid) return;
      if (!value || !safeAnswer(value) || recorded.get(el) === field.memoryKey + '|' + value)
        return;
      recorded.set(el, field.memoryKey + '|' + value);
      sendEdit({ type: 'REMEMBER_EDIT', key: field.memoryKey!, value, uid: field.uid })
        .then((r) => {
          if (!r?.saved) recorded.delete(el);
        })
        .catch(() => recorded.delete(el));
    };
    if (e.type === 'input' && !(el instanceof HTMLSelectElement) && field.kind !== 'radio-group') {
      pending.set(el, setTimeout(save, 1500));
    } else save();
  };
  for (const event of ['input', 'change', 'blur'])
    document.addEventListener(event, onEvent, { capture: true, passive: true });
}

// Shared shape for a newly rendered control in a detected form.
export function observedField(el: HTMLElement): DetectedField {
  return {
    uid: el.dataset.ocaUid ?? '',
    kind: classifyKind(el),
    signals: extractSignals(el),
    mappedKey: null,
    confidence: 0,
    value: null,
    source: 'manual',
    filled: false,
  };
}
