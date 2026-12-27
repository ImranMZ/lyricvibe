# Self-hosted releases & auto-updates

Kinetic Lyrics is distributed **outside the Chrome Web Store** — free, from this repository and GitHub Pages. Every tagged release publishes:

| Artifact | Where | What it is |
| --- | --- | --- |
| Live demo | <https://imranmz.github.io/lyricvibe/> | Static page running the real `overlay.js` bundle with a bundled demo song |
| Manual install zip | [GitHub Releases](https://github.com/ImranMZ/lyricvibe/releases) and <https://imranmz.github.io/lyricvibe/kinetic-lyrics-v2.1.0.zip> | The self-hosted build, unpacked/loaded manually |
| Signed CRX3 package | [GitHub Releases](https://github.com/ImranMZ/lyricvibe/releases) and <https://imranmz.github.io/lyricvibe/kinetic-lyrics-v2.1.0.crx> | The same build, signed for policy-managed auto-updates |
| Update manifest | <https://imranmz.github.io/lyricvibe/updates.xml> | Chrome update feed (`update_url`) pointing at the CRX above |

The extension ID is fixed at **`jiejcfgldfelfimgidbcofjddfneeoan`** for every release, because every CRX is signed with the same private key.

---

## Install

### Option A — Load unpacked (works everywhere, manual updates)

1. Download the latest `kinetic-lyrics-v<version>.zip` from [GitHub Releases](https://github.com/ImranMZ/lyricvibe/releases) (or the download link on the demo page).
2. Unzip it into a folder you keep (for example `Documents\kinetic-lyrics`). Do **not** delete it afterwards — Chrome loads the extension from that folder.
3. Open `chrome://extensions` (or `edge://extensions`, `brave://extensions`), turn on **Developer mode**, click **Load unpacked** and pick the unzipped folder.

That's it — the zip already contains the self-hosted build (with the `key` and `update_url` fields).

To **update**, download the new zip, unzip it over the same folder (replace all files), then click the reload icon on the Kinetic Lyrics card in `chrome://extensions`. Open tabs pick up the new version after a reload; the overlay itself hides/shows without refreshing the page.

> Browsers do not auto-update manually loaded extensions. Use Option B if you want automatic updates.

### Option B — Policy-managed install with auto-update (Chrome / Edge)

On Chrome and Edge stable, a CRX downloaded outside the Web Store cannot be installed by simply double-clicking it. Instead, an administrator installs it through browser policy; the policy-installed extension then polls `update_url` (declared in the build's manifest) and updates itself silently from `updates.xml`.

The build produced by `npm run build:selfhosted` contains:

```json
"key": "<the public key in keys/extension-public-key.txt>",
"update_url": "https://imranmz.github.io/lyricvibe/updates.xml"
```

`updates.xml` points at `https://imranmz.github.io/lyricvibe/kinetic-lyrics-v<version>.crx` and is the only file the browser polls.

#### Windows (Chrome and Edge)

Create a `.reg` file (replace `C:\Program Files\KineticLyrics\extension.crx` with a path where you saved the CRX from the release) and run it, or push the same registry values through Group Policy / Intune:

```reg
Windows Registry Editor Version 5.00

; Chrome (HKLM = all users, HKCU = current user only)
[HKEY_LOCAL_MACHINE\SOFTWARE\Policies\Google\Chrome\ExtensionInstallForcelist]
"1"="jiejcfgldfelfimgidbcofjddfneeoan;https://imranmz.github.io/lyricvibe/updates.xml"

; Microsoft Edge
[HKEY_LOCAL_MACHINE\SOFTWARE\Policies\Microsoft\Edge\ExtensionInstallForcelist]
"1"="jiejcfgldfelfimgidbcofjddfneeoan;https://imranmz.github.io/lyricvibe/updates.xml"
```

Restart the browser and confirm `chrome://policy` (or `edge://policy`) shows the policy. The extension is installed from the update feed and updated automatically on later releases.

#### macOS (Chrome and Edge)

Use the `com.google.Chrome` (or `com.microsoft.Edge`) preference domain:

```bash
sudo defaults write com.google.Chrome ExtensionInstallForcelist -array "jiejcfgldfelfimgidbcofjddfneeoan;https://imranmz.github.io/lyricvibe/updates.xml"
# Edge:
sudo defaults write com.microsoft.Edge ExtensionInstallForcelist -array "jiejcfgldfelfimgidbcofjddfneeoan;https://imranmz.github.io/lyricvibe/updates.xml"
```

On managed Macs use a Configuration Profile with the `ExtensionInstallForcelist` payload instead of `defaults`.

#### Linux (Chrome / Chromium / Edge)

Write a policy file for Chrome/Chromium at `/etc/opt/chrome/policies/managed/kinetic-lyrics.json` (or `/etc/opt/edge/policies/managed/kinetic-lyrics.json` for Edge; Chromium may read `/etc/chromium/policies/managed/`):

```json
{
  "ExtensionInstallForcelist": [
    "jiejcfgldfelfimgidbcofjddfneeoan;https://imranmz.github.io/lyricvibe/updates.xml"
  ]
}
```

On Linux, `ExtensionInstallForcelist` installs the extension without the Web Store and keeps it updated from the feed. `ExtensionSettings` with `"installation_mode": "force_installed"` and an `"update_url"` can be used instead for per-extension settings.

#### Unmanaged machines — the honest limitations

- **Chrome/Edge stable on Windows and macOS** refuse off-store CRX installs unless the browser is managed by policy (above) or the CRX is sideloaded through developer tooling. This is a browser security rule, not a limitation of Kinetic Lyrics.
- **Developer-mode "Load unpacked"** always works, but does not auto-update — reload the unpacked folder after replacing its files.
- **Chrome for Testing / Chromium builds** are more permissive; `--load-extension` and `--enable-features=...` flags are development conveniences and are not a supported distribution channel for end users.
- **Keyboard shortcut:** the default `Ctrl+Shift+L` (`Command+Shift+L` on macOS) can be rebound at `chrome://extensions/shortcuts`.

---

## How a release is cut

Releases are automated by [`.github/workflows/release.yml`](../.github/workflows/release.yml), triggered by pushing a `v*` tag (or manually via **Actions → Release → Run workflow**). The workflow:

1. Installs dependencies and runs typecheck, lint, unit tests, the production build with manifest validation and the Playwright E2E suite.
2. Writes the repository secret `CRX_PRIVATE_KEY` to a temporary file and verifies it matches the committed public key (`node scripts/keygen.mjs --check`).
3. Runs `npm run build:selfhosted` (adds `key` + `update_url` to `dist/manifest.json`), validates the manifest, then `npm run zip`, `npm run crx` and `npm run site`.
4. Deploys `site/` to GitHub Pages and creates/updates the GitHub Release for the tag with the `.zip` and `.crx` attached.

### Release checklist

1. Bump `version` in `package.json` (e.g. `npm version 2.2.0 --no-git-tag-version`) and update version references in `README.md` / this document.
2. Run the full local suite (see below).
3. Commit, push to `main`, then tag and push the tag:

   ```powershell
   git tag v2.2.0
   git push origin main --tags
   ```

4. Watch **Actions → Release** finish, then verify:
   - <https://imranmz.github.io/lyricvibe/> loads the demo;
   - <https://imranmz.github.io/lyricvibe/updates.xml> lists the new `version` and `codebase`;
   - <https://imranmz.github.io/lyricvibe/kinetic-lyrics-v2.2.0.crx> downloads and starts with `Cr24`;
   - the GitHub Release has both `kinetic-lyrics-v2.2.0.crx` and `kinetic-lyrics-v2.2.0.zip`.

`scripts/build-site.mjs` always builds the update feed and copy links for the **current** `package.json` version, so the Pages site only ever points at the release that was just built.

---

## Local commands

```powershell
npm run build:selfhosted   # dist/ with key + update_url
npm run zip                # artifacts/lyricvibe-v2-v<version>.zip
npm run crx                # artifacts/kinetic-lyrics-v<version>.crx (signed)
npm run site               # site/ (demo + overlay.js + updates.xml + crx/zip + fonts)
npm run demo:serve         # serve site/ at http://127.0.0.1:4174/
npm run demo:audio         # regenerate demo/neon-skyline.wav (already committed)
npm run keygen             # generate .keys/extension.pem + keys/extension-public-key.txt (once)
node scripts/keygen.mjs --check
```

The live demo page is a plain static page. It loads the real production `overlay.js`, a bundled demo song with synced English and Urdu lyrics (`demo/neon-skyline.wav`, LRC in `demo/demo.js`) and a small in-memory `chrome.*` shim (storage + runtime messaging) so the overlay runs exactly as it does on a music site. It makes no network requests other than loading its own assets.

---

## Signing key management

- `keys/extension-public-key.txt` is **committed**. It is embedded as `key` in the self-hosted manifest so the extension ID (`jiejcfgldfelfimgidbcofjddfneeoan`) is stable and matches the CRX.
- `.keys/extension.pem` is the **private signing key**. It is gitignored (`*.pem`, `.keys/`) and must never be committed, pasted into an issue or shared. Keep at least one offline backup — if it is lost you cannot sign updates for the same extension ID, and existing installs would have to be reinstalled under a new ID.
- In GitHub, the key is stored as the repository secret **`CRX_PRIVATE_KEY`** (Settings → Secrets and variables → Actions). The release workflow writes it to `$RUNNER_TEMP/crx-key.pem`, passes its path via `CRX_PRIVATE_KEY_PATH`, and deletes it at job end.
- Locally, `npm run crx` reads `CRX_PRIVATE_KEY_PATH`, else `CRX_PRIVATE_KEY` (PEM contents), else `.keys/extension.pem`.
- **Key rotation** changes the extension ID and breaks updates for existing installs. Only rotate deliberately, and publish a fresh key + new `keys/extension-public-key.txt` together with a new install guide.

`scripts/crx.mjs` verifies that the signed CRX's ID equals the ID derived from `keys/extension-public-key.txt`, and `scripts/build-site.mjs` verifies that the manifest's `key`, `update_url` and `version` are consistent before assembling `site/`.

---

## Update feed format

`site/updates.xml` follows Chrome's [self-hosted update manifest](https://developer.chrome.com/docs/extensions/how-to/distribute/install-extensions) format:

```xml
<?xml version='1.0' encoding='UTF-8'?>
<gupdate xmlns='http://www.google.com/update2/response' protocol='2.0'>
  <app appid='jiejcfgldfelfimgidbcofjddfneeoan'>
    <updatecheck codebase='https://imranmz.github.io/lyricvibe/kinetic-lyrics-v2.1.0.crx' version='2.1.0' />
  </app>
</gupdate>
```

Browsers compare `version` with the installed extension and fetch `codebase` when it is newer. The CRX must be signed by the key whose public half is pinned in the installed extension's manifest (`key`), which is why the same key is used for every release.

---

## Verification after each release

```powershell
# Update feed
Invoke-WebRequest https://imranmz.github.io/lyricvibe/updates.xml | Select-Object -ExpandProperty Content

# CRX magic bytes ("Cr24") and size
$r = Invoke-WebRequest https://imranmz.github.io/lyricvibe/kinetic-lyrics-v2.1.0.crx -UseBasicParsing
[System.Text.Encoding]::ASCII.GetString($r.Content[0..3])
```

Then load the zip unpacked, open a music page, toggle the overlay with the popup and confirm the HUD shows **Synced · NetEase**.
