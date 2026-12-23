# Follow-up after v0.5.0

See [UI review](UI_UX_AUDIT.md) for the completed pass. The following checks still need additional evidence or separate work.

1. Compare the Naukri simulations with a logged-in employer questionnaire. Prioritize custom choice chips, reused unlabeled inputs and embedded frames. Keep personal answers out of fixture data.
2. Check the native Chrome panel with a screen reader and browser zoom. The automated layout checks use extension documents at controlled viewport sizes and CSS zoom.
3. Check actual provider output for grounding with a consenting test profile. Automated provider responses are mocked.
4. Extend profile backup to include documents and history with explicit export choices. Resolve concurrent edits from multiple open profile editors.

## Earlier Naukri work in v0.4.1

The Naukri detection follow-up covers delayed dialogs, editors using empty or plaintext-only contenteditable attributes, and a question changing while the page reuses its input. Detection refreshes on relevant text and attribute changes. A changed question discards the previous panel edit. Full name is no longer mapped to first name by the Naukri adapter.

The Naukri browser regression uses an intercepted page on a Naukri URL. It checks delayed dialog detection, filling, question replacement and preservation of a manually entered answer. It does not establish compatibility with every employer's live application chatbot. The user's logged-in Naukri DOM was unavailable during this change.
