import { createHash, randomBytes } from 'node:crypto';
import argon2 from 'argon2';
import type { Db } from './db';

export const SESSION_COOKIE = 'lb_session';
export const PASSWORD_MIN = 10;
export const PASSWORD_MAX = 1024;
export const MAX_FAILURES = 5;
export const FAILURE_WINDOW_MS = 15 * 60 * 1000;

const PASSWORD_KEY = 'panel.password_hash';
const DAY_MS = 24 * 60 * 60 * 1000;

/**
 * The same password can reach us composed or decomposed depending on the keyboard and system,
 * so it is normalised before it is measured, hashed or checked. Returns null when it is not
 * a string of an accepted length, counted in characters and not in bytes.
 */
export function normalisePassword(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const password = value.normalize('NFC');
  const length = Array.from(password).length;
  return length >= PASSWORD_MIN && length <= PASSWORD_MAX ? password : null;
}

export function hasPassword(db: Db): boolean {
  return db.prepare('SELECT 1 FROM settings WHERE key = ?').get(PASSWORD_KEY) !== undefined;
}

/**
 * Stores the first password. Returns false when one already exists: the insert itself decides,
 * so two requests arriving together cannot both win.
 */
export async function createPassword(db: Db, password: string): Promise<boolean> {
  if (hasPassword(db)) return false;
  const hash = await argon2.hash(password, { type: argon2.argon2id });
  const result = db
    .prepare('INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT (key) DO NOTHING')
    .run(PASSWORD_KEY, hash);
  return result.changes === 1;
}

export async function checkPassword(db: Db, password: string): Promise<boolean> {
  const row = db.prepare('SELECT value FROM settings WHERE key = ?').get(PASSWORD_KEY) as
    { value: string } | undefined;
  if (!row) return false;
  try {
    return await argon2.verify(row.value, password);
  } catch {
    return false;
  }
}

function hashToken(token: string): string {
  return createHash('sha256').update(token).digest('hex');
}

/** Creates a session and returns the token for the cookie. Only its SHA-256 is stored. */
export function createSession(db: Db, now: Date, days: number): { token: string; maxAgeSeconds: number } {
  const token = randomBytes(32).toString('base64url');
  const lifetime = days * DAY_MS;
  db.prepare('DELETE FROM panel_sessions WHERE expires_at <= ?').run(now.getTime());
  db.prepare('INSERT INTO panel_sessions (token_hash, expires_at) VALUES (?, ?)').run(
    hashToken(token),
    now.getTime() + lifetime,
  );
  return { token, maxAgeSeconds: lifetime / 1000 };
}

export function isSessionValid(db: Db, token: string | undefined, now: Date): boolean {
  if (!token) return false;
  const row = db
    .prepare('SELECT expires_at FROM panel_sessions WHERE token_hash = ?')
    .get(hashToken(token)) as { expires_at: number } | undefined;
  return row !== undefined && row.expires_at > now.getTime();
}

export function endSession(db: Db, token: string | undefined): void {
  if (token) db.prepare('DELETE FROM panel_sessions WHERE token_hash = ?').run(hashToken(token));
}

export function isLockedOut(db: Db, ip: string, now: Date): boolean {
  const since = now.getTime() - FAILURE_WINDOW_MS;
  db.prepare('DELETE FROM login_attempts WHERE at <= ?').run(since);
  const row = db
    .prepare('SELECT count(*) AS failures FROM login_attempts WHERE ip = ? AND at > ?')
    .get(ip, since) as {
    failures: number;
  };
  return row.failures >= MAX_FAILURES;
}

export function recordFailure(db: Db, ip: string, now: Date): void {
  db.prepare('INSERT INTO login_attempts (ip, at) VALUES (?, ?)').run(ip, now.getTime());
}

export function clearFailures(db: Db, ip: string): void {
  db.prepare('DELETE FROM login_attempts WHERE ip = ?').run(ip);
}
