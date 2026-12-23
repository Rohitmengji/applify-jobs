import { useCallback, useEffect, useState } from 'react';
import { Section, Button, type SectionProps } from '../components/ui';
import { getActiveVariantId } from '@/core/storage/profileVariants';
import { getProfile, saveProfile } from '@/core/storage/profileStore';
import {
  exportLearned,
  importLearned,
  getLearned,
  deleteLearnedEntry,
  deleteLearnedEntries,
  updateLearnedValue,
  isRedundantLearned,
} from '@/core/storage/learnStore';
import { isSensitiveLabel } from '@/core/engine/policy';
import { ProfileSchema } from '@/core/profile.schema';
import { GLOBAL_SCOPE } from '@/core/engine/learn';
import type { LearnedEntry } from '@/core/engine/learn';

// The Training picker omits questions reserved for the applicant.
const COMMON_QUESTIONS: { id: string; question: string; hint: string; kind: string }[] = [
  // Work authorization
  {
    id: 'auth_work',
    question: 'Are you authorized to work in this country?',
    hint: 'Yes/No',
    kind: 'radio-group',
  },
  {
    id: 'sponsorship',
    question: 'Will you now or in the future require sponsorship?',
    hint: 'Yes/No',
    kind: 'radio-group',
  },
  {
    id: 'visa_type',
    question: 'What is your current visa/work permit status?',
    hint: 'e.g. H1B, OPT, Citizen, Work Permit',
    kind: 'text',
  },

  // Availability & logistics
  {
    id: 'notice_period',
    question: 'What is your notice period?',
    hint: 'e.g. Immediate, 15 days, 30 days, 60 days, 90 days',
    kind: 'text',
  },
  {
    id: 'start_date',
    question: 'When can you start? / Earliest start date?',
    hint: 'e.g. Immediately, 2 weeks, 1 month',
    kind: 'text',
  },
  {
    id: 'relocate',
    question: 'Are you willing to relocate?',
    hint: 'Yes/No/Open to discussion',
    kind: 'text',
  },
  {
    id: 'remote_pref',
    question: 'What is your preferred work arrangement?',
    hint: 'Remote/Hybrid/On-site/Flexible',
    kind: 'text',
  },
  {
    id: 'travel',
    question: 'Are you willing to travel for work?',
    hint: 'Yes/No/Up to X%',
    kind: 'text',
  },

  // Experience & background
  {
    id: 'years_exp',
    question: 'How many years of professional experience do you have?',
    hint: 'e.g. 3',
    kind: 'text',
  },
  {
    id: 'years_relevant',
    question: 'How many years of relevant experience do you have?',
    hint: 'e.g. 3',
    kind: 'text',
  },
  {
    id: 'highest_edu',
    question: 'What is your highest level of education?',
    hint: "e.g. Bachelor's, Master's, PhD",
    kind: 'text',
  },
  {
    id: 'worked_before',
    question: 'Have you previously worked for this company?',
    hint: 'Yes/No',
    kind: 'text',
  },
  {
    id: 'applied_before',
    question: 'Have you previously applied to this company?',
    hint: 'Yes/No',
    kind: 'text',
  },
  {
    id: 'know_anyone',
    question: 'Do you know anyone who works at this company?',
    hint: 'Yes/No, if yes who',
    kind: 'text',
  },
  {
    id: 'referral',
    question: 'Were you referred by an employee?',
    hint: 'Yes/No, name if yes',
    kind: 'text',
  },

  // Salary & compensation
  {
    id: 'salary_expect',
    question: 'What are your salary expectations?',
    hint: 'e.g. 24-28 LPA, $120K-$140K',
    kind: 'text',
  },
  {
    id: 'current_ctc',
    question: 'What is your current CTC/salary?',
    hint: 'e.g. 12 LPA, $90K',
    kind: 'text',
  },

  // Source
  {
    id: 'how_heard',
    question: 'How did you hear about this position?',
    hint: 'e.g. LinkedIn, Naukri, Company Website, Referral',
    kind: 'text',
  },

  // EEO / Demographics (optional)
  {
    id: 'gender',
    question: 'What is your gender?',
    hint: 'Male/Female/Non-binary/Prefer not to say',
    kind: 'text',
  },
  {
    id: 'veteran',
    question: 'Are you a veteran or active military?',
    hint: 'No/Yes/Prefer not to say',
    kind: 'text',
  },
  {
    id: 'disability',
    question: 'Do you have a disability?',
    hint: 'No/Yes/Prefer not to say',
    kind: 'text',
  },
  {
    id: 'race',
    question: 'What is your race/ethnicity?',
    hint: 'Asian/Prefer not to say/etc.',
    kind: 'text',
  },

  // Legal
  {
    id: 'background_check',
    question: 'Are you willing to undergo a background check?',
    hint: 'Yes/No',
    kind: 'text',
  },
  {
    id: 'drug_test',
    question: 'Are you willing to take a drug test?',
    hint: 'Yes/No',
    kind: 'text',
  },
  {
    id: 'non_compete',
    question: 'Are you bound by a non-compete agreement?',
    hint: 'Yes/No',
    kind: 'text',
  },
  {
    id: 'criminal',
    question: 'Have you ever been convicted of a felony?',
    hint: 'No',
    kind: 'text',
  },

  // Technical / role-specific
  {
    id: 'proficiency_lang',
    question: 'What programming languages are you proficient in?',
    hint: 'e.g. TypeScript, JavaScript, Python, React',
    kind: 'textarea',
  },
  {
    id: 'why_role',
    question: 'Why are you interested in this role?',
    hint: '2-3 sentences about your motivation',
    kind: 'textarea',
  },
  {
    id: 'why_company',
    question: 'Why do you want to work at this company?',
    hint: '2-3 sentences',
    kind: 'textarea',
  },
  {
    id: 'strengths',
    question: 'What are your greatest strengths?',
    hint: '2-3 key strengths with examples',
    kind: 'textarea',
  },
  {
    id: 'weakness',
    question: 'What is your biggest weakness?',
    hint: 'Honest + how you work on it',
    kind: 'textarea',
  },
  {
    id: 'achievement',
    question: 'Describe your greatest professional achievement',
    hint: 'STAR format if possible',
    kind: 'textarea',
  },
  {
    id: 'challenge',
    question: 'Describe a challenge you overcame at work',
    hint: 'Situation, action, result',
    kind: 'textarea',
  },
  {
    id: 'teamwork',
    question: 'Describe a time you worked effectively in a team',
    hint: 'Your role, contribution, outcome',
    kind: 'textarea',
  },
  {
    id: 'leadership',
    question: 'Describe a time you demonstrated leadership',
    hint: 'Context, action, impact',
    kind: 'textarea',
  },
  {
    id: 'conflict',
    question: 'How do you handle conflict at work?',
    hint: 'Approach + example',
    kind: 'textarea',
  },

  // Miscellaneous
  {
    id: 'additional_info',
    question: 'Is there anything else you would like us to know?',
    hint: 'Optional — leave blank or add context',
    kind: 'textarea',
  },
  {
    id: 'accommodation',
    question: 'Do you require any reasonable accommodations?',
    hint: 'No/Yes (specify)',
    kind: 'text',
  },
  {
    id: 'languages',
    question: 'What languages do you speak?',
    hint: 'e.g. English (Fluent), Hindi (Native)',
    kind: 'text',
  },
  { id: 'age_18', question: 'Are you at least 18 years of age?', hint: 'Yes', kind: 'text' },
  {
    id: 'shift_work',
    question: 'Are you available to work in shifts?',
    hint: 'Yes/No',
    kind: 'text',
  },
  {
    id: 'overtime',
    question: 'Are you willing to work overtime if required?',
    hint: 'Yes/No',
    kind: 'text',
  },

  // --- Additional questions (expanded set) ---

  // Work authorization (extended)
  {
    id: 'auth_country',
    question: 'Which countries are you authorized to work in?',
    hint: 'e.g. USA, UK, Canada, India',
    kind: 'text',
  },
  {
    id: 'visa_expiry',
    question: 'When does your current work authorization expire?',
    hint: 'e.g. N/A, Dec 2027',
    kind: 'text',
  },
  {
    id: 'clearance',
    question: 'Do you have or can you obtain a security clearance?',
    hint: 'Yes/No/Not applicable',
    kind: 'text',
  },

  // Availability (extended)
  {
    id: 'available_date',
    question: 'What date are you available to start?',
    hint: 'e.g. August 1, 2026',
    kind: 'text',
  },
  {
    id: 'part_time',
    question: 'Are you open to part-time work?',
    hint: 'Yes/No/Prefer full-time',
    kind: 'text',
  },
  {
    id: 'contract',
    question: 'Are you open to contract/freelance positions?',
    hint: 'Yes/No/Prefer full-time',
    kind: 'text',
  },
  {
    id: 'work_hours',
    question: 'What are your preferred working hours?',
    hint: 'e.g. Standard 9-5, Flexible, Any',
    kind: 'text',
  },
  {
    id: 'timezone',
    question: 'What timezone are you in?',
    hint: 'e.g. IST (UTC+5:30), EST, PST',
    kind: 'text',
  },
  {
    id: 'commute',
    question: 'How far are you willing to commute?',
    hint: 'e.g. Up to 30 min, Remote only',
    kind: 'text',
  },
  {
    id: 'night_shift',
    question: 'Are you available to work night shifts?',
    hint: 'Yes/No',
    kind: 'text',
  },
  {
    id: 'weekend_work',
    question: 'Are you available to work weekends?',
    hint: 'Yes/No/Occasionally',
    kind: 'text',
  },

  // Experience (extended)
  {
    id: 'years_management',
    question: 'How many years of management/leadership experience do you have?',
    hint: 'e.g. 0, 2, 5+',
    kind: 'text',
  },
  {
    id: 'team_size',
    question: 'What is the largest team you have managed?',
    hint: 'e.g. 0 (IC), 5, 15',
    kind: 'text',
  },
  {
    id: 'current_title',
    question: 'What is your current job title?',
    hint: 'e.g. Senior Software Engineer',
    kind: 'text',
  },
  {
    id: 'current_company',
    question: 'What is your current company?',
    hint: 'e.g. Google, Startup, Self-employed',
    kind: 'text',
  },
  {
    id: 'reason_leaving',
    question: 'Why are you looking to leave your current position?',
    hint: 'Growth, challenge, relocation, layoff, etc.',
    kind: 'textarea',
  },
  {
    id: 'employment_gap',
    question: 'Can you explain any gaps in your employment?',
    hint: 'Education, travel, caregiving, etc.',
    kind: 'textarea',
  },
  {
    id: 'career_goals',
    question: 'What are your short-term and long-term career goals?',
    hint: '1-3 sentences',
    kind: 'textarea',
  },
  {
    id: 'work_style',
    question: 'How would you describe your work style?',
    hint: 'Collaborative, independent, detail-oriented, etc.',
    kind: 'textarea',
  },

  // Technical (extended)
  {
    id: 'tech_stack',
    question: 'What is your primary tech stack?',
    hint: 'e.g. React, Node.js, PostgreSQL, AWS',
    kind: 'text',
  },
  {
    id: 'frameworks',
    question: 'What frameworks/libraries are you experienced with?',
    hint: 'e.g. React, Next.js, Django, Spring Boot',
    kind: 'text',
  },
  {
    id: 'cloud',
    question: 'What cloud platforms have you worked with?',
    hint: 'e.g. AWS, GCP, Azure, None',
    kind: 'text',
  },
  {
    id: 'databases',
    question: 'What databases are you experienced with?',
    hint: 'e.g. PostgreSQL, MongoDB, Redis',
    kind: 'text',
  },
  {
    id: 'devops',
    question: 'What DevOps/CI-CD tools have you used?',
    hint: 'e.g. Docker, Kubernetes, GitHub Actions, Jenkins',
    kind: 'text',
  },
  {
    id: 'agile',
    question: 'Are you experienced with Agile/Scrum methodologies?',
    hint: 'Yes — X years / familiar',
    kind: 'text',
  },
  {
    id: 'open_source',
    question: 'Have you contributed to open source projects?',
    hint: 'Yes (links) / No',
    kind: 'text',
  },
  {
    id: 'certifications',
    question: 'Do you have any relevant certifications?',
    hint: 'e.g. AWS Solutions Architect, PMP, None',
    kind: 'text',
  },
  {
    id: 'system_design',
    question: 'Describe your experience with system design',
    hint: 'Scale, complexity, examples',
    kind: 'textarea',
  },

  // Behavioral (extended)
  {
    id: 'deadline_miss',
    question: 'Describe a time you missed a deadline. What happened?',
    hint: 'STAR format: situation, action, result',
    kind: 'textarea',
  },
  {
    id: 'feedback',
    question: 'How do you handle constructive criticism or negative feedback?',
    hint: 'Your approach + example',
    kind: 'textarea',
  },
  {
    id: 'multitask',
    question: 'How do you prioritize when you have multiple urgent tasks?',
    hint: 'Framework/approach + example',
    kind: 'textarea',
  },
  {
    id: 'learn_fast',
    question: 'Describe a time you had to learn something quickly',
    hint: 'Context, approach, outcome',
    kind: 'textarea',
  },
  {
    id: 'disagree_manager',
    question: 'Describe a time you disagreed with your manager',
    hint: 'How you handled it, outcome',
    kind: 'textarea',
  },
  {
    id: 'failed_project',
    question: 'Tell me about a project that failed. What did you learn?',
    hint: 'What went wrong, lessons, what you changed',
    kind: 'textarea',
  },
  {
    id: 'initiative',
    question: 'Give an example of when you took initiative beyond your role',
    hint: 'What you did, impact',
    kind: 'textarea',
  },
  {
    id: 'customer_focus',
    question: 'Describe a time you went above and beyond for a customer/user',
    hint: 'Context, action, impact',
    kind: 'textarea',
  },
  {
    id: 'ambiguity',
    question: 'How do you handle ambiguity or unclear requirements?',
    hint: 'Your approach, example',
    kind: 'textarea',
  },
  {
    id: 'mentor',
    question: 'Have you mentored or coached junior team members?',
    hint: 'Yes — approach + example',
    kind: 'textarea',
  },
  {
    id: 'innovation',
    question: 'Describe a time you introduced a new idea or process improvement',
    hint: 'What, why, result',
    kind: 'textarea',
  },
  {
    id: 'pressure',
    question: 'How do you perform under pressure?',
    hint: 'Approach + example of high-pressure delivery',
    kind: 'textarea',
  },

  // Culture & motivation
  {
    id: 'ideal_culture',
    question: 'What kind of work culture do you thrive in?',
    hint: 'Collaborative, fast-paced, structured, startup, etc.',
    kind: 'textarea',
  },
  {
    id: 'motivates',
    question: 'What motivates you at work?',
    hint: 'Impact, learning, autonomy, team, etc.',
    kind: 'textarea',
  },
  {
    id: 'values',
    question: 'What values are important to you in a workplace?',
    hint: 'Transparency, diversity, innovation, etc.',
    kind: 'textarea',
  },
  {
    id: 'proud_of',
    question: 'What professional accomplishment are you most proud of?',
    hint: '2-3 sentences about the impact',
    kind: 'textarea',
  },
  {
    id: 'five_years',
    question: 'Where do you see yourself in 5 years?',
    hint: 'Career progression, skills, impact',
    kind: 'textarea',
  },
  {
    id: 'passion_project',
    question: 'Do you have any side projects or passion projects?',
    hint: 'Brief description + what you learned',
    kind: 'textarea',
  },

  // Salary & compensation (extended)
  {
    id: 'benefits_priority',
    question: 'What benefits are most important to you?',
    hint: 'Health, equity, PTO, remote, learning budget',
    kind: 'text',
  },
  {
    id: 'equity',
    question: 'Are you open to equity-based compensation?',
    hint: 'Yes/Prefer cash/Open to discuss',
    kind: 'text',
  },
  {
    id: 'salary_flexible',
    question: 'Is your salary expectation flexible?',
    hint: 'Yes, depending on total package / Fixed',
    kind: 'text',
  },

  // Diversity & inclusion
  {
    id: 'pronouns',
    question: 'What are your preferred pronouns?',
    hint: 'e.g. He/Him, She/Her, They/Them',
    kind: 'text',
  },
  {
    id: 'dei_contribution',
    question: 'How have you contributed to diversity and inclusion?',
    hint: 'Initiatives, mentoring, ERGs, etc.',
    kind: 'textarea',
  },

  // Communication & collaboration
  {
    id: 'communication_style',
    question: 'How would you describe your communication style?',
    hint: 'Direct, collaborative, written-first, etc.',
    kind: 'text',
  },
  {
    id: 'remote_experience',
    question: 'Do you have experience working remotely/distributed teams?',
    hint: 'Yes — X years / tools used',
    kind: 'text',
  },
  {
    id: 'cross_functional',
    question: 'Describe your experience working with cross-functional teams',
    hint: 'Teams involved, your role, outcome',
    kind: 'textarea',
  },

  // Industry & domain
  {
    id: 'industry_exp',
    question: 'What industries have you worked in?',
    hint: 'e.g. Fintech, Healthcare, E-commerce, SaaS',
    kind: 'text',
  },
  {
    id: 'domain_knowledge',
    question: 'Do you have domain expertise relevant to this role?',
    hint: 'Specific domain knowledge/experience',
    kind: 'textarea',
  },
  {
    id: 'startup_exp',
    question: 'Do you have startup experience?',
    hint: 'Yes — stage, role, outcome / No',
    kind: 'text',
  },
  {
    id: 'enterprise_exp',
    question: 'Do you have enterprise/large company experience?',
    hint: 'Yes — company, role / No',
    kind: 'text',
  },

  // Logistics
  {
    id: 'current_location',
    question: 'What is your current location/city?',
    hint: 'e.g. Bangalore, San Francisco, London',
    kind: 'text',
  },
  {
    id: 'willing_relocate_city',
    question: 'Which cities are you willing to relocate to?',
    hint: 'e.g. NYC, SF, Seattle, Any',
    kind: 'text',
  },
  { id: 'passport', question: 'Do you have a valid passport?', hint: 'Yes/No', kind: 'text' },
  {
    id: 'drivers_license',
    question: "Do you have a valid driver's license?",
    hint: 'Yes/No',
    kind: 'text',
  },

  // Education (extended)
  { id: 'gpa', question: 'What was your GPA/percentage?', hint: 'e.g. 3.8/4.0, 85%', kind: 'text' },
  { id: 'grad_year', question: 'What year did you graduate?', hint: 'e.g. 2020', kind: 'text' },
  {
    id: 'relevant_coursework',
    question: 'What relevant coursework have you completed?',
    hint: 'Key courses, bootcamps, certifications',
    kind: 'textarea',
  },
  {
    id: 'continuing_edu',
    question: 'Are you currently pursuing any further education?',
    hint: 'No / Yes (what and when)',
    kind: 'text',
  },

  // Specific scenario questions
  {
    id: 'tell_about_yourself',
    question: 'Tell me about yourself',
    hint: 'Professional summary: background → current → future',
    kind: 'textarea',
  },
  {
    id: 'unique_value',
    question: 'What unique value do you bring to this role?',
    hint: 'Your differentiator — skills + experience + perspective',
    kind: 'textarea',
  },
  {
    id: 'difficult_coworker',
    question: 'How do you deal with a difficult coworker?',
    hint: 'Approach: empathy, communication, boundaries',
    kind: 'textarea',
  },
  {
    id: 'mistake',
    question: 'Tell me about a mistake you made and how you handled it',
    hint: 'Ownership, fix, prevention',
    kind: 'textarea',
  },
  {
    id: 'adapt_change',
    question: 'Describe a time you had to adapt to a major change at work',
    hint: 'Change, your response, outcome',
    kind: 'textarea',
  },
  {
    id: 'competing_priorities',
    question: 'How do you handle competing priorities from different stakeholders?',
    hint: 'Alignment, trade-offs, communication',
    kind: 'textarea',
  },
  {
    id: 'data_driven',
    question: 'Give an example of a data-driven decision you made',
    hint: 'Data used, analysis, decision, outcome',
    kind: 'textarea',
  },
  {
    id: 'tight_deadline',
    question: 'Tell me about a time you delivered under a tight deadline',
    hint: "Context, approach, what you sacrificed/didn't",
    kind: 'textarea',
  },
  {
    id: 'influence',
    question: 'Describe a time you had to influence others without authority',
    hint: 'Context, approach, outcome',
    kind: 'textarea',
  },

  // Additional logistics/legal
  { id: 'nda', question: 'Are you willing to sign an NDA?', hint: 'Yes', kind: 'text' },
  {
    id: 'ip_assignment',
    question: 'Are you comfortable with IP assignment clauses?',
    hint: 'Yes/Need to review terms',
    kind: 'text',
  },
  {
    id: 'employment_type',
    question: 'What employment type are you seeking?',
    hint: 'Full-time/Part-time/Contract/Any',
    kind: 'text',
  },
  {
    id: 'availability_interview',
    question: 'What is your availability for interviews?',
    hint: 'e.g. Weekdays 9-5, Flexible, Mornings only',
    kind: 'text',
  },
  {
    id: 'other_offers',
    question: 'Are you currently considering other offers?',
    hint: 'Yes/No/In process with other companies',
    kind: 'text',
  },
  {
    id: 'questions_for_us',
    question: 'Do you have any questions for us?',
    hint: 'Team structure, growth path, tech decisions, culture',
    kind: 'textarea',
  },
].filter((q) => !isSensitiveLabel(q.question));

