import assert from 'node:assert/strict';
import { prepareDiff, parseDiff, isIgnored, parseIgnore } from '../lib/diff.js';
import { detectPr, fetchPr, fileLink, reportFileName, gitlabInPage, githubInPage } from '../lib/sources.js';
import { postComment, githubCommentInPage, gitlabCommentInPage } from '../lib/comment.js';
import { reviewToMarkdown } from '../lib/markdown.js';
import { buildUserMessage, REVIEW_TOOL, runReview, normalize, isInconsistent } from '../lib/claude.js';
import { DEFAULT_IGNORE, DEFAULT_CHECKLIST } from '../lib/settings.js';

const DIFF = `diff --git a/src/user.js b/src/user.js
index 111..222 100644
--- a/src/user.js
+++ b/src/user.js
@@ -10,4 +10,6 @@ function load() {
 const a = 1;
-const b = 2;
+const b = 3;
+const c = 4;
 return a;
\\ No newline at end of file
diff --git a/package-lock.json b/package-lock.json
--- a/package-lock.json
+++ b/package-lock.json
@@ -1,1 +1,1 @@
-x
+y
diff --git a/logo.png b/logo.png
Binary files a/logo.png and b/logo.png differ
diff --git a/src/new file.ts b/src/new file.ts
new file mode 100644
--- /dev/null
+++ b/src/new file.ts
@@ -0,0 +1,2 @@
+export const x = 1;
+export const y = 2;
diff --git a/dist/app.js b/dist/app.js
--- a/dist/app.js
+++ b/dist/app.js
@@ -1 +1 @@
-a
+b
`;

const p = prepareDiff(DIFF, { ignore: DEFAULT_IGNORE, maxChars: 150000 });
assert.equal(p.totalFiles, 5);
assert.deepEqual(p.included.map((f) => f.path), ['src/user.js', 'src/new file.ts']);
assert.deepEqual(p.skipped.map((s) => s.reason), ['ignored by pattern', 'binary file', 'ignored by pattern']);
assert.equal(p.included[0].added, 2);
assert.equal(p.included[0].removed, 1);
assert.equal(p.included[1].status, 'added');
assert.match(p.text, /\+   11 \| const b = 3;/);
assert.match(p.text, /\+   12 \| const c = 4;/);
assert.match(p.text, /    13 \| return a;/);
assert.match(p.text, /-      \| const b = 2;/);
assert.ok(!p.text.includes('No newline'));
assert.match(p.text, /\+    1 \| export const x = 1;/);

// size limit
const big = prepareDiff(DIFF, { ignore: DEFAULT_IGNORE, maxChars: 200 });
assert.ok(big.skipped.some((s) => s.reason === 'over the diff size limit'));

// stylesheets: reviewed when the diff is small, skipped when it is large
const styleDiff = `diff --git a/a.js b/a.js
--- a/a.js
+++ b/a.js
@@ -1 +1 @@
-x
+y
diff --git a/s.scss b/s.scss
--- a/s.scss
+++ b/s.scss
@@ -1 +1 @@
-.a{color:red}
+.a{color:blue}
`;
const sSmall = prepareDiff(styleDiff, { maxChars: 600000, styleSkipChars: 100000 });
assert.deepEqual(sSmall.included.map((f) => f.path), ['a.js', 's.scss']);
const sLarge = prepareDiff(styleDiff, { maxChars: 600000, styleSkipChars: 50 });
assert.deepEqual(sLarge.included.map((f) => f.path), ['a.js']);
assert.equal(sLarge.skipped[0].reason, 'stylesheet skipped (large diff)');
const sOff = prepareDiff(styleDiff, { maxChars: 600000, styleSkipChars: 0 });
assert.equal(sOff.included.length, 2);

