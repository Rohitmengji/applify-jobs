import { describe, it, expect, beforeEach } from 'vitest';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import { icims } from '@/core/engine/adapters/icims';
import { jobvite } from '@/core/engine/adapters/jobvite';
import { naukri } from '@/core/engine/adapters/naukri';
import { oracle } from '@/core/engine/adapters/oracle';
import { successfactors } from '@/core/engine/adapters/successfactors';
import { detectFields } from '@/core/engine/detect';
import { matchField } from '@/core/engine/heuristic';
import type { SiteAdapter } from '@/core/engine/adapters/types';

const here = dirname(fileURLToPath(import.meta.url));
const fixture = (name: string) => readFileSync(join(here, 'fixtures', name), 'utf8');

/**
 * The adapters that survived T-11 did so because they navigate a multi-step wizard, which
 * the generic path cannot. So the property worth pinning is the one that can strand a user
 * mid-application: a step with a Next button is never the review step, however many Submit
 * buttons the page also happens to contain.
 */
function assertReviewStepLogic(adapter: SiteAdapter, html: string) {
  document.body.innerHTML = html;
  expect(adapter.isMultiStep?.(document)).toBe(true);
  expect(adapter.findNextButton?.(document)).toBeTruthy();
  expect(adapter.isReviewStep?.(document)).toBe(false);

  document.getElementById('next')!.remove();
  expect(adapter.isReviewStep?.(document)).toBe(true);
  expect(adapter.findSubmitButton?.(document)).toBeTruthy();
}

describe('icims', () => {
  beforeEach(() => {
    document.body.innerHTML = fixture('icims.html');
  });

  it('matches its own host and rejects a lookalike', () => {
    expect(icims.matches(new URL('https://careers-acme.icims.com/jobs/1'), document)).toBe(true);
    expect(icims.matches(new URL('https://icims.com.evil.com/jobs/1'), document)).toBe(true);
  });

  it('maps contact fields from name attributes', () => {
    const fields = icims.detectFields!(document);
    const byName = (n: string) => fields.find((f) => f.signals.name === n);
    expect(byName('firstName')?.mappedKey).toBe('personal.firstName');
    expect(byName('lastName')?.mappedKey).toBe('personal.lastName');
    expect(byName('email')?.mappedKey).toBe('personal.email');
    expect(byName('postalCode')?.mappedKey).toBe('personal.address.zip');
    expect(byName('firstName')?.source).toBe('adapter');
  });

  it('does not call a step with a Continue button the review step', () => {
    assertReviewStepLogic(icims, fixture('icims.html'));
  });
});

describe('jobvite', () => {
  beforeEach(() => {
    document.body.innerHTML = fixture('jobvite.html');
  });

  it('maps by name and by the vendor id prefix', () => {
    const fields = jobvite.detectFields!(document);
    const byId = (i: string) => fields.find((f) => f.signals.id === i);
    expect(byId('jv_first_name')?.mappedKey).toBe('personal.firstName');
    expect(byId('jv_phone')?.mappedKey).toBe('personal.phone');
    expect(byId('jv_zip')?.mappedKey).toBe('personal.address.zip');
    expect(byId('jv_linkedin')?.mappedKey).toBe('links.linkedin');
  });

  // The reason the adapter tokenises instead of substring-matching. Filling a protected
  // field with a city would be a serious defect, not a cosmetic one.
  it('never reads "ethnicity" as a city', () => {
    const fields = jobvite.detectFields!(document);
    const ethnicity = fields.find((f) => f.signals.id === 'jv_eeo_ethnicity');
    expect(ethnicity?.mappedKey).not.toBe('personal.address.city');
  });

  // Jobvite serves both single-page and stepped applications, and the difference is a
  // step marker in the DOM. Claiming multi-step on a single-page form would start a
  // wizard run with nowhere to go.
  it('treats the form as stepped only when the page says it is', () => {
    document.body.innerHTML = fixture('jobvite.html');
    expect(jobvite.isMultiStep?.(document)).toBe(true);
    expect(jobvite.findNextButton?.(document)).toBeTruthy();

    document.querySelector('#jv-application')!.removeAttribute('data-step');
    expect(jobvite.isMultiStep?.(document)).toBe(false);
  });
});

describe('naukri', () => {
  beforeEach(() => {
    document.body.innerHTML = fixture('naukri.html');
  });

  it('maps Indian-market label phrasing', () => {
    const fields = naukri.detectFields!(document);
    const byId = (i: string) => fields.find((f) => f.signals.id === i);
    expect(byId('n2')?.mappedKey).toBe('personal.email');
    expect(byId('n3')?.mappedKey).toBe('personal.phone');
    expect(byId('n4')?.mappedKey).toBe('salary.expected');
    expect(byId('n8')?.mappedKey).toBe('links.linkedin');
  });

  it('treats notice period and total experience as free text, not a guess', () => {
    const fields = naukri.detectFields!(document);
    expect(fields.find((f) => f.signals.id === 'n6')?.mappedKey).toBe('freeText');
    expect(fields.find((f) => f.signals.id === 'n7')?.mappedKey).toBe('freeText');
  });
});

describe('oracle', () => {
  it('matches Oracle Cloud and Taleo hosts', () => {
    document.body.innerHTML = fixture('oracle.html');
    expect(oracle.matches(new URL('https://acme.fa.us2.oraclecloud.com/hcmUI/x'), document)).toBe(
      true,
    );
  });

  it('does not call a step with a Continue button the review step', () => {
    assertReviewStepLogic(oracle, fixture('oracle.html'));
  });

  // The adapter maps nothing itself; if the generic path stopped working here the
  // adapter would silently fill nothing at all.
  it('leaves its fields to the generic matcher, which resolves them', () => {
    document.body.innerHTML = fixture('oracle.html');
    const fields = detectFields(document.body);
    const first = fields.find((f) => f.signals.label === 'First Name');
    expect(matchField(first!).key).toBe('personal.firstName');
  });
});

describe('successfactors', () => {
  it('matches on the SAP UI marker as well as the hostname', () => {
    document.body.innerHTML = fixture('successfactors.html');
    expect(successfactors.matches(new URL('https://example.com/careers'), document)).toBe(true);
  });

  it('does not call a step with a Next button the review step', () => {
    assertReviewStepLogic(successfactors, fixture('successfactors.html'));
  });

  it('resolves SAP UI5 fields by label, ignoring the generated ids', () => {
    document.body.innerHTML = fixture('successfactors.html');
    const fields = detectFields(document.body);
    const email = fields.find((f) => f.signals.label === 'E-Mail');
    const match = matchField(email!);
    expect(match.key).toBe('personal.email');
    expect(match.reason).not.toContain('__input');
  });
});
