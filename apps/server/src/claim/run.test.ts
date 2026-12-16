import { join } from 'node:path';
import type { StoreId } from '@lootbunny/core';
import type { DiscoveredOffer } from '@lootbunny/discovery';
import { describe, expect, it } from 'vitest';
import { BrowserBusyError, type StoreBrowser } from '../browser';
import { openDb, type Db } from '../db';
import { saveReadings } from '../offers';
import { writeSettings } from '../settings';
import { tempDir } from '../testing';
import type { ClaimSession, StorePage } from './driver';
import { FakePage, page } from './fake-page';
import { NO_PACE } from './page';
import { Claimer, GAMES_PER_ROUND } from './run';
import { STEAM_STORE_URL } from './steam';

const t0 = new Date('2026-12-14T12:00:00Z');
const free = page('steam-app-free-signed-in-constructed.html');
const owned = page('steam-app-owned-constructed.html');
const signedOut = page('steam-app-paid-signed-out-constructed.html');

function steamOffer(id: string, reviewPercent: number | null = 90): DiscoveredOffer {
  return {
    store: 'steam',
    storeOfferId: `app/${id}`,
    title: `Game ${id}`,
    url: `https://store.steampowered.com/app/${id}/`,
    coverUrl: null,
    kind: 'game',
    startsAt: null,
    endsAt: null,
    price: null,
    reviewPercent,
  };
}

/** A browser whose claim sessions show these pages, and that remembers what it was asked. */
function fakeBrowser(makePage: (store: StoreId) => StorePage | Error) {
  const state = {
    opened: [] as StoreId[],
    closed: 0,
    personWindow: null as StoreId | null,
    claiming: null as StoreId | null,
  };
  const browser: StoreBrowser = {
    open: async () => {},
    close: async () => {},
    current: () => state.personWindow,
    claiming: () => state.claiming,
    forget: () => {},
    async openForClaim(store): Promise<ClaimSession> {
      state.opened.push(store);
      const made = makePage(store);
      if (made instanceof Error) throw made;
      state.claiming = store;
      return {
        page: made,
        close: async () => {
          state.closed += 1;
          state.claiming = null;
        },
      };
    },
  };
  return { browser, state };
}

function setup(
  offers: DiscoveredOffer[],
  makePage: (store: StoreId) => StorePage | Error,
  opts: { timeoutMs?: number } = {},
) {
  const db = openDb(join(tempDir(), 'lootbunny.db'));
  writeSettings(db, { stores: { gog: false, epic: false } });
  saveReadings(db, [{ store: 'steam', status: 'ok', offers }], t0);
  const fake = fakeBrowser(makePage);
  const clock = { now: t0 };
  const errors: string[] = [];
  const claimer = new Claimer({
    db,
    browser: fake.browser,
    now: () => clock.now,
    log: { info: () => {}, error: (_object, message) => errors.push(message) },
    pace: NO_PACE,
    storeTimeoutMs: opts.timeoutMs ?? 5000,
  });
  return { db, claimer, fake, clock, errors };
}

const events = (db: Db) =>
  (
    db.prepare('SELECT kind, store, data FROM events ORDER BY id').all() as Array<{
      kind: string;
      store: string;
      data: string;
    }>
  ).map((row) => ({
    kind: row.kind,
    store: row.store,
    data: JSON.parse(row.data) as Record<string, unknown>,
  }));
const steamState = (db: Db) =>
  db.prepare("SELECT state, state_reason, account_name FROM stores WHERE id = 'steam'").get() as Record<
    string,
    unknown
  >;
const lookedRecently = (db: Db) =>
  db.prepare("UPDATE stores SET session_checked_at = ? WHERE id = 'steam'").run(t0.getTime() - 3_600_000);

