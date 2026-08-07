import type { SiteAdapter } from './types';
import { greenhouse } from './greenhouse';
import { lever } from './lever';
import { workable } from './workable';
import { ashby } from './ashby';
import { smartrecruiters } from './smartrecruiters';
import { jazzhr } from './jazzhr';
import { workday } from './workday';
import { icims } from './icims';
import { successfactors } from './successfactors';
import { oracle } from './oracle';
import { jobvite } from './jobvite';
import { naukri } from './naukri';

// IMPLEMENTATION.md §14.2 — registry. Order matters: most specific first.
//
// ATS vendors only. LinkedIn and Indeed were deliberately cut (T-17): they are job boards
// whose terms restrict automated *interaction*, not merely automated submission, so the
// human-submit invariant is not an obvious carve-out. See docs/DECISIONS.md.
//
// Fourteen more were cut in T-11. Every one was a `name` attribute lookup table for the
// same canonical fields, which the generic matcher now resolves unaided — they bought a
// confidence badge, not coverage, while each carried an independent risk of mis-filling a
// form nobody had ever tested. src/tests/adapterRedundancy.test.ts is the evidence, and it
// stays so the claim keeps being checked.
//
// What remains earns its place by doing something the generic path cannot: multi-step
// wizard navigation, or detection of controls that are not ordinary inputs.
export const ADAPTERS: SiteAdapter[] = [
  greenhouse,
  lever,
  workable,
  ashby,
  smartrecruiters,
  jobvite,
  naukri,
  jazzhr,
  workday,
  icims,
  successfactors,
  oracle,
];

export function matchAdapter(url: URL, doc: Document): SiteAdapter | null {
  return (
    ADAPTERS.find((a) => {
      try {
        return a.matches(url, doc);
      } catch {
        return false;
      }
    }) ?? null
  );
}
