import { loadSettings, MODELS, effectiveModel } from './lib/settings.js';
import { detectPr } from './lib/sources.js';
import { gitlabPattern, hasSiteAccess, siteOrigin } from './lib/popup-sites.js';

const $ = (id) => document.getElementById(id);

function openSettings() {
  chrome.runtime.openOptionsPage();
  window.close();
}
$('settings').addEventListener('click', openSettings);
$('open-settings').addEventListener('click', openSettings);

async function setupSiteAccess(origin) {
  const pattern = gitlabPattern(origin);
  if (!pattern) return;
  const button = $('site-access');
  let allowed = await hasSiteAccess(pattern);
  const label = () => {
    button.textContent = `${allowed ? 'Disable' : 'Enable'} automatic popups on ${new URL(origin).host}`;
  };
  label();
  button.classList.remove('hidden');
  button.addEventListener('click', async () => {
    button.disabled = true;
    try {
      const request = { origins: [pattern] };
      if (allowed) await chrome.permissions.remove(request);
      else await chrome.permissions.request(request);
      allowed = await hasSiteAccess(pattern);
      label();
      $('site-status').textContent = allowed ? 'Automatic popups enabled.' : 'Use the toolbar icon to open the reviewer.';
    } catch {
      $('site-status').textContent = 'Could not change site access. Check extension permissions in Chrome.';
    } finally {
      button.disabled = false;
    }
  });
}

(async () => {
  const settings = await loadSettings();
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  const pr = tab && tab.url ? detectPr(tab.url) : null;
  const origin = siteOrigin(tab?.url);
  if (gitlabPattern(origin)) {
    $('manage-sites').href = `options.html?site=${encodeURIComponent(origin)}#git-websites`;
  }
  // A single-page navigation can change the review target while the popup is open.
  chrome.tabs.onUpdated.addListener((id, change) => {
    if (id === tab?.id && change.url && change.url !== tab.url) window.close();
  });

  if (!settings.anthropicKey) $('no-key').classList.remove('hidden');
  if (!pr) {
    $('not-pr').classList.remove('hidden');
    return;
  }
  if (pr.platform === 'gitlab' && settings.autoPopup !== 'off' && chrome.action.openPopup) {
    setupSiteAccess(pr.origin).catch(() => {
      $('site-status').textContent = 'Could not check automatic popup access for this site.';
    });
  }

  $('platform').textContent = pr.platform === 'github' ? 'GitHub pull request' : 'GitLab merge request';
  $('label').textContent = pr.label;

  const sel = $('model');
  const current = effectiveModel(settings);
  const options = [...MODELS];
  if (!options.some((m) => m.id === current)) options.unshift({ id: current, label: `${current} (custom)` });
  for (const m of options) {
    const o = document.createElement('option');
    o.value = m.id;
    o.textContent = m.label;
    if (m.id === current) o.selected = true;
    sel.appendChild(o);
  }

  if (!settings.anthropicKey) return;
  $('ready').classList.remove('hidden');

  $('review').addEventListener('click', async () => {
    const params = new URLSearchParams({
      tab: String(tab.id),
      url: tab.url,
      model: sel.value,
      job: String(Date.now()),
    });
    await chrome.tabs.create({ url: chrome.runtime.getURL(`report.html?${params}`), index: tab.index + 1 });
    window.close();
  });
})();
