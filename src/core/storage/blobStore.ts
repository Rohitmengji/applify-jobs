import Dexie, { type Table } from 'dexie';

// IMPLEMENTATION.md §9 — binary blobs (résumé / cover letter) in IndexedDB via Dexie.
// Runs in the side panel / options context (a normal DOM context). The content
// script gets bytes over messaging and reconstructs the File (§10, §12).

export interface StoredBlob {
  id: string; // uuid
  filename: string;
  mime: string;
  bytes: ArrayBuffer; // store bytes, not a File (File isn't structured-clone-stable everywhere)
  createdAt: number;
}

export type ApplicationStatus =
  'applied' | 'in-progress' | 'interview' | 'rejected' | 'offer' | 'withdrawn';

export interface SubmittedAnswer {
  label: string;
  value: string;
  step?: number;
}

export interface TrackedApplication {
  id: string; // uuid
  company: string;
  role: string;
  url: string; // normalized (no tracking params)
  atsType: string; // adapter id or 'generic'
  status: ApplicationStatus;
  appliedAt: number; // epoch ms
  updatedAt: number;
  notes: string;
  // What was actually put in the form. "What salary did I tell them?" comes up in every
  // negotiation, and the tracker previously recorded only that an application happened.
  // Never includes protected/EEO fields — those are never filled, and never recorded.
  answers?: SubmittedAnswer[];
}

class OcaDB extends Dexie {
  blobs!: Table<StoredBlob, string>;
  applications!: Table<TrackedApplication, string>;
  constructor() {
    super('oneclick-apply');
    this.version(1).stores({ blobs: 'id, filename, createdAt' });
    this.version(2).stores({
      blobs: 'id, filename, createdAt',
      applications: 'id, company, url, appliedAt, status',
    });
    // v3 adds TrackedApplication.answers. Not indexed, so the schema string is unchanged
    // and existing rows need no rewrite — they simply have no snapshot.
    this.version(3).stores({
      blobs: 'id, filename, createdAt',
      applications: 'id, company, url, appliedAt, status',
    });
  }
}
export const db = new OcaDB();

export async function putBlob(file: File): Promise<string> {
  const id = crypto.randomUUID();
  await db.blobs.put({
    id,
    filename: file.name,
    mime: file.type || 'application/octet-stream',
    bytes: await file.arrayBuffer(),
    createdAt: Date.now(),
  });
  return id;
}

export async function getFile(id: string): Promise<File | null> {
  const b = await db.blobs.get(id);
  if (!b) return null;
  return new File([b.bytes], b.filename, { type: b.mime });
}

export async function deleteBlob(id: string): Promise<void> {
  await db.blobs.delete(id);
}

type SavedProfile = import('../profile.schema').Profile;
export async function cleanupRemovedDocuments(previous: SavedProfile, current: SavedProfile) {
  const ids = (p: SavedProfile) =>
    [...p.documents.resumes, ...p.documents.coverLetters].map((d) => d.blobId);
  const removed = ids(previous).filter((id) => !ids(current).includes(id));
  if (!removed.length) return;
  const all = await chrome.storage.local.get(null);
  const retained = JSON.stringify(
    Object.entries(all).filter(([key]) => key === 'profile' || key.startsWith('profile_')),
  );
  for (const id of removed) if (!retained.includes(id)) await deleteBlob(id);
}