export function TrainingSection({ draft, setDraft, profileId }: SectionProps) {
  const [query, setQuery] = useState('');
  const matching = COMMON_QUESTIONS.filter((q) =>
    (q.question + ' ' + q.hint).toLowerCase().includes(query.trim().toLowerCase()),
  );
  const [answers, setAnswers] = useState<Record<string, string>>({});
  const [saved, setSaved] = useState(false);
  const [saveStatus, setSaveStatus] = useState('');
  const [saving, setSaving] = useState(false);

  // Load existing answers from answer bank on mount
  useEffect(() => {
    const existing: Record<string, string> = {};
    for (const q of COMMON_QUESTIONS) {
      const match = draft.answerBank.find(
        (a) => a.questionPattern.toLowerCase() === q.question.toLowerCase(),
      );
      if (match) existing[q.id] = match.answer;
    }
    setAnswers(existing);
  }, [draft.answerBank]);

  const updateAnswer = (id: string, value: string) => {
    setSaveStatus('');
    const question = COMMON_QUESTIONS.find((q) => q.id === id)?.question;
    if (!question) return;
    const uid = crypto.randomUUID();
    setDraft((d) => {
      const existing = d.answerBank.find(
        (a) => a.questionPattern.toLowerCase() === question.toLowerCase(),
      );
      const answerBank = d.answerBank.filter((a) => a !== existing);
      if (value.trim())
        answerBank.push({
          id: existing?.id ?? uid,
          questionPattern: question,
          answer: value,
          tags: existing?.tags ?? [],
        });
      return { ...d, answerBank };
    });
    setSaved(false);
  };

  const saveAll = async () => {
    setSaving(true);
    try {
      if ((await getActiveVariantId()) !== profileId) {
        setSaveStatus('Profile changed. Reopen the correct profile before saving answers.');
        return;
      }
      const profile = await getProfile();
      const newBank = [...draft.answerBank];
      const valid = ProfileSchema.safeParse({ ...profile, answerBank: newBank });
      if (valid.success) {
        await saveProfile(valid.data);
        setSaved(true);
        setSaveStatus('Training answers saved. Save your profile to keep any other edits.');
      } else
        setSaveStatus(
          'Answers added to this draft. Complete your profile and save it to keep them.',
        );
    } catch {
      setSaveStatus('Could not save answers. Please try again.');
    } finally {
      setSaving(false);
    }
  };

  const answeredCount = Object.values(answers).filter((v) => v.trim()).length;

  return (
    <Section
      title="Training"
      description={`Save reusable answers for matching questions in this profile. Clear an answer and save again to remove it.`}
    >
      <div className="mb-3 flex items-center gap-3">
        <p role="status">{saveStatus}</p>
        <Button onClick={saveAll} disabled={saving}>
          {saving ? 'Saving...' : saved ? 'Saved ✓' : 'Save All Answers'}
        </Button>
        <span className="text-xs text-slate-400">
          {answeredCount} of {COMMON_QUESTIONS.length} answered
        </span>
      </div>

      <input
        type="search"
        aria-label="Find common questions"
        placeholder="Search common questions"
        value={query}
        onChange={(e) => setQuery(e.target.value)}
        className="w-full rounded-lg border border-slate-600 p-2 text-sm"
      />
      {!matching.length && (
        <p role="status">No common questions match. Try another word or clear the search.</p>
      )}
      <div className="space-y-4 max-h-[50vh] overflow-y-auto p-1">
        {matching.map((q) => (
          <div key={q.id} className="rounded-lg border border-slate-600 p-3">
            <label htmlFor={q.id} className="block text-xs font-medium text-slate-200 mb-1">
              {q.question}
            </label>
            <p className="text-[10px] text-slate-500 mb-1.5">{q.hint}</p>
            {q.kind === 'textarea' ? (
              <textarea
                id={q.id}
                value={answers[q.id] ?? ''}
                onChange={(e) => updateAnswer(q.id, e.target.value)}
                rows={3}
                className="w-full rounded border border-slate-600 px-2.5 py-1.5 text-xs text-slate-300 focus:border-indigo-300"
                placeholder="Your answer..."
              />
            ) : (
              <input
                type="text"
                id={q.id}
                value={answers[q.id] ?? ''}
                onChange={(e) => updateAnswer(q.id, e.target.value)}
                className="w-full rounded border border-slate-600 px-2.5 py-1.5 text-xs text-slate-300 focus:border-indigo-300"
                placeholder="Your answer..."
              />
            )}
          </div>
        ))}
      </div>

      {/* Live viewer for entries learned from real sidebar edits — not the curated
          COMMON_QUESTIONS above. Every time the user types an answer into a field via
          the side panel, it lands here and auto-fills on future forms. */}
      <p className="text-sm text-slate-300">
        Answers remembered on this device are separate from your answer bank. Forgetting them leaves
        existing form entries and tracker history unchanged.
      </p>
      <LearnedEntriesViewer profileId={profileId} />

      {/* Export/Import learned data */}
      <div className="mt-6 rounded-lg border border-dashed border-slate-600 p-4">
        <h3 className="mb-1 text-sm font-semibold text-slate-300">Learned Data</h3>
        <p className="mb-3 text-xs text-slate-500">
          Export remembered answers from all profiles on this device or import a backup. Keep the
          file private.
        </p>
        <div className="flex flex-wrap gap-2">
          <Button
            variant="ghost"
            onClick={async () => {
              const data = await exportLearned();
              const blob = new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' });
              const url = URL.createObjectURL(blob);
              const a = document.createElement('a');
              a.href = url;
              a.download = 'oneclick-apply-learned.json';
              a.click();
              URL.revokeObjectURL(url);
            }}
          >
            Export learned data
          </Button>
          <label className="cursor-pointer rounded-md border border-slate-600 px-3 py-1.5 text-xs font-medium text-slate-400 transition hover:bg-slate-800">
            Import learned data
            <input
              type="file"
              accept=".json"
              className="hidden"
              onChange={async (e) => {
                const file = e.target.files?.[0];
                if (!file) return;
                try {
                  const text = await file.text();
                  const data = JSON.parse(text);
                  const count = await importLearned(data);
                  alert(`Imported ${count} learned entries.`);
                } catch {
                  alert('Invalid file — expected a JSON export from OneClick Apply.');
                }
                e.target.value = '';
              }}
            />
          </label>
        </div>
      </div>
    </Section>
  );
}

