#!/usr/bin/env node
/**
 * Post-build guard on the generated manifest.
 *
 * WXT emits manifest.json from wxt.config.ts plus the entrypoint files, so nothing in
 * source review guarantees what Chrome actually loads. This asserts the security-relevant
 * parts of the built artifact.
 *
 * Exit 0 = clean, 1 = drift.
 */
import { readFileSync, existsSync } from 'node:fs';

const MANIFEST = '.output/chrome-mv3/manifest.json';

// Chrome's MV3 default. Weakening it (wasm-unsafe-eval, unsafe-inline, a remote origin)
// must be a deliberate, reviewed edit — not something a dependency upgrade does for us.
const EXPECTED_CSP = "script-src 'self'; object-src 'self'";

if (!existsSync(MANIFEST)) {
  console.error(`✗ ${MANIFEST} not found — run the build first.`);
  process.exit(1);
}

const manifest = JSON.parse(readFileSync(MANIFEST, 'utf8'));
const failures = [];

const csp = manifest.content_security_policy?.extension_pages;
if (!csp) {
  failures.push('content_security_policy.extension_pages is missing from the built manifest.');
} else if (csp !== EXPECTED_CSP) {
  failures.push(`CSP drifted.\n    expected: ${EXPECTED_CSP}\n    actual:   ${csp}`);
}

for (const banned of ['unsafe-eval', 'unsafe-inline', 'http:', 'https://']) {
  if (csp?.includes(banned)) failures.push(`CSP contains "${banned}".`);
}

// The store rejects a re-upload with a version it has already seen, so a manifest that
// silently disagrees with package.json is a release-day failure.
const pkgVersion = JSON.parse(readFileSync('package.json', 'utf8')).version;
if (manifest.version !== pkgVersion) {
  failures.push(`version drift: manifest ${manifest.version} vs package.json ${pkgVersion}.`);
}

if (failures.length > 0) {
  for (const f of failures) console.error(`✗ ${f}`);
  process.exit(1);
}

console.log(`✓ manifest check passed (v${manifest.version}, CSP: ${csp})`);
