export const BUILT_IN_SITES = ['https://github.com', 'https://gitlab.com'];

// Unpacked extensions can run updated scripts while Chrome still has the
// pre-1.8 manifest in memory. A page refresh alone cannot add permissions.
export function needsSiteAccessReload() {
  return !chrome.runtime.getManifest().optional_host_permissions?.length;
}

// Use just the origin, even when someone pastes a project or merge request link.
export function siteOrigin(input) {
  const text = (input || '').trim();
  if (!text || /[\s\\]/.test(text)) return null;
  const address = text.includes('://') ? text : `https://${text}`;
  if (!/^https?:\/\/[^/?#]/i.test(address)) return null;
  try {
    const url = new URL(address);
    // Some Chrome versions serialize a literal wildcard as %2A.
    if (url.username || url.password || /[*%]/.test(url.hostname)) return null;
    return url.origin;
  } catch {
    return null;
  }
}

// Never request or remove a required permission through the website controls.
export function gitlabPattern(origin) {
  if (!origin || siteOrigin(origin) !== origin) return null;
  const url = new URL(origin);
  if (chrome.runtime.getManifest().host_permissions.includes(`${url.protocol}//${url.hostname}/*`)) return null;
  return `${origin}/*`;
}

// Chrome persists optional grants. Settings and the toolbar share this list.
export async function addedSites() {
  const { origins } = await chrome.permissions.getAll();
  return origins.flatMap((pattern) => {
    const origin = siteOrigin(pattern);
    return origin && gitlabPattern(origin) === pattern ? [origin] : [];
  }).sort();
}

export async function hasSiteAccess(pattern) {
  const { origins } = await chrome.permissions.getAll();
  return origins.includes(pattern);
}

export async function isPopupSite(origin) {
  if (BUILT_IN_SITES.includes(origin)) return true;
  const pattern = gitlabPattern(origin);
  return pattern !== null && hasSiteAccess(pattern);
}
