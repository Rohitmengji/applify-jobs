/**
 * Storage versioning, deliberately not a migration framework.
 *
 * Every persisted store stamps a version. On read, a payload whose version we do not
 * recognise is discarded and replaced with the store's default rather than being fed to
 * code that expects a different shape — a stale cache is an inconvenience, a
 * misinterpreted one is a bug that looks like data corruption.
 *
 * Two stores hold data the user cannot regenerate (learned answers, profile variants), so
 * they use `readPreserving` and hand-migrate instead of resetting.
 */

interface Envelope<T> {
  __v: number;
  data: T;
}

function isEnvelope(raw: unknown): raw is Envelope<unknown> {
  return typeof raw === 'object' && raw !== null && '__v' in raw && 'data' in raw;
}

export function stamp<T>(version: number, data: T): Envelope<T> {
  return { __v: version, data };
}

/**
 * Read a versioned payload, falling back to `empty` for anything unrecognised — including
 * data written before this store was versioned. Correct for caches, logs and stats, where
 * losing history costs nothing.
 */
export function read<T>(raw: unknown, version: number, empty: T): T {
  if (!isEnvelope(raw)) return empty; // absent, or pre-versioning
  if (raw.__v !== version) return empty;
  return raw.data as T;
}

/**
 * Read a versioned payload, treating unrecognised data as legacy and passing it to
 * `migrate` instead of discarding it. For stores whose contents the user would have to
 * re-earn by hand.
 */
export function readPreserving<T>(
  raw: unknown,
  version: number,
  empty: T,
  migrate: (legacy: unknown) => T,
): T {
  if (raw === undefined || raw === null) return empty;
  if (isEnvelope(raw)) return raw.__v === version ? (raw.data as T) : migrate(raw.data);
  return migrate(raw);
}