// ignore patterns
const pats = parseIgnore(DEFAULT_IGNORE);
assert.ok(isIgnored('frontend/node_modules/a.js', pats));
assert.ok(isIgnored('web/yarn.lock', pats));
assert.ok(isIgnored('public/js/app.MIN.JS', pats));
assert.ok(!isIgnored('src/builder.js', pats));
assert.ok(!isIgnored('src/rebuild/x.js', pats));

// detection
assert.equal(detectPr('https://github.com/org/repo/pull/12/files').label, 'org/repo #12');
const gl = detectPr('https://git.codebuckets.in/team/sub/app/-/merge_requests/42/diffs?x=1');
assert.equal(gl.platform, 'gitlab');
assert.equal(gl.projectPath, 'team/sub/app');
assert.equal(gl.iid, '42');
assert.equal(detectPr('https://github.com/org/repo/issues/3'), null);

// GitLab in-page fetch with mocked fetch (diffs API, 2 pages)
const calls = [];
globalThis.fetch = async (url, opts) => {
  calls.push(url);
  const json = (obj, headers = {}) => ({ ok: true, status: 200, json: async () => obj, headers: { get: (k) => headers[k.toLowerCase()] ?? null } });
  if (url.endsWith('/merge_requests/42')) return json({ title: 'Add login', description: 'desc', author: { username: 'ravi' }, source_branch: 'feat/login', target_branch: 'main', state: 'opened', draft: false });
  if (url.includes('/diffs?') && url.includes('&page=1')) return json([{ old_path: 'a.js', new_path: 'a.js', diff: '@@ -1 +1 @@\n-a\n+b\n' }], { 'x-next-page': '2' });
  if (url.includes('/diffs?') && url.includes('&page=2')) return json([{ old_path: 'img.png', new_path: 'img.png', diff: '' }, { old_path: 'n.js', new_path: 'n.js', new_file: true, diff: '@@ -0,0 +1 @@\n+x\n' }], { 'x-next-page': '' });
  return { ok: false, status: 404 };
};
const r = await gitlabInPage('https://git.codebuckets.in', 'team/sub/app', '42', '');
assert.ok(!r.error, r.error);
assert.equal(r.title, 'Add login');
assert.equal(r.author, 'ravi');
assert.ok(calls[0].includes('team%2Fsub%2Fapp'));
const gp = prepareDiff(r.diff, { ignore: DEFAULT_IGNORE, maxChars: 150000 });
assert.deepEqual(gp.included.map((f) => f.path), ['a.js', 'n.js']);
assert.equal(gp.included[1].status, 'added');
assert.equal(gp.skipped[0].reason, 'binary file');

// GitLab fallback when diffs API missing -> /changes
globalThis.fetch = async (url) => {
  const json = (obj) => ({ ok: true, status: 200, json: async () => obj, headers: { get: () => null } });
  if (url.endsWith('/merge_requests/42')) return json({ title: 'T' });
  if (url.endsWith('/changes')) return json({ changes: [{ old_path: 'b.py', new_path: 'b.py', diff: '@@ -1 +1 @@\n-a\n+b\n' }] });
  return { ok: false, status: 404 };
};
const r2 = await gitlabInPage('https://h', 'g/p', '42', 'tok');
assert.match(r2.diff, /diff --git a\/b.py b\/b.py/);

// GitLab auth failure
globalThis.fetch = async () => ({ ok: false, status: 401 });
const r3 = await gitlabInPage('https://h', 'g/p', '42', '');
assert.match(r3.error, /logged in/);

