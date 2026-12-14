import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { buildApp } from './app';
import { openDb } from './db';
import { DEFAULT_SETTINGS, readSettings, writeSettings } from './settings';
import { cookieFrom, idleBrowser, tempDir } from './testing';

const DEFAULTS = {
  stores: { epic: true, steam: true, gog: true, prime: true },
  schedule: { mode: 'interval', hours: 12, times: [] },
  steamMinReview: 0,
  country: 'ES',
  notifyOnClaim: true,
  sessionDays: 30,
  language: 'en',
};

function freshDb() {
  const file = join(tempDir(), 'lootbunny.db');
  return { file, db: openDb(file) };
}

describe('readSettings and writeSettings', () => {
  it('returns the defaults on a new database', () => {
    const { db } = freshDb();
    expect(DEFAULT_SETTINGS).toEqual(DEFAULTS);
    expect(readSettings(db)).toEqual(DEFAULTS);
  });

  it('keeps a change after the database is reopened', () => {
    const { db, file } = freshDb();
    expect(writeSettings(db, { steamMinReview: 70 }).steamMinReview).toBe(70);
    db.close();
    expect(readSettings(openDb(file))).toEqual({ ...DEFAULTS, steamMinReview: 70 });
  });

  it('changes only what the patch names', () => {
    const { db } = freshDb();
    writeSettings(db, { stores: { prime: false }, schedule: { hours: 24 } });
    expect(readSettings(db)).toEqual({
      ...DEFAULTS,
      stores: { ...DEFAULTS.stores, prime: false },
      schedule: { mode: 'interval', hours: 24, times: [] },
    });
  });

  it('keeps the stores table in step with the store switches', () => {
    const { db } = freshDb();
    writeSettings(db, { stores: { gog: false } });
    expect(db.prepare("SELECT enabled FROM stores WHERE id = 'gog'").get()).toEqual({ enabled: 0 });
  });

  it.each([
    ['an interval that is not offered', { schedule: { hours: 5 } }],
    ['a time that does not exist', { schedule: { times: ['25:00'] } }],
    ['a time without leading zero', { schedule: { times: ['9:00'] } }],
    ['fixed times without any time', { schedule: { mode: 'times' } }],
    ['an unknown key', { theme: 'light' }],
    ['an unknown nested key', { stores: { origin: true } }],
    ['a review score above 100', { steamMinReview: 101 }],
    ['a fractional review score', { steamMinReview: 70.5 }],
    ['a session length that is not offered', { sessionDays: 2 }],
    ['an unknown language', { language: 'fr' }],
    ['a country that is not a code', { country: 'Spain' }],
    ['a text where a switch goes', { notifyOnClaim: 'yes' }],
    ['something that is not an object', 'steamMinReview=70'],
  ])('rejects %s and changes nothing', (_name, patch) => {
    const { db } = freshDb();
    writeSettings(db, { steamMinReview: 40 });
    expect(() => writeSettings(db, patch)).toThrow();
    expect(readSettings(db)).toEqual({ ...DEFAULTS, steamMinReview: 40 });
  });

  it('accepts fixed times and stores them sorted without repeats', () => {
    const { db } = freshDb();
    const saved = writeSettings(db, { schedule: { mode: 'times', times: ['17:05', '05:00', '17:05'] } });
    expect(saved.schedule).toEqual({ mode: 'times', hours: 12, times: ['05:00', '17:05'] });
  });

  it('falls back to the defaults when the stored value is damaged', () => {
    const { db } = freshDb();
    db.prepare("INSERT INTO settings (key, value) VALUES ('app.settings', '{not json')").run();
    expect(readSettings(db)).toEqual(DEFAULTS);
  });
});

describe('settings routes', () => {
  async function harness() {
    const { db, file } = freshDb();
    const clock = { now: new Date('2026-12-14T12:00:00Z') };
    const app = buildApp({
      autoRounds: false,
      db,
      config: { configDir: '', port: 0, vncHost: '127.0.0.1', vncPort: 1 },
      browser: idleBrowser(),
      now: () => clock.now,
      logStream: { write: () => {} },
    });
    const setup = await app.inject({
      method: 'POST',
      url: '/api/auth/setup',
      payload: { password: 'correct horse battery' },
    });
    const cookies = { lb_session: cookieFrom(setup) };
    return { app, db, file, cookies, clock };
  }

  it('needs a session', async () => {
    const { app } = await harness();
    expect((await app.inject({ method: 'GET', url: '/api/settings' })).statusCode).toBe(401);
    const put = await app.inject({ method: 'PUT', url: '/api/settings', payload: { steamMinReview: 70 } });
    expect(put.statusCode).toBe(401);
  });

  it('returns the current settings', async () => {
    const { app, cookies } = await harness();
    const response = await app.inject({ method: 'GET', url: '/api/settings', cookies });
    expect(response.statusCode).toBe(200);
    expect(response.json()).toEqual(DEFAULTS);
  });

  it('saves a change and returns the whole result', async () => {
    const { app, cookies, db } = await harness();
    const response = await app.inject({
      method: 'PUT',
      url: '/api/settings',
      cookies,
      payload: { steamMinReview: 70 },
    });
    expect(response.statusCode).toBe(200);
    expect(response.json()).toEqual({ ...DEFAULTS, steamMinReview: 70 });
    expect(readSettings(db).steamMinReview).toBe(70);
  });

  it('answers 400 and says which field is wrong', async () => {
    const { app, cookies, db } = await harness();
    const response = await app.inject({
      method: 'PUT',
      url: '/api/settings',
      cookies,
      payload: { schedule: { hours: 5 } },
    });
    expect(response.statusCode).toBe(400);
    expect(response.json()).toMatchObject({ error: 'invalid_settings', field: 'schedule.hours' });
    expect(readSettings(db)).toEqual(DEFAULTS);
  });

  it('answers 400 to unknown keys', async () => {
    const { app, cookies } = await harness();
    const response = await app.inject({
      method: 'PUT',
      url: '/api/settings',
      cookies,
      payload: { theme: 'light' },
    });
    expect(response.statusCode).toBe(400);
  });

  it('uses the chosen session length for the next login', async () => {
    const { app, cookies, clock } = await harness();
    await app.inject({ method: 'PUT', url: '/api/settings', cookies, payload: { sessionDays: 1 } });
    const login = await app.inject({
      method: 'POST',
      url: '/api/auth/login',
      payload: { password: 'correct horse battery' },
    });
    const short = { lb_session: cookieFrom(login) };
    clock.now = new Date(clock.now.getTime() + 25 * 60 * 60 * 1000);
    expect((await app.inject({ method: 'GET', url: '/api/settings', cookies: short })).statusCode).toBe(401);
    expect((await app.inject({ method: 'GET', url: '/api/settings', cookies })).statusCode).toBe(200);
  });
});
