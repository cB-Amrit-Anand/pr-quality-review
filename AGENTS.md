# Agent instructions

All project guidance for AI coding assistants (Cursor, GitHub Copilot, Codex, Windsurf, Claude Code and others) is in **[CLAUDE.md](CLAUDE.md)**. Read it before making changes.

Short version:
- Chrome extension, Manifest V3, plain JS ES modules, no build step, no dependencies.
- Never render PR or model content with `innerHTML`; use the `el()` helper in `report.js`.
- `gitlabInPage()` in `lib/sources.js` must stay self-contained (it runs inside the GitLab tab).
- Keep `REVIEW_TOOL`, `normalize()`, `renderReport()` and `reviewToMarkdown()` in sync.
- Run `node tests/unit.test.mjs` and `python3 tests/e2e.py` after every change.
- Bump `manifest.json` version and add a `CHANGELOG.md` entry for every change.
