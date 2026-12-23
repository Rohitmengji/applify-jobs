# Chrome Web Store listing — OneClick Apply

## Name

OneClick Apply — Job Application Autofill

## Summary (≤132 chars)

Review job application answers, remember repeated questions locally and choose what to fill. You submit each application.

## Category

Productivity

## Single-purpose description (required by review)

OneClick Apply fills job-application form fields — personal details, work history, education,
skills, and common screening questions — across major Applicant Tracking Systems, so a job
seeker doesn't re-type the same information on every application. The user reviews every field
in a side panel and submits the form themselves; the extension never submits.

## Detailed description

Review suggestions for contact details, links and recurring application questions. Choose a résumé for a clearly identified upload field. Continue and submit on the employer’s page yourself.

- Enable local answer memory to reuse your manual edits for matching questions in the same profile. Review and delete entries in Training.
- Answer consent, salary, eligibility and sensitive disclosure questions yourself.
- Optional AI actions use your configured provider and can send relevant job details, questions and profile or résumé information.

You stay in control of every application.

## Screenshots to capture (1280×800)

1. Side panel review table on a Greenhouse form — fields filled with source badges.
2. The "N required fields still empty" + "3 experience rows filled" summary.
3. A Workday multi-step form mid-fill, panel showing "Run to review."
4. Options → Training page (answer 42 common questions once).
5. Options → Analytics (applications filled, time saved).

## Notes

- Version is set in `wxt.config.ts`. Bump before each submission.
- Build the upload artifact with `pnpm zip` (produces the store zip from `.output`).