// GitHub in-page: diff + scraped metadata (fake DOMParser)
const ghDiff = 'diff --git a/x.js b/x.js\n--- a/x.js\n+++ b/x.js\n@@ -1 +1 @@\n-a\n+b\n';
globalThis.fetch = async (url) => {
  if (url.endsWith('.diff')) return { ok: true, status: 200, text: async () => ghDiff };
  return { ok: true, status: 200, text: async () => '<html></html>' };
};
const sel = { 'bdi.js-issue-title': 'Add login', '.js-comment-body': 'Adds login', 'a.author': 'ravi', '.head-ref': 'feat', '.base-ref': 'main', '.State': 'Open' };
globalThis.DOMParser = class {
  parseFromString() {
    return { title: '', querySelector: (q) => (q in sel ? { textContent: ' ' + sel[q] + ' ' } : null) };
  }
};
const g1 = await githubInPage('https://github.com', 'org', 'repo', '12');
assert.equal(g1.title, 'Add login');
assert.equal(g1.author, 'ravi');
assert.equal(g1.source, 'feat');
assert.equal(g1.state, 'open');
assert.match(g1.diff, /diff --git a\/x.js/);

// GitHub in-page: login page / HTTP error -> error object
globalThis.fetch = async (url) => ({ ok: true, status: 200, text: async () => '<html>Sign in</html>' });
assert.match((await githubInPage('https://github.com', 'org', 'repo', '12')).error, /logged in/);
globalThis.fetch = async () => ({ ok: false, status: 404 });
assert.match((await githubInPage('https://github.com', 'org', 'repo', '12')).error, /404/);
delete globalThis.DOMParser;

// fetchPr(github): tab result used when ok, API fallback when tab fails
const ghPr = detectPr('https://github.com/org/repo/pull/12');
globalThis.chrome = { scripting: { executeScript: async () => [{ result: { title: 'T', diff: ghDiff } }] } };
globalThis.fetch = async () => { throw new Error('API must not be called'); };
assert.equal((await fetchPr(ghPr, {}, 7)).title, 'T');
globalThis.chrome = { scripting: { executeScript: async () => [{ result: { error: 'nope' } }] } };
globalThis.fetch = async (url, o) => {
  if (url.endsWith('.diff')) return { ok: false, status: 404 };
  return { ok: true, status: 200, text: async () => ghDiff, json: async () => ({ title: 'API title', user: { login: 'u' } }) };
};
assert.equal((await fetchPr(ghPr, {}, 7)).title, 'API title');
// tab fails, extension-page session fetch works (credentials 'include')
let seenCreds = null;
globalThis.fetch = async (url, o) => {
  seenCreds = o?.credentials;
  if (url.endsWith('.diff')) return { ok: true, status: 200, text: async () => ghDiff };
  return { ok: true, status: 200, text: async () => '<html></html>' };
};
const viaSession = await fetchPr(ghPr, {}, 7);
assert.match(viaSession.diff, /diff --git a\/x.js/);
assert.equal(seenCreds, 'include');
// everything fails -> error mentions all attempts
globalThis.fetch = async () => ({ ok: false, status: 404 });
await assert.rejects(() => fetchPr(ghPr, {}, 7), /private repository.*login also failed.*tab failed/);
delete globalThis.chrome;

// runReview: forced tool_choice rejected -> retries with auto
const toolCalls = [];
globalThis.fetch = async (url, o) => {
  const body = JSON.parse(o.body);
  toolCalls.push(body.tool_choice.type);
  if (body.tool_choice.type === 'tool') {
    return { ok: false, status: 400, statusText: 'Bad Request', json: async () => ({ error: { message: 'tool_choice: type "tool" and "any" are not supported for this model.' } }) };
  }
  assert.match(body.system, /submit_review tool exactly once/);
  return { ok: true, status: 200, json: async () => ({ model: 'm', stop_reason: 'tool_use', usage: {}, content: [{ type: 'tool_use', name: 'submit_review', input: { verdict: 'approve', quality_score: 9, issues: [] } }] }) };
};
const rr = await runReview({ apiKey: 'k', model: 'm', system: 'sys', user: 'u' });
assert.deepEqual(toolCalls, ['tool', 'auto']);
assert.equal(rr.review.verdict, 'approve');
// other 400s still surface
globalThis.fetch = async () => ({ ok: false, status: 400, statusText: 'x', json: async () => ({ error: { message: 'bad thing' } }) });
await assert.rejects(() => runReview({ apiKey: 'k', model: 'm', system: 's', user: 'u' }), /error 400: bad thing/);

