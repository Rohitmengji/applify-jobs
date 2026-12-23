import { excluded } from '../engine/policy';
import { safeAnswer } from '../engine/memory';
import { readPreserving, stamp } from './versioned';
import type { LearnedMap } from '../engine/learn';
import { scopeKey, GLOBAL_SCOPE, fieldFromScopeKey } from '../engine/learn';
import { valueForKey } from '../engine/values';
import { normLabel as norm } from '../engine/util';
import type { Profile, ProfileKey } from '../profile.schema';

// IMPLEMENTATION.md "Learning Engine" — persistence for learned field mappings, in
// chrome.storage.local (local-only, like the profile). The pure logic is in engine/learn.ts.
// Entries are stored under a scope key: per-ATS (adapterId) AND a global fallback, so the
// same question can carry an ATS-specific answer while still being reusable elsewhere.

const KEY = 'learnedFields';
const VERSION = 1;
const MAX_ENTRIES = 4000; // ~2 keys/answer (global + per-ATS) → ~2000 learned answers

export async function getLearned(): Promise<LearnedMap> {
  const raw = await chrome.storage.local.get(KEY);
  // Never reset on an unrecognised version: these are answers the user typed by hand and
  // would have to earn back one form at a time.
  return readPreserving(raw[KEY], VERSION, {} as LearnedMap, (legacy) =>
    legacy && typeof legacy === 'object' ? (legacy as LearnedMap) : {},
  );
}

async function setLearned(map: LearnedMap): Promise<void> {
  await chrome.storage.local.set({ [KEY]: stamp(VERSION, map) });
}

// Bound growth: when over cap, evict the least-recently-USED, then least-used.
//
// Sorting by `updatedAt` (last write) discarded answers that were working: an entry typed
// once two years ago and used on every application since would be evicted ahead of one typed
// last week and never needed again. `lastUsedAt` falls back to `updatedAt` for entries
// written before it existed, which is the same behaviour they had before.
function capMap(map: LearnedMap): void {
  const keys = Object.keys(map);
  if (keys.length <= MAX_ENTRIES) return;
  const lastUse = (k: string) => map[k].lastUsedAt ?? map[k].updatedAt;
  keys.sort((a, b) => lastUse(a) - lastUse(b) || map[a].uses - map[b].uses);
  for (const k of keys.slice(0, keys.length - MAX_ENTRIES)) delete map[k];
}

// Serialize writes within this JS context so concurrent recordLearned calls (e.g. several
// blur auto-saves in a row) don't read-modify-write over each other and drop entries/uses.
// (Cross-context writes — panel + background — are rare; the passive observer routes through
// the background, and the panel's own saves are chained here.)
let writeChain: Promise<void> = Promise.resolve();

export async function recordLearned(
  entries: { fingerprint: string; key: ProfileKey | null; value: string }[],
  adapterId: string | null = null,
  origin: 'user' | 'engine' = 'user',
  /**
   * Scope keys of the learned entries that produced the values being corrected.
   *
   * A correction must remove the entry that actually filled the field, not merely write a
   * new one. When the original was a *fuzzy* match its scope key differs from the edited
   * field's fingerprint, so without this the wrong answer survives and keeps fuzzy-matching
   * future forms — the user corrects it once per application, forever.
   *
   * Only ever passed for a user edit. A bulk engine fill must not delete anything.
   */
  replaceKeys: string[] = [],
  exactScopeOnly = false,
): Promise<void> {
  if (entries.length === 0) return;
  const run = writeChain.then(async () => {
    const map = await getLearned();
    const now = Date.now();
    const write = (k: string, key: ProfileKey | null, value: string) => {
      const prev = map[k];
      // A user answer outranks an engine one; never let a bulk fill downgrade a real answer.
      if (prev?.origin === 'user' && origin === 'engine') return;
      const keptOrigin = prev?.origin === 'user' ? 'user' : origin;
      map[k] = {
        key,
        value,
        uses: (prev?.uses ?? 0) + 1,
        updatedAt: now,
        lastUsedAt: prev?.lastUsedAt,
        origin: keptOrigin,
      };
    };
    const written = new Set<string>();
    for (const { fingerprint, key, value } of entries) {
      if (adapterId) {
        const k = scopeKey(adapterId, fingerprint);
        write(k, key, value); // per-ATS
        written.add(k);
      }
      if (exactScopeOnly) continue;
      const g = scopeKey(null, fingerprint);
      write(g, key, value); // global fallback
      written.add(g);
    }
    // Drop the superseded entry, unless this correction happens to have landed on it.
    for (const k of replaceKeys) {
      if (!written.has(k)) delete map[k];
    }
    capMap(map);
    await setLearned(map);
  });
  writeChain = run.catch(() => {}); // keep the chain alive even if one write fails
  return run;
}

/**
 * Mark learned entries as having just filled a field.
 *
 * Separate from `recordLearned` because using an answer is not the same event as learning
 * one: this must not touch `updatedAt`, `origin` or the value, or a read would start looking
 * like a write and eviction would lose the distinction it depends on.
 */
