# Follow-up after v0.4.1

The Naukri detection follow-up covers delayed dialogs, editors using empty or plaintext-only contenteditable attributes, and a question changing while the page reuses its input. Detection refreshes on relevant text and attribute changes. A changed question discards the previous panel edit. Full name is no longer mapped to first name by the Naukri adapter.

The Naukri browser regression uses an intercepted page on a Naukri URL. It checks delayed dialog detection, filling, question replacement and preservation of a manually entered answer. It does not establish compatibility with every employer's live application chatbot. The user's logged-in Naukri DOM was unavailable during this change.

## Next priorities

1. Validate the logged-in Naukri question flow. Capture the DOM structure or a screenshot of a failing question if one remains. Cover unlabeled chatbot questions, radio choices, native dropdowns and small editable controls using observed markup.
2. Expand employer form coverage, including embedded frames, custom dropdowns and delayed resets. Keep each browser fixture tied to a specific observed failure.
3. Improve recovery and portability with a complete backup that includes documents, profiles, remembered answers and history. Resolve concurrent profile edits and recovery after closing the panel.
4. Complete narrow-panel, keyboard and screen-reader checks. Improve guidance when a job has no visible application questions yet.
5. Review AI drafts against résumé facts, test document formats and reconcile displayed usage with provider responses.
6. Improve the returning applicant's tracker experience, including application notes, follow-ups and resuming incomplete applications.

The earlier product and engineering review remains the broader backlog. These items require implementation and verification before a completion claim.

## Verification for v0.4.1

Type checking, lint, 409 unit tests, 19 Chromium tests, production build and manifest checks passed locally. The unpacked extension and local ZIP contain version 0.4.1. The local OpenAI key is excluded from the build.
