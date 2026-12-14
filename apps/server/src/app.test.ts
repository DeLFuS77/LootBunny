import { join } from 'node:path';
import type { StoreId } from '@lootbunny/core';
import { describe, expect, it } from 'vitest';
import { buildApp } from './app';
import { isSessionValid } from './auth';
import type { StoreBrowser } from './browser';
import { openDb } from './db';
import { cookieFrom, tempDir } from './testing';

const PASSWORD = 'correct horse battery';
const DAY = 24 * 60 * 60 * 1000;

export function idleBrowser(): StoreBrowser {
  return {
    open: async () => {},
    close: async () => {},
    current: (): StoreId | null => null,
  };
}

function harness() {
  const dir = tempDir();
  const db = openDb(join(dir, 'lootbunny.db'));
  const clock = { now: new Date('2026-12-14T12:00:00Z') };
  const logs: string[] = [];
  const app = buildApp({
    db,
    config: { configDir: dir, port: 0, vncHost: '127.0.0.1', vncPort: 1 },
    browser: idleBrowser(),
    now: () => clock.now,
    logStream: { write: (line: string) => void logs.push(line) },
  });
  const post = (url: string, payload?: unknown, cookie?: string, remoteAddress = '10.0.0.1') =>
    app.inject({
      method: 'POST',
      url,
      payload: payload as object | undefined,
      cookies: cookie ? { lb_session: cookie } : undefined,
      remoteAddress,
    });
  const get = (url: string, cookie?: string) =>
    app.inject({ method: 'GET', url, cookies: cookie ? { lb_session: cookie } : undefined });
  const setup = async () => cookieFrom(await post('/api/auth/setup', { password: PASSWORD }));
  return { app, db, clock, logs, post, get, setup };
}

describe('health', () => {
  it('answers without a session', async () => {
    const { get } = harness();
    const response = await get('/api/health');
    expect(response.statusCode).toBe(200);
    expect(response.json()).toEqual({ ok: true });
  });
});

describe('first start', () => {
  it('reports that no password exists yet', async () => {
    const { get } = harness();
    expect((await get('/api/auth/state')).json()).toEqual({ setup: false, authenticated: false });
  });

  it('logs that the panel is unprotected', async () => {
    const { app, logs } = harness();
    await app.ready();
    expect(logs.join('')).toContain('Panel has no password yet: open it and create one.');
  });

  it('does not log that warning once a password exists', async () => {
    const first = harness();
    await first.setup();
    const logs: string[] = [];
    const app = buildApp({
      db: first.db,
      config: { configDir: '', port: 0, vncHost: '127.0.0.1', vncPort: 1 },
      browser: idleBrowser(),
      logStream: { write: (line: string) => void logs.push(line) },
    });
    await app.ready();
    expect(logs.join('')).not.toContain('no password yet');
  });

  it('rejects a password shorter than 10 characters', async () => {
    const { post, get } = harness();
    const response = await post('/api/auth/setup', { password: '123456789' });
    expect(response.statusCode).toBe(400);
    expect(response.json().error).toBe('password_length');
    expect((await get('/api/auth/state')).json().setup).toBe(false);
  });

  it('rejects a password longer than 1,024 characters', async () => {
    const { post } = harness();
    expect((await post('/api/auth/setup', { password: 'a'.repeat(1025) })).statusCode).toBe(400);
  });

  it('rejects a body without a password', async () => {
    const { post } = harness();
    expect((await post('/api/auth/setup', {})).statusCode).toBe(400);
    expect((await post('/api/auth/setup', { password: 12345678901 })).statusCode).toBe(400);
  });

  it('creates the password and signs the browser in', async () => {
    const { post, get } = harness();
    const response = await post('/api/auth/setup', { password: PASSWORD });
    expect(response.statusCode).toBe(200);
    const header = String(response.headers['set-cookie']);
    expect(header).toMatch(/^lb_session=/);
    expect(header).toContain('HttpOnly');
    expect(header).toContain('SameSite=Strict');
    expect(header).toContain('Path=/');
    expect((await get('/api/auth/state', cookieFrom(response))).json()).toEqual({
      setup: true,
      authenticated: true,
    });
  });

  it('refuses a second setup, so nobody can replace the password', async () => {
    const { post, setup } = harness();
    await setup();
    const second = await post('/api/auth/setup', { password: 'another password' });
    expect(second.statusCode).toBe(409);
    expect((await post('/api/auth/login', { password: 'another password' })).statusCode).toBe(401);
    expect((await post('/api/auth/login', { password: PASSWORD })).statusCode).toBe(200);
  });

  it('lets only one of two simultaneous setups win', async () => {
    const { post } = harness();
    const results = await Promise.all([
      post('/api/auth/setup', { password: 'first password' }),
      post('/api/auth/setup', { password: 'second password' }),
    ]);
    expect(results.map((result) => result.statusCode).sort()).toEqual([200, 409]);
  });

  it('never stores the password or the session token as they are', async () => {
    const { db, setup } = harness();
    const token = await setup();
    const dump = JSON.stringify([
      db.prepare('SELECT * FROM settings').all(),
      db.prepare('SELECT * FROM panel_sessions').all(),
    ]);
    expect(dump).not.toContain(PASSWORD);
    expect(dump).not.toContain(token);
    expect(dump).toContain('$argon2id$');
  });
});

