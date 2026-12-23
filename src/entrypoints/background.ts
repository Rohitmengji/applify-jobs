import { notifyEdit } from '@/core/messages';
import { fillContext, rememberEdit } from '@/core/storage/answerMemory';
import { defineBackground } from 'wxt/utils/define-background';
import { getProfile } from '@/core/storage/profileStore';

import { blockedSignals, isSensitiveLabel } from '@/core/engine/policy';
import {
  mapFieldsWithLLM,
  draftAnswerWithLLM,
  extractResumeWithLLM,
  generateCoverLetter,
  tailorResumeWithLLM,
  testLLM,
} from '@/core/llm/client';
import { findAnswer } from '@/core/llm/answerBank';
import type { ToBackground, FromBackground } from '@/core/messages';

// IMPLEMENTATION.md §16 — orchestrator + the ONLY context that talks to the LLM,
// so API keys never enter a web page. Also wires the toolbar icon to the side panel.

const HANDLED = new Set<ToBackground['type']>([
  'GET_PROFILE',
  'LLM_MAP_FIELDS',
  'LLM_DRAFT_ANSWER',
  'LLM_EXTRACT_RESUME',
  'LLM_COVER_LETTER',
  'LLM_TAILOR_RESUME',
  'LLM_TEST',
  'CAPTURE_TAB',
]);

