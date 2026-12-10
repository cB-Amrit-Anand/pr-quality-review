// Detects GitHub PR / GitLab MR pages and fetches their metadata and diff.

export function detectPr(url) {
  let u;
  try {
    u = new URL(url);
  } catch {
    return null;
  }
  if (u.hostname === 'github.com') {
    const m = u.pathname.match(/^\/([^/]+)\/([^/]+)\/pull\/(\d+)/);
    if (m) {
      return {
        platform: 'github',
        owner: m[1],
        repo: m[2],
        number: m[3],
        origin: u.origin,
        url: `${u.origin}/${m[1]}/${m[2]}/pull/${m[3]}`,
        label: `${m[1]}/${m[2]} #${m[3]}`,
      };
    }
  }
  // GitLab (gitlab.com or any self-hosted instance)
  const g = u.pathname.match(/^\/(.+?)\/-\/merge_requests\/(\d+)/);
  if (g) {
    return {
      platform: 'gitlab',
      projectPath: g[1],
      iid: g[2],
      origin: u.origin,
      url: `${u.origin}/${g[1]}/-/merge_requests/${g[2]}`,
      label: `${g[1]} !${g[2]}`,
    };
  }
  return null;
}

// Link to a file (and line) of the PR. GitHub: the PR's own "Files changed" view
// (works for forks); GitLab: the MR's "Changes" page at the file (anchor = sha1 of the path).
export async function fileLink(pr, meta, file, line) {
  if (!file) return null;
  const m = String(line || '').match(/^(\d+)(?:\s*[-\u2013]\s*(\d+))?/);
  const a = m ? m[1] : null;
  const b = m && m[2] ? m[2] : null;
  if (pr.platform === 'github') {
    const bytes = new TextEncoder().encode(file);
    const hash = [...new Uint8Array(await crypto.subtle.digest('SHA-256', bytes))].map((x) => x.toString(16).padStart(2, '0')).join('');
    return `${pr.url}/files#diff-${hash}${a ? `R${a}${b ? `-R${b}` : ''}` : ''}`;
  }
  const bytes = new TextEncoder().encode(file);
  const hash = [...new Uint8Array(await crypto.subtle.digest('SHA-1', bytes))].map((x) => x.toString(16).padStart(2, '0')).join('');
  return `${pr.url}/diffs#${hash}`;
}

