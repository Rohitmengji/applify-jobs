import { useCallback } from 'react';
import type { DetectedField } from '@/core/types';
import { sendTypedToBackground } from '@/core/messages';
import { getProfile } from '@/core/storage/profileStore';
import { coerceValueForField, extractNumber } from '@/core/engine/fill';
import { sendToFrame } from '../lib/messaging';
import { questionText, isSensitiveField } from '../lib/ui';

// A question that wants a NUMBER, not prose (e.g. "How many years of experience…").
// Type-based always counts; for a single-line text input we also accept common numeric
// labels so a text field asking for years/count gets "3", not "I have 3 years…".
const NUMERIC_Q = /how many|number of|\byears?\b|\bmonths?\b|total\s*experience|\bage\b|gpa|cgpa/i;

export function isNumericQuestion(field: DetectedField): boolean {
  if (field.kind === 'number' || field.signals.inputType === 'number') return true;
  if (field.kind !== 'text') return false; // never treat a textarea as numeric
  return NUMERIC_Q.test(questionText(field));
}

/**
 * An empty open question worth offering AI drafting for. One predicate drives both the
 * "Draft All" button's visibility and what it actually drafts — when those two drifted
 * apart the button appeared on pages where every candidate was a protected question, then
 * reported it had nothing to do.
 */
export function isDraftable(f: DetectedField): boolean {
  if (f.value) return false; // already has a value
  if (isSensitiveField(f)) return false; // never draft a protected question
  if (f.kind !== 'textarea' && f.kind !== 'text') return false;
  // Skip fields that are clearly structured (name, email, etc.)
  if (f.mappedKey && f.mappedKey !== 'freeText' && f.mappedKey !== 'documents.coverLetter')
    return false;
  // A real open question is a sentence; 10 chars keeps search/name boxes out.
  return questionText(f).length >= 10;
}

interface Options {
  fields: DetectedField[];
  activeTabGuard: () => Promise<number | null>;
  applyResolved: (uid: string, value: string, source: 'llm' | 'heuristic' | 'answerBank') => void;
  onBusyChange: (busy: boolean) => void;
  /** Lives on the shell so `detect` can clear it when the page changes. */
  setAiError: (message: string | null) => void;
}

/**
 * AI drafting for open questions, single and batch.
 *
 * `onDraft` is the single choke point for drafting: the protected-question guard lives here
 * as well as on the buttons, so no future caller can route an EEO question to a provider
 * (invariant 4). `draftAllAnswers` delegates to it rather than re-implementing the prompt
 * shaping, which is what keeps numeric and length handling identical between the two.
 */
