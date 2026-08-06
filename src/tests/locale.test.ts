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

// Forcing a locale makes dates read wrong for everyone outside it. Passing
// undefined is the whole of our i18n scope (ACTION_PLAN T-07) — so keep it that way.
describe('locale formatting', () => {
  it('never hardcodes a locale in Intl / toLocale* calls', () => {
    const pattern = /(toLocale(?:Date|Time)?String|Intl\.\w+)\(\s*['"`]/;
    const offenders = walk(SRC)
      .map((f) => [f, readFileSync(f, 'utf8')] as const)
      .filter(([, src]) => pattern.test(src))
      .map(([f]) => f);
    expect(offenders).toEqual([]);
  });
});
