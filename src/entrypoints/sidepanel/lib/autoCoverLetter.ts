import type { DetectedField } from '@/core/types';
import { sendTypedToBackground } from '@/core/messages';

const COVER_LETTER_LABEL =
  /cover letter|covering letter|motivation letter|letter of motivation|why .* this (role|position|company)|why .* join|tell us why/;

/** The empty cover-letter box on this form, if it has one. */
export function findCoverLetterField(fields: DetectedField[]): DetectedField | undefined {
  return fields.find((f) => {
    if (f.value) return false; // already has a value
    if (f.kind !== 'textarea' && f.kind !== 'text') return false;
    const label = (
      f.signals.label ||
      f.signals.ariaLabel ||
      f.signals.placeholder ||
      ''
    ).toLowerCase();
    return COVER_LETTER_LABEL.test(label);
  });
}

/**
 * Draft a cover letter for a form that asks for one, using the posting on screen.
 *
 * Returns the text, or null if there is nothing to draft or the call failed — the user can
 * always fall back to the explicit "Cover Letter" button, so a failure here is silent by
 * design rather than another error banner on a page that is otherwise working.
 */
export async function autoDraftCoverLetter(pageInfo: {
  company: string;
  role: string;
  description?: string;
}): Promise<string | null> {
  const { company, role, description } = pageInfo;
  if (!company && !role) return null;
  try {
    const res = await sendTypedToBackground({
      type: 'LLM_COVER_LETTER',
      company,
      role,
      description,
    });
    return res.type === 'LLM_COVER_LETTER_RESULT' && res.text ? res.text : null;
  } catch {
    return null;
  }
}
