import { describe, it, expect } from 'vitest';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';

const SRC = join(__dirname, '..');

// The two files that are allowed to talk to the messaging API directly. Everything else
// goes through their typed helpers.
const GATEWAYS = ['core/messages.ts', 'entrypoints/sidepanel/lib/messaging.ts'];

function walk(dir: string, out: string[] = []): string[] {
  for (const entry of readdirSync(dir)) {
    const full = join(dir, entry);
    if (statSync(full).isDirectory()) walk(full, out);
    else if (/\.tsx?$/.test(entry) && !/\.test\.tsx?$/.test(entry)) out.push(full);
  }
  return out;
}

/**
 * One messaging path. Two parallel ones is precisely how an untyped call sneaks back in:
 * a raw sendMessage compiles against `any`, so a message that no handler answers looks
 * exactly like one that works until it silently resolves undefined at runtime.
 */
describe('messaging', () => {
  it('only the gateway modules call sendMessage directly', () => {
    const offenders = walk(SRC)
      .map((f) => [relative(SRC, f), readFileSync(f, 'utf8')] as const)
      .filter(([rel]) => !GATEWAYS.includes(rel))
      .filter(([, src]) => /chrome\.(runtime|tabs)\.sendMessage\s*\(/.test(src))
      // The content script broadcasts to whoever is listening; there is no response to
      // type, and no helper it could use.
      .filter(([rel]) => rel !== 'entrypoints/content.ts')
      .map(([rel]) => rel);

    expect(offenders).toEqual([]);
  });

  it('the legacy untyped helpers are gone', () => {
    const messages = readFileSync(join(SRC, 'core/messages.ts'), 'utf8');
    expect(messages).not.toMatch(/export function sendToContent\b/);
    expect(messages).not.toMatch(/export function sendToBackground\b/);
  });
});
