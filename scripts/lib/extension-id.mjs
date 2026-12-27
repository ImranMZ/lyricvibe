import { createHash } from 'node:crypto';

/**
 * Derive the stable Chrome extension ID from a base64-encoded DER SubjectPublicKeyInfo (the same
 * value stored in `manifest.json` -> `key` and in `keys/extension-public-key.txt`).
 * Chrome uses SHA-256 of the DER public key, takes the first 16 bytes and maps each hex nibble
 * 0-f to a-p.
 */
export function extensionIdFromPublicKeyBase64(publicKeyBase64) {
  const der = Buffer.from(String(publicKeyBase64).trim(), 'base64');
  if (der.length === 0) throw new Error('Public key is empty');
  const digest = createHash('sha256').update(der).digest().subarray(0, 16);
  let id = '';
  for (const byte of digest) {
    id += String.fromCharCode(97 + (byte >> 4));
    id += String.fromCharCode(97 + (byte & 0x0f));
  }
  return id;
}
