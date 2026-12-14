import { readFileSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { decrypt, encrypt, loadOrCreateKey } from './secrets';
import { tempDir } from './testing';

describe('loadOrCreateKey', () => {
  it('creates a 32-byte key and returns the same one afterwards', () => {
    const dir = tempDir();
    const first = loadOrCreateKey(dir);
    const second = loadOrCreateKey(dir);
    expect(first).toHaveLength(32);
    expect(second.equals(first)).toBe(true);
    expect(readFileSync(join(dir, 'secret.key')).equals(first)).toBe(true);
  });

  it.skipIf(process.platform === 'win32')('keeps the key file private to its owner', () => {
    const dir = tempDir();
    loadOrCreateKey(dir);
    expect(statSync(join(dir, 'secret.key')).mode & 0o777).toBe(0o600);
  });

  it('refuses a key file of the wrong size instead of replacing it', () => {
    const dir = tempDir();
    writeFileSync(join(dir, 'secret.key'), 'short');
    expect(() => loadOrCreateKey(dir)).toThrow(/secret\.key/);
    expect(readFileSync(join(dir, 'secret.key'), 'utf8')).toBe('short');
  });
});

describe('encrypt and decrypt', () => {
  const key = Buffer.alloc(32, 7);

  it('round-trips text with accents', () => {
    const plain = 'contraseña del bot: ñandú 🥕';
    expect(decrypt(key, encrypt(key, plain))).toBe(plain);
  });

  it('never produces the same output twice for the same text', () => {
    expect(encrypt(key, 'token')).not.toBe(encrypt(key, 'token'));
  });

  it('does not contain the plain text', () => {
    expect(encrypt(key, 'my-telegram-token')).not.toContain('my-telegram-token');
  });

  it('refuses text that was tampered with', () => {
    const sealed = encrypt(key, 'token');
    for (const index of [3, Math.floor(sealed.length / 2), sealed.length - 1]) {
      const swapped = sealed[index] === 'A' ? 'B' : 'A';
      const tampered = sealed.slice(0, index) + swapped + sealed.slice(index + 1);
      expect(() => decrypt(key, tampered)).toThrow();
    }
  });

  it('refuses text sealed with another key', () => {
    expect(() => decrypt(Buffer.alloc(32, 8), encrypt(key, 'token'))).toThrow();
  });
});