export function useLlmDrafting({
  fields,
  activeTabGuard,
  applyResolved,
  onBusyChange,
  setAiError,
}: Options) {
  /**
   * Resolves to an error message when nothing could be drafted, or null on success — every
   * caller MUST surface it. Silent failure here (no key, bad model, rate limit) is why
   * "Draft with AI" looked like a dead button.
   */
  const onDraft = useCallback(
    async (field: DetectedField): Promise<string | null> => {
      const question = questionText(field);
      if (!question) return 'This field has no label to draft an answer from.';
      if (isSensitiveField(field))
        return 'This one is yours to answer — we never draft or send protected questions.';
      setAiError(null);

      const fail = (message: string) => {
        setAiError(message);
        return message;
      };

      // NUMBER fields (years of experience, etc.) — compute directly, don't call LLM
      if (isNumericQuestion(field)) {
        const profile = await getProfile();
        const label = question.toLowerCase();
        if (/years?.*(experience|exp)|experience.*years?|total.*experience/i.test(label)) {
          if (profile.experience.length > 0) {
            const earliest = profile.experience
              .filter((e) => !!e.startDate)
              .map((e) => parseInt(e.startDate!.slice(0, 4), 10))
              .filter((y) => !isNaN(y))
              .sort()[0];
            if (earliest) {
              const years = new Date().getFullYear() - earliest;
              applyResolved(field.uid, String(years), 'heuristic');
              return null;
            }
          }
        }
        // For other number fields, ask LLM but instruct it to return ONLY a number
        const res = await sendTypedToBackground({
          type: 'LLM_DRAFT_ANSWER',
          uid: field.uid,
          question: `[FIELD TYPE: number - respond with ONLY a single number, no text] ${question}`,
        }).catch(() => null);
        if (res?.type !== 'LLM_DRAFT_RESULT') return fail('The AI request could not be sent.');
        if (!res.answer) return fail(res.error ?? 'The AI returned no answer.');
        applyResolved(field.uid, extractNumber(res.answer), 'llm');
        return null;
      }

      // SHORT text fields (name-like, single-word answers) — instruct LLM to be brief
      const isShort =
        field.kind === 'text' &&
        /^(how many|what is your|select|enter|type)/i.test(question.trim()) &&
        question.length < 50;

      // Cover letter fields → generate a full cover letter from the JD
      const isCoverLetter =
        field.mappedKey === 'documents.coverLetter' ||
        /cover letter|covering letter|motivation letter|why .* (this|the) (role|position|company|job)|tell us why|why.*join/i.test(
          question,
        );

      if (isCoverLetter) {
        const tabId = await activeTabGuard();
        if (tabId == null) return fail('Switched tabs — re-detect, then try again.');
        const info = await sendToFrame(tabId, 0, { type: 'GET_PAGE_INFO' }).catch(() => null);
        const company = info?.type === 'PAGE_INFO' ? info.company : '';
        const role = info?.type === 'PAGE_INFO' ? info.role : '';
        const description = info?.type === 'PAGE_INFO' ? info.description : undefined;
        const res = await sendTypedToBackground({
          type: 'LLM_COVER_LETTER',
          company: company || 'the company',
          role: role || 'this role',
          description,
        }).catch(() => null);
        if (res?.type !== 'LLM_COVER_LETTER_RESULT')
          return fail('The AI request could not be sent.');
        if (!res.text) return fail(res.error ?? 'The AI returned no cover letter.');
        // Clamp to the field's maxLength — ATS textareas are often capped at 1000 chars.
        applyResolved(field.uid, coerceValueForField(field, res.text), 'llm');
        return null;
      }

      // Regular free-text → draft with AI (include field type + length constraints)
      let fieldContext = '';
      if (isShort) {
        fieldContext =
          '[FIELD TYPE: short text input - respond with a brief 1-5 word answer only] ';
      } else if (field.kind === 'textarea') {
        fieldContext = '[FIELD TYPE: textarea - respond with 2-5 sentences] ';
      }

      const { minLength, maxLength } = field.signals;
      if (maxLength && maxLength > 0) {
        fieldContext += `[MAX ${maxLength} characters - your response MUST be under ${maxLength} chars] `;
      }
      if (minLength && minLength > 0) {
        fieldContext += `[MIN ${minLength} characters required] `;
      }

      const res = await sendTypedToBackground({
        type: 'LLM_DRAFT_ANSWER',
        uid: field.uid,
        question: `${fieldContext}${question}`,
      }).catch(() => null);
      if (res?.type !== 'LLM_DRAFT_RESULT') return fail('The AI request could not be sent.');
      if (!res.answer) return fail(res.error ?? 'The AI returned no answer.');
      // coerceValueForField enforces maxLength (and numeric) as a safety net if the LLM
      // ignored the prompt constraints.
      applyResolved(
        field.uid,
        coerceValueForField(field, res.answer),
        res.source === 'answerBank' ? 'answerBank' : 'llm',
      );
      return null;
    },
    [applyResolved, activeTabGuard, setAiError],
  );

  const draftAllAnswers = useCallback(async () => {
    onBusyChange(true);
    setAiError(null);
    try {
      const freeTextFields = fields.filter(isDraftable);

      if (freeTextFields.length === 0) {
        setAiError('No empty free-text questions to draft on this page.');
        return;
      }

      // Delegate to onDraft so batch drafting gets the SAME handling as single "Draft with
      // AI": numeric fields → a bare number, length-constrained prompts, maxLength coercion.
      let drafted = 0;
      let firstError: string | null = null;
      const draftOne = async (field: DetectedField) => {
        try {
          const err = await onDraft(field);
          if (err) firstError ??= err;
          else drafted++;
        } catch (e) {
          firstError ??= e instanceof Error ? e.message : String(e);
        }
      };

      // Process in batches of 3 (avoids API rate limits)
      for (let i = 0; i < freeTextFields.length; i += 3) {
        const batch = freeTextFields.slice(i, i + 3);
        await Promise.all(batch.map(draftOne));
        // Every field after a hard failure (bad key, exhausted quota) would fail the same
        // way — stop and tell the user instead of burning the rate limit on 20 retries.
        if (firstError && drafted === 0) break;
      }

      setAiError(
        firstError
          ? `Drafted ${drafted} of ${freeTextFields.length}. ${firstError}`
          : `Drafted ${drafted} answer${drafted === 1 ? '' : 's'} ✓ Review them before filling.`,
      );
    } finally {
      onBusyChange(false);
    }
  }, [fields, onDraft, onBusyChange, setAiError]);

  return {
    onDraft,
    draftAllAnswers,
    hasDraftable: fields.some(isDraftable),
  };
}
