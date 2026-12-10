import { loadSettings, saveSettings, MODELS, DEFAULT_CHECKLIST, DEFAULTS } from './lib/settings.js';
import { testKey } from './lib/claude.js';

const $ = (id) => document.getElementById(id);
const FIELDS = ['anthropicKey', 'model', 'customModel', 'githubToken', 'gitlabToken', 'checklist', 'context', 'ignore', 'maxDiffChars', 'styleSkipChars'];

function setStatus(el, text, cls = '') {
  el.textContent = text;
  el.className = 'status ' + cls;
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
