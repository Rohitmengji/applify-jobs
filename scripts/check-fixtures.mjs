#!/usr/bin/env node
// Fixture-drift check — every adapter that has a fixture must ship BOTH the adapter file
// AND the fixture file, and adapters.test.ts must reference the fixture. If an adapter is
// edited without touching its fixture, this warns so the fixture doesn't rot into a stale
// snapshot that no longer represents the live ATS markup.
//
// Runs in `pnpm compile` (fast, no test framework) so drift is caught at the same gate as
// TypeScript errors.
//
// Exit codes:
//   0 = clean
//   1 = missing fixture OR missing adapter OR fixture not referenced in tests
//   2 = warning-only: adapter changed more recently than its fixture (allowed on CI —
//       we don't fail the build for it, we just log)

import { readdirSync, readFileSync, statSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join, resolve } from 'node:path';

const here = dirname(fileURLToPath(import.meta.url));
const ROOT = resolve(here, '..');
const ADAPTERS_DIR = join(ROOT, 'src/core/engine/adapters');
const FIXTURES_DIR = join(ROOT, 'src/tests/fixtures');
const TESTS_DIR = join(ROOT, 'src/tests');

const IGNORED_ADAPTERS = new Set(['index.ts', 'types.ts', 'util.ts']);

const adapterFiles = readdirSync(ADAPTERS_DIR)
  .filter((f) => f.endsWith('.ts') && !IGNORED_ADAPTERS.has(f))
  .map((f) => f.replace(/\.ts$/, ''));

const fixtureFiles = readdirSync(FIXTURES_DIR)
  .filter((f) => f.endsWith('.html'))
  .map((f) => f.replace(/\.html$/, ''));

// Concatenate every *.test.ts so we catch fixture references in any test file
// (adapters.test.ts, sections.test.ts, workday-fixture.test.ts, etc.).
const testSrc = readdirSync(TESTS_DIR)
  .filter((f) => f.endsWith('.test.ts'))
  .map((f) => readFileSync(join(TESTS_DIR, f), 'utf8'))
  .join('\n');

const errors = [];
const warnings = [];

// 1) Every fixture must correspond to a real adapter (allow the special "workday-sections"
//    fixture which is a variant of the workday adapter). `generic-*` fixtures are exempt:
//    they exist precisely to exercise the no-adapter path.
for (const fixture of fixtureFiles) {
  if (fixture.startsWith('generic-')) continue;
  const adapterName = fixture.replace(/-.*$/, ''); // "workday-sections" -> "workday"
  if (!adapterFiles.includes(adapterName)) {
    errors.push(
      `fixture "${fixture}.html" has no matching adapter (src/core/engine/adapters/${adapterName}.ts)`,
    );
  }
}

// 2) Every fixture must be referenced by some *.test.ts (dead-fixture check).
for (const fixture of fixtureFiles) {
  if (!testSrc.includes(`${fixture}.html`)) {
    errors.push(`fixture "${fixture}.html" is not referenced in any test — dead fixture`);
  }
}

// 3) Every adapter must have a fixture. An adapter with none is an untested claim to
//    handle a site specially, and a wrong value filled confidently is worse than a blank
//    one — the user cannot see it and the application is irreversible. If a new adapter
//    cannot justify a fixture, the generic path should be handling that site (T-11).
for (const adapter of adapterFiles) {
  const hasFixture = fixtureFiles.some((f) => f === adapter || f.startsWith(`${adapter}-`));
  if (!hasFixture) {
    errors.push(
      `adapter "${adapter}.ts" has no fixture (src/tests/fixtures/${adapter}.html) — ` +
        `fixture it or cut it and let the generic matcher handle the site`,
    );
  }
}

// 3) Drift warning: if an adapter file's mtime is newer than its fixture, warn (not fail).
//    Fixtures don't need to be touched on every adapter change, but a large gap is a smell.
const STALE_DAYS = 60;
const STALE_MS = STALE_DAYS * 24 * 60 * 60 * 1000;
for (const fixture of fixtureFiles) {
  const adapterName = fixture.replace(/-.*$/, '');
  const adapterPath = join(ADAPTERS_DIR, `${adapterName}.ts`);
  const fixturePath = join(FIXTURES_DIR, `${fixture}.html`);
  try {
    const adapterMtime = statSync(adapterPath).mtimeMs;
    const fixtureMtime = statSync(fixturePath).mtimeMs;
    if (adapterMtime - fixtureMtime > STALE_MS) {
      const daysStale = Math.round((adapterMtime - fixtureMtime) / (24 * 60 * 60 * 1000));
      warnings.push(
        `${adapterName}.ts is ${daysStale} days newer than ${fixture}.html — fixture may be stale`,
      );
    }
  } catch {
    /* mtime unavailable — skip */
  }
}

// Report
if (warnings.length) {
  console.warn('⚠ fixture drift warnings:');
  for (const w of warnings) console.warn('  ' + w);
}
if (errors.length) {
  console.error('✗ fixture-drift check FAILED:');
  for (const e of errors) console.error('  ' + e);
  process.exit(1);
}
console.log(
  `✓ fixture-drift check passed (${fixtureFiles.length} fixtures / ${adapterFiles.length} adapters)`,
);
