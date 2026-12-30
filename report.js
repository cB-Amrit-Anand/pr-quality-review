import { loadSettings, MODELS, modelLabel } from './lib/settings.js';
import { detectPr, fetchPr, fileLink, reportFileName } from './lib/sources.js';
import { prepareDiff } from './lib/diff.js';
import { runReview, buildUserMessage, SYSTEM_PROMPT, isInconsistent, normalize } from './lib/claude.js';
import { postComment } from './lib/comment.js';
import { reviewToMarkdown, VERDICT_LABEL, STATUS_LABEL, scoreBand, scoreWhy } from './lib/markdown.js';

const params = new URLSearchParams(location.search);
const tabId = params.has('tab') ? Number(params.get('tab')) : null;
const prUrl = params.get('url') || '';
const job = params.get('job') || 'default';
const pr = detectPr(prUrl);
const app = document.getElementById('app');

let state = null;
let controller = null;
let timerHandle = null;

// ---------- tiny DOM helper (always uses textContent, never innerHTML) ----------
function el(tag, attrs = {}, ...children) {
  const node = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs || {})) {
    if (v == null || v === false) continue;
    if (k === 'class') node.className = v;
    else if (k === 'style') node.style.cssText = v;
    else if (k.startsWith('on')) node.addEventListener(k.slice(2), v);
    else node.setAttribute(k, v === true ? '' : v);
  }
  for (const c of children.flat()) {
    if (c == null || c === false) continue;
    node.appendChild(typeof c === 'string' || typeof c === 'number' ? document.createTextNode(String(c)) : c);
  }
  return node;
}

function toast(msg) {
  const t = document.getElementById('toast');
  t.textContent = msg;
  t.classList.add('show');
  setTimeout(() => t.classList.remove('show'), 1800);
}

function setActionsEnabled(on) {
  for (const id of ['downloadMd', 'downloadPdf', 'downloadIssuesPdf', 'commentPr', 'rerun']) document.getElementById(id).disabled = !on;
}

// ---------- model picker in the top bar ----------
function fillModelPicker(current) {
  const sel = document.getElementById('rerunModel');
  sel.textContent = '';
  const options = [...MODELS];
  if (current && !options.some((m) => m.id === current)) options.unshift({ id: current, label: `${current} (custom)` });
  for (const m of options) {
    const o = el('option', { value: m.id }, m.label.split(' (')[0]);
    if (m.id === current) o.selected = true;
    sel.appendChild(o);
  }
}

// ---------- loading / error views ----------
const STEPS = ['Reading the pull request', 'Reviewing the code', 'Building the report'];

function renderLoading(stepIndex, modelId, startedAt) {
  clearInterval(timerHandle);
  const timer = el('span', { class: 'timer' });
  const list = el(
    'ul',
    { class: 'steps' },
    STEPS.map((s, i) =>
      el(
        'li',
        { class: i < stepIndex ? 'done' : i === stepIndex ? 'active' : '' },
        el('span', { class: 'dot' }, i < stepIndex ? '✓' : ''),
        i === 1 ? `${s} with ${modelLabel(modelId)}` : s,
        i === stepIndex ? timer : null
      )
    )
  );
  const tick = () => (timer.textContent = `${Math.floor((Date.now() - startedAt) / 1000)}s`);
  tick();
  timerHandle = setInterval(tick, 500);
  app.replaceChildren(
    el(
      'div',
      { class: 'loading' },
      el('h1', {}, 'Reviewing code quality…'),
      el('div', { class: 'sub' }, pr ? pr.label : prUrl),
      list,
      el('button', { class: 'btn', onclick: () => controller && controller.abort() }, 'Cancel')
    )
  );
}

function renderError(message, { showSettings = false, extra = null } = {}) {
  clearInterval(timerHandle);
  document.title = 'Review failed';
  app.replaceChildren(
    el(
      'div',
      { class: 'error' },
      el(
        'div',
        { class: 'card' },
        el('h1', {}, 'Review could not be completed'),
        el('p', {}, message),
        extra,
        el(
          'div',
          { style: 'display:flex;gap:8px;margin-top:6px' },
          showSettings ? el('button', { class: 'btn btn-primary', onclick: () => chrome.runtime.openOptionsPage() }, 'Open settings') : null,
          pr ? el('a', { class: 'btn', href: pr.url, target: '_blank' }, 'Open the PR') : null
        )
      )
    )
  );
  document.getElementById('rerun').disabled = !pr;
}