// ─────────────────────────────────────────────────────────────────────────────
// Live viewer for arbitrary entries in the learned store — entries created by
// the user editing a field in the side panel. Editable + deletable inline so
// users can prune bad answers without exporting/importing JSON.
// ─────────────────────────────────────────────────────────────────────────────

interface DisplayRow {
  scopeKey: string; // "adapterId::kind|label" — the primary write key
  adapterId: string; // display label; GLOBAL_SCOPE renders as "any site"
  kind: string;
  label: string;
  entry: LearnedEntry;
  redundant: boolean; // the profile already produces this exact answer
}

type SortColumn = 'label' | 'value' | 'site' | 'used' | 'updated';

const COLUMNS: { id: SortColumn; label: string; className?: string }[] = [
  { id: 'label', label: 'Question' },
  { id: 'value', label: 'Answer' },
  { id: 'site', label: 'Site' },
  { id: 'used', label: 'Used', className: 'text-right' },
  { id: 'updated', label: 'Updated', className: 'text-right' },
];

// The store caps at 4000 entries and every row here is a real DOM subtree, so rendering
// the lot janks the tab. Rather than pulling in a virtualiser for a list nobody scrolls to
// the bottom of, cap what is drawn and say so — search and the filters are how you find a
// specific answer, and "forget all shown" still operates on the whole filtered set.
const RENDER_CAP = 200;

