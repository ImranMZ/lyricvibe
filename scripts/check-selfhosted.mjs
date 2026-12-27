// Validates the self-hosted build in dist/ before packaging. Run after `npm run build:selfhosted`.
//
//   node scripts/check-selfhosted.mjs
import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { extensionIdFromPublicKeyBase64 } from './lib/extension-id.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const pkg = JSON.parse(readFileSync(path.join(root, 'package.json'), 'utf8'));
const manifestPath = path.join(root, 'dist', 'manifest.json');
const publicKeyPath = path.join(root, 'keys', 'extension-public-key.txt');
const EXPECTED_UPDATE_URL = 'https://imranmz.github.io/lyricvibe/updates.xml';
const EXPECTED_NAME = 'Kinetic Lyrics';

const errors = [];
function check(condition, message) {
  if (!condition) errors.push(message);
}

if (!existsSync(manifestPath)) {
  console.error('[check-selfhosted] dist/manifest.json missing — run `npm run build:selfhosted` first.');
  process.exit(1);
}
if (!existsSync(publicKeyPath)) {
  console.error('[check-selfhosted] keys/extension-public-key.txt missing.');
  process.exit(1);
}

const m = JSON.parse(readFileSync(manifestPath, 'utf8'));
const publicKey = readFileSync(publicKeyPath, 'utf8').trim();
const extensionId = extensionIdFromPublicKeyBase64(publicKey);

check(m.manifest_version === 3, 'manifest_version must be 3');
check(m.name === EXPECTED_NAME, `name must be "${EXPECTED_NAME}" (got "${m.name}")`);
check(m.short_name === EXPECTED_NAME, `short_name must be "${EXPECTED_NAME}" (got "${m.short_name}")`);
check(m.version === pkg.version, `version ${m.version} must match package.json ${pkg.version}`);
check(m.minimum_chrome_version === '116', 'minimum_chrome_version must be 116');
check(
  JSON.stringify(m.permissions) === JSON.stringify(['activeTab', 'scripting', 'storage']),
  `unexpected permissions: ${JSON.stringify(m.permissions)}`,
);
const hosts = m.host_permissions || [];
check(hosts.length === 5, `expected 5 host permissions, got ${hosts.length}`);
check(
  hosts.every((h) => !h.includes('127.0.0.1') && !h.includes('localhost')),
  'test host permission leaked into the release manifest',
);
check(hosts.includes('https://music.163.com/*'), 'music.163.com host permission missing');
check(m.key === publicKey, 'manifest key does not match keys/extension-public-key.txt');
check(m.update_url === EXPECTED_UPDATE_URL, `update_url must be ${EXPECTED_UPDATE_URL} (got ${m.update_url})`);
check(m.homepage_url === 'https://imranmz.github.io/lyricvibe/', 'homepage_url must point at the live demo');
check(m.action?.default_popup === 'popup.html', 'action.default_popup must be popup.html');
check(Boolean(m.commands?.['toggle-overlay']), 'toggle-overlay command missing');
check(
  !(m.web_accessible_resources || []).some((r) => (r.resources || []).some((f) => !f.endsWith('.woff2'))),
  'web_accessible_resources must only expose bundled fonts',
);

if (errors.length > 0) {
  for (const e of errors) console.error(`[check-selfhosted] FAIL: ${e}`);
  process.exit(1);
}
console.log(
  `[check-selfhosted] OK: ${m.name} ${m.version}, id ${extensionId}, update_url ${m.update_url}`,
);
