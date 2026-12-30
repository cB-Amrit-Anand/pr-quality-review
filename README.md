# PR Quality Reviewer (Chrome extension)

Open a GitHub pull request or GitLab merge request (including self-hosted GitLab) and choose **Review code quality** in the toolbar popup. The report opens in a new tab. The review runs on Claude using your own Anthropic API key.

## Prerequisites

You need:

- **Google Chrome** (a recent version; the extension uses Manifest V3). Other Chromium browsers may work but are untested.
- **An Anthropic API key** from [console.anthropic.com](https://console.anthropic.com) (Settings → API keys). The API is billed separately from a Claude.ai subscription, so add credit or a payment method there. A typical review costs a few cents to a few dollars depending on the model and the PR size.
- **A GitHub or GitLab account** that can open the pull request or merge request you want reviewed, and that you are **logged in to in Chrome**. Posting a comment also needs permission to comment on that PR/MR.
- *(Optional)* a **GitHub token** with read-only *Pull requests* and *Contents* access. It is only a fallback for private GitHub repos if reading through your logged-in session fails. A token with write access to pull requests lets the extension post comments through the API.
- *(Optional)* a **GitLab token** (`read_api`, plus `api` to post comments). Usually not needed.

## Install from a GitHub release

1. Go to the project's **Releases** page on GitHub and download `pr-quality-reviewer-vX.Y.Z.zip` from the latest release (under **Assets**).
2. Unzip it into a folder you will keep, for example `~/Extensions/` (macOS/Linux) or `C:\Extensions\` (Windows). You get a `pr-quality-reviewer` folder. **Chrome loads the extension from this folder, so don't move or delete it** afterwards.
3. Open `chrome://extensions` in Chrome.
4. Turn on **Developer mode** (toggle at the top right).
5. Click **Load unpacked** and select the `pr-quality-reviewer` folder (the one that contains `manifest.json`).
6. Chrome lists **PR Quality Reviewer** and may show a permissions summary. Pin it: click the puzzle-piece icon in the toolbar, then the pin next to the extension.
7. Continue with **Set up** below.

### Update to a new version

1. Download the new zip from the Releases page and unzip it.
2. Copy its contents **over the same folder you installed from** (same path). Keep the path unchanged: Chrome ties your saved API key and settings to the folder location, and a new location is treated as a new extension.
3. Open `chrome://extensions` and click the reload icon on **PR Quality Reviewer**.

### Uninstall

`chrome://extensions` → **Remove** on PR Quality Reviewer. This also deletes the stored API key and settings. Then delete the folder.

### Troubleshooting

| Problem | What to do |
|---|---|
| **Load unpacked** is missing | Turn on **Developer mode** first. |
| "Manifest file is missing or unreadable" | You selected the wrong folder. Select the folder that directly contains `manifest.json`, not the zip or its parent. |
| Chrome says developer-mode extensions are risky | Expected for extensions not from the Chrome Web Store. You can dismiss it. |
| "Add your Anthropic API key in Settings first" | Open **Options** and paste your key, then **Save settings**. |
| GitHub 404 on a private repo | Log in to GitHub in Chrome and start the review from the PR tab. If it still fails, add a GitHub token in Settings. |
| Could not change site access after an update | In `chrome://extensions`, keep **Developer mode** on and reload **PR Quality Reviewer**. Reopen the toolbar on the merge request and try **Enable automatic popups** again. If Chrome still refuses, open **Git websites** and check the error when you click **Add website**. Manual reviews remain available. |
| Re-run or Comment says the tab is no longer available | Open the PR/MR page in a tab and start again from the extension button. |

## Install for development

1. Clone or download this repository.
2. Open `chrome://extensions`, turn on **Developer mode**, click **Load unpacked** and select this folder.
3. After editing code, click the reload icon on the extension.

Extra tools for developers: Node.js 18 or newer for `npm test`. Python 3 with Playwright (`pip install playwright && playwright install chromium`) only for the browser test.

## Set up

Right-click the extension icon and choose **Options**, or click ⚙ in the popup:

- **Anthropic API key**: required. Click **Test key** to check it.
- **Default model**: Sonnet 5.5 is the default. Haiku 5.5 is the fastest and cheapest; Opus 5.5 is the most thorough.
- **GitHub token**: only for private GitHub repos. Use a fine-grained token with read-only *Pull requests* and *Contents* access.
- **GitLab token**: usually not needed. The extension reads the MR through your logged-in GitLab session in that tab. Add a `read_api` token only if that fails.
- **Git websites** lists the built-in sites and self-hosted GitLab sites with access. Paste your GitLab URL, click **Add website** and allow access in Chrome. **Remove** revokes access for that site immediately. You can still open the reviewer manually.
- **Open the reviewer automatically** controls when the popup appears. By default it opens on your first visit to GitHub or GitLab in a tab and on each new pull or merge request. Select **Only on pull and merge requests** or **Never** to limit it.
- **Review checklist**: your criteria (code quality, reusability and so on). The report scores each line.
- **Project context**: stack, conventions and shared utilities you want the reviewer to enforce.
- **Files to skip / max diff size**: lock files, minified files, build output and binaries are skipped by default.

Click **Save settings**.

## Use

1. Open a PR/MR page, e.g. `https://gitlab.yourcompany.in/group/project/-/merge_requests/42` or `https://github.com/org/repo/pull/7`.
2. The popup opens automatically on github.com and gitlab.com in Chrome 127 or later. You can also click the toolbar icon at any time. Pick a model if you want and click **Review code quality**. Opening the popup alone sends no review request.
3. The report opens in a new tab with:
   - verdict (approve / approve with suggestions / request changes) and a 1–10 quality score
   - a plain-English summary of what the PR does, with the main changes grouped by area
   - your checklist, each item marked pass / concern / fail
   - issues by severity with the affected checklist parameter, file and line, a short description of the impact and numbered steps to fix it
   - strengths, questions for the author, and the list of reviewed and skipped files
4. **Download** has the full report as PDF, an issues-only PDF, or Markdown. **Comment on PR** previews and posts the review as a PR or MR comment. **Re-run** reviews again, optionally with another model.

Keep the MR tab open on the same page while the review runs. For GitLab, the extension reads the MR from that tab.

For **self-hosted GitLab**, open the site, click the toolbar icon and select **Git websites**. The website address is filled in for you. Choose **Add website** and allow access to that site in Chrome. You can also enable automatic popups from the toolbar on a merge request.

## Notes

- **Privacy**: the diff, title and description go from your browser to the Anthropic API only. Keys are stored in Chrome's local extension storage on this computer. Don't use this on repositories whose contracts forbid sending code to an outside API.
- **Large PRs**: anything above the size limit is listed as "not reviewed" in the report. Raise the limit in Settings if needed, at higher cost and time.
- **GitLab under a sub-path** (e.g. `https://host/gitlab/...`) isn't supported; GitLab must be at the root of its domain.
- AI reviews can be wrong. Treat the report as a first pass, not an approval.

## Files

```
manifest.json      extension manifest (MV3)
popup.html/.js     toolbar popup
options.html/.js   settings page
report.html/.js    review report page
lib/sources.js     GitHub / GitLab PR detection and diff fetching
lib/diff.js        diff parsing, file filtering, line numbering
lib/claude.js      Anthropic API call and review schema
lib/comment.js     posting the review as a PR/MR comment
lib/markdown.js    Markdown export
lib/settings.js    defaults and storage
lib/auto-popup.js  service worker for automatic toolbar popups
lib/popup-sites.js eligible sites and optional GitLab permissions
styles/            CSS
icons/             icons
tests/             unit tests (node) and browser test (playwright)
scripts/package.sh builds the release zip (see RELEASING.md)
RELEASING.md       how to publish a GitHub release
CLAUDE.md          architecture and rules for AI code editors (Claude Code)
AGENTS.md          pointer to CLAUDE.md for Cursor, Copilot and others
CHANGELOG.md       version history
```

## Making changes with an AI code editor

Open this folder in your editor. `CLAUDE.md` / `AGENTS.md` explain the architecture, the rules that must not be broken, and which file to edit for common changes. After any change:

```bash
npm test                 # or: node tests/unit.test.mjs
npm run test:e2e         # needs: pip install playwright && playwright install chromium
```

Then reload the extension in `chrome://extensions`.
