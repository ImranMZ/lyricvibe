// Assembles the static GitHub Pages site in site/:
//   index.html + demo assets + real overlay bundle (self-hosted build) + fonts + icon
//   updates.xml (Chrome extension update manifest) + signed .crx + manual-install .zip
//
// Expects:
//   npm run build:selfhosted
//   npm run zip
//   npm run crx
import { cpSync, existsSync, mkdirSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { extensionIdFromPublicKeyBase64 } from './lib/extension-id.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const site = path.join(root, 'site');
const dist = path.join(root, 'dist');
const artifacts = path.join(root, 'artifacts');
const pkg = JSON.parse(readFileSync(path.join(root, 'package.json'), 'utf8'));

const SITE_URL = 'https://imranmz.github.io/lyricvibe/';
const UPDATE_URL = `${SITE_URL}updates.xml`;
const CRX_NAME = `kinetic-lyrics-v${pkg.version}.crx`;
const ZIP_NAME = `kinetic-lyrics-v${pkg.version}.zip`;
const CRX_URL = `${SITE_URL}${CRX_NAME}`;

function fail(message) {
  console.error(`[site] ${message}`);
  process.exit(1);
}

const manifestPath = path.join(dist, 'manifest.json');
if (!existsSync(manifestPath)) fail('dist/manifest.json missing — run `npm run build:selfhosted` first.');
const manifest = JSON.parse(readFileSync(manifestPath, 'utf8'));
if (manifest.version !== pkg.version) fail(`manifest version ${manifest.version} != package ${pkg.version}`);
if (manifest.update_url !== UPDATE_URL) fail(`manifest update_url must be ${UPDATE_URL} (got ${manifest.update_url})`);
if (!manifest.key) fail('self-hosted manifest is missing the `key` field');

const publicKeyPath = path.join(root, 'keys', 'extension-public-key.txt');
const publicKey = readFileSync(publicKeyPath, 'utf8').trim();
if (manifest.key !== publicKey) fail('manifest key does not match keys/extension-public-key.txt');
const extensionId = extensionIdFromPublicKeyBase64(publicKey);

const srcZip = path.join(artifacts, `${pkg.name}-v${pkg.version}.zip`);
const srcCrx = path.join(artifacts, CRX_NAME);
if (!existsSync(srcZip)) fail(`${path.relative(root, srcZip)} missing — run \`npm run zip\` first.`);
if (!existsSync(srcCrx)) fail(`${path.relative(root, srcCrx)} missing — run \`npm run crx\` first.`);
if (readFileSync(srcCrx).subarray(0, 4).toString('ascii') !== 'Cr24') fail('CRX file has an invalid header');

rmSync(site, { recursive: true, force: true });
mkdirSync(site, { recursive: true });

// Demo page + assets.
for (const file of ['index.html', 'demo.css', 'demo.js', 'neon-skyline.wav']) {
  const from = path.join(root, 'demo', file);
  if (!existsSync(from)) fail(`missing demo/${file}`);
  cpSync(from, path.join(site, file));
}

// Real overlay bundle + fonts used by the demo and the extension overlay.
cpSync(path.join(dist, 'overlay.js'), path.join(site, 'overlay.js'));
mkdirSync(path.join(site, 'fonts'), { recursive: true });
for (const file of readdirSync(path.join(dist, 'fonts'))) {
  if (file.endsWith('.woff2')) cpSync(path.join(dist, 'fonts', file), path.join(site, 'fonts', file));
}
const icon = path.join(dist, 'icons', 'icon128.png');
if (!existsSync(icon)) fail('dist/icons/icon128.png missing');
cpSync(icon, path.join(site, 'icon128.png'));

// Downloadable packages.
cpSync(srcCrx, path.join(site, CRX_NAME));
cpSync(srcZip, path.join(site, ZIP_NAME));

// Chrome self-hosted update manifest.
const updatesXml = `<?xml version='1.0' encoding='UTF-8'?>
<gupdate xmlns='http://www.google.com/update2/response' protocol='2.0'>
  <app appid='${extensionId}'>
    <updatecheck codebase='${CRX_URL}' version='${pkg.version}' />
  </app>
</gupdate>
`;
writeFileSync(path.join(site, 'updates.xml'), updatesXml);
// Serve every file verbatim on GitHub Pages (no Jekyll processing).
writeFileSync(path.join(site, '.nojekyll'), '');

function kb(file) {
  return `${(statSync(path.join(site, file)).size / 1024).toFixed(1)} KB`;
}
console.log(`[site] assembled site/ for Kinetic Lyrics ${pkg.version}`);
console.log(`[site] extension id  ${extensionId}`);
console.log(`[site] update feed   ${UPDATE_URL}`);
console.log(`[site] crx           ${CRX_NAME} (${kb(CRX_NAME)})`);
console.log(`[site] zip           ${ZIP_NAME} (${kb(ZIP_NAME)})`);
