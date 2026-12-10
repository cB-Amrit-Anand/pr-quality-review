# Changelog

## 1.5.2 (2026-12-10)

- Fix: some reviews showed "No issues found" with a low score. Nested lists that the model returned as a JSON string (e.g. `issues`) were being dropped; they are now parsed. If a review is still self-contradictory after the automatic retry, the report and Markdown now say it is unreliable and suggest a re-run, instead of showing a green "No issues found".

## 1.5.1 (2026-12-10)

- Removed the "Copy as Markdown" button ("Copy and open PR" in the comment dialog remains).
- Top bar reorganised: a Download menu (Full report .pdf, Issues only .pdf, Markdown .md), the primary Comment on PR button, then model picker and Re-run.
- Fix: GitLab issue links went to "page not found". They now open the MR's Changes page at the file (anchor is the sha1 of the path) instead of the source branch, which fails for deleted branches and forks.

## 1.5.0 (2026-12-10)

- Issue file paths are links: GitHub opens the file and line in the PR's "Files changed" view, GitLab opens it on the source branch.
- Severity explained: hover the chips and filters, and a legend under the issues says what Critical / Major / Minor / Nit mean.
- New "Issues only .pdf" button (prints only the header and all issues, ignoring the active filter).
- PDF file name is now "<project> - <developer> - <PR id>".

## 1.4.0 (2026-12-10)

- CSS/SCSS/SASS/LESS files are reviewed normally, but skipped when the whole reviewable diff is larger than the new Settings value "Skip CSS/SCSS when the diff is larger than" (default 150,000 characters; 0 = never skip). Skipped files are listed in the report.

## 1.3.4 (2026-12-10)

- Fix: large PRs hit the output limit and came back with an empty issue list. Output limit raised to 32,000 tokens (falls back to 16,000 if the model refuses), `issues` now comes first in the tool schema so a cut-off loses the optional sections instead, the prompt asks for a compact answer (max 15 issues), and a cut-off review with no issues is re-run once.

## 1.3.3 (2026-12-10)

- Default maximum diff size raised from 150,000 to 600,000 characters, so large PRs are reviewed in full. Saved Settings values are not changed.

## 1.3.2 (2026-12-10)

- Fix: a review that said "request changes" / low score but listed no issues is now detected and re-run once with a note, so first run and re-run agree. Prompt now has a scoring scale and a consistency rule.
- Score tooltip explains the 1-10 scale.
- Report shows a warning with the Settings hint when files were skipped for the diff size limit.

## 1.3.1 (2026-12-10)

- Fix: "Post to PR" failed with "No tab with id" when the original PR tab was closed or stale. It now falls back to another open github.com tab (or the PR tab found by URL), and the error tells you to open the PR and click Post again.

## 1.3.0 (2026-12-10)

- New "Download .pdf" button: opens the print dialog with a print-ready light layout; choose "Save as PDF".
- New "Comment on PR" button: previews and lets you edit the review, then posts it as a PR/MR comment after you confirm. GitHub uses a token if set, otherwise your logged-in session from the PR tab; GitLab uses the session (CSRF) or token. "Copy and open PR" is the fallback.

## 1.2.1 (2026-12-10)

- Fix: models that reject a forced tool call now work. The review request retries with tool_choice auto and an explicit instruction to call submit_review.

## 1.2.0 (2026-12-10)

- GitHub private repos without a token: if the in-tab read fails (cross-origin redirect of the private diff), the extension page fetches the PR with the user's GitHub cookies. Adds host permissions for `github.com` and `patch-diff.githubusercontent.com` (re-load the extension and accept the new permissions).

## 1.1.0 (2026-12-10)

- GitHub PRs are now read from the open tab with the user's logged-in session (like GitLab), so private repos work without a token. Falls back to the GitHub API (optional token) if the tab cannot be read.

## 1.0.0 (2026-12-10)

- First release.
- Reviews GitHub PRs and GitLab MRs (gitlab.com and self-hosted) with Claude through the Anthropic API.
- Report: verdict, quality score, plain-English summary, checklist, issues by severity with file/line and fix, strengths, questions for the author, reviewed and skipped files.
- Copy or download the report as Markdown; re-run with another model.
- Settings: API key, models, GitHub/GitLab tokens, review checklist, project context, ignore patterns, maximum diff size.