// Comment: GitHub in-page form submit (fake DOMParser, no real form needed)
const fakeInput = (name, value, type = 'hidden') => ({ getAttribute: (a) => ({ name, value, type })[a] ?? null });
globalThis.DOMParser = class {
  parseFromString() {
    const form = {
      querySelectorAll: () => [fakeInput('authenticity_token', 'TOK'), fakeInput('comment_and_close', '1', 'submit')],
      getAttribute: (a) => (a === 'action' ? '/org/repo/pull/12/comment' : null),
    };
    return { querySelector: (q) => (q === 'form.js-new-comment-form' ? form : null) };
  }
};
let posted = null;
globalThis.fetch = async (url, o) => {
  if (!o || o.method !== 'POST') return { ok: true, status: 200, text: async () => '<html></html>' };
  posted = { url, fields: Object.fromEntries(o.body.entries()), headers: o.headers };
  return { ok: true, status: 200 };
};
const gc = await githubCommentInPage('https://github.com', 'org', 'repo', '12', 'hello');
assert.equal(gc.url, 'https://github.com/org/repo/pull/12');
assert.equal(posted.url, 'https://github.com/org/repo/pull/12/comment');
assert.deepEqual(posted.fields, { authenticity_token: 'TOK', 'comment[body]': 'hello' });
globalThis.fetch = async (url, o) => (o?.method === 'POST' ? { ok: false, status: 422 } : { ok: true, status: 200, text: async () => '' });
assert.match((await githubCommentInPage('https://github.com', 'org', 'repo', '12', 'x')).error, /422/);
delete globalThis.DOMParser;

// Comment: GitHub token path uses the API; GitLab in-page uses CSRF or token
globalThis.fetch = async (url, o) => {
  assert.equal(url, 'https://api.github.com/repos/org/repo/issues/12/comments');
  assert.equal(o.headers.Authorization, 'Bearer ghp_x');
  assert.equal(JSON.parse(o.body).body, 'hi');
  return { ok: true, status: 201, json: async () => ({ html_url: 'https://github.com/org/repo/pull/12#issuecomment-1' }) };
};
assert.match((await postComment(ghPr, { githubToken: 'ghp_x' }, null, 'hi')).url, /issuecomment-1/);
globalThis.fetch = async () => ({ ok: false, status: 403 });
await assert.rejects(() => postComment(ghPr, { githubToken: 'ghp_x' }, null, 'hi'), /write access/);
await assert.rejects(() => postComment(ghPr, {}, null, '   '), /empty/);
globalThis.chrome = { tabs: { get: async () => { throw new Error('No tab with id'); }, query: async () => [] }, scripting: { executeScript: async () => [] } };
await assert.rejects(() => postComment(ghPr, {}, 999, 'hi'), /No open GitHub tab found/);
// stale tab id -> falls back to another github.com tab
let usedTab = null;
globalThis.chrome = {
  tabs: { get: async () => { throw new Error('No tab with id'); }, query: async ({ url }) => (url === 'https://github.com/*' ? [{ id: 55 }] : []) },
  scripting: { executeScript: async ({ target }) => { usedTab = target.tabId; return [{ result: { url: 'u' } }]; } },
};
assert.equal((await postComment(ghPr, {}, 999, 'hi')).url, 'u');
assert.equal(usedTab, 55);
delete globalThis.chrome;
globalThis.document = { querySelector: () => ({ content: 'CSRF' }) };
globalThis.fetch = async (url, o) => {
  assert.equal(url, 'https://h/api/v4/projects/g%2Fp/merge_requests/42/notes');
  assert.equal(o.headers['X-CSRF-Token'], 'CSRF');
  return { ok: true, status: 201, json: async () => ({ id: 9 }) };
};
assert.equal((await gitlabCommentInPage('https://h', 'g/p', '42', '', 'hi')).url, 'https://h/g/p/-/merge_requests/42#note_9');
globalThis.fetch = async () => ({ ok: false, status: 401 });
assert.match((await gitlabCommentInPage('https://h', 'g/p', '42', '', 'hi')).error, /logged in/);
delete globalThis.document;

