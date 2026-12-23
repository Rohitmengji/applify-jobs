import { describe, it, expect, beforeEach, vi } from 'vitest';
import {
  observedField,
  startObserver,
  pauseObserver,
  resumeObserver,
} from '@/core/engine/observer';

// The passive observer is what learns from edits made directly ON the job page (as opposed
// to in the side panel). Two of its failure modes are invisible until weeks of use have
// poisoned the store, so they are pinned here.

interface Sent {
  type: string;
  value: string;
  key: string;
  adapterId: string | null;
}

let sent: Sent[] = [];

beforeEach(() => {
  sent = [];
  document.body.innerHTML = '';
  (globalThis as unknown as { chrome: unknown }).chrome = {
    runtime: {
      id: 'test-extension-id',
      sendMessage: (m: Sent) => {
        sent.push(m);
        return Promise.resolve({ saved: true });
      },
    },
  };
  startObserver(
    (el) => ({ ...observedField(el), memoryKey: 'manual/default::text|test' }),
    () => true,
  ); // idempotent — only the first call attaches listeners
  resumeObserver();
});

function field(label: string, value = ''): HTMLInputElement {
  document.body.insertAdjacentHTML(
    'beforeend',
    `<label for="f">${label}</label><input id="f" type="text" />`,
  );
  const el = document.querySelector<HTMLInputElement>('#f')!;
  el.value = value;
  return el;
}

/** Simulate a real focus → type → blur interaction. */
function edit(el: HTMLInputElement, next: string) {
  el.dispatchEvent(new FocusEvent('focus', { bubbles: true }));
  el.value = next;
  el.dispatchEvent(new Event('input', { bubbles: true }));
  el.dispatchEvent(new FocusEvent('blur', { bubbles: true }));
}

describe('passive observer', () => {
  it('records an answer the user actually typed', () => {
    const el = field('Preferred name');
    edit(el, 'Janey');

    expect(sent).toHaveLength(1);
    expect(sent[0]).toMatchObject({ value: 'Janey' });
  });

  it('does NOT re-learn our own fill when the user just tabs through it', () => {
    const el = field('First name', 'Jane'); // as left by a programmatic fill

    el.dispatchEvent(new FocusEvent('focus', { bubbles: true }));
    el.dispatchEvent(new FocusEvent('blur', { bubbles: true }));

    // Recording here would stamp the engine's own guess with user provenance — which
    // outranks the profile on every future form and survives the prune.
    expect(sent).toHaveLength(0);
  });

  it('records a correction to a field it already learned once', () => {
    const el = field('Notice period');

    edit(el, '30 days');
    expect(sent).toHaveLength(1);

    // The whole point of a correction is that it is the SECOND write to this element.
    edit(el, '60 days');
    expect(sent).toHaveLength(2);
    expect(sent[1].value).toBe('60 days');
  });

  it('ignores repeated blurs that change nothing', () => {
    const el = field('Notice period');
    edit(el, '30 days');
    edit(el, '30 days');
    expect(sent).toHaveLength(1);
  });

  it('stays silent while the engine is filling', () => {
    const el = field('Preferred name');
    pauseObserver();
    edit(el, 'Janey');
    expect(sent).toHaveLength(0);
    resumeObserver();
  });

  it('never records a protected question, however it is typed', () => {
    const el = field('Date of birth');
    edit(el, '1990-01-01');
    expect(sent).toHaveLength(0);
  });
});

describe('passive observer — debounced typing', () => {
  it('records once the user pauses, without waiting for blur', () => {
    vi.useFakeTimers();
    const el = field('Why do you want this role');

    el.dispatchEvent(new FocusEvent('focus', { bubbles: true }));
    el.value = 'Because I like compilers';
    el.dispatchEvent(new Event('input', { bubbles: true }));

    expect(sent).toHaveLength(0);
    vi.advanceTimersByTime(1600);
    expect(sent).toHaveLength(1);

    vi.useRealTimers();
  });
});
