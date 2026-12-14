import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto';
import { chmodSync, existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const KEY_BYTES = 32;
const IV_BYTES = 12;
const TAG_BYTES = 16;
const PREFIX = 'v1.';

/**
 * The key that protects notification tokens and pending codes. It lives next to the database
 * on purpose: it stops secrets from showing up in a copied database or a log, not from someone
 * who can already read the whole config folder.
 */
export function loadOrCreateKey(configDir: string): Buffer {
  const file = join(configDir, 'secret.key');
  if (existsSync(file)) {
    const key = readFileSync(file);
    if (key.length !== KEY_BYTES) {
      throw new Error(
        `${file} is damaged (expected ${KEY_BYTES} bytes, found ${key.length}). Restore it from a copy, or delete it and enter your notification tokens again.`,
      );
    }
    return key;
  }
  const key = randomBytes(KEY_BYTES);
  writeFileSync(file, key, { mode: 0o600, flag: 'wx' });
  chmodSync(file, 0o600);
  return key;
}

/** AES-256-GCM with a fresh random nonce per message. Output: `v1.` + base64url(nonce, tag, data). */
export function encrypt(key: Buffer, plain: string): string {
  const iv = randomBytes(IV_BYTES);
  const cipher = createCipheriv('aes-256-gcm', key, iv);
  const data = Buffer.concat([cipher.update(plain, 'utf8'), cipher.final()]);
  return PREFIX + Buffer.concat([iv, cipher.getAuthTag(), data]).toString('base64url');
}

export function decrypt(key: Buffer, sealed: string): string {
  if (!sealed.startsWith(PREFIX)) throw new Error('Unknown secret format.');
  const encoded = sealed.slice(PREFIX.length);
  const raw = Buffer.from(encoded, 'base64url');
  // Base64 ignores stray characters and spare bits; only accept the exact text we produced.
  if (raw.toString('base64url') !== encoded || raw.length < IV_BYTES + TAG_BYTES) {
    throw new Error('The secret is damaged.');
  }
  const decipher = createDecipheriv('aes-256-gcm', key, raw.subarray(0, IV_BYTES));
  decipher.setAuthTag(raw.subarray(IV_BYTES, IV_BYTES + TAG_BYTES));
  try {
    return Buffer.concat([decipher.update(raw.subarray(IV_BYTES + TAG_BYTES)), decipher.final()]).toString(
      'utf8',
    );
  } catch {
    throw new Error('The secret is damaged or was sealed with another key.');
  }
}
