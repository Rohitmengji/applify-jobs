import { read, stamp } from './versioned';
// Bug report storage — stores user-submitted reports locally in chrome.storage.local.
// Reports include device info, screenshots, and ATS context. The developer reviews them
// in the options "Bug Reports" tab and can export as GitHub issues.

const KEY = 'bugReports';
const VERSION = 1;

export interface BugReport {
  id: string;
  createdAt: number;
  status: 'pending' | 'approved' | 'dismissed';
  // User-provided
  title: string;
  description: string;
  screenshotDataUrl?: string; // base64 PNG
  // Auto-collected context
  url: string;
  adapterId: string | null;
  fieldsDetected: number;
  fieldsFilled: number;
  // Environment
  browser: string;
  os: string;
  extensionVersion: string;
  // Optional: field-level detail for debugging
  failedFields?: { label: string; mappedKey: string | null; error?: string }[];
}

export async function getBugReports(): Promise<BugReport[]> {
  const raw = await chrome.storage.local.get(KEY);
  return read(raw[KEY], VERSION, [] as BugReport[]);
}

export async function saveBugReport(
  report: Omit<BugReport, 'id' | 'createdAt' | 'status'>,
): Promise<BugReport> {
  const reports = await getBugReports();
  const entry: BugReport = {
    ...report,
    id: crypto.randomUUID(),
    createdAt: Date.now(),
    status: 'pending',
  };
  reports.unshift(entry); // newest first
  // Cap at 50 reports to avoid bloating storage
  const capped = reports.slice(0, 50);
  await chrome.storage.local.set({ [KEY]: stamp(VERSION, capped) });
  return entry;
}

export async function updateReportStatus(id: string, status: BugReport['status']): Promise<void> {
  const reports = await getBugReports();
  const report = reports.find((r) => r.id === id);
  if (report) report.status = status;
  await chrome.storage.local.set({ [KEY]: stamp(VERSION, reports) });
}

export async function deleteReport(id: string): Promise<void> {
  const reports = await getBugReports();
  await chrome.storage.local.set({
    [KEY]: stamp(
      VERSION,
      reports.filter((r) => r.id !== id),
    ),
  });
}

/**
 * Export a report as a GitHub issue markdown body.
 *
 * This lands in a public tracker, so it carries only what a maintainer needs to reproduce:
 * environment, which ATS, counts, field labels (the employer's wording) and whatever the
 * user wrote. Never a field value, never an answer, never the screenshot.
 *
 * The site is reduced to its hostname. A full application URL names the specific role and,
 * with the timestamp beside it, can identify the applicant.
 */
export function reportToGitHubIssue(report: BugReport): string {
  const lines = [
    `## Bug Report: ${report.title}`,
    '',
    `**Site:** ${hostOf(report.url)}`,
    `**ATS:** ${report.adapterId ?? 'generic/internal'}`,
    `**Fields:** ${report.fieldsDetected} detected, ${report.fieldsFilled} filled`,
    '',
    '### Description',
    report.description || '_No description provided._',
    '',
    '### Environment',
    `- **Browser:** ${report.browser}`,
    `- **OS:** ${report.os}`,
    `- **Extension:** v${report.extensionVersion}`,
    `- **Date:** ${new Date(report.createdAt).toISOString().slice(0, 10)}`,
  ];
  if (report.failedFields?.length) {
    lines.push('', '### Failed Fields');
    for (const f of report.failedFields) {
      lines.push(
        `- \`${f.label}\` (mapped: ${f.mappedKey ?? 'none'})${f.error ? ` — ${f.error}` : ''}`,
      );
    }
  }
  if (report.screenshotDataUrl) {
    lines.push(
      '',
      '### Screenshot',
      '_Captured locally and deliberately not included — attach it yourself if it helps and contains nothing private._',
    );
  }
  lines.push('', '<sub>Filed from the extension. No field values or answers are included.</sub>');
  return lines.join('\n');
}

function hostOf(raw: string): string {
  try {
    return new URL(raw).hostname;
  } catch {
    return '(unparseable)';
  }
}
