import { getActiveVariantId } from './profileVariants';
import { getLearned, recordLearned } from './learnStore';
import { getProfile } from './profileStore';
import { fieldFromScopeKey } from '../engine/learn';
import { excluded } from '../engine/policy';
import { safeAnswer } from '../engine/memory';

export async function fillContext(pageUrl?: string) {
  const [profile, variant, learned, settings] = await Promise.all([
    getProfile(),
    getActiveVariantId(),
    getLearned(),
    chrome.storage.local.get('rememberEdits'),
  ]);
  const id = variant ?? 'default';
  const remember = settings.rememberEdits === true;
  const prefix = 'manual/' + id;
  const page = pageUrl ? new URL(pageUrl) : null;
  const posting =
    page && !page.search && !page.hash
      ? prefix + '@' + encodeURIComponent(page.origin + page.pathname) + '::'
      : null;
  const eligible = Object.fromEntries(
    Object.entries(learned).filter(
      ([key]) =>
        remember && (key.startsWith(prefix + '::') || (!!posting && key.startsWith(posting))),
    ),
  );
  // Explicit Training answers belong to the current profile. Legacy unscoped records
  // remain available for review and export, but cannot silently override a new profile.
  const training = profile.answerBank
    .filter((a) => safeAnswer(a.answer))
    .map((a) => [a.questionPattern, a.answer] as const);
  return {
    profile: { ...profile, eeo: {}, answerBank: [], coverLetterTemplates: [] },
    training,
    learned: eligible,
    remember,
    id,
  };
}

export async function rememberEdit(key: string, value: string) {
  if (
    typeof key !== 'string' ||
    typeof value !== 'string' ||
    !safeAnswer(value) ||
    key.length > 1500
  )
    return false;
  const [variant, settings] = await Promise.all([
    getActiveVariantId(),
    chrome.storage.local.get('rememberEdits'),
  ]);
  const [scope, fingerprint] = key.split('::');
  const prefix = 'manual/' + (variant ?? 'default');
  if (
    !settings.rememberEdits ||
    !(scope === prefix || scope.startsWith(prefix + '@')) ||
    !fingerprint
  )
    return false;
  const field = fieldFromScopeKey(key);
  if (!field || excluded(field) || ['file', 'checkbox', 'unknown'].includes(field.kind))
    return false;
  await recordLearned([{ fingerprint, value: value.trim(), key: null }], scope, 'user', [], true);
  return true;
}