export default defineBackground(() => {
  // Open the side panel when the toolbar icon is clicked.
  // Absent on older Chrome; the user can still open the panel from the context menu.
  chrome.sidePanel?.setPanelBehavior?.({ openPanelOnActionClick: true }).catch(() => {});

  // Prune app tracker entries older than 1 year on startup (non-blocking, best-effort).
  // A failed prune costs disk, not correctness, and retries on the next startup.
  import('@/core/storage/appTracker').then((m) => m.pruneOldApplications()).catch(() => {});

  // --- Service worker keep-alive for long LLM calls ---
  // MV3 service workers are killed after 30s of inactivity. LLM calls (résumé tailoring,
  // cover letters) can take 15-60s. Arm a periodic alarm while an LLM call is in flight
  // so Chrome doesn't terminate us mid-request.
  const KEEPALIVE_ALARM = 'sw-keepalive';
  let inflightLLM = 0;
  function armKeepAlive() {
    inflightLLM++;
    if (inflightLLM === 1) {
      chrome.alarms.create(KEEPALIVE_ALARM, { periodInMinutes: 0.4 }); // ~24s ping
    }
  }
  function disarmKeepAlive() {
    inflightLLM = Math.max(0, inflightLLM - 1);
    if (inflightLLM === 0) {
      // Nothing to recover: a stale keep-alive alarm only wakes an idle worker.
      chrome.alarms.clear(KEEPALIVE_ALARM).catch(() => {});
    }
  }
  chrome.alarms.onAlarm.addListener((alarm) => {
    if (alarm.name === KEEPALIVE_ALARM) {
      // no-op — the alarm firing keeps the service worker alive
    }
  });

  chrome.commands.onCommand.addListener((command, tab) => {
    if (command === 'fill-page' && tab?.windowId != null)
      void chrome.sidePanel.open({ windowId: tab.windowId });
  });
  // Only extension pages and the worker can access storage containing credentials.
  void chrome.storage.local.setAccessLevel?.({ accessLevel: 'TRUSTED_CONTEXTS' });
  chrome.runtime.onMessage.addListener((msg, sender, respond) => {
    if (msg?.type === 'GET_PANEL_PREFERENCES') {
      void chrome.storage.local
        .get(['rememberEdits', 'llmApiKey', 'llmProvider'])
        .then((s) =>
          respond({
            rememberEdits: s.rememberEdits === true,
            providerReady: !!s.llmApiKey || s.llmProvider === 'ollama',
          }),
        )
        .catch(() => respond({ rememberEdits: false, providerReady: false }));
      return true;
    }
    if (msg?.type === 'GET_FILL_CONTEXT') {
      void fillContext(sender.url)
        .then(respond)
        .catch(() => respond(null));
      return true;
    }
    if (msg?.type === 'REMEMBER_EDIT') {
      void rememberEdit(msg.key, msg.value)
        .then((saved) => {
          respond({ saved });
          if (saved && sender.tab?.id) void notifyEdit(sender.tab.id, msg.uid);
        })
        .catch(() => respond({ saved: false }));
      return true;
    }
    return false;
  });

  chrome.runtime.onMessage.addListener((msg, sender) => {
    if (msg?.type === 'DETECTED' && sender.tab?.id) {
      const count = (msg.fields as unknown[])?.length ?? 0;
      const text = count > 0 ? String(count) : '';
      // Badge writes race tab teardown; a lost badge is cosmetic and self-corrects.
      chrome.action.setBadgeText({ text, tabId: sender.tab.id }).catch(() => {});
      chrome.action
        .setBadgeBackgroundColor({
          color: count > 0 ? '#6d28d9' : '#9ca3af',
          tabId: sender.tab.id,
        })
        // Cosmetic, same as above.
        .catch(() => {});
    }
    // Don't return true — don't hold the channel open for broadcasts
  });

  // Clear badge when switching to a tab without detected fields
  chrome.tabs.onActivated.addListener(async ({ tabId }) => {
    const text = await chrome.action.getBadgeText({ tabId }).catch(() => '');
    // Cosmetic, and the tab may already be gone.
    if (!text) chrome.action.setBadgeText({ text: '' }).catch(() => {});
  });

  chrome.runtime.onMessage.addListener((msg: ToBackground, _sender, sendResponse) => {
    // Ignore broadcasts meant for the side panel (DETECTED/STATUS/FIELD_FILLED) so we
    // don't hold the message channel open for messages we never answer.
    if (_sender?.tab && !_sender.url?.startsWith('chrome-extension://')) return false;
    if (!msg || !HANDLED.has(msg.type)) return false;

    // Keep service worker alive during LLM calls
    const isLLM = msg.type.startsWith('LLM_');
    if (isLLM) armKeepAlive();

    (async () => {
      switch (msg.type) {
        case 'GET_PROFILE': {
          const profile = await getProfile();
          sendResponse({ type: 'PROFILE', profile } satisfies FromBackground);
          break;
        }
        case 'LLM_TEST': {
          const profile = await getProfile();
          if (!profile.settings.llmEnabled) {
            sendResponse({
              type: 'LLM_TEST_RESULT',
              ok: false,
              provider: '(disabled)',
              model: '(disabled)',
              error: 'AI assist is turned off — enable it in Settings.',
            } satisfies FromBackground);
            break;
          }
          sendResponse({ type: 'LLM_TEST_RESULT', ...(await testLLM()) } satisfies FromBackground);
          break;
        }
        case 'CAPTURE_TAB': {
          let dataUrl: string | null = null;
          try {
            // Try 1: explicit window ID (most reliable in MV3 with side panel)
            const [tab] = await chrome.tabs.query({ active: true, lastFocusedWindow: true });
            const windowId = tab?.windowId;
            if (windowId) {
              dataUrl = await chrome.tabs.captureVisibleTab(windowId, {
                format: 'png',
                quality: 80,
              });
            }
          } catch {
            // Try 2: without window ID
            try {
              dataUrl = await chrome.tabs.captureVisibleTab(undefined as unknown as number, {
                format: 'png',
                quality: 80,
              });
            } catch {
              // Try 3: current window
              try {
                const win = await chrome.windows.getCurrent();
                if (win?.id) {
                  dataUrl = await chrome.tabs.captureVisibleTab(win.id, {
                    format: 'png',
                    quality: 80,
                  });
                }
              } catch {
                // All attempts failed — user will use upload
              }
            }
          }
          sendResponse({ type: 'CAPTURE_TAB_RESULT', dataUrl } satisfies FromBackground);
          break;
        }
        case 'LLM_MAP_FIELDS': {
          const profile = await getProfile();
          let mappings: { uid: string; key: string | null; confidence: number }[] = [];
          if (profile.settings.llmEnabled) {
            // Guard the network call so a failure (no key, non-2xx, offline) resolves
            // the channel with an empty result instead of hanging the side panel (#21).
            try {
              const safe = msg.unresolved.filter(
                (f) => f.signals && !blockedSignals(f.signals as object),
              );
              if (safe.length) mappings = await mapFieldsWithLLM(safe, profile);
            } catch (e) {
              console.warn('LLM field mapping failed', e);
            }
          }
          sendResponse({ type: 'LLM_MAP_RESULT', mappings } satisfies FromBackground);
          break;
        }
        case 'LLM_DRAFT_ANSWER': {
          const profile = await getProfile();
          if (isSensitiveLabel(msg.question)) {
            sendResponse({
              type: 'LLM_DRAFT_RESULT',
              uid: msg.uid,
              answer: '',
              source: 'none',
              error: 'Answer this question directly on the application.',
            });
            break;
          }
          // Resolution order (§20): answer bank (threshold 0.4) → learned store → LLM → blank.
          // Lower threshold (0.4 vs default 0.5) catches more bank hits, reducing LLM calls
          // for repeat applicants where label wording varies slightly across ATSes.
          const saved = findAnswer(msg.question, profile.answerBank, 0.4);
          let answer = saved?.answer ?? '';
          let source: 'answerBank' | 'llm' | 'none' = saved ? 'answerBank' : 'none';
          let error: string | undefined;
          if (!answer && !profile.settings.llmEnabled) {
            error = 'AI assist is disabled in Settings.';
          }
          if (!answer && profile.settings.llmEnabled) {
            try {
              answer = await draftAnswerWithLLM(msg.question, profile);
              if (!answer) error = 'The AI returned an empty answer — try again.';
              if (answer) {
                source = 'llm';
              }
            } catch (e) {
              error = e instanceof Error ? e.message : String(e);
              console.warn('LLM draft failed', e);
            }
          }
          sendResponse({
            type: 'LLM_DRAFT_RESULT',
            uid: msg.uid,
            answer,
            source,
            error,
          } satisfies FromBackground);
          break;
        }
        case 'LLM_EXTRACT_RESUME': {
          const profile = await getProfile();
          let data: unknown = null;
          let error: string | undefined;
          if (profile.settings.llmEnabled) {
            try {
              data = await extractResumeWithLLM(msg.text);
            } catch (e) {
              error = String(e);
              console.warn('LLM résumé extraction failed', e);
            }
          } else {
            error = 'AI assist is disabled in settings';
          }
          sendResponse({ type: 'LLM_EXTRACT_RESULT', data, error } satisfies FromBackground);
          break;
        }
        case 'LLM_COVER_LETTER': {
          const profile = await getProfile();
          let text = '';
          let error: string | undefined;
          if (profile.settings.llmEnabled) {
            try {
              text = await generateCoverLetter(profile, {
                company: msg.company,
                role: msg.role,
                description: msg.description,
              });
            } catch (e) {
              error = String(e);
              console.warn('Cover letter generation failed', e);
            }
          } else {
            error = 'AI assist is disabled in settings';
          }
          sendResponse({ type: 'LLM_COVER_LETTER_RESULT', text, error } satisfies FromBackground);
          break;
        }
        case 'LLM_TAILOR_RESUME': {
          const profile = await getProfile();
          let data: unknown = null;
          let error: string | undefined;
          if (profile.settings.llmEnabled) {
            try {
              data = await tailorResumeWithLLM(profile, msg.jobInfo, msg.baseText);
            } catch (e) {
              error = String(e);
              console.warn('Résumé tailoring failed', e);
            }
          } else {
            error = 'AI assist is disabled in settings';
          }
          sendResponse({ type: 'LLM_TAILOR_RESULT', data, error } satisfies FromBackground);
          break;
        }
      }
    })()
      .catch((e) => {
        // Never leave the channel open on an unexpected throw — the caller would hang
        // forever (or reject with an opaque port error) with no idea what went wrong.
        const message = e instanceof Error ? e.message : String(e);
        console.warn('background handler failed', msg.type, e);
        if (msg.type === 'LLM_DRAFT_ANSWER') {
          sendResponse({
            type: 'LLM_DRAFT_RESULT',
            uid: msg.uid,
            answer: '',
            source: 'none',
            error: message,
          } satisfies FromBackground);
        }
      })
      .finally(() => {
        if (isLLM) disarmKeepAlive();
      });
    return true; // keep the channel open for the async sendResponse
  });
});
