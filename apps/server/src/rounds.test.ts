import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { buildApp, type AppDeps } from './app';
import type { StoreBrowser } from './browser';
import { FakePage, page } from './claim/fake-page';
import { NO_PACE } from './claim/page';
import { openDb } from './db';
import { nextRunAt } from './rounds';
import { cookieFrom, idleBrowser, tempDir } from './testing';

const fixture = (name: string) =>
  readFileSync(new URL(`../../../packages/discovery/fixtures/${name}`, import.meta.url), 'utf8');

const HOUR = 3_600_000;

describe('nextRunAt', () => {
  const now = new Date(2026, 11, 14, 12, 0);

  it('runs at once when there has never been a round', () => {
    expect(nextRunAt({ mode: 'interval', hours: 12, times: [] }, null, now)).toEqual(now);
  });

  it('waits the interval after the last round', () => {
    const last = new Date(2026, 11, 14, 9, 0);
    expect(nextRunAt({ mode: 'interval', hours: 12, times: [] }, last, now)).toEqual(
      new Date(2026, 11, 14, 21, 0),
    );
  });

  it('runs at once when the interval has already passed', () => {
    const last = new Date(2026, 11, 13, 9, 0);
    expect(nextRunAt({ mode: 'interval', hours: 6, times: [] }, last, now)).toEqual(now);
  });

  it('picks the next fixed time today, in local time', () => {
    const schedule = { mode: 'times' as const, hours: 12 as const, times: ['05:00', '17:05'] };
    expect(nextRunAt(schedule, null, now)).toEqual(new Date(2026, 11, 14, 17, 5));
  });

  it('goes to tomorrow after the last fixed time of the day', () => {
    const schedule = { mode: 'times' as const, hours: 12 as const, times: ['05:00', '17:05'] };
    expect(nextRunAt(schedule, null, new Date(2026, 11, 14, 17, 5))).toEqual(new Date(2026, 11, 15, 5, 0));
  });

  const fixed = { mode: 'times' as const, hours: 12 as const, times: ['05:00', '17:05'] };

  it('runs at once when a fixed time passed while LootBunny was off', () => {
    expect(nextRunAt(fixed, new Date(2026, 11, 13, 17, 5), now)).toEqual(now);
  });

  it('runs at once when yesterday evening was missed, before the first time of today', () => {
    const early = new Date(2026, 11, 14, 3, 0);
    expect(nextRunAt(fixed, new Date(2026, 11, 13, 5, 0), early)).toEqual(early);
  });

  it('waits for the next fixed time once the last one was run', () => {
    expect(nextRunAt(fixed, new Date(2026, 11, 14, 5, 0), now)).toEqual(new Date(2026, 11, 14, 17, 5));
  });

  it('counts a round started just before a fixed time as that one', () => {
    const later = new Date(2026, 11, 14, 17, 30);
    expect(nextRunAt(fixed, new Date(2026, 11, 14, 17, 4, 59), later)).toEqual(new Date(2026, 11, 15, 5, 0));
  });
});

type Answer = () => Response | Promise<Response>;

function harness(
  options: { auto?: boolean; steam?: Answer; browser?: StoreBrowser; claiming?: AppDeps['claiming'] } = {},
) {
  const dir = tempDir();
  const db = openDb(join(dir, 'lootbunny.db'));
  const clock = { now: new Date('2026-12-14T12:00:00Z') };
  const asked: string[] = [];
  const waiting: Array<() => void> = [];
  const gate = { hold: false };
  const routes: Record<string, Answer> = {
    'https://store-site-backend-static-ipv4.ak.epicgames.com/': () =>
      new Response(fixture('epic-free-games-constructed.json')),
    'https://store.steampowered.com/search/':
      options.steam ?? (() => new Response(fixture('steam-search-empty-constructed.json'))),
    'https://www.gog.com/en/': () => new Response(fixture('gog-home-constructed.html')),
    'https://www.gamerpower.com/': () => new Response(fixture('gamerpower-constructed.json')),
  };
  const fakeFetch = (async (input: string | URL | Request) => {
    const url = String(input);
    asked.push(url);
    if (gate.hold) await new Promise<void>((resolve) => waiting.push(resolve));
    const match = Object.keys(routes).find((prefix) => url.startsWith(prefix));
    return match ? routes[match]!() : new Response('', { status: 404 });
  }) as typeof fetch;

  const app = buildApp({
    db,
    config: { configDir: dir, port: 0, vncHost: '127.0.0.1', vncPort: 1 },
    browser: options.browser ?? idleBrowser(),
    claiming: options.claiming ?? false,
    now: () => clock.now,
    logStream: { write: () => {} },
    discoveryFetch: fakeFetch,
    autoRounds: options.auto ?? false,
  });
  const inject = (method: 'GET' | 'POST' | 'PUT', url: string, cookie?: string, payload?: object) =>
    app.inject({ method, url, payload, cookies: cookie ? { lb_session: cookie } : undefined });
  const login = async () =>
    cookieFrom(await inject('POST', '/api/auth/setup', undefined, { password: 'correct horse battery' }));
  /** Waits until no round is running. */
  const settle = async (cookie: string) => {
    for (let i = 0; i < 200; i++) {
      if (!(await inject('GET', '/api/burrow', cookie)).json().running) return;
      await new Promise((resolve) => setTimeout(resolve, 5));
    }
    throw new Error('The round did not finish.');
  };
  return {
    app,
    db,
    clock,
    asked,
    gate,
    release: () => waiting.splice(0).forEach((resolve) => resolve()),
    inject,
    login,
    settle,
  };
}