// ---------- report view ----------
function scoreColor(n) {
  if (n >= 8) return 'var(--green)';
  if (n >= 5) return 'var(--amber)';
  return 'var(--red)';
}

function cap(s) {
  return s ? s[0].toUpperCase() + s.slice(1) : s;
}

// Support inline identifiers while keeping all model output as text nodes.
function issueText(text) {
  return text.split(/`([^`\n]+)`/g).map((part, index) => index % 2 ? el('code', {}, part) : part);
}

function issueLocation(issue, meta) {
  const { file, line } = issue;
  if (!file) return null;
  const nameStart = file.lastIndexOf('/') + 1;
  const link = el(
    'a',
    { href: pr.url, target: '_blank', rel: 'noopener', title: 'Open this file in the PR' },
    file.slice(0, nameStart), el('wbr'), file.slice(nameStart), line ? `:${line}` : ''
  );
  fileLink(pr, meta, file, line)
    .then((url) => {
      if (url) link.setAttribute('href', url);
    })
    .catch(() => {});
  return el('div', { class: 'issue-loc' }, link);
}

function renderIssue(issue, meta, severityHelp) {
  const { severity, category, title, detail, fix_steps: steps } = issue;
  return el(
    'article',
    { class: `issue ${severity}` },
    el(
      'div',
      { class: 'issue-top' },
      el('span', { class: `chip sev-${severity}`, title: severityHelp }, cap(severity)),
      el('span', { class: 'issue-parameter' }, 'Parameter ', el('strong', {}, category)),
      issueLocation(issue, meta)
    ),
    el('h3', { class: 'issue-title' }, issueText(title)),
    detail ? el('p', { class: 'issue-detail' }, issueText(detail)) : null,
    el(
      'div',
      { class: 'issue-fix' },
      el('h4', {}, 'How to fix'),
      steps.length
        ? el('ol', {}, steps.map((step) => el('li', {}, step.includes('\n') ? el('code', {}, step) : issueText(step))))
        : el('span', { class: 'muted' }, 'No fix provided.')
    )
  );
}

function renderReport() {
  clearInterval(timerHandle);
  const { meta, review: r, prepared, usage, model, durationMs, incomplete } = state;
  document.title = `Review: ${meta.title || pr.label}`;

  const kicker = `${pr.platform === 'github' ? 'GitHub pull request' : 'GitLab merge request'} · ${pr.label}`;
  const pct = r.quality_score * 10;
  const color = scoreColor(r.quality_score);

  const header = el(
    'section',
    { class: 'card pr-head' },
    el(
      'div',
      {},
      el('div', { class: 'pr-kicker' }, kicker),
      el('div', { class: 'pr-title' }, el('a', { href: pr.url, target: '_blank', style: 'color:inherit' }, meta.title || pr.label)),
      el(
        'div',
        { class: 'pr-meta' },
        meta.author ? el('span', {}, 'by ', el('span', { class: 'mono' }, meta.author)) : null,
        meta.source ? el('span', {}, el('span', { class: 'mono' }, meta.source), ' → ', el('span', { class: 'mono' }, meta.target)) : null,
        el(
          'span',
          {},
          `${prepared.included.length} of ${prepared.totalFiles} files reviewed · `,
          el('span', { class: 'add' }, `+${prepared.added}`),
          ' ',
          el('span', { class: 'del' }, `−${prepared.removed}`)
        ),
        meta.state === 'draft' ? el('span', { class: 'chip sev-nit' }, 'Draft') : null
      ),
      el(
        'div',
        { class: `score-why band-${scoreBand(r.quality_score).key}` },
        el('strong', {}, `${r.quality_score}/10 · ${scoreBand(r.quality_score).label}: `),
        scoreWhy(r)
      )
    ),
    el(
      'div',
      { class: 'score-box' },
      el('span', { class: `chip verdict v-${r.verdict}` }, VERDICT_LABEL[r.verdict]),
      el(
        'div',
        { class: 'score', title: 'Quality score out of 10: 9-10 good · 5-8 average · 1-4 poor. It is Claude\'s overall judgement of the change, capped by the issues found: any critical issue = 4 or lower, any major issue = 7 or lower.', style: `background: conic-gradient(${color} ${pct}%, var(--surface-2) 0)` },
        el('span', {}, String(r.quality_score), el('small', {}, '/10'))
      )
    )
  );

  const summary = el(
    'section',
    { class: 'card' },
    el('h2', {}, 'What this PR does'),
    el('p', { class: 'summary' }, r.summary),
    r.changes.length
      ? el(
          'ul',
          { class: 'changes' },
          r.changes.map((c) => el('li', {}, el('span', { class: 'area' }, c.area), el('span', {}, c.description)))
        )
      : null
  );

  const checklist = r.checklist.length
    ? el(
        'section',
        { class: 'card' },
        el('h2', {}, 'Checklist'),
        el(
          'table',
          { class: 'checklist' },
          el(
            'tbody',
            {},
            r.checklist.map((c) =>
              el(
                'tr',
                {},
                el('td', {}, c.criterion),
                el('td', {}, el('span', { class: `chip st-${c.status}` }, STATUS_LABEL[c.status] || c.status)),
                el('td', {}, c.note)
              )
            )
          )
        )
      )
    : null;

  // Issues with severity filter
  const issuesBox = el('div');
  const counts = { all: r.issues.length };
  for (const s of ['critical', 'major', 'minor', 'nit']) counts[s] = r.issues.filter((i) => i.severity === s).length;
  let filter = 'all';
  const filterBar = el('div', { class: 'filters' });
  const drawFilters = () => {
    filterBar.replaceChildren(
      ...['all', 'critical', 'major', 'minor', 'nit']
        .filter((k) => k === 'all' || counts[k])
        .map((k) =>
          el(
            'button',
            {
              class: 'filter',
              title: k === 'all' ? 'Show all issues' : SEV_HELP[k],
              'aria-pressed': String(filter === k),
              onclick: () => {
                filter = k;
                drawFilters();
                drawIssues();
              },
            },
            `${k === 'all' ? 'All' : cap(k)} (${counts[k]})`
          )
        )
    );
  };
  const SEV_HELP = {
    critical: 'Critical: a bug, security problem or breakage. Fix before merging.',
    major: 'Major: a significant quality or design problem. Should be fixed before merging.',
    minor: 'Minor: a small improvement. Fine to merge, worth fixing.',
    nit: 'Nit: a trivial point (naming, formatting, style preference). Optional, never blocks a merge.',
  };
  const drawIssues = () => {
    issuesBox.setAttribute('data-filter', filter);
  };
  issuesBox.replaceChildren(...r.issues.map((i) => renderIssue(i, meta, SEV_HELP[i.severity])));
  const legend = el(
    'div',
    { class: 'sev-legend muted' },
    ['critical', 'major', 'minor', 'nit'].filter((k) => counts[k]).map((k) => el('div', {}, SEV_HELP[k]))
  );
  const issues = el(
    'section',
    { class: 'card issues-card' },
    el('h2', {}, 'Issues', el('span', { class: 'count' }, `(${r.issues.length})`)),
    r.issues.length ? [filterBar, issuesBox, legend] : isInconsistent(r)
      ? el('div', { class: 'warnbox' }, 'The model gave a low score or "request changes" but did not list any individual issues, so this result is not reliable. The summary above describes what it found. Click Re-run (try another model if it repeats).', state.debug ? el('details', { class: 'debug' }, el('summary', {}, 'Technical details'), el('pre', {}, `issues field: ${state.debug.issuesType}\nstop reason: ${state.debug.stopReason}\n${state.debug.issuesSample}`)) : null)
      : el('div', { class: 'no-issues' }, 'No issues found in the reviewed changes.')
  );
  if (r.issues.length) {
    drawFilters();
    drawIssues();
  }

  const extras =
    r.strengths.length || r.questions.length
      ? el(
          'div',
          { class: 'two-col', style: 'margin-bottom:16px' },
          el(
            'section',
            { class: 'card' },
            el('h2', {}, 'Strengths'),
            r.strengths.length ? el('ul', { class: 'plain' }, r.strengths.map((s) => el('li', {}, s))) : el('div', { class: 'empty' }, 'None noted.')
          ),
          el(
            'section',
            { class: 'card' },
            el('h2', {}, 'Questions for the author'),
            r.questions.length ? el('ul', { class: 'plain' }, r.questions.map((s) => el('li', {}, s))) : el('div', { class: 'empty' }, 'None.')
          )
        )
      : null;

  const files = el(
    'section',
    { class: 'card' },
    el(
      'details',
      { class: 'files' },
      el('summary', {}, `Files: ${prepared.included.length} reviewed, ${prepared.skipped.length} skipped`),
      el(
        'ul',
        { class: 'file-list' },
        prepared.included.map((f) =>
          el(
            'li',
            {},
            el('span', { class: 'path' }, f.path),
            el('span', { class: 'tag' }, `${f.status}${f.truncated ? ', truncated' : ''}`),
            el('span', { class: 'add' }, `+${f.added}`),
            el('span', { class: 'del' }, `−${f.removed}`)
          )
        ),
        prepared.skipped.map((f) =>
          el('li', { class: 'muted' }, el('span', { class: 'path' }, f.path), el('span', { class: 'tag' }, `skipped: ${f.reason}`))
        )
      )
    )
  );

  const foot = el(
    'div',
    { class: 'foot' },
    el('span', {}, `Model: ${model}`),
    el('span', {}, `Time: ${(durationMs / 1000).toFixed(1)}s`),
    usage && usage.input_tokens != null ? el('span', {}, `Tokens: ${usage.input_tokens.toLocaleString()} in / ${usage.output_tokens.toLocaleString()} out`) : null,
    el('span', {}, 'AI-generated. Verify findings before acting on them.')
  );

  app.replaceChildren(
    ...[
      incomplete ? el('div', { class: 'warnbox' }, 'The review hit the output limit and may be incomplete. Re-run, or lower the diff size in Settings.') : null,
      state.prepared?.skipped?.some((f) => f.reason === 'over the diff size limit')
        ? el('div', { class: 'warnbox' }, 'Some files were not reviewed because the diff is over the size limit. Check "Maximum diff size" in Settings (maximum 600000). If it is already at the maximum, split the PR or review those files separately.')
        : null,
      header,
      summary,
      checklist,
      issues,
      extras,
      files,
      foot,
    ].filter(Boolean)
  );
  setActionsEnabled(true);
}

// ---------- main flow ----------
async function run(modelId) {
  setActionsEnabled(false);
  fillModelPicker(modelId);
  if (!pr) return renderError('This page was opened without a GitHub pull request or GitLab merge request link.');

  const settings = await loadSettings();
  if (!settings.anthropicKey) return renderError('Add your Anthropic API key in Settings first.', { showSettings: true });

  controller = new AbortController();
  const started = Date.now();
  try {
    renderLoading(0, modelId, started);
    const meta = await fetchPr(pr, settings, tabId);
    const prepared = prepareDiff(meta.diff || '', { ignore: settings.ignore, maxChars: Number(settings.maxDiffChars) || 600000, styleSkipChars: Number(settings.styleSkipChars) || 0 });
    if (!prepared.included.length) {
      return renderError(
        prepared.totalFiles
          ? `None of the ${prepared.totalFiles} changed files could be reviewed (all were binary, ignored, or over the size limit).`
          : 'This pull request has no code changes to review.',
        {
          extra: prepared.skipped.length
            ? el('ul', { class: 'file-list' }, prepared.skipped.map((f) => el('li', {}, el('span', { class: 'path' }, f.path), el('span', { class: 'tag' }, f.reason))))
            : null,
        }
      );
    }

    renderLoading(1, modelId, Date.now());
    const user = buildUserMessage({ pr, meta, prepared, settings });
    const result = await runReview({
      apiKey: settings.anthropicKey,
      model: modelId,
      system: SYSTEM_PROMPT,
      user,
      signal: controller.signal,
    });

    renderLoading(2, modelId, Date.now());
    delete meta.diff;
    state = {
      meta,
      prepared: { ...prepared, text: undefined },
      review: result.review,
      usage: result.usage,
      model: result.model,
      incomplete: result.incomplete,
      debug: result.debug || null,
      durationMs: Date.now() - started,
    };
    try {
      sessionStorage.setItem(`review:${job}`, JSON.stringify(state));
    } catch {
      /* storage full or unavailable: the report still renders */
    }
    renderReport();
  } catch (e) {
    if (e.name === 'AbortError') return renderError('Review cancelled.');
    const msg = e.message || String(e);
    renderError(msg, { showSettings: /settings/i.test(msg) });
  } finally {
    controller = null;
  }
}

function markdown() {
  return reviewToMarkdown({ pr, meta: state.meta, review: state.review, prepared: state.prepared, model: state.model });
}

document.getElementById('downloadMd').addEventListener('click', () => {
  if (!state) return;
  const blob = new Blob([markdown()], { type: 'text/markdown' });
  const a = el('a', { href: URL.createObjectURL(blob), download: `review-${pr.label.replace(/[^\w.-]+/g, '-')}.md` });
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
});

// Close the Download menu after choosing an item or clicking elsewhere.
document.addEventListener('click', (e) => {
  const menu = document.getElementById('downloadMenu');
  if (menu.open && (!menu.contains(e.target) || e.target.closest('.menu-item'))) menu.open = false;
});

// ---------- PDF (browser print dialog -> "Save as PDF"; no dependencies) ----------
let printRestore = [];
let savedTitle = null;
window.addEventListener('beforeprint', () => {
  printRestore = [...document.querySelectorAll('details')].filter((d) => !d.open);
  for (const d of printRestore) d.open = true;
});
window.addEventListener('afterprint', () => {
  for (const d of printRestore) d.open = false;
  printRestore = [];
  document.body.classList.remove('print-issues');
  if (savedTitle != null) document.title = savedTitle;
  savedTitle = null;
});

function printReport({ issuesOnly }) {
  if (!state) return;
  savedTitle = document.title;
  document.title = reportFileName(pr, state.meta); // suggested file name
  document.body.classList.toggle('print-issues', issuesOnly);
  toast('Choose "Save as PDF" as the destination.');
  setTimeout(() => window.print(), 300);
}

document.getElementById('downloadPdf').addEventListener('click', () => printReport({ issuesOnly: false }));
document.getElementById('downloadIssuesPdf').addEventListener('click', () => printReport({ issuesOnly: true }));

// ---------- Comment on the PR (always previewed and confirmed by the user) ----------
function openCommentDialog() {
  if (!state) return;
  const textarea = el('textarea', { rows: '16', 'aria-label': 'Comment text' });
  textarea.value = markdown();
  const status = el('p', { class: 'muted dialog-status', role: 'status' });
  const post = el('button', { class: 'btn btn-primary', type: 'button' }, 'Post to PR');
  const copyOpen = el('button', { class: 'btn', type: 'button' }, 'Copy and open PR');
  const cancel = el('button', { class: 'btn', type: 'button' }, 'Cancel');
  const dialog = el(
    'dialog',
    { class: 'modal' },
    el('h2', {}, `Comment on ${pr.label}`),
    el('p', { class: 'muted' }, 'This text will be posted publicly on the pull request as you. Edit it first if you like.'),
    textarea,
    status,
    el('div', { class: 'dialog-actions' }, cancel, copyOpen, post)
  );
  document.body.appendChild(dialog);
  const close = () => {
    dialog.close();
    dialog.remove();
  };
  cancel.addEventListener('click', close);
  dialog.addEventListener('cancel', () => dialog.remove());
  copyOpen.addEventListener('click', async () => {
    try {
      await navigator.clipboard.writeText(textarea.value);
    } catch {
      status.textContent = 'Could not copy to the clipboard.';
      return;
    }
    window.open(pr.platform === 'github' ? `${pr.url}#issuecomment-new` : pr.url, '_blank', 'noopener');
    toast('Copied. Paste it into the comment box.');
    close();
  });
  post.addEventListener('click', async () => {
    post.disabled = copyOpen.disabled = cancel.disabled = true;
    status.textContent = 'Posting…';
    try {
      const settings = await loadSettings();
      const result = await postComment(pr, settings, tabId, textarea.value);
      close();
      toast('Comment posted.');
      if (result.url) window.open(result.url, '_blank', 'noopener');
    } catch (e) {
      status.textContent = e.message || String(e);
      status.classList.add('dialog-error');
      post.disabled = copyOpen.disabled = cancel.disabled = false;
    }
  });
  dialog.showModal();
  textarea.focus();
}

document.getElementById('commentPr').addEventListener('click', openCommentDialog);

document.getElementById('rerun').addEventListener('click', () => {
  run(document.getElementById('rerunModel').value);
});

// Restore after a page reload, otherwise start the review.
(async () => {
  const cached = sessionStorage.getItem(`review:${job}`);
  if (cached && pr) {
    try {
      state = JSON.parse(cached);
      state.review = normalize(state.review); // Upgrade cached single-suggestion reviews without another API call.
      fillModelPicker(params.get('model'));
      renderReport();
      return;
    } catch {
      /* fall through to a fresh run */
    }
  }
  const settings = await loadSettings();
  run(params.get('model') || settings.customModel || settings.model);
})();