// runReview: self-contradicting review (request_changes, no issues) is re-run once
let reviewCalls = 0;
globalThis.fetch = async (url, o) => {
  reviewCalls++;
  const body = JSON.parse(o.body);
  const input = reviewCalls === 1
    ? { verdict: 'request_changes', quality_score: 4, summary: 'Has debug leftovers.', issues: [] }
    : { verdict: 'request_changes', quality_score: 4, summary: 'Has debug leftovers.', issues: [{ severity: 'major', category: 'Bug', file: 'a.js', title: 'Leftover', detail: 'd' }] };
  if (reviewCalls === 2) assert.match(body.messages[0].content, /listed no issues/);
  return { ok: true, status: 200, json: async () => ({ model: 'm', stop_reason: 'tool_use', usage: { input_tokens: 10, output_tokens: 5 }, content: [{ type: 'tool_use', name: 'submit_review', input }] }) };
};
const rr2 = await runReview({ apiKey: 'k', model: 'm', system: 's', user: 'u' });
assert.equal(reviewCalls, 2);
assert.equal(rr2.review.issues.length, 1);
assert.equal(rr2.usage.input_tokens, 20);
// a consistent review is not re-run
reviewCalls = 0;
globalThis.fetch = async () => { reviewCalls++; return { ok: true, status: 200, json: async () => ({ content: [{ type: 'tool_use', name: 'submit_review', input: { verdict: 'approve', quality_score: 9, issues: [] } }] }) }; };
await runReview({ apiKey: 'k', model: 'm', system: 's', user: 'u' });
assert.equal(reviewCalls, 1);

// runReview: max_tokens too high for the model -> retries with the lower value
const mt = [];
globalThis.fetch = async (url, o) => {
  const body = JSON.parse(o.body);
  mt.push(body.max_tokens);
  if (body.max_tokens > 16000) return { ok: false, status: 400, statusText: 'x', json: async () => ({ error: { message: 'max_tokens: 32000 > 16000, which is the maximum allowed for this model' } }) };
  return { ok: true, status: 200, json: async () => ({ stop_reason: 'tool_use', usage: {}, content: [{ type: 'tool_use', name: 'submit_review', input: { verdict: 'approve', quality_score: 9, issues: [] } }] }) };
};
await runReview({ apiKey: 'k', model: 'm', system: 's', user: 'u' });
assert.deepEqual(mt, [32000, 16000]);
// output cut off with no issues -> re-run once with a compact-answer note
let cut = 0;
globalThis.fetch = async (url, o) => {
  cut++;
  const input = cut === 1 ? { verdict: 'approve', quality_score: 9, issues: [] } : { verdict: 'approve', quality_score: 9, issues: [{ severity: 'minor', category: 'x', file: 'a', title: 't', detail: 'd' }] };
  return { ok: true, status: 200, json: async () => ({ stop_reason: cut === 1 ? 'max_tokens' : 'tool_use', usage: {}, content: [{ type: 'tool_use', name: 'submit_review', input }] }) };
};
const rr3 = await runReview({ apiKey: 'k', model: 'm', system: 's', user: 'u' });
assert.equal(cut, 2);
assert.equal(rr3.review.issues.length, 1);
// issues come before the long optional sections in the tool schema
const keys = Object.keys(REVIEW_TOOL.input_schema.properties);
assert.ok(keys.indexOf('issues') < keys.indexOf('checklist'));