describe('rounds over the API', () => {
  it('needs a panel session', async () => {
    const { inject } = harness();
    expect((await inject('POST', '/api/rounds')).statusCode).toBe(401);
    expect((await inject('GET', '/api/burrow')).statusCode).toBe(401);
  });

  it('runs a round on demand and shows its offers in the Burrow', async () => {
    const { inject, login, settle } = harness();
    const cookie = await login();
    const started = await inject('POST', '/api/rounds', cookie);
    expect(started.statusCode).toBe(202);
    expect(started.json()).toEqual({ id: expect.any(Number) });
    await settle(cookie);

    const burrow = (await inject('GET', '/api/burrow', cookie)).json();
    expect(burrow.running).toBe(false);
    expect(burrow.lastRunAt).toBe(new Date('2026-12-14T12:00:00Z').getTime());
    expect(burrow.offers).toEqual([
      expect.objectContaining({
        store: 'epic',
        title: 'Copperleaf Chronicles Deluxe Edition',
        price: { amount: 3999, currency: 'USD', source: 'gamerpower' },
      }),
    ]);
    expect(burrow.stores).toEqual([
      expect.objectContaining({
        id: 'epic',
        lastCheck: 'ok',
        lastCheckedAt: expect.any(Number),
        state: 'unknown',
      }),
      expect.objectContaining({ id: 'steam', lastCheck: 'ok' }),
      expect.objectContaining({ id: 'gog', lastCheck: 'ok' }),
      expect.objectContaining({ id: 'prime', lastCheck: 'needs_browser' }),
    ]);
    expect(burrow.events.map((event: { kind: string }) => event.kind)).toEqual([
      'round_finished',
      'offer_new',
    ]);
    expect(burrow.events[0].data).toEqual({ reason: 'manual', found: 1, new: 1, claimed: 0, failed: [] });
  });

  it('does not start a second round while one is running', async () => {
    const { inject, login, gate, release, settle } = harness();
    const cookie = await login();
    gate.hold = true;
    expect((await inject('POST', '/api/rounds', cookie)).statusCode).toBe(202);
    const second = await inject('POST', '/api/rounds', cookie);
    expect(second.statusCode).toBe(409);
    expect(second.json()).toMatchObject({ error: 'round_running', running: true });
    expect((await inject('GET', '/api/burrow', cookie)).json().running).toBe(true);
    gate.hold = false;
    release();
    await settle(cookie);
  });

  it('writes a run row with each store result', async () => {
    const { db, inject, login, settle } = harness({ steam: () => new Response('down', { status: 503 }) });
    const cookie = await login();
    await inject('POST', '/api/rounds', cookie);
    await settle(cookie);
    const run = db.prepare('SELECT reason, started_at, finished_at, results FROM runs').get() as {
      reason: string;
      finished_at: number | null;
      results: string;
    };
    expect(run.reason).toBe('manual');
    expect(run.finished_at).not.toBeNull();
    expect(JSON.parse(run.results)).toMatchObject({
      epic: { status: 'ok', offers: 1 },
      steam: { status: 'unreachable' },
      prime: { status: 'needs_browser' },
    });
    const burrow = (await inject('GET', '/api/burrow', cookie)).json();
    expect(burrow.events[0].data.failed).toEqual(['steam']);
    expect(burrow.stores[1]).toMatchObject({ id: 'steam', state: 'error', stateSince: expect.any(Number) });
    expect(
      burrow.events.some(
        (event: { kind: string; store: string }) => event.kind === 'store_failed' && event.store === 'steam',
      ),
    ).toBe(true);
  });

  it('reports a failing store once, not every round', async () => {
    const { inject, login, settle } = harness({ steam: () => new Response('down', { status: 503 }) });
    const cookie = await login();
    for (let i = 0; i < 2; i++) {
      await inject('POST', '/api/rounds', cookie);
      await settle(cookie);
    }
    const events = (await inject('GET', '/api/burrow', cookie)).json().events as Array<{ kind: string }>;
    expect(events.filter((event) => event.kind === 'store_failed')).toHaveLength(1);
  });

  it('does not read a store switched off in Settings', async () => {
    const { asked, inject, login, settle } = harness();
    const cookie = await login();
    await inject('PUT', '/api/settings', cookie, { stores: { steam: false } });
    await inject('POST', '/api/rounds', cookie);
    await settle(cookie);
    expect(asked.some((url) => url.includes('steampowered'))).toBe(false);
  });

  it('moves the next round when the schedule changes, without a restart', async () => {
    const { inject, login, settle } = harness();
    const cookie = await login();
    await inject('POST', '/api/rounds', cookie);
    await settle(cookie);
    const before = (await inject('GET', '/api/burrow', cookie)).json().nextRunAt;
    expect(before).toBe(new Date('2026-12-14T12:00:00Z').getTime() + 12 * HOUR);
    await inject('PUT', '/api/settings', cookie, { schedule: { hours: 6 } });
    expect((await inject('GET', '/api/burrow', cookie)).json().nextRunAt).toBe(
      new Date('2026-12-14T12:00:00Z').getTime() + 6 * HOUR,
    );
  });

  it('makes a first round by itself when it starts with none done', async () => {
    const { app, asked, inject, login, settle } = harness({ auto: true });
    const cookie = await login();
    await app.ready();
    await settle(cookie);
    expect(asked.some((url) => url.includes('epicgames'))).toBe(true);
    expect((await inject('GET', '/api/burrow', cookie)).json().lastRunAt).not.toBeNull();
    await app.close();
  });

  it('shows nothing yet before the first round', async () => {
    const { inject, login } = harness();
    const cookie = await login();
    expect((await inject('GET', '/api/burrow', cookie)).json()).toMatchObject({
      offers: [],
      events: [],
      lastRunAt: null,
      running: false,
    });
  });

  it('claims after discovering, and keeps both in the run row and in the latest events', async () => {
    const free = page('steam-app-free-signed-in-constructed.html');
    const owned = page('steam-app-owned-constructed.html');
    const tab = new FakePage(
      {
        'https://store.steampowered.com/app/400001/Lantern_Row/': [{ html: free }, { html: owned }],
        'https://store.steampowered.com/sub/500001/': { html: owned },
      },
      { sendFreeLicense: () => 'sent' },
    );
    const browser: StoreBrowser = {
      ...idleBrowser(),
      openForClaim: async () => ({ page: tab, close: async () => {} }),
    };
    const { inject, login, settle, db } = harness({
      browser,
      claiming: { pace: NO_PACE },
      steam: () => new Response(fixture('steam-search-free-constructed.json')),
    });
    const session = await login();
    await inject('PUT', '/api/settings', session, { stores: { gog: false } });
    await inject('POST', '/api/rounds', session);
    await settle(session);

    const run = db.prepare('SELECT results FROM runs ORDER BY id DESC LIMIT 1').get() as { results: string };
    expect(JSON.parse(run.results).steam).toMatchObject({
      status: 'ok',
      offers: 2,
      claims: { claimed: 1, owned: 1, session: 'ok' },
    });
    const burrow = (await inject('GET', '/api/burrow', session)).json();
    const kinds = burrow.events.map((event: { kind: string }) => event.kind);
    expect(kinds[0]).toBe('round_finished');
    expect(kinds).toContain('claims_done');
    expect(kinds).toContain('claim_owned');
    expect(
      burrow.offers.find((offer: { storeOfferId: string }) => offer.storeOfferId === 'app/400001').claim,
    ).toMatchObject({
      result: 'claimed',
    });
    expect(burrow.stores.find((store: { id: string }) => store.id === 'steam')).toMatchObject({
      state: 'ok',
      accountName: 'BunnyTester',
    });
  });
});
