import { db } from './blobStore';

/**
 * Irreversibly remove everything this extension has stored, returning it to a
 * clean-install state.
 *
 * Deliberately clears each backend wholesale rather than deleting a list of known keys.
 * A key list is the thing most likely to go stale — profileVariants alone writes dynamic
 * `profile_<id>` keys, and several keys are written from entrypoints rather than from a
 * storage module — so an enumeration would quietly leave data behind exactly when the user
 * was promised it was gone.
 */
export async function wipeAllData(): Promise<void> {
  await chrome.storage.local.clear();
  await chrome.storage.session.clear();
  // Drops blobs + applications and their indexes; reopen so the current page stays usable.
  await db.delete();
  await db.open();
}
