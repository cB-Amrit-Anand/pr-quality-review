// Parses a unified diff, drops ignored/binary files, and formats the rest with
// new-file line numbers so the model can point at exact lines.

export function parseDiff(text) {
  const files = [];
  let cur = null;
  const lines = text.replace(/\r\n/g, '\n').split('\n');
  if (lines.length && lines[lines.length - 1] === '') lines.pop();

  for (const line of lines) {
    if (line.startsWith('diff --git ')) {
      const idx = line.lastIndexOf(' b/');
      const path = idx >= 0 ? line.slice(idx + 3) : line.slice(11);
      cur = { path, status: 'modified', binary: false, lines: [], added: 0, removed: 0 };
      files.push(cur);
      continue;
    }
    if (!cur) continue;
    if (line.startsWith('new file mode')) cur.status = 'added';
    else if (line.startsWith('deleted file mode')) cur.status = 'deleted';
    else if (line.startsWith('rename to ')) {
      cur.status = 'renamed';
      cur.path = line.slice(10);
    } else if (line.startsWith('Binary files ') || line.startsWith('GIT binary patch')) cur.binary = true;
    else if (line.startsWith('+++ ') && !line.startsWith('+++ /dev/null')) {
      cur.path = line.slice(4).replace(/^b\//, '');
    }
    cur.lines.push(line);
  }

  for (const f of files) {
    let inHunk = false;
    for (const l of f.lines) {
      if (l.startsWith('@@')) inHunk = true;
      else if (inHunk && l.startsWith('+')) f.added++;
      else if (inHunk && l.startsWith('-')) f.removed++;
    }
  }
  return files;
}

export function parseIgnore(text) {
  return (text || '')
    .split('\n')
    .map((s) => s.trim())
    .filter((s) => s && !s.startsWith('#'));
}

export function isIgnored(path, patterns) {
  const p = path.replace(/^\.\//, '');
  const base = p.split('/').pop();
  for (const pat of patterns) {
    if (pat.endsWith('/')) {
      if (p.startsWith(pat) || p.includes('/' + pat)) return true;
    } else if (pat.startsWith('*.')) {
      if (p.toLowerCase().endsWith(pat.slice(1).toLowerCase())) return true;
    } else if (base === pat || p === pat || p.endsWith('/' + pat)) {
      return true;
    }
  }
  return false;
}

function pad(n) {
  return String(n).padStart(5, ' ');
}

export function formatFile(f, perFileCap) {
  const out = [];
  let newLn = 0;
  let inHunk = false;
  for (const line of f.lines) {
    const m = line.match(/^@@ -\d+(?:,\d+)? \+(\d+)(?:,\d+)? @@(.*)$/);
    if (m) {
      newLn = Number(m[1]);
      inHunk = true;
      out.push(line);
      continue;
    }
    if (!inHunk) continue;
    if (line.startsWith('\\')) continue; // "\ No newline at end of file"
    if (line.startsWith('+')) {
      out.push(`+${pad(newLn)} | ${line.slice(1)}`);
      newLn++;
    } else if (line.startsWith('-')) {
      out.push(`-${pad('')} | ${line.slice(1)}`);
    } else {
      out.push(` ${pad(newLn)} | ${line.slice(1)}`);
      newLn++;
    }
  }
  let body = out.join('\n');
  let truncated = false;
  if (body.length > perFileCap) {
    const cut = body.lastIndexOf('\n', perFileCap);
    const kept = body.slice(0, cut > 0 ? cut : perFileCap);
    const droppedLines = body.slice(kept.length).split('\n').length - 1;
    body = `${kept}\n[... ${droppedLines} more lines of this file not shown ...]`;
    truncated = true;
  }
  return { body, truncated };
}

const STYLE_RE = /\.(s[ac]ss|css|less|styl)$/i;
export const isStyleFile = (path) => STYLE_RE.test(path);

// styleSkipChars: when the reviewable diff is bigger than this, stylesheet files
// (.css/.scss/.sass/.less) are skipped so the review focuses on logic. 0 = never skip.
export function prepareDiff(rawDiff, { ignore = '', maxChars = 600000, styleSkipChars = 0 } = {}) {
  const patterns = parseIgnore(ignore);
  const files = parseDiff(rawDiff);
  const perFileCap = Math.max(8000, Math.floor(maxChars / 3));
  const included = [];
  const skipped = [];
  const candidates = [];

  for (const f of files) {
    if (f.binary) {
      skipped.push({ path: f.path, reason: 'binary file' });
      continue;
    }
    if (isIgnored(f.path, patterns)) {
      skipped.push({ path: f.path, reason: 'ignored by pattern' });
      continue;
    }
    if (!f.lines.some((l) => l.startsWith('@@'))) {
      skipped.push({ path: f.path, reason: f.status === 'renamed' ? 'renamed only, no content change' : 'no content change' });
      continue;
    }
    const { body, truncated } = formatFile(f, perFileCap);
    const header = `=== FILE: ${f.path} (${f.status}, +${f.added} -${f.removed}) ===`;
    candidates.push({ f, truncated, chunk: `${header}\n${body}\n` });
  }

  const skipStyles = styleSkipChars > 0 && candidates.reduce((a, c) => a + c.chunk.length, 0) > styleSkipChars;
  const chunks = [];
  let total = 0;
  for (const { f, truncated, chunk } of candidates) {
    if (skipStyles && isStyleFile(f.path)) {
      skipped.push({ path: f.path, reason: 'stylesheet skipped (large diff)' });
      continue;
    }
    if (total + chunk.length > maxChars) {
      skipped.push({ path: f.path, reason: 'over the diff size limit' });
      continue;
    }
    total += chunk.length;
    chunks.push(chunk);
    included.push({ path: f.path, status: f.status, added: f.added, removed: f.removed, truncated });
  }

  return {
    text: chunks.join('\n'),
    included,
    skipped,
    totalFiles: files.length,
    added: included.reduce((a, f) => a + f.added, 0),
    removed: included.reduce((a, f) => a + f.removed, 0),
  };
}
