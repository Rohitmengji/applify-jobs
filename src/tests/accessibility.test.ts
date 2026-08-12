import { describe, it, expect } from 'vitest';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';

const SRC = join(__dirname, '..');

function walk(dir: string, out: string[] = []): string[] {
  for (const entry of readdirSync(dir)) {
    const full = join(dir, entry);
    if (statSync(full).isDirectory()) walk(full, out);
    else if (/\.tsx$/.test(entry) && !/\.test\.tsx$/.test(entry)) out.push(full);
  }
  return out;
}

const read = (rel: string) => readFileSync(join(SRC, rel), 'utf8');

/**
 * The parts of the WCAG pass that a source check can hold in place. Contrast, reading
 * order and screen-reader behaviour still need a person; these are the regressions that
 * would otherwise creep back unnoticed between audits.
 */
describe('accessibility guards', () => {
  it('the onboarding modal traps focus and returns it', () => {
    const src = read('entrypoints/options/components/Onboarding.tsx');
    expect(src).toContain('role="dialog"');
    expect(src).toContain('aria-modal="true"');
    expect(src).toMatch(/aria-labelledby=/);
    // Without the Tab handler, focus walks out into a page the overlay is covering.
    expect(src).toMatch(/e\.key !== 'Tab'/);
    expect(src).toMatch(/returnFocusTo/);
  });

  it('validation errors are announced, not merely coloured red', () => {
    const src = read('entrypoints/options/App.tsx');
    expect(src).toMatch(/role="alert"[\s\S]{0,80}aria-live="assertive"/);
  });

  it('wizard failure is assertive and wizard progress is polite', () => {
    // Searched across the panel rather than pinned to one file: this guard protects the
    // announcement, not the address. Pinning it to App.tsx made it fail the first time the
    // banners moved into their own component, which told us nothing about accessibility.
    const src = walk(join(SRC, 'entrypoints/sidepanel'))
      .map((f) => readFileSync(f, 'utf8'))
      .join('\n');
    expect(src).toMatch(/phase === 'error'[\s\S]{0,200}aria-live="assertive"/);
    expect(src).toMatch(/phase === 'stopped'[\s\S]{0,200}aria-live="polite"/);
  });

  it('keyboard shortcuts are discoverable in the panel', () => {
    const src = read('entrypoints/sidepanel/components/StatusBar.tsx');
    expect(src).toContain('Keyboard shortcuts');
    expect(src).toMatch(/SHORTCUTS/);
  });

  it('the learned-answers list is a real table, not a grid of divs', () => {
    const src = read('entrypoints/options/sections/TrainingSection.tsx');
    expect(src).toContain('<caption');
    expect(src).toMatch(/scope="col"/);
    // Without a row header the question is just another cell, and a screen reader reads
    // the answer with nothing to attach it to.
    expect(src).toMatch(/scope="row"/);
    // Sortable headers have to say which way they are sorted, or the control is a
    // mystery to anyone not seeing the arrow.
    expect(src).toMatch(/aria-sort=/);
  });

  // A native `disabled` button is already exposed as disabled to assistive tech, so
  // aria-disabled would be redundant here. The gap is the *visual* cue: a 50% opacity
  // shift alone is easy to miss, and is the only signal a sighted user gets.
  it('no control signals disabled with opacity alone', () => {
    const offenders = walk(SRC)
      .map((f) => [relative(SRC, f), readFileSync(f, 'utf8')] as const)
      .filter(([, src]) => /disabled:opacity-50/.test(src))
      .filter(([, src]) => !/disabled:cursor-not-allowed/.test(src))
      .map(([rel]) => rel);
    expect(offenders).toEqual([]);
  });
});
