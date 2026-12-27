import { build, context } from 'esbuild';
import { cpSync, mkdirSync, rmSync, writeFileSync, readFileSync, existsSync, readdirSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.dirname(fileURLToPath(import.meta.url));
const out = path.join(root, 'dist');
const watch = process.argv.includes('--watch');
const selfHosted = process.argv.includes('--selfhosted') || process.env.LVX_SELF_HOSTED === '1';
const pkg = JSON.parse(readFileSync(path.join(root, 'package.json'), 'utf8'));
const UPDATE_URL = 'https://imranmz.github.io/lyricvibe/updates.xml';

const common = {
  bundle: true,
  logLevel: 'info',
  sourcemap: false,
  minify: false,
  target: 'chrome116',
  jsx: 'automatic',
  jsxImportSource: 'preact',
  define: { 'process.env.NODE_ENV': watch ? '"development"' : '"production"' },
  absWorkingDir: root,
};

const entries = [
  { entryPoints: ['src/background/index.ts'], outfile: path.join(out, 'background.js'), format: 'esm' },
  { entryPoints: ['src/overlay/index.ts'], outfile: path.join(out, 'overlay.js'), format: 'iife' },
  { entryPoints: ['src/bridge/index.ts'], outfile: path.join(out, 'bridge.js'), format: 'iife' },
  { entryPoints: ['src/popup/main.tsx'], outfile: path.join(out, 'popup.js'), format: 'iife' },
  { entryPoints: ['src/options/main.tsx'], outfile: path.join(out, 'options.js'), format: 'iife' },
];

/** Fonts bundled with the extension (self-hosted WOFF2, no Google Fonts requests). */
const FONT_FILES = [
  ['@fontsource/bebas-neue/files/bebas-neue-latin-400-normal.woff2', 'bebas-neue.woff2'],
  ['@fontsource-variable/dm-sans/files/dm-sans-latin-wght-normal.woff2', 'dm-sans.woff2'],
  ['@fontsource-variable/syne/files/syne-latin-wght-normal.woff2', 'syne.woff2'],
  ['@fontsource-variable/unbounded/files/unbounded-latin-wght-normal.woff2', 'unbounded.woff2'],
  ['@fontsource-variable/orbitron/files/orbitron-latin-wght-normal.woff2', 'orbitron.woff2'],
  ['@fontsource-variable/playfair-display/files/playfair-display-latin-wght-normal.woff2', 'playfair-display.woff2'],
  ['@fontsource/noto-nastaliq-urdu/files/noto-nastaliq-urdu-arabic-700-normal.woff2', 'noto-nastaliq-urdu.woff2'],
];

function extensionPublicKey() {
  const pubPath = path.join(root, 'keys', 'extension-public-key.txt');
  if (!existsSync(pubPath)) {
    throw new Error('keys/extension-public-key.txt is missing — run `node scripts/keygen.mjs` first.');
  }
  return readFileSync(pubPath, 'utf8').trim();
}

function manifest() {
  const m = {
    manifest_version: 3,
    name: 'Kinetic Lyrics',
    short_name: 'Kinetic Lyrics',
    version: pkg.version,
    homepage_url: 'https://imranmz.github.io/lyricvibe/',
    description:
      'Premium synced lyrics overlay for YouTube Music, Spotify Web, SoundCloud, YouTube and HTML5 media.',
    minimum_chrome_version: '116',
    permissions: ['activeTab', 'scripting', 'storage'],
    host_permissions: [
      'https://music.163.com/*',
      'https://music.youtube.com/*',
      'https://www.youtube.com/*',
      'https://open.spotify.com/*',
      'https://soundcloud.com/*',
    ],
    background: { service_worker: 'background.js', type: 'module' },
    action: {
      default_popup: 'popup.html',
      default_title: 'Kinetic Lyrics',
      default_icon: { 16: 'icons/icon16.png', 32: 'icons/icon32.png', 48: 'icons/icon48.png', 128: 'icons/icon128.png' },
    },
    icons: { 16: 'icons/icon16.png', 32: 'icons/icon32.png', 48: 'icons/icon48.png', 128: 'icons/icon128.png' },
    options_ui: { page: 'options.html', open_in_tab: true },
    commands: {
      'toggle-overlay': {
        suggested_key: { default: 'Ctrl+Shift+L', mac: 'Command+Shift+L' },
        description: 'Toggle Kinetic Lyrics overlay',
      },
    },
    web_accessible_resources: [
      { resources: ['fonts/*.woff2'], matches: ['<all_urls>'] },
    ],
  };
  if (selfHosted) {
    // Self-hosted channel: Chrome uses `key` for the stable CRX extension ID (matching the CRX
    // signature) and `update_url` to poll the GitHub Pages update manifest.
    m.key = extensionPublicKey();
    m.update_url = UPDATE_URL;
  }
  return m;
}

function copyStatic() {
  mkdirSync(path.join(out, 'icons'), { recursive: true });
  mkdirSync(path.join(out, 'fonts'), { recursive: true });
  writeFileSync(path.join(out, 'manifest.json'), JSON.stringify(manifest(), null, 2));

  for (const page of ['popup', 'options']) {
    cpSync(path.join(root, 'src', page, 'index.html'), path.join(out, `${page}.html`));
    cpSync(path.join(root, 'src', page, 'styles.css'), path.join(out, `${page}.css`));
  }

  for (const [src, dest] of FONT_FILES) {
    const from = path.join(root, 'node_modules', src);
    if (existsSync(from)) cpSync(from, path.join(out, 'fonts', dest));
    else console.warn(`[fonts] missing ${src}`);
  }

  const iconDir = path.join(root, 'src', 'assets', 'icons');
  if (existsSync(iconDir)) {
    for (const f of readdirSync(iconDir)) {
      if (f.endsWith('.png')) cpSync(path.join(iconDir, f), path.join(out, 'icons', f));
    }
  }
}

if (!watch) rmSync(out, { recursive: true, force: true });
mkdirSync(out, { recursive: true });
copyStatic();

if (watch) {
  const ctxs = await Promise.all(entries.map((e) => context({ ...common, ...e })));
  await Promise.all(ctxs.map((c) => c.watch()));
  console.log('[build] watching...');
} else {
  await Promise.all(entries.map((e) => build({ ...common, ...e })));
  console.log(`[build] done${selfHosted ? ' (self-hosted channel)' : ''} ->`, out);
}
