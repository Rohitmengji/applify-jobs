import { ProfileSchema, type Profile } from '../profile.schema';
import { getProfile } from './profileStore';
import { readPreserving, stamp } from './versioned';

// Profile variants: store multiple named profiles (Frontend, Fullstack, AI Engineer, etc.)
// and switch between them. The active profile is what gets used for filling.
//
// Stored in chrome.storage.local under 'profileVariants'.

const KEY = 'profileVariants';
const VERSION = 1;
const ACTIVE_KEY = 'activeVariant';
const MAX_VARIANTS = 20;

export interface ProfileVariant {
  id: string;
  name: string; // "Frontend", "Fullstack", "AI Engineer"
  createdAt: number;
}

export async function getVariants(): Promise<ProfileVariant[]> {
  const raw = await chrome.storage.local.get(KEY);
  // Resetting this would orphan every `profile_<id>` blob it indexes, silently losing
  // whole saved profiles.
  return readPreserving(raw[KEY], VERSION, [] as ProfileVariant[], (legacy) =>
    Array.isArray(legacy) ? (legacy as ProfileVariant[]) : [],
  );
}

async function setVariants(variants: ProfileVariant[]): Promise<void> {
  await chrome.storage.local.set({ [KEY]: stamp(VERSION, variants) });
}

export async function getActiveVariantId(): Promise<string | null> {
  const raw = await chrome.storage.local.get(ACTIVE_KEY);
  return (raw[ACTIVE_KEY] as string | undefined) ?? null;
}

/** Save the current profile as a new named variant. */
export async function saveVariant(name: string): Promise<ProfileVariant> {
  const profile = await getProfile();
  const id = crypto.randomUUID();
  const variant: ProfileVariant = { id, name, createdAt: Date.now() };

  const variants = await getVariants();
  if (variants.length >= MAX_VARIANTS)
    throw new Error('Remove a profile before creating another one.');
  variants.push(variant);
  await setVariants(variants);

  // Store the profile data under a variant-specific key
  await chrome.storage.local.set({ [`profile_${id}`]: profile });

  return variant;
}

/** Switch to a different profile variant. Saves the current profile first. */
export async function switchVariant(id: string): Promise<Profile | null> {
  const currentId = await getActiveVariantId();
  const current = await getProfile();
  if ((currentId ?? '') === id) return current;
  await chrome.storage.local.set({ ['profile_' + (currentId || 'default')]: current });
  if (!id) id = 'default';
  // Load the target variant's profile
  const raw = await chrome.storage.local.get(`profile_${id}`);
  const data = raw[`profile_${id}`] as Profile | undefined;
  if (!data) return null;

  // Publish the profile and its memory namespace in one storage change.
  const parsed = ProfileSchema.safeParse(data);
  if (!parsed.success) return null;
  await chrome.storage.local.set({
    profile: parsed.data,
    [ACTIVE_KEY]: id === 'default' ? null : id,
  });
  return data;
}

/** Delete a profile variant. */
export async function deleteVariant(id: string): Promise<void> {
  const variants = await getVariants();
  if ((await getActiveVariantId()) === id && !(await switchVariant('')))
    throw new Error('Default profile is unavailable.');
  await setVariants(variants.filter((v) => v.id !== id));
  await chrome.storage.local.remove('profile_' + id);
}

/** Rename a variant. */
export async function renameVariant(id: string, name: string): Promise<void> {
  const variants = await getVariants();
  const v = variants.find((x) => x.id === id);
  if (v) {
    v.name = name;
    await setVariants(variants);
  }
}
