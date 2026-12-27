/**
 * Generate (or verify) the RSA key pair used to sign self-hosted CRX releases.
 *
 *   node scripts/keygen.mjs          create .keys/extension.pem (gitignored) + keys/extension-public-key.txt
 *   node scripts/keygen.mjs --check  verify the private key matches the committed public key
 *
 * The private key is never committed. In CI, provide it through the CRX_PRIVATE_KEY secret (written
 * to a temporary file and passed via CRX_PRIVATE_KEY_PATH). The public key is committed so local
 * builds, the update manifest and the extension ID stay deterministic.
 */
import { createPrivateKey, createPublicKey, generateKeyPairSync } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { extensionIdFromPublicKeyBase64 } from './lib/extension-id.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const defaultKeyPath = path.join(root, '.keys', 'extension.pem');
const pubPath = path.join(root, 'keys', 'extension-public-key.txt');
const keyPath = process.env.CRX_PRIVATE_KEY_PATH
  ? path.resolve(process.env.CRX_PRIVATE_KEY_PATH)
  : defaultKeyPath;

function derivePublicKeyBase64(privateKeyPem) {
  const privateKey = createPrivateKey(privateKeyPem);
  const publicKey = createPublicKey(privateKey);
  return publicKey.export({ type: 'spki', format: 'der' }).toString('base64');
}

const mode = process.argv.includes('--check') ? 'check' : 'generate';

if (mode === 'check') {
  if (!existsSync(keyPath)) {
    console.error(`[keygen] private key not found: ${keyPath}`);
    process.exit(1);
  }
  if (!existsSync(pubPath)) {
    console.error(`[keygen] public key not found: ${pubPath}`);
    process.exit(1);
  }
  const derived = derivePublicKeyBase64(readFileSync(keyPath, 'utf8'));
  const committed = readFileSync(pubPath, 'utf8').trim();
  if (derived !== committed) {
    console.error('[keygen] private key does NOT match keys/extension-public-key.txt');
    process.exit(1);
  }
  console.log(`[keygen] key matches public key; extension id ${extensionIdFromPublicKeyBase64(committed)}`);
  process.exit(0);
}

if (existsSync(keyPath) && !process.argv.includes('--force')) {
  console.error(`[keygen] ${path.relative(root, keyPath)} already exists (use --force to replace it)`);
  process.exit(1);
}

mkdirSync(path.dirname(keyPath), { recursive: true });
mkdirSync(path.dirname(pubPath), { recursive: true });

const pair = generateKeyPairSync('rsa', { modulusLength: 2048 });
const privateKeyPem = pair.privateKey.export({ type: 'pkcs8', format: 'pem' });
const publicKeyBase64 = pair.publicKey.export({ type: 'spki', format: 'der' }).toString('base64');

writeFileSync(keyPath, privateKeyPem, { mode: 0o600 });
writeFileSync(pubPath, `${publicKeyBase64}\n`);

console.log(`[keygen] wrote private key   ${path.relative(root, keyPath)} (keep secret, never commit)`);
console.log(`[keygen] wrote public key    ${path.relative(root, pubPath)}`);
console.log(`[keygen] extension id        ${extensionIdFromPublicKeyBase64(publicKeyBase64)}`);
