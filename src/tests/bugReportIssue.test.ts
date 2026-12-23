import { describe, it, expect } from 'vitest';
import { reportToGitHubIssue, type BugReport } from '@/core/storage/bugReports';

const report: BugReport = {
  id: 'r1',
  createdAt: Date.parse('2026-08-06T10:00:00Z'),
  status: 'approved',
  title: 'Salary field never fills',
  description: 'The expected salary box stays empty on this form.',
  screenshotDataUrl: 'data:image/png;base64,AAAA',
  url: 'https://boards.greenhouse.io/acme/jobs/4815162342?gh_jid=4815162342',
  adapterId: 'greenhouse',
  fieldsDetected: 24,
  fieldsFilled: 21,
  browser: 'Chrome 141',
  os: 'macOS',
  extensionVersion: '0.3.0',
  failedFields: [{ label: 'Expected salary', mappedKey: 'salary.expected', error: 'no match' }],
};

/**
 * This body is one click away from a public issue tracker, so the safe default has to be
 * built into the exporter rather than left to the user to remember at the moment they are
 * frustrated enough to file a bug.
 */
describe('bug report → GitHub issue', () => {
  const body = reportToGitHubIssue(report);

  it('reduces the application URL to a hostname', () => {
    expect(body).toContain('boards.greenhouse.io');
    // The path names the role and the id identifies the posting; together with the date
    // beside it, that can identify the applicant.
    expect(body).not.toContain('4815162342');
    expect(body).not.toContain('/acme/jobs/');
  });

  it('never embeds the screenshot', () => {
    expect(body).not.toContain('base64');
    expect(body).toMatch(/deliberately not included/);
  });

  it('keeps mapping identifiers and omits raw labels and errors', () => {
    expect(body).not.toContain('Expected salary');
    expect(body).not.toContain('no match');
    expect(body).toContain('salary.expected');
  });

  it('carries the environment a maintainer needs', () => {
    expect(body).toContain('Chrome 141');
    expect(body).toContain('macOS');
    expect(body).toContain('0.3.0');
    expect(body).toContain('greenhouse');
  });

  it('says what it did not include, so the reader is not left guessing', () => {
    expect(body).toMatch(/No field values or answers are included/);
  });

  it('tolerates a report whose URL never parsed', () => {
    expect(() => reportToGitHubIssue({ ...report, url: 'not a url' })).not.toThrow();
  });
});
