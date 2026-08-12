import type { Profile } from '@/core/profile.schema';
import { logError } from '@/core/errors';
import { sendToFrame } from './messaging';
import { findDuplicate, countSubmittedOn } from '@/core/storage/appTracker';
import { analyzeJobDescription, type JdAnalysis } from '@/core/engine/jdAnalysis';

export interface PageInfo {
  url: string;
  company: string;
  role: string;
  description?: string;
}

/**
 * What the panel can say about this posting beyond its fields: whether the user already
 * applied, how much of a track record they have on this ATS, and how well the job matches.
 *
 * Every lookup is independent and best-effort — one failing storage read must not cost the
 * user the other two answers, so each is caught separately and simply omitted.
 */
export interface PageContext {
  duplicate: string | null;
  priorSubmissions: number | null;
  jobMatch: JdAnalysis | null;
}

/** Fetch page info once; everything downstream degrades quietly when it is null. */
export async function fetchPageInfo(tabId: number): Promise<PageInfo | null> {
  const pi = await sendToFrame(tabId, 0, { type: 'GET_PAGE_INFO' }).catch((e) => {
    // Everything downstream degrades quietly when this is null, so leave a trail.
    void logError({ component: 'panel', message: `page info failed: ${String(e)}` });
    return null;
  });
  return pi?.type === 'PAGE_INFO' ? pi : null;
}

export async function loadPageContext(
  pageInfo: PageInfo,
  adapterId: string | null,
  profile: Profile,
): Promise<PageContext> {
  const ctx: PageContext = { duplicate: null, priorSubmissions: null, jobMatch: null };

  try {
    const dup = await findDuplicate(pageInfo.url);
    if (dup) {
      const daysAgo = Math.round((Date.now() - dup.appliedAt) / (1000 * 60 * 60 * 24));
      ctx.duplicate = `You applied to this role on ${new Date(dup.appliedAt).toLocaleDateString()} (${daysAgo} day${daysAgo === 1 ? '' : 's'} ago)`;
    }
  } catch {
    /* non-critical */
  }

  // Track record on this ATS. Never having completed an application here is a real limit on
  // how much the extension knows, so say so rather than looking equally confident everywhere.
  try {
    ctx.priorSubmissions = await countSubmittedOn(adapterId ?? 'generic');
  } catch {
    /* non-critical */
  }

  // Job-match pre-check (Track 4): computed up front so the applicant sees fit + skill gaps
  // BEFORE filling, instead of behind an extra click after they've already committed.
  if (pageInfo.description) {
    try {
      ctx.jobMatch = analyzeJobDescription(pageInfo.description, profile);
    } catch {
      /* non-critical */
    }
  }

  return ctx;
}
