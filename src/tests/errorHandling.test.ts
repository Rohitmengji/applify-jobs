import { describe, it, expect } from 'vitest';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';

const SRC = join(__dirname, '..');

function walk(dir: string, out: string[] = []): string[] {
  for (const entry of readdirSync(dir)) {
    const full = join(dir, entry);
    if (statSync(full).isDirectory()) walk(full, out);
    else if (/\.tsx?$/.test(entry) && !/\.test\.tsx?$/.test(entry)) out.push(full);
  }
  return out;
}

const EMPTY_CATCH = /\.catch\(\(\)\s*=>\s*\{\s*\}\)|catch\s*(\([^)]*\))?\s*\{\s*\}/;

/**
 * An empty catch is sometimes right, but it has to be a decision rather than a shrug.
 * The rule is not "never swallow" — it is "say why", so the next reader can tell a
 * deliberate best-effort call from a failure nobody thought about.
 */
describe('error handling', () => {
  it('every empty catch carries a justifying comment', () => {
    const offenders: string[] = [];

    for (const file of walk(SRC)) {
      const lines = readFileSync(file, 'utf8').split('\n');
      lines.forEach((line, i) => {
        if (!EMPTY_CATCH.test(line)) return;
        const context = [lines[i - 2], lines[i - 1], line].filter(Boolean).join('\n');
        if (!/\/\/|\/\*|\*/.test(context)) {
          offenders.push(`${relative(SRC, file)}:${i + 1} — ${line.trim()}`);
        }
      });
    }

    expect(offenders).toEqual([]);
  });
});
