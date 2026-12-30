// Settings shared by the popup, options page and report page.

export const MODELS = [
  { id: 'claude-sonnet-5-5', label: 'Sonnet 5.5 (balanced, recommended)' },
  { id: 'claude-haiku-5-5', label: 'Haiku 5.5 (fastest, cheapest)' },
  { id: 'claude-opus-5-5', label: 'Opus 5.5 (most thorough, slower)' },
];

export const DEFAULT_CHECKLIST = `- Code quality: readability, clear naming, small focused functions, no dead or commented-out code
- Reusability: duplicated logic, code that should use or become a shared utility, component or service
- Design: separation of concerns, follows the project's existing patterns and folder structure
- Error handling: failures handled and logged, no swallowed exceptions, useful error messages
- Security: input validation, SQL/command injection, secrets or credentials in code, missing auth checks
- Performance: N+1 queries, unnecessary loops or API/DB calls, missing pagination or indexes
- Tests: new or changed logic covered by tests where the project has them`;

export const DEFAULT_IGNORE = `package-lock.json
yarn.lock
pnpm-lock.yaml
composer.lock
Gemfile.lock
poetry.lock
Pipfile.lock
Cargo.lock
go.sum
*.min.js
*.min.css
*.map
*.svg
*.png
*.jpg
*.jpeg
*.gif
*.ico
*.pdf
*.woff
*.woff2
dist/
build/
vendor/
node_modules/`;

export const DEFAULTS = {
  anthropicKey: '',
  model: 'claude-sonnet-5-5',
  customModel: '',
  autoPopup: 'sites',
  githubToken: '',
  gitlabToken: '',
  checklist: DEFAULT_CHECKLIST,
  context: '',
  ignore: DEFAULT_IGNORE,
  maxDiffChars: 600000,
  styleSkipChars: 150000,
};

export async function loadSettings() {
  return chrome.storage.local.get(DEFAULTS);
}

export async function saveSettings(values) {
  await chrome.storage.local.set(values);
}

export function effectiveModel(settings) {
  return (settings.customModel || '').trim() || settings.model;
}

export function modelLabel(id) {
  const m = MODELS.find((x) => x.id === id);
  return m ? `Claude ${m.label.split(' (')[0]}` : id;
}
