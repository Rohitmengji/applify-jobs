# OneClick Apply — Installation & Setup Guide

## Prerequisites

- **Google Chrome** (v120+) or any Chromium-based browser (Edge, Brave, Arc)
- **Node.js** v20+ (only if building from source)
- **pnpm** package manager (only if building from source)

---

## Option A: Install from Pre-built Package (Recommended)

1. Download the latest `.zip` release.
2. Unzip to a folder on your machine (e.g., `~/Extensions/oneclick-apply`).
3. Open Chrome → navigate to `chrome://extensions`.
4. Enable **Developer mode** (toggle in the top-right corner).
5. Click **"Load unpacked"** → select the unzipped folder (the one containing `manifest.json`).
6. The OneClick Apply icon appears in your toolbar. Pin it for quick access.

---

## Option B: Build from Source

```bash
# 1. Clone the repository
git clone <repo-url> oneclick-apply
cd oneclick-apply

# 2. Install dependencies (requires pnpm)
corepack enable
pnpm install

# 3. Build the extension
pnpm build

# 4. Load in Chrome
#    Navigate to chrome://extensions → Enable Developer mode
#    Click "Load unpacked" → select the .output/chrome-mv3 folder
```

---

## First-Time Setup

### Step 1: Open the Options Page

- Click the OneClick Apply icon in your toolbar.
- Or right-click the icon → **Options**.
- Or navigate to `chrome-extension://<extension-id>/options.html`.

### Step 2: Fill Your Profile

Complete at least these sections:

- **Personal** — First name, last name, email, phone
- **Links** — LinkedIn, GitHub, portfolio
- **Work Auth** — Visa status, work authorization
- **Documents** — Upload your résumé (PDF)

### Step 3: Configure AI (Optional)

The extension works fully without AI — adapters and the heuristic matcher handle the fill.
AI only adds answer drafting, résumé extraction, cover letters and mapping for fields the
matcher could not place.

Go to the **Settings** tab:

1. Choose a provider and enter your key. For OpenAI, you can also select **Import OpenAI key** and choose a local .env file containing OpenAIKey or OPENAI_API_KEY. Local Ollama needs no key.
2. Turn on **Enable AI assist** and click **Save profile**.
3. **Test AI connection** sends a request that may incur a provider charge.

### Step 4. Review an application

1. Open an application and the extension panel. Click **Detect** to refresh.
2. Optionally enable **Remember my answers on this device**. Type directly into the application or edit the preview. Training lets you review, edit or forget remembered answers.
3. Review proposed answers. Choose a résumé only if the identified destination is correct.
4. Select **Fill reviewed fields**. Check the result and complete sensitive questions on the page. Continue to each step and submit yourself.

---

## Keeping AI costs down

Your key, your bill — so the extension is built to call as little as possible:

- Deterministic matching runs first; the model is only asked about what is left over.
- Field mappings are cached for 30 days, and answers you have given before are reused from
  the answer bank rather than re-drafted.
- A rate limiter (20 calls/minute) and a daily budget (500 calls/day) cap runaway usage.
- **Settings → AI usage** shows your local call and token counts.

Set a spending cap on the provider side as well — it is the only limit the extension cannot
enforce for you.

---

## Adding Your Own API Key

See the full step-by-step guide: [API_KEY_GUIDE.md](./API_KEY_GUIDE.md)

**Quick version:**

1. Go to **Settings** tab in the extension.
2. Under "AI provider", select OpenAI or Anthropic.
3. Paste your API key.
4. That's it — your own key is used for all AI features.

---

## Troubleshooting

| Problem                                | Solution                                                     |
| -------------------------------------- | ------------------------------------------------------------ |
| Extension not showing in toolbar       | Click the puzzle icon → pin OneClick Apply                   |
| "No API key configured" error          | Add your own key in Settings, or use a local Ollama instance |
| Fields not detected                    | Refresh the page, then click Detect again                    |
| Side panel won't open                  | Right-click toolbar icon → "Open side panel"                 |
| Extension disabled after Chrome update | Go to chrome://extensions → re-enable it                     |

---

## Keyboard Shortcut

**Ctrl+Shift+F** (Mac: **Cmd+Shift+F**) — Open the application review panel.

---

## Privacy & Security

- Profile data and keys are stored locally without separate extension encryption. Protect access to your browser profile.
- Fills share the selected answers with the application page. AI actions can send questions, job details, profile information and résumé text to the chosen provider.
- The extension **never auto-submits** any form.