describe('login', () => {
  it('accepts the right password and rejects a wrong one', async () => {
    const { post, get, setup } = harness();
    await setup();
    const wrong = await post('/api/auth/login', { password: 'not the password' });
    expect(wrong.statusCode).toBe(401);
    expect(wrong.headers['set-cookie']).toBeUndefined();
    const right = await post('/api/auth/login', { password: PASSWORD });
    expect(right.statusCode).toBe(200);
    expect((await get('/api/auth/state', cookieFrom(right))).json().authenticated).toBe(true);
  });

  it('says so when there is no password to log in with', async () => {
    const { post } = harness();
    expect((await post('/api/auth/login', { password: PASSWORD })).statusCode).toBe(409);
  });

  it('accepts a 1,024-character password with non-ASCII characters', async () => {
    const { post } = harness();
    const seed = 'contraseña-ñandú-🥕';
    const password = Array.from(seed.repeat(80)).slice(0, 1024).join('');
    expect(Array.from(password)).toHaveLength(1024);
    expect((await post('/api/auth/setup', { password })).statusCode).toBe(200);
    expect((await post('/api/auth/login', { password })).statusCode).toBe(200);
    expect((await post('/api/auth/login', { password: password.slice(0, -2) })).statusCode).toBe(401);
  });

  it('treats the same password typed with composed or decomposed accents as equal', async () => {
    const { post } = harness();
    expect((await post('/api/auth/setup', { password: 'contraseña larga' })).statusCode).toBe(200);
    expect((await post('/api/auth/login', { password: 'contraseña larga' })).statusCode).toBe(200);
  });

  it('locks an address out after five failures in fifteen minutes', async () => {
    const { post, setup, clock } = harness();
    await setup();
    for (let attempt = 0; attempt < 5; attempt += 1) {
      expect((await post('/api/auth/login', { password: 'wrong password' })).statusCode).toBe(401);
    }
    expect((await post('/api/auth/login', { password: 'wrong password' })).statusCode).toBe(429);
    expect((await post('/api/auth/login', { password: PASSWORD })).statusCode).toBe(429);
    // Another address is not affected.
    expect((await post('/api/auth/login', { password: PASSWORD }, undefined, '10.0.0.2')).statusCode).toBe(200);
    // And the lock lifts by itself.
    clock.now = new Date(clock.now.getTime() + 16 * 60 * 1000);
    expect((await post('/api/auth/login', { password: PASSWORD })).statusCode).toBe(200);
  });
});

describe('sessions', () => {
  it('answers 401 on a protected route without a cookie', async () => {
    const { get, setup } = harness();
    await setup();
    const response = await get('/api/settings');
    expect(response.statusCode).toBe(401);
    expect(response.json().error).toBe('unauthenticated');
  });

  it('answers 401 on protected routes before any password exists', async () => {
    const { get } = harness();
    expect((await get('/api/settings')).statusCode).toBe(401);
    expect((await get('/api/anything-else')).statusCode).toBe(401);
  });

  it('answers 401 with a made-up cookie', async () => {
    const { get, setup } = harness();
    await setup();
    expect((await get('/api/settings', 'made-up')).statusCode).toBe(401);
  });

  it('expires after 30 days', async () => {
    const { db, get, setup, clock } = harness();
    const cookie = await setup();
    clock.now = new Date(clock.now.getTime() + 29 * DAY);
    expect((await get('/api/auth/state', cookie)).json().authenticated).toBe(true);
    expect(isSessionValid(db, cookie, clock.now)).toBe(true);
    clock.now = new Date(clock.now.getTime() + 2 * DAY);
    expect((await get('/api/auth/state', cookie)).json().authenticated).toBe(false);
    expect(isSessionValid(db, cookie, clock.now)).toBe(false);
    expect((await get('/api/settings', cookie)).statusCode).toBe(401);
  });

  it('ends on logout', async () => {
    const { db, post, get, setup, clock } = harness();
    const cookie = await setup();
    const response = await post('/api/auth/logout', undefined, cookie);
    expect(response.statusCode).toBe(200);
    expect(String(response.headers['set-cookie'])).toMatch(/lb_session=;/);
    expect(isSessionValid(db, cookie, clock.now)).toBe(false);
    expect((await get('/api/auth/state', cookie)).json().authenticated).toBe(false);
  });

  it('refuses changes requested from another site', async () => {
    const { app, setup } = harness();
    const cookie = await setup();
    const response = await app.inject({
      method: 'POST',
      url: '/api/auth/logout',
      cookies: { lb_session: cookie },
      headers: { host: 'nas.local:8080', origin: 'http://nas.local:3000' },
    });
    expect(response.statusCode).toBe(403);
    const same = await app.inject({
      method: 'POST',
      url: '/api/auth/logout',
      cookies: { lb_session: cookie },
      headers: { host: 'nas.local:8080', origin: 'http://nas.local:8080' },
    });
    expect(same.statusCode).toBe(200);
  });

  it('does not write passwords or cookies to the log', async () => {
    const { post, get, setup, logs } = harness();
    const cookie = await setup();
    await post('/api/auth/login', { password: 'wrong password' });
    await get('/api/auth/state', cookie);
    const text = logs.join('');
    expect(text).not.toContain(PASSWORD);
    expect(text).not.toContain('wrong password');
    expect(text).not.toContain(cookie);
  });
});
