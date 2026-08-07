import type { DetectedField } from '../types';

// Auto-save: persist partially-filled application state so the user can resume if the
// browser crashes or they navigate away. Uses chrome.storage.session (per-browser-session).
//
// Keyed BY normalized URL (a map), so multiple open jobs each keep their own progress —
// filling job B never clobbers job A's saved state. clearFillProgress(url) clears one job;
// clearFillProgress() clears everything.

const KEY = 'fillProgress';
const MAX_AGE_MS = 60 * 60 * 1000; // 1 hour

/**
 * A field the user should look at before submitting, carried across wizard steps.
 *
 * The review table only ever shows the step currently on screen. A value the engine got
 * wrong on step 2 of 6 is invisible by the time the user reaches the review screen, so
 * they submit it unseen — the largest hole in the human-in-the-loop guarantee, since the
 * whole promise is that a human checked what was sent.
 */
export interface ReviewItem {
  uid: string;
  label: string;
  value: string;
  step: number;
  source: string;
}

interface FillProgress {
  url: string;
  fields: Array<{ uid: string; value: string | null; mappedKey: string | null }>;
  savedAt: number;
  // Accumulated across every step of this application, not just the latest.
  review?: ReviewItem[];
}

type ProgressMap = Record<string, FillProgress>;

async function getMap(): Promise<ProgressMap> {
  const raw = await chrome.storage.session.get(KEY);
  return (raw[KEY] as ProgressMap | undefined) ?? {};
}

// Serialize read-modify-write so two tabs saving progress in the same context can't
// interleave and clobber each other's entry.
let writeChain: Promise<void> = Promise.resolve();
function withLock<T>(fn: () => Promise<T>): Promise<T> {
  const run = writeChain.then(fn);
  writeChain = run.then(
    () => {},
    () => {},
  );
  return run;
}

// Drop entries older than MAX_AGE so the session store doesn't grow unbounded across
// many jobs in one browsing session.
function prune(map: ProgressMap): ProgressMap {
  const cutoff = Date.now() - MAX_AGE_MS;
  const out: ProgressMap = {};
  for (const [url, p] of Object.entries(map)) if (p.savedAt >= cutoff) out[url] = p;
  return out;
}

export async function saveFillProgress(url: string, fields: DetectedField[]): Promise<void> {
  const key = normalizeUrl(url);
  await withLock(async () => {
    const map = prune(await getMap());
    map[key] = {
      url: key,
      fields: fields
        .filter((f) => f.value != null)
        .map((f) => ({ uid: f.uid, value: f.value, mappedKey: f.mappedKey })),
      savedAt: Date.now(),
      review: map[key]?.review ?? [],
    };
    await chrome.storage.session.set({ [KEY]: map });
  });
}

/**
 * Add this step's needs-a-look fields to the running list for `url`.
 *
 * Merged by uid so re-filling or correcting a field updates its entry rather than listing
 * it twice, and so a field the user has since fixed can be dropped by passing it with a
 * source of 'manual' (which the caller filters out).
 */
export async function addReviewItems(url: string, items: ReviewItem[]): Promise<void> {
  const key = normalizeUrl(url);
  await withLock(async () => {
    const map = prune(await getMap());
    const existing = map[key];
    const byUid = new Map<string, ReviewItem>();
    for (const r of existing?.review ?? []) byUid.set(r.uid, r);
    for (const r of items) byUid.set(r.uid, r);

    map[key] = {
      url: key,
      fields: existing?.fields ?? [],
      savedAt: Date.now(),
      review: [...byUid.values()],
    };
    await chrome.storage.session.set({ [KEY]: map });
  });
}

/** Drop a field from the list once the user has dealt with it. */
export async function resolveReviewItem(url: string, uid: string): Promise<void> {
  const key = normalizeUrl(url);
  await withLock(async () => {
    const map = await getMap();
    const entry = map[key];
    if (!entry?.review) return;
    entry.review = entry.review.filter((r) => r.uid !== uid);
    await chrome.storage.session.set({ [KEY]: map });
  });
}

export async function getReviewItems(url: string): Promise<ReviewItem[]> {
  return (await getMap())[normalizeUrl(url)]?.review ?? [];
}

export async function loadFillProgress(url: string): Promise<FillProgress | null> {
  const key = normalizeUrl(url);
  const progress = (await getMap())[key];
  if (!progress) return null;
  if (progress.savedAt < Date.now() - MAX_AGE_MS) return null;
  return progress;
}

// Clear one job's progress (pass its URL) or ALL progress (no argument).
export async function clearFillProgress(url?: string): Promise<void> {
  if (!url) {
    await withLock(async () => {
      await chrome.storage.session.remove(KEY);
    });
    return;
  }
  await withLock(async () => {
    const map = await getMap();
    delete map[normalizeUrl(url)];
    await chrome.storage.session.set({ [KEY]: map });
  });
}

// Tracking/marketing params that don't identify the job — stripped so the same posting is
// keyed consistently. The REST of the query is KEPT: many ATSs identify the specific job
// only in the query (e.g. ?gh_jid=123, ?jobId=...), so dropping it would collide distinct jobs.
const TRACKING = new Set([
  'utm_source',
  'utm_medium',
  'utm_campaign',
  'utm_content',
  'utm_term',
  'source',
  'ref',
  'fbclid',
  'gclid',
  'mc_cid',
  'mc_eid',
]);

function normalizeUrl(raw: string): string {
  try {
    const u = new URL(raw);
    u.hash = '';
    for (const p of [...u.searchParams.keys()]) {
      if (TRACKING.has(p.toLowerCase())) u.searchParams.delete(p);
    }
    u.searchParams.sort(); // order-independent key: ?a=1&b=2 and ?b=2&a=1 are the same job
    const qs = u.searchParams.toString();
    return u.origin + u.pathname + (qs ? `?${qs}` : '');
  } catch {
    return raw;
  }
}
