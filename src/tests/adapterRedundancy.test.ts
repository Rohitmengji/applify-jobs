import { describe, it, expect } from 'vitest';
import { detectFields } from '@/core/engine/detect';
import { matchField } from '@/core/engine/heuristic';
import type { ProfileKey } from '@/core/profile.schema';

/**
 * Evidence for the fixture-or-cut decision in T-11.
 *
 * Fourteen of the adapters are nothing but a `name` attribute lookup table for the same
 * handful of canonical fields — no custom widgets, no wizard, no detection the generic
 * walker cannot do. Their entire contribution over the generic path is a confidence bump.
 *
 * This is the union of every mapping those adapters declare. If the generic matcher
 * reaches the same conclusion for all of them, the adapters are redundant and carrying
 * them is a maintenance cost with no coverage behind it. Anything that fails here is a
 * gap in the synonyms, and fixing it there helps every site rather than one.
 */
const HARVESTED: [name: string, expected: ProfileKey][] = [
  // bamboohr
  ['firstName', 'personal.firstName'],
  ['lastName', 'personal.lastName'],
  ['streetAddress', 'personal.address.line1'],
  ['linkedinUrl', 'links.linkedin'],
  ['websiteUrl', 'links.website'],
  // recruitee / teamtailor / comeet / breezyhr
  ['first_name', 'personal.firstName'],
  ['last_name', 'personal.lastName'],
  ['email', 'personal.email'],
  ['phone', 'personal.phone'],
  ['city', 'personal.address.city'],
  ['country', 'personal.address.country'],
  ['linkedin', 'links.linkedin'],
  ['portfolio', 'links.portfolio'],
  ['state', 'personal.address.state'],
  ['zip', 'personal.address.zip'],
  // rippling / wellfound / dice / ziprecruiter / zohorecruit / keka / personio / pinpoint
  ['location', 'personal.address.city'],
  ['candidate_email', 'personal.email'],
  ['applicant_phone', 'personal.phone'],
  ['github', 'links.github'],
  ['website', 'links.website'],
];

function mapByName(name: string) {
  document.body.innerHTML = `<form><input type="text" name="${name}" /></form>`;
  const field = detectFields(document.body)[0];
  return matchField(field);
}

describe('generic matcher covers what the thin adapters map', () => {
  for (const [name, expected] of HARVESTED) {
    it(`name="${name}" -> ${expected}`, () => {
      expect(mapByName(name).key).toBe(expected);
    });
  }
});
