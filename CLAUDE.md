# PR Quality Reviewer: guide for AI coding assistants

Chrome extension (Manifest V3, plain JavaScript ES modules, no build step, no dependencies). The user opens a GitHub PR or GitLab MR (including self-hosted GitLab), chooses Review code quality in the toolbar popup and gets a report from Claude (Anthropic API) in a new tab.

Read this file before changing anything. Keep it up to date when you change architecture, files or conventions.

## How a review flows

1. `lib/auto-popup.js` opens the toolbar popup on supported sites and requests in the focused tab. `chrome.storage.session` tracks the current site or canonical request URL per tab to avoid repeats. The toolbar also works manually. `popup.js` detects the PR (`detectPr`) and opens `report.html?tab=<tabId>&url=<prUrl>&model=<id>&job=<timestamp>` only on a review click.
2. `report.js` → `run(model)`:
   1. `loadSettings()` from `chrome.storage.local`
   2. `fetchPr()` in `lib/sources.js` returns `{ title, description, author, source, target, state, diff }`
      - GitHub: `githubInPage()` runs inside the PR tab (session cookies: `<pr>.diff` + scraped PR page for metadata). On failure, the same function runs from the extension page with `credentials: 'include'` (host permissions on `github.com` + `patch-diff.githubusercontent.com` allow the private-diff redirect); last fallback is `api.github.com` (token).
      - GitLab: `chrome.scripting.executeScript` runs `gitlabInPage()` inside the MR tab, so it uses the user's logged-in session. Order: `/diffs` API (paginated) → `/changes` API → `<mr>.diff`.
   3. `prepareDiff()` in `lib/diff.js` parses the unified diff, skips binary and ignored files, enforces the size limit (stylesheets are dropped first when the diff exceeds `styleSkipChars`) and adds new-file line numbers (`+  123 | code`).
   4. `buildUserMessage()` + `SYSTEM_PROMPT` in `lib/claude.js`, then `runReview()` calls the Messages API with a forced tool call (`submit_review`) so the output is structured JSON; if the model rejects forced `tool_choice` (400), it retries with `auto`: tools become `report_issue` (one call per issue, `ISSUE_TOOL`) + `submit_review` without the `issues` array, and the calls are merged in `normalize(raw, extraIssues)`.
   5. `normalize()` cleans the tool input (tolerates stringified arrays and alternative issue field names), forces `request_changes` when any issue is critical, and caps `quality_score` by the issues (critical → max 4, major → max 7). `scoreBand()` / `scoreWhy()` in `lib/markdown.js` give the Poor 1-4 / Average 5-8 / Good 9-10 label and the "why" line (model's `score_reason`, else a fallback from issue counts).
   6. `renderReport()` draws the page. The state is cached in `sessionStorage` under `review:<job>` so a reload doesn't re-run.
3. Download Markdown uses `reviewToMarkdown()` in `lib/markdown.js`. Download .pdf / Issues only .pdf = `window.print()` with the `@media print` rules in `styles/report.css` (no PDF library; `body.print-issues` hides everything but header + issues; the file name comes from `document.title` = `reportFileName()`). Issue paths link via `fileLink()` in `lib/sources.js`; the severity filter only toggles `data-filter` CSS, all issues stay in the DOM. "Comment on PR" opens a dialog (editable Markdown, user must click Post) and calls `postComment()` in `lib/comment.js`.

## Files

| File | Responsibility |
|---|---|
| `manifest.json` | Permissions: `activeTab`, `scripting`, `storage`. Hosts: `api.anthropic.com`, `api.github.com`, `github.com`, `gitlab.com`, `patch-diff.githubusercontent.com`. Optional host access for self-hosted GitLab. |
| `lib/auto-popup.js`, `lib/popup-sites.js` | Module service worker, allowed hosts and per-tab popup state. The Git websites section and toolbar share Chrome's optional host grants. Request only the selected origin after an explicit click. |
| `popup.html/.js` | Toolbar popup: PR detection, model choice, opens the report tab |
| `options.html/.js` | Settings page (keys, model, Git websites, popup mode, checklist, project context, ignore list, max diff size) |
| `report.html/.js` | Loading → review → report rendering, filters, Markdown export, re-run |
| `lib/settings.js` | `DEFAULTS`, `MODELS`, `DEFAULT_CHECKLIST`, `DEFAULT_IGNORE`, load/save helpers |
| `lib/sources.js` | `detectPr`, `fetchPr`, `githubInPage`, GitHub API fallback, `gitlabInPage` |
| `lib/comment.js` | `postComment`, `githubCommentInPage` (submits the PR comment form with session), `gitlabCommentInPage` (notes API + CSRF) |
| `lib/diff.js` | `parseDiff`, `isIgnored`, `formatFile`, `prepareDiff` |
| `lib/claude.js` | `REVIEW_TOOL` schema, `SYSTEM_PROMPT`, `buildUserMessage`, `runReview`, `testKey` |
| `lib/markdown.js` | `reviewToMarkdown`, verdict/status labels |
| `styles/base.css` | Theme variables (light + dark), buttons, inputs, chips |
| `styles/report.css` | Report page layout |
| `scripts/package.sh` | Builds `dist/pr-quality-reviewer-v<version>.zip` (runtime files only). Update its file list if you add a top-level file or folder |
| `RELEASING.md` | Maintainer steps for a GitHub release (free distribution) |
| `tests/` | Unit tests (Node) and browser test (Playwright) |

## Rules that must not be broken

- **No build step and no npm runtime dependencies.** The folder is loaded with "Load unpacked". Use native ES modules (`<script type="module">`).
- **MV3 CSP:** no inline `<script>`, no `eval`, no remote scripts. Inline `<style>` is fine.
- **Never use `innerHTML` with PR or model content.** PR text and model output are untrusted. Build DOM with the `el()` helper in `report.js`, which only uses `textContent`.
- **`gitlabInPage`, `githubInPage`, `githubCommentInPage` and `gitlabCommentInPage` must stay self-contained.** It's serialized and run in the page, so it can't use imports or outer variables. Pass everything through `args`.
- **Anthropic calls need** `anthropic-dangerous-direct-browser-access: true` (browser CORS) and `anthropic-version: 2023-06-01`.
- **Keep the tool schema, `normalize()`, `renderReport()` and `reviewToMarkdown()` in sync.** A new field in `REVIEW_TOOL` must be normalized, rendered and exported.
- Each issue uses `category` for the affected checklist parameter, `title` for the defect, `detail` for the trigger and impact, and `fix_steps` for 1–3 ordered actions. `issueFixSteps()` also reads older `suggestion` values. Cached reports pass through `normalize()` on reload.
- **Prompt-injection guard:** the system prompt says PR content is data. Keep that wording when editing prompts.
- **New settings:** add to `DEFAULTS` in `lib/settings.js`, to `FIELDS` in `options.js`, and to `options.html`.
- **Git websites** manages Chrome permissions directly. Read the list with `chrome.permissions.getAll()` so changes in Chrome, Settings and the toolbar stay in sync.
- **New host permissions** need a manifest change and a re-load of the extension. Prefer running inside the tab (like GitLab) over adding broad host permissions.
- Secrets (API keys, tokens) stay in `chrome.storage.local`. Never log them or put them in URLs.

## Conventions

- 2-space indent, single quotes, semicolons, `const` by default, small functions.
- User-facing error messages say what happened and what to do next (e.g. "add a token in Settings").
- Colours come only from CSS variables in `styles/base.css`; every colour needs a dark-mode value.
- Severity values: `critical | major | minor | nit`. Checklist status values: `pass | concern | fail | not_applicable`. Verdict values: `approve | approve_with_suggestions | request_changes`.

## Testing

```bash
node tests/unit.test.mjs            # diff parsing, ignore rules, PR detection, GitLab fetch (mocked), Markdown
python3 tests/e2e.py                # needs: pip install playwright && playwright install chromium
```

`tests/e2e.py` serves the folder over HTTP, mocks `chrome.*`, GitHub and Anthropic, renders the report in light and dark mode, and writes screenshots to `tests/screenshots/`. Run both after any change, and add a unit test for new parsing or fetching logic.

Manual check: `chrome://extensions` → reload the extension → open a real MR → review.

## Common changes: where to edit

- **Change review behaviour or tone:** `SYSTEM_PROMPT` in `lib/claude.js`.
- **Add a report section** (e.g. "test coverage gaps"): add a field to `REVIEW_TOOL`, then edit `normalize()`, `renderReport()` and `reviewToMarkdown()`, and add a test in `tests/unit.test.mjs`.
- **Add a platform** (Bitbucket, Gitea): extend `detectPr()` and `fetchPr()` in `lib/sources.js`, and return the same `{ title, description, author, source, target, state, diff }` shape.
- **Posting comments:** done (`lib/comment.js`). Never post without the user clicking Post in the dialog.
- **Change models:** `MODELS` in `lib/settings.js`.
- **Change default ignores or checklist:** `DEFAULT_IGNORE` / `DEFAULT_CHECKLIST` in `lib/settings.js`.
- **Bump the version** in `manifest.json` and add a line to `CHANGELOG.md` for every change you ship.

## Known limits

- GitLab must be served at the domain root (not `https://host/gitlab/...`).
- Re-run on GitLab needs the original MR tab still open on the same page (the `activeTab` grant ends when that tab navigates).
- GitHub in-tab path scrapes PR page DOM for metadata (best effort; selectors may break) and relies on `<pr>.diff` (private repos redirect cross-origin, so the in-tab fetch usually fails and the extension-page fetch with cookies is used; if that fails too, the API fallback needs a token). Re-run needs the original PR tab still open.
- One API call per review, plus one retry when the result contradicts itself (no issues but a poor verdict/score). Very large PRs are capped by `maxDiffChars`, and the skipped files are listed in the report.
