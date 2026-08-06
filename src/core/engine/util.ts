// Shared string-normalization utilities for the fill engine.
// Consolidates the `norm()` function previously duplicated across heuristic, learn,
// resolve, countries, and adapter modules.

/**
 * Standard label normalizer: lowercase, strip non-alphanumeric (keep spaces), collapse
 * whitespace, trim. Used for synonym matching, fingerprints, and field comparison.
 */
export const normLabel = (s: string): string =>
  s
    .toLowerCase()
    .replace(/[^a-z0-9 ]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();

/**
 * Country normalizer: same as normLabel but preserves dots (for "U.S.", "D.C.", etc.).
 */
export const normCountry = (s: string): string =>
  s
    .toLowerCase()
    .replace(/[^a-z0-9. ]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();

// Tokens that carry no meaning about what a field holds — vendor namespaces, widget-type
// prefixes, and framework noise. Dropped so the words that matter aren't diluted.
const NOISE_TOKENS = new Set([
  'systemfield',
  'formfield',
  'field',
  'form',
  'input',
  'txt',
  'ddl',
  'lbl',
  'fld',
  'chk',
  'rdo',
  'sel',
  'val',
  'ctl',
  'ctrl',
  'mui',
  'css',
  'react',
  'select',
  'text',
]);

/**
 * Turn a machine-readable attribute into matchable words.
 *
 * `name`, `id` and test hooks are written for code, not people: "candidateFirstName",
 * "cand_home_phone_number", "applicant[githubProfileUrl]". Normalising them as prose
 * loses the boundaries, so split on case changes and separators first, then drop the
 * tokens that only name a framework or a widget type.
 */
export const tokenizeAttr = (s: string): string => {
  if (!s) return '';
  const words = s
    .replace(/([a-z0-9])([A-Z])/g, '$1 $2') // camelCase / PascalCase
    .replace(/([A-Z]+)([A-Z][a-z])/g, '$1 $2') // URLValue -> URL Value
    .replace(/[^a-zA-Z0-9]+/g, ' ') // _ - . [ ] / etc.
    .toLowerCase()
    .split(' ')
    .filter(Boolean)
    // A lone digit run is an opaque instance number ("q_1847"); a lone letter is noise.
    .filter((w) => !/^\d+$/.test(w) && w.length > 1)
    .filter((w) => !NOISE_TOKENS.has(w));
  return words.join(' ');
};
