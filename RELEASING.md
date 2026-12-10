# Publishing a release on GitHub (free distribution)

Users install the extension from a zip attached to a GitHub Release ("Load unpacked"). This is the free route for Chrome; the Chrome Web Store needs a one-time $5 developer fee.

## Prerequisites (maintainer)

| Tool | Why | Check |
|---|---|---|
| GitHub account | Hosts the repo and releases | |
| [Git](https://git-scm.com) | Version control | `git --version` |
| [GitHub CLI](https://cli.github.com) (`gh`), logged in | Creates the repo and release | `gh auth status` (run `gh auth login` once) |
| [Node.js](https://nodejs.org) 18+ | Unit tests, reads the version | `node -v` |
| `zip` | Builds the package | `zip -v` (preinstalled on macOS/Linux; on Windows use WSL or Git Bash) |
| Python 3 + Playwright *(optional)* | Browser test `tests/e2e.py` | `pip install playwright && playwright install chromium` |

## One-time: put the project on GitHub

1. Decide on a licence. With no `LICENSE` file nobody is allowed to reuse the code; add one (for example MIT) if you want that.
2. Check that no secret is in the folder (API keys, tokens). Keys live in Chrome's storage, not in the repo, but look anyway.
3. From the project folder:

   ```bash
   git init -b main
   git add .
   git commit -m "Initial commit"
   gh repo create pr-quality-review --public --source=. --push
   ```

   This project is already published at <https://github.com/cB-Amrit-Anand/pr-quality-review>; skip this section.

   Use `--private` instead of `--public` if you only want to share with people you add to the repo. Private repos need the user to be logged in to GitHub to download release assets.

## For every release

1. **Bump the version** in `manifest.json` (for example `1.5.2` → `1.6.0`) and add a section for it to the top of `CHANGELOG.md`.
2. **Run the tests**:

   ```bash
   npm test
   python3 tests/e2e.py    # optional, needs Playwright
   ```

3. **Build the zip**. This runs the unit tests again and writes `dist/pr-quality-reviewer-v<version>.zip` containing only the runtime files (no tests, no dev docs):

   ```bash
   npm run package
   ```

4. **Test the zip like a user**: unzip it into an empty folder, open `chrome://extensions` → **Load unpacked**, select the unzipped `pr-quality-reviewer` folder and run a review.
5. **Commit, tag and push**:

   ```bash
   VERSION=$(node -p "require('./manifest.json').version")
   git add -A
   git commit -m "Release v$VERSION"
   git tag "v$VERSION"
   git push origin main "v$VERSION"
   ```

6. **Create the GitHub release** and attach the zip:

   ```bash
   gh release create "v$VERSION" "dist/pr-quality-reviewer-v$VERSION.zip" \
     --title "v$VERSION" \
     --notes "See CHANGELOG.md. Install: download the zip, unzip it, then chrome://extensions → Developer mode → Load unpacked."
   ```

   Or use the web UI: repo → **Releases** → **Draft a new release** → choose the tag → drag the zip into **Assets** → **Publish release**.

7. **Verify**: open the release page, download the asset, and install it once more following the README.

## Tell users

Share the link `https://github.com/cB-Amrit-Anand/pr-quality-review/releases/latest`. The README's "Install from a GitHub release" section has the steps, prerequisites, update and uninstall instructions.

## Notes

- Users must **keep the same folder path** when updating, or Chrome treats it as a new extension and their settings are lost (documented in the README).
- The privacy note in the README must stay accurate: the diff goes to the Anthropic API with the user's own key; nothing is sent to you.
- To list the extension on the Chrome Web Store later, upload the same zip in the Developer Dashboard; it also needs a privacy policy URL and permission justifications.