export async function touchLearned(scopeKeys: string[]): Promise<void> {
  const keys = [...new Set(scopeKeys)].filter(Boolean);
  if (keys.length === 0) return;
  const run = writeChain.then(async () => {
    const map = await getLearned();
    const now = Date.now();
    let changed = false;
    for (const k of keys) {
      const entry = map[k];
      if (!entry) continue; // evicted or forgotten since the fill
      entry.lastUsedAt = now;
      changed = true;
    }
    if (changed) await setLearned(map);
  });
  writeChain = run.catch(() => {}); // keep the chain alive even if one write fails
  return run;
}

export async function clearLearned(): Promise<void> {
  await chrome.storage.local.remove(KEY);
}

/**
 * Does this entry only restate what the profile already answers?
 *
 * Such an entry changes no fill outcome — `applyLearned` and `valueForKey` produce the same
 * string either way — but it stamps the field `source: 'learned'`, which the review UI trusts
 * and skips. A literal answer (`key === null`) is never redundant: nothing in the profile
 * reproduces it.
 */
export function isRedundantLearned(
  scopeKey: string,
  entry: { key: ProfileKey | null; value: string },
  profile: Profile,
): boolean {
  if (!entry.key) return false;
  const field = fieldFromScopeKey(scopeKey);
  if (!field) return false;
  const resolved = valueForKey(profile, entry.key, field);
  return resolved != null && norm(resolved) === norm(entry.value);
}

/**
 * Drop learned entries that only restate what the profile already answers.
 *
 * Every bulk fill used to write one of these, so the store filled up with entries whose
 * `key` re-resolves to exactly the value stored beside it. Removing them is lossless by
 * construction: anything the user typed, any answer that differs from the profile, and any
 * free-text literal is kept.
 */
export async function pruneRedundantLearned(
  profile: Profile,
): Promise<{ removed: number; kept: number }> {
  const run = writeChain.then(async () => {
    const map = await getLearned();
    let removed = 0;
    for (const [k, entry] of Object.entries(map)) {
      if (entry.origin === 'user') continue;
      if (!isRedundantLearned(k, entry, profile)) continue;
      delete map[k];
      removed++;
    }
    if (removed) await setLearned(map);
    return { removed, kept: Object.keys(map).length };
  });
  writeChain = run.then(
    () => {},
    () => {},
  );
  return run;
}

/**
 * Delete many entries in one write. The viewer's bulk "forget" runs over a filtered set that
 * can be thousands of keys; one write per key would be thousands of storage round trips.
 */
export async function deleteLearnedEntries(scopeKeys: string[]): Promise<number> {
  if (scopeKeys.length === 0) return 0;
  const run = writeChain.then(async () => {
    const map = await getLearned();
    let removed = 0;
    for (const k of scopeKeys) {
      if (k in map) {
        delete map[k];
        removed++;
      }
    }
    if (removed) await setLearned(map);
    return removed;
  });
  writeChain = run.then(
    () => {},
    () => {},
  );
  return run;
}

/**
 * Delete a single learned entry by its full scope key (e.g. "global::text|first name").
 * Called from the TrainingSection viewer so users can prune bad answers.
 */
export async function deleteLearnedEntry(scopeKey: string): Promise<void> {
  const run = writeChain.then(async () => {
    const map = await getLearned();
    if (!(scopeKey in map)) return;
    delete map[scopeKey];
    await setLearned(map);
  });
  writeChain = run.catch(() => {}); // keep the chain alive even if one write fails
  return run;
}

/**
 * Update the value on a single learned entry (edit-in-place from the viewer).
 * `uses` and `updatedAt` are refreshed so the entry surfaces first on future scans.
 */
export async function updateLearnedValue(scopeKey: string, value: string): Promise<void> {
  const run = writeChain.then(async () => {
    const map = await getLearned();
    const prev = map[scopeKey];
    if (!prev) return;
    map[scopeKey] = { ...prev, value, updatedAt: Date.now() };
    await setLearned(map);
  });
  writeChain = run.catch(() => {}); // keep the chain alive even if one write fails
  return run;
}

/** Export learned data as a JSON-serializable object (for backup/transfer). */
export async function exportLearned(): Promise<LearnedMap> {
  return getLearned();
}

/** Import learned data (merges with existing — newer entries win on conflict). */
export async function importLearned(incoming: LearnedMap): Promise<number> {
  const existing = await getLearned();
  let imported = 0;
  for (const [key, entry] of Object.entries(incoming)) {
    if (!entry || typeof entry !== 'object') continue;
    if (!entry.value || typeof entry.value !== 'string') continue;
    const field = fieldFromScopeKey(key);
    if (!key.includes('::') || !field || excluded(field) || !safeAnswer(entry.value)) continue;
    const prev = existing[key];
    // Keep the entry with the newer updatedAt, or import if new
    if (!prev || (entry.updatedAt && entry.updatedAt > (prev.updatedAt ?? 0))) {
      existing[key] = entry;
      imported++;
    }
  }
  capMap(existing);
  await setLearned(existing);
  return imported;
}

// Distinct learned fields (count the global entries — one per fingerprint).
export async function countLearned(): Promise<number> {
  const map = await getLearned();
  return Object.keys(map).filter(
    (k) => k.startsWith(`${GLOBAL_SCOPE}::`) || k.startsWith('manual/'),
  ).length;
}
