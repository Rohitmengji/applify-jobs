import type { Profile } from '../profile.schema';

// Churn-reduction #4 — a profile completeness meter. Users blame the extension when a
// sparsely-filled profile leaves 8 fields blank on a real ATS form; naming the real cause
// ("your profile is 55% done") redirects that frustration productively.
//
// Deliberately EXCLUDES:
//   - EEO fields (gender/race/veteran/disability) — these must stay opt-in/blank by design
//     (see IMPLEMENTATION.md §21 "never guess protected classes"); nudging completion here
//     would work against that hard rule.
//   - workAuth boolean flags (authorizedToWork/needsSponsorship/requiresVisa) — the schema
//     defaults them to a real value (true/false), so they're never meaningfully "missing".
//
// Weights are a rough proxy for "how often a real ATS form asks this", not a precise
// measurement — good enough to rank what to fill in next, not a scientific score.

export interface CompletenessItem {
  key: string;
  label: string;
  weight: number;
  tab: string; // options-page tab id to jump to
  filled: boolean;
}

export interface CompletenessResult {
  score: number; // 0-100
  items: CompletenessItem[];
  missing: CompletenessItem[]; // unfilled items, highest-weight first
}

interface ItemSpec {
  key: string;
  label: string;
  weight: number;
  tab: string;
  check: (p: Profile) => boolean;
}

const ITEMS: ItemSpec[] = [
  {
    key: 'documents.resume',
    label: 'Résumé uploaded',
    weight: 10,
    tab: 'documents',
    check: (p) => (p.documents.resumes?.length ?? 0) > 0,
  },
  {
    key: 'personal.firstName',
    label: 'First name',
    weight: 8,
    tab: 'personal',
    check: (p) => !!p.personal.firstName.trim(),
  },
  {
    key: 'personal.lastName',
    label: 'Last name',
    weight: 8,
    tab: 'personal',
    check: (p) => !!p.personal.lastName.trim(),
  },
  {
    key: 'personal.email',
    label: 'Email',
    weight: 8,
    tab: 'personal',
    check: (p) => !!p.personal.email.trim(),
  },
  {
    key: 'personal.phone',
    label: 'Phone number',
    weight: 7,
    tab: 'personal',
    check: (p) => !!p.personal.phone.trim(),
  },
  {
    key: 'experience',
    label: 'Work experience',
    weight: 8,
    tab: 'experience',
    check: (p) => p.experience.length > 0,
  },
  {
    key: 'links.linkedin',
    label: 'LinkedIn URL',
    weight: 6,
    tab: 'links',
    check: (p) => !!p.links.linkedin,
  },
  {
    key: 'education',
    label: 'Education',
    weight: 6,
    tab: 'education',
    check: (p) => p.education.length > 0,
  },
  {
    key: 'skills',
    label: 'Skills',
    weight: 5,
    tab: 'skills',
    check: (p) => p.skills.length > 0,
  },
  {
    key: 'workAuth.authorizedCountries',
    label: 'Work-authorized countries',
    weight: 4,
    tab: 'work',
    check: (p) => p.workAuth.authorizedCountries.length > 0,
  },
  {
    key: 'personal.address.city',
    label: 'City',
    weight: 3,
    tab: 'personal',
    check: (p) => !!p.personal.address.city?.trim(),
  },
  {
    key: 'salary.expected',
    label: 'Expected salary',
    weight: 3,
    tab: 'salary',
    check: (p) => !!p.salary.expected?.trim(),
  },
  {
    key: 'personal.address.state',
    label: 'State / region',
    weight: 2,
    tab: 'personal',
    check: (p) => !!p.personal.address.state?.trim(),
  },
  {
    key: 'personal.address.zip',
    label: 'ZIP / postal code',
    weight: 2,
    tab: 'personal',
    check: (p) => !!p.personal.address.zip?.trim(),
  },
  {
    key: 'links.portfolio',
    label: 'Portfolio or website',
    weight: 2,
    tab: 'links',
    check: (p) => !!(p.links.portfolio || p.links.website),
  },
  {
    key: 'references',
    label: 'At least one reference',
    weight: 2,
    tab: 'references',
    check: (p) => p.references.length > 0,
  },
];

export function computeProfileCompleteness(profile: Profile): CompletenessResult {
  const items = ITEMS.map((i) => ({
    key: i.key,
    label: i.label,
    weight: i.weight,
    tab: i.tab,
    filled: i.check(profile),
  }));
  const totalWeight = items.reduce((s, i) => s + i.weight, 0);
  const filledWeight = items.filter((i) => i.filled).reduce((s, i) => s + i.weight, 0);
  const score = totalWeight > 0 ? Math.round((filledWeight / totalWeight) * 100) : 100;
  const missing = items.filter((i) => !i.filled).sort((a, b) => b.weight - a.weight);
  return { score, items, missing };
}
