import { describe, it, expect } from 'vitest';
import { readFileSync, readdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import { detectFields } from '@/core/engine/detect';
import { matchField } from '@/core/engine/heuristic';

const here = dirname(fileURLToPath(import.meta.url));
const fixturesDir = join(here, 'fixtures');

/**
 * Generic-path coverage across the fixture corpus, with every adapter bypassed.
 * This is the number F-03 exists to move: what the engine manages on a site nobody
 * has hand-written support for.
 *
 * `*-sections.html` is excluded from the headline figure. Those fixtures are repeatable
 * Work Experience / Education grids, which the sections engine fills from array data —
 * there is no ProfileKey for "employer name" for the matcher to find, so counting them
 * here would measure the wrong engine.
 *
 * The floor is a ratchet: raise it when a change earns it, never lower it to go green.
 * Adding fixtures for harder sites will legitimately push the ratio down — when that
 * happens the answer is to improve the matcher, or to justify the drop in the PR, not
 * to quietly relax the number. Measured 85% before F-03, 94% after.
 */
const MAPPED_FLOOR = 0.9;
const isSectionsFixture = (f: string) => /-sections\.html$/.test(f);

function coverageFor(html: string): { total: number; mapped: number; misses: string[] } {
  document.body.innerHTML = html;
  const fields = detectFields(document.body).filter((f) => f.kind !== 'file');
  let mapped = 0;
  const misses: string[] = [];
  for (const f of fields) {
    if (matchField(f).key) mapped++;
    else misses.push(f.signals.label || f.signals.name || f.signals.id || '(no signal)');
  }
  return { total: fields.length, mapped, misses };
}

describe('generic detector coverage', () => {
  const files = readdirSync(fixturesDir)
    .filter((f) => f.endsWith('.html'))
    .filter((f) => !isSectionsFixture(f));

  it('has a corpus to measure', () => {
    expect(files.length).toBeGreaterThan(0);
  });

  it(`maps at least ${Math.round(MAPPED_FLOOR * 100)}% of fields with no adapter`, () => {
    let total = 0;
    let mapped = 0;
    const report: string[] = [];

    for (const file of files) {
      const c = coverageFor(readFileSync(join(fixturesDir, file), 'utf8'));
      total += c.total;
      mapped += c.mapped;
      const pct = c.total ? Math.round((c.mapped / c.total) * 100) : 0;
      report.push(`  ${file.padEnd(24)} ${String(c.mapped).padStart(3)}/${c.total} (${pct}%)`);
      if (c.misses.length) report.push(`      missed: ${c.misses.join(', ')}`);
    }

    const ratio = total ? mapped / total : 0;
    console.log(
      `\ngeneric coverage: ${mapped}/${total} (${Math.round(ratio * 100)}%)\n${report.join('\n')}\n`,
    );
    expect(ratio).toBeGreaterThanOrEqual(MAPPED_FLOOR);
  });
});