function LearnedEntriesViewer({ profileId }: { profileId?: string | null }) {
  const [rows, setRows] = useState<DisplayRow[] | null>(null);
  const [filter, setFilter] = useState('');
  const [scopeFilter, setScopeFilter] = useState<'all' | 'global' | 'ats'>('all');
  const [originFilter, setOriginFilter] = useState<'all' | 'user' | 'engine'>('all');
  const [onlyRedundant, setOnlyRedundant] = useState(false);
  const [siteFilter, setSiteFilter] = useState('all');
  const [sort, setSort] = useState<{ col: SortColumn; desc: boolean }>({
    col: 'updated',
    desc: true,
  });
  const [editing, setEditing] = useState<string | null>(null);
  const [editValue, setEditValue] = useState('');
  const [bulkBusy, setBulkBusy] = useState(false);

  const reload = useCallback(async () => {
    const [map, profile] = await Promise.all([getLearned(), getProfile()]);
    const prefix = 'manual/' + (profileId ?? 'default');
    const list: DisplayRow[] = Object.entries(map)
      .filter(
        ([key]) =>
          !key.startsWith('manual/') ||
          key.startsWith(prefix + '::') ||
          key.startsWith(prefix + '@'),
      )
      .map(([scopeKey, entry]) => {
        const [adapterId, fingerprint] = scopeKey.split('::');
        const [kind, ...labelParts] = (fingerprint ?? '').split('|');
        return {
          scopeKey,
          adapterId:
            adapterId === prefix
              ? 'This profile'
              : adapterId.startsWith(prefix + '@')
                ? 'This profile · one posting'
                : adapterId || GLOBAL_SCOPE,
          kind: kind ?? '',
          label: labelParts.join('|'),
          entry,
          redundant: isRedundantLearned(scopeKey, entry, profile),
        };
      });
    // Newest first; then by uses desc.
    list.sort((a, b) => b.entry.updatedAt - a.entry.updatedAt || b.entry.uses - a.entry.uses);
    setRows(list);
  }, [profileId]);

  useEffect(() => {
    void reload();
    // Live refresh when the learned store changes (e.g. user edits a field in the
    // sidebar while this page is open in another tab).
    const listener = (
      changes: Record<string, chrome.storage.StorageChange>,
      area: chrome.storage.AreaName,
    ) => {
      if (area === 'local' && 'learnedFields' in changes) void reload();
    };
    chrome.storage.onChanged.addListener(listener);
    return () => chrome.storage.onChanged.removeListener(listener);
  }, [reload]);

  if (rows === null) return <p role="status">Loading remembered answers…</p>;

  const sites = [...new Set(rows.map((r) => r.adapterId))].sort();

  const filtered = rows.filter((r) => {
    if (scopeFilter === 'global' && r.adapterId !== GLOBAL_SCOPE) return false;
    if (scopeFilter === 'ats' && r.adapterId === GLOBAL_SCOPE) return false;
    if (siteFilter !== 'all' && r.adapterId !== siteFilter) return false;
    // Legacy entries predate the origin field; they count as auto-captured, since the
    // side panel has always tagged its own writes.
    if (originFilter === 'user' && r.entry.origin !== 'user') return false;
    if (originFilter === 'engine' && r.entry.origin === 'user') return false;
    if (onlyRedundant && !r.redundant) return false;
    if (!filter) return true;
    const q = filter.toLowerCase();
    return (
      r.label.toLowerCase().includes(q) ||
      r.entry.value.toLowerCase().includes(q) ||
      r.adapterId.toLowerCase().includes(q)
    );
  });

  const sorted = [...filtered].sort((a, b) => {
    const dir = sort.desc ? -1 : 1;
    switch (sort.col) {
      case 'label':
        return a.label.localeCompare(b.label) * dir;
      case 'value':
        return a.entry.value.localeCompare(b.entry.value) * dir;
      case 'site':
        return a.adapterId.localeCompare(b.adapterId) * dir;
      case 'used':
        return (a.entry.uses - b.entry.uses) * dir;
      default:
        return (a.entry.updatedAt - b.entry.updatedAt) * dir;
    }
  });
  const shown = sorted.slice(0, RENDER_CAP);

  const toggleSort = (col: SortColumn) =>
    setSort((s) => ({ col, desc: s.col === col ? !s.desc : true }));

  const narrowed = filtered.length < rows.length;
  const redundantCount = rows.filter((r) => r.redundant).length;

  const forgetShown = async () => {
    if (
      !confirm(
        `Forget ${filtered.length} learned answer${filtered.length === 1 ? '' : 's'}?\n\n` +
          'This only removes what OneClick remembered. Your profile is untouched, and any of ' +
          'these questions will simply be answered from your profile (or asked again) next time.',
      )
    )
      return;
    setBulkBusy(true);
    try {
      await deleteLearnedEntries(filtered.map((r) => r.scopeKey));
      await reload();
    } finally {
      setBulkBusy(false);
    }
  };

  return (
    <div className="mt-6 rounded-lg border border-slate-600 p-4">
      <div className="mb-2 flex items-baseline justify-between gap-2">
        <div>
          <h3 className="text-sm font-semibold text-slate-300">Learned answers</h3>
          <p className="text-[11px] text-slate-500">
            Review your saved edits here. Matching uses the question, control type and profile. Some
            answers are limited to one posting. Older entries without a profile are kept for review.
          </p>
        </div>
        <span className="shrink-0 text-[11px] text-slate-500">
          {filtered.length}/{rows.length}
        </span>
      </div>

      <div className="mb-2 flex flex-wrap items-center gap-2">
        <input
          type="text"
          aria-label="Search remembered answers"
          value={filter}
          onChange={(e) => setFilter(e.target.value)}
          placeholder="Filter by question, answer, or site…"
          className="flex-1 rounded border border-slate-600 bg-slate-800 px-2 py-1 text-[11px] text-slate-200 placeholder:text-slate-500"
        />
        <select
          value={scopeFilter}
          onChange={(e) => setScopeFilter(e.target.value as 'all' | 'global' | 'ats')}
          aria-label="Filter by scope"
          className="rounded border border-slate-600 bg-slate-800 px-2 py-1 text-[11px] text-slate-200"
        >
          <option value="all">All scopes</option>
          <option value="global">Global only</option>
          <option value="ats">Per-ATS only</option>
        </select>
        <select
          value={originFilter}
          onChange={(e) => setOriginFilter(e.target.value as 'all' | 'user' | 'engine')}
          aria-label="Filter by where the answer came from"
          className="rounded border border-slate-600 bg-slate-800 px-2 py-1 text-[11px] text-slate-200"
        >
          <option value="all">Any source</option>
          <option value="user">You typed it</option>
          <option value="engine">Auto-captured</option>
        </select>
        {sites.length > 1 && (
          <select
            value={siteFilter}
            onChange={(e) => setSiteFilter(e.target.value)}
            aria-label="Filter by site"
            className="rounded border border-slate-600 bg-slate-800 px-2 py-1 text-[11px] text-slate-200"
          >
            <option value="all">Any site</option>
            {sites.map((s) => (
              <option key={s} value={s}>
                {s === GLOBAL_SCOPE ? 'any site (global)' : s}
              </option>
            ))}
          </select>
        )}
      </div>

      {redundantCount > 0 && (
        <label className="mb-2 flex items-center gap-1.5 text-[11px] text-slate-400">
          <input
            type="checkbox"
            checked={onlyRedundant}
            onChange={(e) => setOnlyRedundant(e.target.checked)}
          />
          Only the {redundantCount} your profile already answers
          <span className="text-slate-500">— safe to forget; the profile fills them anyway</span>
        </label>
      )}

      {filtered.length > 0 && (narrowed || onlyRedundant) && (
        <button
          onClick={forgetShown}
          disabled={bulkBusy}
          className="mb-2 rounded border border-red-700/50 bg-red-950/40 px-2.5 py-1 text-[10px] font-medium text-red-300 transition hover:bg-red-900/40 disabled:cursor-not-allowed disabled:opacity-50"
        >
          {bulkBusy ? 'Forgetting…' : `Forget all ${filtered.length} shown`}
        </button>
      )}

      {sorted.length === 0 ? (
        <p className="py-3 text-center text-[11px] text-slate-500">
          {rows.length === 0
            ? 'Enable Remember my answers in the side panel to save answers from detected applications.'
            : 'No entries match this filter.'}
        </p>
      ) : (
        <div className="max-h-96 overflow-y-auto pr-1">
          <table className="w-full border-collapse text-left">
            <caption className="sr-only">
              Learned answers, {sorted.length} of {rows.length} shown. Column headers sort.
            </caption>
            <thead className="sticky top-0 bg-slate-900">
              <tr>
                {COLUMNS.map((c) => (
                  <th
                    key={c.id}
                    scope="col"
                    aria-sort={
                      sort.col === c.id ? (sort.desc ? 'descending' : 'ascending') : 'none'
                    }
                    className={`border-b border-slate-700 py-1 text-[10px] font-medium text-slate-400 ${c.className ?? ''}`}
                  >
                    <button
                      onClick={() => toggleSort(c.id)}
                      className="hover:text-slate-200"
                      aria-label={`Sort by ${c.label}`}
                    >
                      {c.label}
                      {sort.col === c.id && <span aria-hidden> {sort.desc ? '↓' : '↑'}</span>}
                    </button>
                  </th>
                ))}
                <th scope="col" className="border-b border-slate-700">
                  <span className="sr-only">Actions</span>
                </th>
              </tr>
            </thead>
            <tbody>
              {shown.map((r) => (
                <tr key={r.scopeKey} className="border-b border-slate-800 align-top">
                  <th scope="row" className="py-1.5 pr-2 font-normal">
                    <span className="block text-[11px] font-medium text-slate-200">
                      {r.label || '(no label)'}
                    </span>
                    <span className="mt-0.5 flex flex-wrap items-center gap-1 text-[9px] text-slate-500">
                      <span className="rounded bg-slate-700 px-1 py-0.5">{r.kind}</span>
                      <span
                        className={`rounded px-1 py-0.5 ${
                          r.entry.origin === 'user'
                            ? 'bg-amber-900/50 text-amber-300'
                            : 'bg-slate-700 text-slate-400'
                        }`}
                      >
                        {r.entry.origin === 'user' ? 'you typed it' : 'auto-captured'}
                      </span>
                      {r.redundant && (
                        <span
                          className="rounded bg-slate-700 px-1 py-0.5"
                          title="Your profile already produces this exact answer, so forgetting it changes nothing."
                        >
                          already in your profile
                        </span>
                      )}
                    </span>
                  </th>

                  <td className="py-1.5 pr-2 text-[11px] text-slate-300">
                    {editing === r.scopeKey ? (
                      <div className="flex items-start gap-1">
                        <textarea
                          value={editValue}
                          onChange={(e) => setEditValue(e.target.value)}
                          rows={2}
                          aria-label={`Answer for ${r.label}`}
                          className="flex-1 rounded border border-slate-600 bg-slate-900 px-2 py-1 text-[11px] text-slate-200"
                        />
                        <div className="flex flex-col gap-1">
                          <button
                            onClick={async () => {
                              await updateLearnedValue(r.scopeKey, editValue);
                              setEditing(null);
                              await reload();
                            }}
                            className="rounded bg-indigo-600 px-2 py-1 text-[10px] font-medium text-white hover:bg-indigo-500"
                          >
                            save
                          </button>
                          <button
                            onClick={() => setEditing(null)}
                            className="rounded border border-slate-600 px-2 py-1 text-[10px] text-slate-400"
                          >
                            cancel
                          </button>
                        </div>
                      </div>
                    ) : (
                      <span className="line-clamp-2">{r.entry.value}</span>
                    )}
                  </td>

                  <td className="py-1.5 pr-2 text-[10px] text-slate-500">
                    {r.adapterId === GLOBAL_SCOPE ? 'any site' : r.adapterId}
                  </td>
                  <td className="py-1.5 pr-2 text-right text-[10px] text-slate-500">
                    {r.entry.uses}
                  </td>
                  <td className="py-1.5 pr-2 text-right text-[10px] text-slate-500">
                    {new Date(r.entry.updatedAt).toLocaleDateString()}
                  </td>

                  <td className="py-1.5 text-right whitespace-nowrap">
                    <button
                      onClick={() => {
                        setEditing(r.scopeKey);
                        setEditValue(r.entry.value);
                      }}
                      className="text-[10px] text-indigo-400 hover:underline"
                      aria-label={`Edit answer for ${r.label}`}
                    >
                      edit
                    </button>
                    <button
                      onClick={async () => {
                        await deleteLearnedEntry(r.scopeKey);
                        await reload();
                      }}
                      className="ml-1.5 text-[10px] text-red-400 hover:underline"
                      aria-label={`Forget answer for ${r.label}`}
                    >
                      forget
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>

          {sorted.length > RENDER_CAP && (
            <p role="status" className="py-2 text-center text-[10px] text-slate-500">
              Showing the first {RENDER_CAP} of {sorted.length}. Narrow the filter to see the rest —
              “Forget all shown” still applies to all {sorted.length}.
            </p>
          )}
        </div>
      )}
    </div>
  );
}
