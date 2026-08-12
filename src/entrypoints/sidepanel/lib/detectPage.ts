import type { DetectedField } from '@/core/types';
import { sendToFrame, frameIds, injectContentScript } from './messaging';

export interface PageDetection {
  fields: DetectedField[];
  adapterId: string | null;
  multiStep: boolean;
  /** Frame that owns the multi-step adapter. */
  adapterFrame: number;
}

/** Ask every frame in the tab what it can see. */
async function detectFrames(tabId: number) {
  const ids = await frameIds(tabId);
  const perFrame = await Promise.all(
    ids.map(async (fid) => {
      const r = await sendToFrame(tabId, fid, { type: 'DETECT' }).catch(() => null);
      return r && r.type === 'DETECTED'
        ? { fid, fields: r.fields, adapterId: r.adapterId, multiStep: r.multiStep }
        : null;
    }),
  );
  return perFrame.filter((x): x is NonNullable<typeof x> => x !== null);
}

// A frame that answered but found nothing is not success: SPA and Typeform-style forms
// render after the script is already listening. Escalating waits catch the lazy ones
// without making every ordinary page pay the full delay.
export const RETRY_DELAYS_MS = [1000, 2000, 3000];

/**
 * Detect across every frame of a tab (iframe ATSes), tagging each field with its frameId so
 * fills route back to the right frame. Single-frame pages are just frame 0.
 *
 * Returns null when no frame yields a field, which the caller surfaces as "no form found" —
 * we deliberately do not distinguish "no content script" from "no fields", because the user
 * remedy is the same either way.
 *
 * `retryDelays` is a seam for tests: the ladder is real behaviour worth asserting, and
 * waiting six real seconds to assert it on every CI run is not.
 */
export async function detectPage(
  tabId: number,
  retryDelays: number[] = RETRY_DELAYS_MS,
): Promise<PageDetection | null> {
  const hasFields = (frames: Awaited<ReturnType<typeof detectFrames>>) =>
    frames.some((fr) => fr.fields.length > 0);

  let got = await detectFrames(tabId);
  // Generic / self-hosted career site: the content script isn't auto-injected there (we
  // narrowed `matches` to known ATS domains for store review). Inject on demand via
  // activeTab, then retry.
  if (got.length === 0 && (await injectContentScript(tabId))) {
    await new Promise((r) => setTimeout(r, 400));
    got = await detectFrames(tabId);
  }
  for (const delay of retryDelays) {
    if (hasFields(got)) break;
    await new Promise((r) => setTimeout(r, delay));
    got = await detectFrames(tabId);
  }
  if (got.length === 0 || !hasFields(got)) return null;

  const fields: DetectedField[] = [];
  for (const fr of got) for (const f of fr.fields) fields.push({ ...f, frameId: fr.fid });

  // Prefer a frame that matched an adapter AND actually has fields, so the parent page that
  // merely embeds the form's iframe doesn't claim the wizard (#10/#13).
  const adapterFrames = got.filter((fr) => fr.adapterId);
  const best = adapterFrames.find((fr) => fr.fields.length > 0) ?? adapterFrames[0];

  return {
    fields,
    adapterId: best?.adapterId ?? null,
    multiStep: best?.multiStep ?? false,
    adapterFrame: best?.fid ?? 0,
  };
}
