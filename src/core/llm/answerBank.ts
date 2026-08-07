import type { SavedAnswer } from '../profile.schema';
import { getProfile, saveProfile } from '../storage/profileStore';

// IMPLEMENTATION.md §20 — before any LLM draft, check whether a saved answer matches.
// Resolution order for free-text: answer bank → LLM draft → leave blank + flag.

const tokenize = (s: string) =>
  new Set(
    s
      .toLowerCase()
      .replace(/[^a-z0-9 ]+/g, ' ')
      .split(/\s+/)
      .filter((w) => w.length > 2),
  );

function jaccard(a: Set<string>, b: Set<string>): number {
  const inter = [...a].filter((x) => b.has(x)).length;
  const union = new Set([...a, ...b]).size;
  return union === 0 ? 0 : inter / union;
}

export function findAnswer(question: string, bank: SavedAnswer[], min = 0.5): SavedAnswer | null {
  const q = tokenize(question);
  let best: { ans: SavedAnswer; score: number } | null = null;
  for (const a of bank) {
    const score = jaccard(q, tokenize(a.questionPattern));
    if (!best || score > best.score) best = { ans: a, score };
  }
  return best && best.score >= min ? best.ans : null;
}

/** Return top N matching answers (above threshold), sorted by score desc. */
export function findTopAnswers(
  question: string,
  bank: SavedAnswer[],
  topN = 3,
  min = 0.35,
): SavedAnswer[] {
  const q = tokenize(question);
  const scored = bank
    .map((a) => ({ ans: a, score: jaccard(q, tokenize(a.questionPattern)) }))
    .filter((x) => x.score >= min)
    .sort((a, b) => b.score - a.score);
  return scored.slice(0, topN).map((x) => x.ans);
}

/**
 * Find a near-duplicate in the bank (Jaccard ≥ threshold on the question pattern).
 * Used before saving a new answer to prompt "Merge with existing?" instead of creating
 * near-duplicates. Returns the duplicate entry, or null if none found.
 */
export function findDuplicateAnswer(
  question: string,
  bank: SavedAnswer[],
  threshold = 0.85,
): SavedAnswer | null {
  const q = tokenize(question);
  for (const a of bank) {
    if (jaccard(q, tokenize(a.questionPattern)) >= threshold) return a;
  }
  return null;
}

/**
 * Append an answer to the bank, surviving concurrent writes.
 *
 * Read-modify-write on the whole profile means two drafts finishing together can each
 * append to the same snapshot, and the second save silently discards the first. Rather
 * than serialising through an in-memory promise chain — which dies with the MV3 service
 * worker, taking any in-flight write with it — each attempt re-reads, writes, then reads
 * back to confirm the entry survived, and retries if it did not.
 *
 * Returns true if the answer is in the bank when this resolves, whether written here or
 * already present.
 */
export async function rememberAnswer(
  question: string,
  answer: string,
  attempts = 3,
): Promise<boolean> {
  const q = question.trim();
  if (q.length < 10 || answer.trim().length < 10) return false;

  for (let i = 0; i < attempts; i++) {
    const profile = await getProfile();
    const exact = profile.answerBank.some(
      (a) => a.questionPattern.toLowerCase() === q.toLowerCase(),
    );
    if (exact || findDuplicateAnswer(q, profile.answerBank, 0.85)) return true;

    const entry: SavedAnswer = {
      id: crypto.randomUUID(),
      questionPattern: q,
      answer,
      tags: ['auto-saved'],
    };
    await saveProfile({ ...profile, answerBank: [...profile.answerBank, entry] });

    const after = await getProfile();
    if (after.answerBank.some((a) => a.id === entry.id)) return true;
  }
  return false;
}