// file links + PDF file name
const ghp = detectPr('https://github.com/org/repo/pull/12');
const sha = (await crypto.subtle.digest('SHA-256', new TextEncoder().encode('src/a.js')));
const shaHex = [...new Uint8Array(sha)].map((x) => x.toString(16).padStart(2, '0')).join('');
assert.equal(await fileLink(ghp, {}, 'src/a.js', '40-55'), `https://github.com/org/repo/pull/12/files#diff-${shaHex}R40-R55`);
assert.equal(await fileLink(ghp, {}, 'src/a.js', ''), `https://github.com/org/repo/pull/12/files#diff-${shaHex}`);
const glp = detectPr('https://gitlab.example.com/grp/sub/proj/-/merge_requests/162');
const sha1 = [...new Uint8Array(await crypto.subtle.digest('SHA-1', new TextEncoder().encode('src/a b.jsx')))].map((x) => x.toString(16).padStart(2, '0')).join('');
assert.equal(await fileLink(glp, { source: 'correction/ui' }, 'src/a b.jsx', '446'), `https://gitlab.example.com/grp/sub/proj/-/merge_requests/162/diffs#${sha1}`);
assert.equal(await fileLink(glp, {}, '', ''), null);
assert.equal(reportFileName(glp, { author: 'mihir.n' }), 'proj - mihir.n - 162');
assert.equal(reportFileName(ghp, { author: 'ravi' }), 'repo - ravi - 12');
assert.equal(reportFileName(ghp, {}), 'repo - 12');

// arrays returned as JSON strings are parsed, not dropped
const nz = normalize({ verdict: 'request_changes', quality_score: 4, summary: 's', issues: JSON.stringify([{ severity: 'major', category: 'Bug', file: 'a.js', title: 't', detail: 'd' }]), checklist: 'not json' });
assert.equal(nz.issues.length, 1);
assert.deepEqual(nz.checklist, []);
assert.equal(isInconsistent(normalize({ verdict: 'request_changes', quality_score: 4, issues: [] })), true);
assert.equal(isInconsistent(normalize({ verdict: 'approve', quality_score: 9, issues: [] })), false);
// markdown says "not reliable" instead of "No issues found" for a contradictory review
const badMd = reviewToMarkdown({ pr: detectPr('https://github.com/org/repo/pull/12'), meta: { title: 'T' }, review: normalize({ verdict: 'request_changes', quality_score: 4, summary: 's', issues: [] }), prepared: { skipped: [] }, model: 'm' });
assert.match(badMd, /not reliable/);
assert.ok(!badMd.includes('No issues found.'));

// user message + markdown
const pr = detectPr('https://github.com/org/repo/pull/12');
const meta = { title: 'Add login', description: 'Adds login', author: 'ravi', source: 'feat', target: 'main' };
const msg = buildUserMessage({ pr, meta, prepared: p, settings: { checklist: DEFAULT_CHECKLIST, context: 'Use ApiService' } });
assert.match(msg, /## Review checklist/);
assert.match(msg, /Use ApiService/);
assert.match(msg, /package-lock.json \(ignored by pattern\)/);
assert.ok(REVIEW_TOOL.input_schema.required.includes('issues'));

const review = {
  verdict: 'request_changes', quality_score: 6, summary: 'Adds login.',
  changes: [{ area: 'Auth', description: 'New login form' }],
  checklist: [{ criterion: 'Reusability', status: 'concern', note: 'Duplicates | validation' }],
  issues: [{ severity: 'major', category: 'Reusability', file: 'src/user.js', line: '11', title: 'Duplicate', detail: 'Same as utils', suggestion: 'use x()\nreturn y' }],
  strengths: ['Clear names'], questions: ['Why?'],
};
const md = reviewToMarkdown({ pr, meta, review, prepared: p, model: 'claude-sonnet-5-5' });
assert.match(md, /\*\*Verdict:\*\* Request changes/);
assert.match(md, /`src\/user.js:11`/);
assert.match(md, /Duplicates \\\| validation/);
console.log('All unit tests passed');
