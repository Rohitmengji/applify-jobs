import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import { tokenizeAttr } from '@/core/engine/util';
import { detectFields } from '@/core/engine/detect';
import { matchField } from '@/core/engine/heuristic';

const here = dirname(fileURLToPath(import.meta.url));
const fixture = (name: string) => readFileSync(join(here, 'fixtures', name), 'utf8');

describe('tokenizeAttr', () => {
  // Real attribute names collected from ATS markup — the point of the table is that
  // every one of these has to become words a synonym can match.
  const cases: [string, string][] = [
    ['candidateFirstName', 'candidate first name'],
    ['cand_home_phone_number', 'cand home phone number'],
    ['_systemfield_linkedinUrl', 'linkedin url'],
    ['applicant[githubProfileUrl]', 'applicant github profile url'],
    ['postalCode', 'postal code'],
    ['addressRegion', 'address region'],
    ['txtEmailAddress', 'email address'],
    ['ddlCountryOfResidence', 'country of residence'],
    ['formField-startDate', 'start date'],
    ['first-name', 'first name'],
    ['URLValue', 'url value'],
    ['q_1847', ''],
    ['', ''],
  ];

  for (const [input, expected] of cases) {
    it(`${input || '(empty)'} -> ${expected || '(empty)'}`, () => {
      expect(tokenizeAttr(input)).toBe(expected);
    });
  }
});

describe('enriched signals on an unmatched career page', () => {
  function fieldById(id: string) {
    document.body.innerHTML = fixture('generic-career.html');
    const fields = detectFields(document.body);
    const f = fields.find((x) => x.signals.id === id);
    if (!f) throw new Error(`no field with id ${id}`);
    return f;
  }

  it('maps from a vendor test hook when there is no usable label', () => {
    const f = fieldById(':r3b:');
    expect(f.signals.testId).toBe('applicantEmailAddress');
    expect(matchField(f).key).toBe('personal.email');
  });

  it('maps from a token-split name attribute', () => {
    const f = fieldById('mui-4823');
    expect(matchField(f).key).toBe('links.github');
  });

  it('maps a radio group from its fieldset legend', () => {
    document.body.innerHTML = fixture('generic-career.html');
    const fields = detectFields(document.body);
    const authorized = fields.find((x) => x.signals.name === 'q_1847');
    expect(authorized?.signals.legend).toContain('legally authorized');
    expect(matchField(authorized!).key).toBe('workAuth.authorizedToWork');
  });

  it('maps from aria-describedby help text when the label is too vague', () => {
    const f = fieldById(':r3e:');
    expect(f.signals.describedBy).toContain('expected annual base salary');
    expect(matchField(f).key).toBe('salary.expected');
  });

  it('maps from a table row header', () => {
    const f = fieldById(':r43:');
    expect(f.signals.tableHeader).toBe('Mobile phone');
    expect(matchField(f).key).toBe('personal.phone');
  });

  it('ignores generated ids rather than matching on them', () => {
    const f = fieldById(':r3d:');
    // Only the placeholder should carry it; ":r3d:" must contribute nothing.
    expect(matchField(f).reason).not.toContain('id=');
  });
});