describe('Claimer', () => {
  it('claims a free game, keeps its round, closes Firefox and tells it once', async () => {
    let during: unknown = null;
    const tab = new FakePage(
      { 'https://store.steampowered.com/app/1/': [{ html: free }, { html: owned }] },
      {
        sendFreeLicense: () => {
          during = claimer.active();
          return 'sent';
        },
      },
    );
    const { db, claimer, fake } = setup([steamOffer('1')], () => tab);
    const run = db.prepare('INSERT INTO runs (started_at, reason) VALUES (?, ?)').run(t0.getTime(), 'manual');
    const summary = await claimer.runRound(Number(run.lastInsertRowid));
    expect(summary.steam).toMatchObject({ claimed: 1, session: 'ok' });
    // Unconfirmed from the moment the license is sent, as in Epic, until Steam shows the game.
    expect(db.prepare('SELECT result, reason, run_id FROM claims ORDER BY id').all()).toEqual([
      { result: 'failed', reason: 'unconfirmed', run_id: Number(run.lastInsertRowid) },
      { result: 'claimed', reason: null, run_id: Number(run.lastInsertRowid) },
    ]);
    expect(fake.state).toMatchObject({ opened: ['steam'], closed: 1, claiming: null });
    expect(steamState(db)).toMatchObject({ state: 'ok', account_name: 'BunnyTester' });
    expect(events(db)).toEqual([
      { kind: 'store_session_ok', store: 'steam', data: {} },
      { kind: 'claims_done', store: 'steam', data: { titles: ['Game 1'] } },
    ]);
    expect(claimer.active()).toBeNull();
    expect(during).toEqual({ store: 'steam', title: 'Game 1', captchaUntil: null });
  });

  it('does not open Firefox when nothing is pending and the session was looked at today', async () => {
    const { db, claimer, fake } = setup([], () => new Error('should not open'));
    lookedRecently(db);
    await claimer.runRound(null);
    expect(fake.state.opened).toEqual([]);
  });

  it('looks at the session once a day even with nothing to claim', async () => {
    const tab = new FakePage({ [STEAM_STORE_URL]: { html: signedOut } });
    const { db, claimer, fake, clock } = setup([], () => tab);
    await claimer.runRound(null);
    expect(steamState(db)).toMatchObject({ state: 'needs_you', state_reason: 'signed_out' });
    clock.now = new Date(t0.getTime() + 3_600_000);
    await claimer.runRound(null);
    expect(fake.state.opened).toEqual(['steam']);
    expect(events(db).map((event) => event.kind)).toEqual(['store_needs_you']);
  });

  it('skips a game under the minimum score without the browser, and tells it once', async () => {
    const { db, claimer, fake } = setup([steamOffer('1', 54)], () => new Error('should not open'));
    writeSettings(db, { steamMinReview: 70 });
    lookedRecently(db);
    await claimer.runRound(null);
    await claimer.runRound(null);
    expect(fake.state.opened).toEqual([]);
    expect(events(db)).toEqual([
      {
        kind: 'claim_skipped',
        store: 'steam',
        data: { offerId: 1, title: 'Game 1', reason: 'low_reviews', review: 54, min: 70 },
      },
    ]);
  });

  it('claims it once the minimum is lowered', async () => {
    const tab = new FakePage(
      { 'https://store.steampowered.com/app/1/': [{ html: free }, { html: owned }] },
      { sendFreeLicense: () => 'sent' },
    );
    const { db, claimer } = setup([steamOffer('1', 54)], () => tab);
    writeSettings(db, { steamMinReview: 70 });
    lookedRecently(db);
    await claimer.runRound(null);
    writeSettings(db, { steamMinReview: 50 });
    expect((await claimer.runRound(null)).steam).toMatchObject({ claimed: 1 });
  });

  it('waits for the next round while the person has a window open, and leaves it alone', async () => {
    const { db, claimer, fake } = setup([steamOffer('1')], () => new Error('should not open'));
    fake.state.personWindow = 'epic';
    expect((await claimer.runRound(null)).steam).toMatchObject({ postponed: true });
    await claimer.runRound(null);
    expect(fake.state.opened).toEqual([]);
    expect(events(db).map((event) => event.kind)).toEqual(['store_postponed']);
    expect(db.prepare('SELECT count(*) AS n FROM claims').get()).toEqual({ n: 0 });
  });

  it('records no claim and asks for the person when signed out', async () => {
    const tab = new FakePage({ 'https://store.steampowered.com/app/1/': { html: signedOut } });
    const { db, claimer } = setup([steamOffer('1')], () => tab);
    await claimer.runRound(null);
    expect(steamState(db)).toMatchObject({ state: 'needs_you', state_reason: 'signed_out' });
    expect(db.prepare('SELECT count(*) AS n FROM claims').get()).toEqual({ n: 0 });
    expect(events(db)).toEqual([{ kind: 'store_needs_you', store: 'steam', data: { reason: 'signed_out' } }]);
  });

  it('puts the store in error when Firefox cannot start, and goes on with the next store', async () => {
    const { db, claimer, errors } = setup([steamOffer('1')], () => new Error('Firefox could not start'));
    writeSettings(db, { stores: { gog: true } });
    await claimer.runRound(null);
    expect(steamState(db)).toMatchObject({ state: 'error', state_reason: 'browser_failed' });
    expect(errors).toContain('The browser for steam failed');
    expect(db.prepare("SELECT state_reason FROM stores WHERE id = 'gog'").get()).toEqual({
      state_reason: 'browser_failed',
    });
  });

  it('treats a browser taken in the meantime as a postponement, not a failure', async () => {
    const { db, claimer } = setup([steamOffer('1')], () => new BrowserBusyError('epic'));
    expect((await claimer.runRound(null)).steam).toMatchObject({ postponed: true });
    expect(steamState(db)).toMatchObject({ state: 'unknown' });
  });

  it('closes Firefox and moves on when a store takes too long', async () => {
    const hung: StorePage = {
      goto: () => new Promise(() => {}),
      url: async () => '',
      html: async () => '',
      evaluate: async () => undefined as never,
      press: async () => false,
    };
    const { db, claimer, fake } = setup([steamOffer('1')], () => hung, { timeoutMs: 30 });
    await claimer.runRound(null);
    expect(fake.state.closed).toBe(1);
    expect(steamState(db)).toMatchObject({ state: 'error', state_reason: 'timeout' });
    expect(claimer.active()).toBeNull();
  });

  it(`claims at most ${GAMES_PER_ROUND} games of a store in one round`, async () => {
    const ids = ['1', '2', '3', '4', '5'];
    const screens = Object.fromEntries(
      ids.map((id) => [`https://store.steampowered.com/app/${id}/`, [{ html: free }, { html: owned }]]),
    );
    const tab = new FakePage(screens, { sendFreeLicense: () => 'sent' });
    const { claimer } = setup(
      ids.map((id) => steamOffer(id)),
      () => tab,
    );
    expect((await claimer.runRound(null)).steam).toMatchObject({ claimed: GAMES_PER_ROUND });
    expect((await claimer.runRound(null)).steam).toMatchObject({ claimed: 2 });
  });

  it('claims nothing in a store switched off in Settings', async () => {
    const { db, claimer, fake } = setup([steamOffer('1')], () => new Error('should not open'));
    writeSettings(db, { stores: { steam: false } });
    expect(await claimer.runRound(null)).toEqual({});
    expect(fake.state.opened).toEqual([]);
  });

  it('looks at the session alone after the person closes the remote screen', async () => {
    const tab = new FakePage({ [STEAM_STORE_URL]: { html: free } });
    const { db, claimer } = setup([], () => tab);
    await claimer.checkSession('steam');
    expect(steamState(db)).toMatchObject({ state: 'ok', account_name: 'BunnyTester' });
  });
});