// "<project> - <developer> - <PR id>", used as the suggested PDF file name.
export function reportFileName(pr, meta) {
  const project = pr.platform === 'github' ? pr.repo : pr.projectPath.split('/').pop();
  const id = pr.platform === 'github' ? pr.number : pr.iid;
  return [project, meta?.author, id]
    .filter(Boolean)
    .join(' - ')
    .replace(/[\\/:*?"<>|]+/g, '-');
}

export async function fetchPr(pr, settings, tabId) {
  if (pr.platform === 'github') return fetchGithub(pr, settings, tabId);
  return fetchGitlab(pr, settings, tabId);
}

// ---------- GitHub ----------

function githubError(status, hasToken, what) {
  if (status === 404) {
    return hasToken
      ? `GitHub returned 404 for the ${what}. Check that your GitHub token has access to this repository.`
      : `GitHub returned 404 for the ${what}. If this is a private repository, add a GitHub token in Settings.`;
  }
  if (status === 401) return 'GitHub rejected the token (401). Update the GitHub token in Settings.';
  if (status === 403 || status === 429) {
    return hasToken
      ? `GitHub refused the request (${status}). The token may lack access, or the rate limit was hit.`
      : `GitHub refused the request (${status}), probably the rate limit for requests without a token. Add a GitHub token in Settings.`;
  }
  if (status === 406 || status === 422) {
    return `GitHub could not produce the ${what} (${status}). The pull request is probably too large for the diff API.`;
  }
  return `GitHub returned an error (${status}) for the ${what}.`;
}

// Tries, in order: the open GitHub tab (logged-in session), the extension page
// with GitHub cookies (works for private repos, no token), then the REST API
// (needs a token for private repos).
async function fetchGithub(pr, settings, tabId) {
  let tabReason = 'the PR tab was not available';
  if (tabId != null) {
    try {
      const results = await chrome.scripting.executeScript({
        target: { tabId },
        func: githubInPage,
        args: [pr.origin, pr.owner, pr.repo, pr.number],
      });
      const result = results?.[0]?.result;
      if (result && !result.error) return result;
      tabReason = result?.error || 'no result from the page';
    } catch (e) {
      tabReason = e.message;
    }
  }
  // Second try: from the extension page with the user's GitHub cookies. Host
  // permissions let it follow GitHub's cross-origin redirect for private diffs.
  let sessionReason = '';
  try {
    const r = await githubInPage(pr.origin, pr.owner, pr.repo, pr.number, 'include');
    if (!r.error) return r;
    sessionReason = r.error;
  } catch (e) {
    sessionReason = e.message;
  }
  try {
    return await fetchGithubApi(pr, settings);
  } catch (e) {
    throw new Error(
      `${e.message} (Reading with your GitHub login also failed: ${sessionReason}. Reading from the PR tab failed: ${tabReason})`
    );
  }
}

async function fetchGithubApi(pr, settings) {
  const api = `https://api.github.com/repos/${pr.owner}/${pr.repo}/pulls/${pr.number}`;
  const token = (settings.githubToken || '').trim();
  const headers = { 'X-GitHub-Api-Version': '2022-11-28' };
  if (token) headers.Authorization = `Bearer ${token}`;

  const metaRes = await fetch(api, { headers: { ...headers, Accept: 'application/vnd.github+json' } });
  if (!metaRes.ok) throw new Error(githubError(metaRes.status, !!token, 'pull request'));
  const meta = await metaRes.json();

  const diffRes = await fetch(api, { headers: { ...headers, Accept: 'application/vnd.github.v3.diff' } });
  if (!diffRes.ok) throw new Error(githubError(diffRes.status, !!token, 'diff'));
  const diff = await diffRes.text();

  return {
    title: meta.title || '',
    description: meta.body || '',
    author: meta.user?.login || '',
    source: meta.head?.ref || '',
    target: meta.base?.ref || '',
    state: meta.draft ? 'draft' : meta.state || '',
    diff,
  };
}

// NOTE: must be self-contained; it is serialized and run in the page.
// Reads the PR page and its .diff with the user's GitHub session cookies.
// Also called from the extension page (credentials 'include') as a no-token fallback.
export async function githubInPage(origin, owner, repo, number, credentials = 'same-origin') {
  try {
    const base = `${origin}/${owner}/${repo}/pull/${number}`;
    const opts = { credentials };

    const diffRes = await fetch(`${base}.diff`, opts);
    if (!diffRes.ok) return { error: `GitHub returned ${diffRes.status} for the diff.` };
    const diff = await diffRes.text();
    if (!/^diff --git /m.test(diff)) return { error: 'GitHub did not return a diff (are you logged in?).' };

    let title = '';
    let description = '';
    let author = '';
    let source = '';
    let target = '';
    let state = '';
    try {
      const pageRes = await fetch(base, opts);
      if (pageRes.ok && typeof DOMParser !== 'undefined') {
        const doc = new DOMParser().parseFromString(await pageRes.text(), 'text/html');
        const txt = (sel) => (doc.querySelector(sel)?.textContent || '').trim();
        title = txt('bdi.js-issue-title') || txt('.js-issue-title');
        if (!title) title = (doc.title || '').replace(/\s+by\s+\S+\s+·\s+Pull Request #\d+.*$/, '').trim();
        description = txt('.js-comment-body') || txt('.comment-body');
        author = txt('a.author');
        source = txt('.head-ref');
        target = txt('.base-ref');
        state = txt('.State').toLowerCase();
      }
    } catch {
      // metadata is best effort; the diff is what matters
    }
    return { title, description, author, source, target, state, diff };
  } catch (e) {
    return { error: 'Error while reading the pull request from GitHub: ' + (e && e.message ? e.message : String(e)) };
  }
}

// ---------- GitLab ----------
// Runs inside the GitLab tab so it uses the logged-in session; this works for
// self-hosted GitLab without extra host permissions. A token is optional.

async function fetchGitlab(pr, settings, tabId) {
  if (tabId == null) throw new Error('The GitLab tab is no longer available. Open the merge request and start the review again.');
  let results;
  try {
    results = await chrome.scripting.executeScript({
      target: { tabId },
      func: gitlabInPage,
      args: [pr.origin, pr.projectPath, pr.iid, (settings.gitlabToken || '').trim()],
    });
  } catch (e) {
    throw new Error(
      'Could not read the merge request from its tab. Keep the merge request tab open on the same page and start the review again from the extension button. (' +
        e.message +
        ')'
    );
  }
  const result = results?.[0]?.result;
  if (!result) throw new Error('Could not read the merge request from the page.');
  if (result.error) throw new Error(result.error);
  return result;
}

// NOTE: must be self-contained; it is serialized and run in the page.
export async function gitlabInPage(origin, path, iid, token) {
  try {
    const headers = token ? { 'PRIVATE-TOKEN': token } : {};
    const opts = { credentials: 'same-origin', headers };
    const apiBase = `${origin}/api/v4/projects/${encodeURIComponent(path)}/merge_requests/${iid}`;

    const metaRes = await fetch(apiBase, opts);
    if (!metaRes.ok) {
      if (metaRes.status === 401 || metaRes.status === 403 || metaRes.status === 404) {
        return {
          error: `GitLab API returned ${metaRes.status}. Make sure you are logged in to GitLab in this browser, or add a GitLab token (read_api scope) in Settings.`,
        };
      }
      return { error: `GitLab API returned ${metaRes.status} for the merge request.` };
    }
    const meta = await metaRes.json();

    const toUnified = (d) => {
      const a = d.old_path || d.new_path;
      const b = d.new_path || d.old_path;
      let s = `diff --git a/${a} b/${b}\n`;
      if (d.new_file) s += 'new file mode 100644\n';
      if (d.deleted_file) s += 'deleted file mode 100644\n';
      if (d.renamed_file) s += `rename from ${a}\nrename to ${b}\n`;
      if (!d.diff) {
        s += `Binary files a/${a} and b/${b} differ\n`;
        return s;
      }
      s += `--- ${d.new_file ? '/dev/null' : 'a/' + a}\n`;
      s += `+++ ${d.deleted_file ? '/dev/null' : 'b/' + b}\n`;
      s += d.diff.endsWith('\n') ? d.diff : d.diff + '\n';
      return s;
    };

    let parts = [];
    let diffsOk = true;
    let page = 1;
    for (let guard = 0; guard < 50; guard++) {
      const r = await fetch(`${apiBase}/diffs?per_page=100&page=${page}`, opts);
      if (!r.ok) {
        diffsOk = false;
        break;
      }
      const arr = await r.json();
      for (const d of arr) parts.push(toUnified(d));
      const next = Number(r.headers.get('x-next-page'));
      if (!next || next <= page) break;
      page = next;
    }

    if (!diffsOk) {
      parts = [];
      const r = await fetch(`${apiBase}/changes`, opts);
      if (r.ok) {
        const j = await r.json();
        for (const d of j.changes || []) parts.push(toUnified(d));
      }
    }

    let diff = parts.join('');
    if (!diff) {
      const r = await fetch(`${origin}/${path}/-/merge_requests/${iid}.diff`, { credentials: 'same-origin' });
      if (r.ok) diff = await r.text();
    }
    if (!diff) return { error: 'Could not load the changes of this merge request from GitLab.' };

    return {
      title: meta.title || '',
      description: meta.description || '',
      author: meta.author?.username || meta.author?.name || '',
      source: meta.source_branch || '',
      target: meta.target_branch || '',
      state: meta.draft || meta.work_in_progress ? 'draft' : meta.state || '',
      diff,
    };
  } catch (e) {
    return { error: 'Error while reading the merge request from GitLab: ' + (e && e.message ? e.message : String(e)) };
  }
}
