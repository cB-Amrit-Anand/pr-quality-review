import { DEFAULTS } from './settings.js';
import { detectPr } from './sources.js';
import { isPopupSite } from './popup-sites.js';

// Remember only the current site or canonical review URL per tab, across worker restarts.
const keyFor = (id) => `popup:${id}`;

async function checkTab(id) {
  if (!chrome.action.openPopup) return;
  const tab = await chrome.tabs.get(id);
  if (tab.status !== 'complete') return;
  const key = keyFor(id);
  const previous = (await chrome.storage.session.get(key))[key];
  const origin = /^https?:\/\//.test(tab.url) && new URL(tab.url).origin;
  if (!origin || !(await isPopupSite(origin))) {
    if (previous) await chrome.storage.session.remove(key);
    return;
  }
  const review = detectPr(tab.url);
  const target = review?.url || origin;
  if (previous === target || !tab.active) return;
  const { autoPopup } = await chrome.storage.local.get({ autoPopup: DEFAULTS.autoPopup });
  if (autoPopup === 'off') return;

  // Returning to the repository from a PR should not interrupt browsing.
  const enteringSite = !previous || new URL(previous).origin !== origin;
  if (review || (autoPopup === 'sites' && enteringSite)) {
    const win = await chrome.windows.get(tab.windowId);
    if (!win.focused || win.type !== 'normal') return;
    const current = await chrome.tabs.get(id);
    if (!current.active || current.windowId !== win.id || current.url !== tab.url || current.status !== 'complete') return;
    await chrome.action.openPopup({ windowId: tab.windowId });
  }
  await chrome.storage.session.set({ [key]: target });
}

// A navigation can emit URL, completion and activation events together.
let pending = Promise.resolve();
function enqueue(task) {
  pending = pending.then(task).catch(() => {
    // The tab may have closed, or Chrome may already be showing a popup.
  });
  return pending;
}

chrome.tabs.onUpdated.addListener((id, change) => {
  if (change.url || change.status === 'complete') return enqueue(() => checkTab(id));
});
chrome.tabs.onActivated.addListener(({ tabId }) => enqueue(() => checkTab(tabId)));
chrome.windows.onFocusChanged.addListener((windowId) => {
  if (windowId === chrome.windows.WINDOW_ID_NONE) return;
  return enqueue(async () => {
    const [tab] = await chrome.tabs.query({ active: true, windowId });
    if (tab) await checkTab(tab.id);
  });
});
chrome.tabs.onRemoved.addListener((id) => enqueue(() => chrome.storage.session.remove(keyFor(id))));
