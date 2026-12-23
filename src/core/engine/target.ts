import { cssEscape } from './css';
// UUIDs only identify elements within one document. Keep the actual root-aware
// reference so a replaced control cannot inherit a stale command.
const elements = new Map<string, WeakRef<HTMLElement>>();
export function trackElement(el: HTMLElement) {
  let id = el.dataset.ocaUid;
  if (!id || elements.get(id)?.deref() !== el) {
    id = crypto.randomUUID();
    el.dataset.ocaUid = id;
    elements.set(id, new WeakRef(el));
  }
  if (elements.size > 1000)
    for (const [k, ref] of elements) if (!ref.deref()?.isConnected) elements.delete(k);
  return id;
}
export function fieldElement(id: string): HTMLElement | null {
  const ref = elements.get(id);
  if (!ref) return document.querySelector<HTMLElement>('[data-oca-uid="' + cssEscape(id) + '"]');
  const el = ref.deref();
  return el?.isConnected && el.dataset.ocaUid === id ? el : null;
}
export function hasExistingValue(el: HTMLElement) {
  if (el instanceof HTMLInputElement) {
    if (el.type === 'radio')
      return Array.from(
        (el.getRootNode() as ParentNode).querySelectorAll<HTMLInputElement>('input[type=radio]'),
      ).some((r) => r.name === el.name && r.checked);
    if (el.type === 'checkbox') return el.checked;
  }
  if (el instanceof HTMLSelectElement)
    return (
      !!el.value &&
      !/^(please )?(select|choose)( one| an option)?[. …-]*$/i.test(
        el.selectedOptions[0]?.text.trim() ?? '',
      )
    );
  if (el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement) return !!el.value.trim();
  return el.isContentEditable && !!el.innerText.trim();
}
