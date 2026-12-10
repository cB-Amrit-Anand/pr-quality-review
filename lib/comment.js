// Posts a comment on the GitHub PR / GitLab MR. Only called after the user
// confirms in the report page.

const GITHUB_MAX = 65000;

export async function postComment(pr, settings, tabId, body) {
  if (!body.trim()) throw new Error('The comment is empty.');
  if (pr.platform === 'github') return postGithub(pr, settings, tabId, body);
  return postGitlab(pr, settings, tabId, body);
}

// The tab the review was started from may be closed or stale (e.g. after an
// extension reload). Fall back to another open tab on the same site; this works
// for github.com (host permission) but not for self-hosted GitLab.
async function findTabId(pr, tabId) {
  if (tabId != null) {
    try {
      await chrome.tabs.get(tabId);
      return tabId;
    } catch {
      /* tab is gone: look for another one */
    }
  }
  const patterns = pr.platform === 'github' ? [`${pr.url}*`, `${pr.origin}/*`] : [`${pr.url}*`];
  for (const url of patterns) {
    try {
      const tabs = await chrome.tabs.query({ url });
      if (tabs[0]?.id != null) return tabs[0].id;
    } catch {
      /* no permission for this site */
    }
  }
  return null;
}

async function inTab(pr, tabId, func, args, what) {
  const id = await findTabId(pr, tabId);
  if (id == null) {
    throw new Error(
      `No open ${what} tab found to post from. Open the pull request in a tab, then click Post again, or use "Copy and open PR".`
    );
  }
  let results;
  try {
    results = await chrome.scripting.executeScript({ target: { tabId: id }, func, args });
  } catch (e) {
    throw new Error(
      `Could not post from the ${what} tab. Open the pull request page in a tab and click Post again, or use "Copy and open PR". (${e.message})`
    );
  }
  const result = results?.[0]?.result;
  if (!result) throw new Error(`Could not post from the ${what} page.`);
  if (result.error) throw new Error(result.error);
  return result;
}

async function postGithub(pr, settings, tabId, body) {
  if (body.length > GITHUB_MAX) throw new Error(`GitHub limits comments to about 65,000 characters; this one has ${body.length}. Shorten it or use "Copy and open PR".`);
  const token = (settings.githubToken || '').trim();
  if (token) {
    const res = await fetch(`https://api.github.com/repos/${pr.owner}/${pr.repo}/issues/${pr.number}/comments`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${token}`,
        Accept: 'application/vnd.github+json',
        'X-GitHub-Api-Version': '2022-11-28',
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ body }),
    });
    if (res.ok) return { url: (await res.json().catch(() => ({}))).html_url || null };
    if (res.status === 401) throw new Error('GitHub rejected the token (401). Update the GitHub token in Settings.');
    if (res.status === 403 || res.status === 404) {
      throw new Error(`GitHub refused the comment (${res.status}). The token needs write access to pull requests (or "repo" scope) for this repository.`);
    }
    throw new Error(`GitHub returned an error (${res.status}) when posting the comment.`);
  }
  return inTab(pr, tabId, githubCommentInPage, [pr.origin, pr.owner, pr.repo, pr.number, body], 'GitHub');
}

async function postGitlab(pr, settings, tabId, body) {
  return inTab(pr, tabId, gitlabCommentInPage, [pr.origin, pr.projectPath, pr.iid, (settings.gitlabToken || '').trim(), body], 'GitLab');
}

// NOTE: must be self-contained; it is serialized and run in the page.
// Submits the PR's own "new comment" form with the user's session (what the
// GitHub web UI does), so no token is needed. Best effort: depends on GitHub's markup.
export async function githubCommentInPage(origin, owner, repo, number, body) {
  try {
    const pageRes = await fetch(`${origin}/${owner}/${repo}/pull/${number}`, { credentials: 'same-origin' });
    if (!pageRes.ok) return { error: `GitHub returned ${pageRes.status} for the pull request page.` };
    const doc = new DOMParser().parseFromString(await pageRes.text(), 'text/html');
    const form = doc.querySelector('form.js-new-comment-form');
    if (!form) {
      return { error: 'Could not find the comment form on the pull request page (are you logged in, with permission to comment?). Use "Copy and open PR" instead, or add a GitHub token in Settings.' };
    }
    const fd = new FormData();
    for (const input of form.querySelectorAll('input[name]')) {
      const type = (input.getAttribute('type') || 'text').toLowerCase();
      if (['submit', 'button', 'checkbox', 'radio', 'file'].includes(type)) continue;
      fd.append(input.getAttribute('name'), input.getAttribute('value') || '');
    }
    fd.set('comment[body]', body);
    const action = new URL(form.getAttribute('action') || '', `${origin}/${owner}/${repo}/pull/${number}`).href;
    const res = await fetch(action, {
      method: 'POST',
      body: fd,
      credentials: 'same-origin',
      headers: { 'X-Requested-With': 'XMLHttpRequest', Accept: 'application/json' },
    });
    if (!res.ok) return { error: `GitHub returned ${res.status} when posting the comment. Use "Copy and open PR" instead, or add a GitHub token in Settings.` };
    return { url: `${origin}/${owner}/${repo}/pull/${number}` };
  } catch (e) {
    return { error: 'Error while posting the comment to GitHub: ' + (e && e.message ? e.message : String(e)) };
  }
}

// NOTE: must be self-contained; it is serialized and run in the page.
export async function gitlabCommentInPage(origin, path, iid, token, body) {
  try {
    const headers = { 'Content-Type': 'application/json' };
    if (token) headers['PRIVATE-TOKEN'] = token;
    else {
      const csrf = document.querySelector('meta[name=csrf-token]')?.content;
      if (csrf) headers['X-CSRF-Token'] = csrf;
    }
    const res = await fetch(`${origin}/api/v4/projects/${encodeURIComponent(path)}/merge_requests/${iid}/notes`, {
      method: 'POST',
      credentials: 'same-origin',
      headers,
      body: JSON.stringify({ body }),
    });
    if (!res.ok) {
      if (res.status === 401 || res.status === 403) {
        return { error: `GitLab refused the comment (${res.status}). Make sure you are logged in and allowed to comment, or add a GitLab token (api scope) in Settings.` };
      }
      return { error: `GitLab returned ${res.status} when posting the comment.` };
    }
    const j = await res.json().catch(() => ({}));
    return { url: `${origin}/${path}/-/merge_requests/${iid}${j.id ? '#note_' + j.id : ''}` };
  } catch (e) {
    return { error: 'Error while posting the comment to GitLab: ' + (e && e.message ? e.message : String(e)) };
  }
}
