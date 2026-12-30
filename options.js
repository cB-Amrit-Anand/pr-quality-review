import { loadSettings, saveSettings, MODELS, DEFAULT_CHECKLIST, DEFAULTS } from './lib/settings.js';
import { testKey } from './lib/claude.js';
import { addedSites, BUILT_IN_SITES, gitlabPattern, needsSiteAccessReload, siteOrigin } from './lib/popup-sites.js';

const $ = (id) => document.getElementById(id);
const FIELDS = ['anthropicKey', 'model', 'customModel', 'autoPopup', 'githubToken', 'gitlabToken', 'checklist', 'context', 'ignore', 'maxDiffChars', 'styleSkipChars'];

function setStatus(el, text, cls = '') {
  el.textContent = text;
  el.className = 'status ' + cls;
}

// Site access is saved immediately by Chrome, independently of Save settings.
function setupWebsites() {
  const input = $('siteUrl');
  const status = $('siteStatus');
  if (needsSiteAccessReload()) {
    input.disabled = true;
    const button = $('addSite');
    button.type = 'button';
    button.textContent = 'Reload extension';
    button.addEventListener('click', () => chrome.runtime.reload());
    $('siteHint').textContent = 'Chrome needs to load the updated site permissions. Save any edits and keep Developer mode on in chrome://extensions before reloading. Then reopen Settings to add the website.';
    return;
  }
  let sites = [];

  function siteRow(origin) {
    const row = document.createElement('li');
    const link = document.createElement('a');
    link.href = origin;
    link.target = '_blank';
    link.rel = 'noopener noreferrer';
    link.textContent = origin;
    row.append(link);
    if (BUILT_IN_SITES.includes(origin)) {
      const label = document.createElement('span');
      label.className = 'chip sev-nit';
      label.textContent = 'Built in';
      row.append(label);
    } else {
      const remove = document.createElement('button');
      remove.type = 'button';
      remove.className = 'btn';
      remove.textContent = 'Remove';
      remove.setAttribute('aria-label', `Remove ${origin}`);
      remove.addEventListener('click', () => changeAccess(origin, false, remove));
      row.append(remove);
    }
    return row;
  }

  async function refresh() {
    sites = [...BUILT_IN_SITES, ...await addedSites()];
    $('siteList').replaceChildren(...sites.map(siteRow));
  }

  async function changeAccess(origin, add, button) {
    const pattern = gitlabPattern(origin);
    if (!pattern) return setStatus(status, 'Enter the address of a self-hosted GitLab site.', 'err');
    const access = { origins: [pattern] };
    button.disabled = true;
    try {
      const granted = add ? await chrome.permissions.request(access) : await chrome.permissions.remove(access);
      await refresh();
      if (add && !granted) return setStatus(status, 'Access declined. Click Add website to try again.', 'err');
      if (sites.includes(origin) !== add) throw new Error('Site access did not change.');
      if (add) input.value = '';
      input.focus();
      setStatus(status, `${add ? 'Added' : 'Removed'} ${origin}.`, 'ok');
    } catch (error) {
      setStatus(status, `Could not update site access. ${error.message} Check site access in chrome://extensions.`, 'err');
    } finally {
      button.disabled = false;
    }
  }

  $('siteForm').addEventListener('submit', (event) => {
    event.preventDefault();
    const origin = siteOrigin(input.value);
    if (!origin) return setStatus(status, 'Enter a valid HTTP or HTTPS site without credentials or wildcards.', 'err');
    if (sites.includes(origin)) return setStatus(status, 'This website is already on the list.');
    changeAccess(origin, true, $('addSite'));
  });
  input.addEventListener('input', () => setStatus(status, ''));

  // Reflect changes made from the toolbar or Chrome's site access controls.
  const reload = () => refresh().catch(() => setStatus(status, 'Could not read site access. Reload Settings.', 'err'));
  chrome.permissions.onAdded.addListener(reload);
  chrome.permissions.onRemoved.addListener(reload);
  reload().then(() => {
    const origin = siteOrigin(new URLSearchParams(location.search).get('site'));
    if (gitlabPattern(origin) && !sites.includes(origin)) input.value = origin;
  });
}

(async () => {
  for (const m of MODELS) {
    const o = document.createElement('option');
    o.value = m.id;
    o.textContent = m.label;
    $('model').appendChild(o);
  }

  const s = await loadSettings();
  for (const f of FIELDS) $(f).value = s[f];
  setupWebsites();

  $('toggleKey').addEventListener('click', () => {
    const el = $('anthropicKey');
    el.type = el.type === 'password' ? 'text' : 'password';
    $('toggleKey').textContent = el.type === 'password' ? 'Show' : 'Hide';
  });

  $('resetChecklist').addEventListener('click', (e) => {
    e.preventDefault();
    $('checklist').value = DEFAULT_CHECKLIST;
  });

  $('testKey').addEventListener('click', async () => {
    const key = $('anthropicKey').value.trim();
    if (!key) return setStatus($('keyStatus'), 'Enter a key first.', 'err');
    setStatus($('keyStatus'), 'Checking…');
    try {
      const ids = await testKey(key);
      const dl = $('modelList');
      dl.textContent = '';
      for (const id of ids) {
        const o = document.createElement('option');
        o.value = id;
        dl.appendChild(o);
      }
      setStatus($('keyStatus'), `Key works. ${ids.length} models available (see the custom model list).`, 'ok');
    } catch (e) {
      setStatus($('keyStatus'), 'Key check failed: ' + e.message, 'err');
    }
  });

  $('save').addEventListener('click', async () => {
    const values = {};
    for (const f of FIELDS) values[f] = $(f).value;
    values.anthropicKey = values.anthropicKey.trim();
    values.githubToken = values.githubToken.trim();
    values.gitlabToken = values.gitlabToken.trim();
    values.customModel = values.customModel.trim();
    let n = parseInt(values.maxDiffChars, 10);
    if (!Number.isFinite(n)) n = DEFAULTS.maxDiffChars;
    values.maxDiffChars = Math.min(600000, Math.max(20000, n));
    $('maxDiffChars').value = values.maxDiffChars;
    let sk = parseInt(values.styleSkipChars, 10);
    if (!Number.isFinite(sk) || sk < 0) sk = DEFAULTS.styleSkipChars;
    values.styleSkipChars = Math.min(600000, sk);
    $('styleSkipChars').value = values.styleSkipChars;
    await saveSettings(values);
    setStatus($('saveStatus'), 'Saved.', 'ok');
    setTimeout(() => setStatus($('saveStatus'), ''), 2500);
  });
})();
