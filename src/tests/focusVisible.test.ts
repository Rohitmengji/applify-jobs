import { describe, it, expect } from 'vitest';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';

const SRC = join(__dirname, '..');

function walk(dir: string, out: string[] = []): string[] {
  for (const entry of readdirSync(dir)) {
    const full = join(dir, entry);
    if (statSync(full).isDirectory()) walk(full, out);
    else if (/\.tsx?$/.test(entry) && !/\.test\.tsx?$/.test(entry)) out.push(full);
  }
  return out;
}

describe('focus-visible (WCAG 2.4.7)', () => {
  const css = readFileSync(join(SRC, 'assets/tailwind.css'), 'utf8');

  it('defines a --focus-ring token and a base-layer :focus-visible outline', () => {
    expect(css).toMatch(/--focus-ring:/);
    expect(css).toMatch(/:focus-visible\s*\{[^}]*outline:\s*2px solid var\(--focus-ring\)/);
  });

  // A `focus:` utility sits in the utilities layer and would silently beat the base
  // rule above, re-breaking keyboard focus. Guard the whole tree, not just ui.tsx.
  it('no component suppresses the outline with a focus utility', () => {
    const offenders = walk(SRC).filter((f) =>
      /focus:outline-none|focus:outline-hidden/.test(readFileSync(f, 'utf8')),
    );
    expect(offenders).toEqual([]);
  });
});
