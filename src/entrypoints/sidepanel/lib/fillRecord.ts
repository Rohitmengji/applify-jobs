import type { DetectedField } from '@/core/types';
import { sendToFrame } from './messaging';
import { questionText, fillTier, isSensitiveField } from './ui';
import { logApplication } from '@/core/storage/appTracker';
import { recordFillStats } from '@/core/storage/fillStats';
import { logActivity } from '@/core/storage/activityLog';
import { clearFillProgress, addReviewItems } from '@/core/storage/fillProgress';

/** The job the user can confirm they submitted (success signal, §P6). */
export type PendingSubmit = { url: string; label: string };

interface RecordArgs {
  tabId: number;
  fields: DetectedField[];
  adapterId: string | null;
  /** Wizard step this fill happened on, so cross-step review items are labelled correctly. */
  step: number;
  threshold: number;
  filled: Record<string, { ok: boolean; error?: string }>;
}

/**
 * Persist everything a completed fill produced: tracker entry, cross-step review items,
 * per-ATS stats and the activity log. Returns the job to offer "I submitted this" for, or
 * null when the page yielded no URL. Best-effort throughout — a storage failure here must
 * never lose the fill the user just performed.
 */
export async function recordFillOutcome({
  tabId,
  fields,
  adapterId,
  step,
  threshold,
  filled,
}: RecordArgs): Promise<PendingSubmit | null> {
  const info = await sendToFrame(tabId, 0, { type: 'GET_PAGE_INFO' });
  if (info?.type !== 'PAGE_INFO') {
    await clearFillProgress(); // no URL available — best-effort clear
    return null;
  }

  await clearFillProgress(info.url); // this job filled — drop only its saved progress
  await logApplication({
    company: info.company,
    role: info.role,
    url: info.url,
    atsType: adapterId ?? 'generic',
    answers: fields
      // Invariant 4: protected fields are never filled, so there is nothing to record — and
      // recording the question alongside an answer we did not give would be worse than useless.
      .filter((f) => !isSensitiveField(f) && f.kind !== 'file' && f.value)
      .map((f) => ({ label: questionText(f), value: f.value as string })),
  });

  // Carry this step's uncertain fields forward. By the time the wizard reaches the review
  // screen these rows are off-screen, and an unreviewed wrong value is the one failure the
  // human-in-the-loop promise is supposed to prevent.
  await addReviewItems(
    info.url,
    fields
      .filter((f) => f.value && !isSensitiveField(f))
      .filter((f) => {
        const tier = fillTier(f, threshold);
        // Anything the user typed or confirmed is theirs already.
        if (f.source === 'manual') return false;
        return tier === 'input' || tier === 'check' || f.source === 'llm';
      })
      .map((f) => ({
        uid: f.uid,
        label: questionText(f),
        value: f.value as string,
        step,
        source: f.source,
      })),
  );

  const totalFields = fields.filter((f) => f.kind !== 'file').length;
  const mapped = fields.filter((f) => f.mappedKey != null).length;
  const okCount = Object.values(filled).filter((f) => f.ok).length;
  const failed = Object.values(filled).filter((f) => !f.ok).length;
  await recordFillStats({
    ats: adapterId ?? 'generic',
    url: info.url,
    ts: Date.now(),
    totalFields,
    mapped,
    filled: okCount,
    failed,
    unmapped: totalFields - mapped,
  });

  void logActivity(
    'fill',
    info.url,
    adapterId ?? 'generic',
    `Filled ${okCount}/${totalFields} fields at ${info.company} — ${info.role}${failed > 0 ? ` (${failed} failed)` : ''}`,
    okCount,
    // Failure to log must not cascade into a second failure to log.
  ).catch(() => {});

  return { url: info.url, label: `${info.role} — ${info.company}` };
}

/**
 * Read back DOM values after a fill to catch writes that silently reverted (React
 * re-render, framework override). Returns per-uid row errors ready to merge into the
 * filled map — marking the actual rows, because a bare count leaves the user hunting a
 * 24-field form for the 3 that slipped.
 */
export async function verifyFilledValues(
  tabId: number,
  uids: string[],
): Promise<Record<string, { ok: false; error: string }>> {
  const out: Record<string, { ok: false; error: string }> = {};
  const vr = await sendToFrame(tabId, 0, { type: 'VERIFY', uids });
  if (vr?.type !== 'VERIFY_RESULT') return out;
  for (const mm of vr.mismatches) {
    out[mm.uid] = {
      ok: false,
      error: mm.actual
        ? `Didn't stick — the page still shows "${mm.actual}". Fix it on the page.`
        : "Didn't stick — the page cleared this. Fix it on the page.",
    };
  }
  return out;
}
