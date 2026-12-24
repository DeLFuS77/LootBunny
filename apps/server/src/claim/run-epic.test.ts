import { join } from 'node:path';
import type { DiscoveredOffer } from '@lootbunny/discovery';
import { describe, expect, it } from 'vitest';
import { BrowserBusyError, LOGIN_URLS, type StoreBrowser } from '../browser';
import { openDb, type Db } from '../db';
import { saveReadings } from '../offers';
import { writeSettings } from '../settings';
import { tempDir } from '../testing';
import type { ClaimSession } from './driver';
import { epicAddress } from './epic';
import type { EpicPress, EpicScreen } from './epic-screen';
import { FakePage } from './fake-page';
import { NO_PACE, type Pace } from './page';
import { Claimer } from './run';

const t0 = new Date('2026-12-14T12:00:00Z');
const GAME = 'https://store.epicgames.com/p/rustwater';

const offer: DiscoveredOffer = {
  store: 'epic',
  storeOfferId: 'abc123',
  title: 'Rustwater',
  url: GAME,
  coverUrl: null,
  kind: 'game',
  startsAt: null,
  endsAt: new Date('2026-12-17T16:00:00Z'),
  price: null,
  reviewPercent: null,
};

const base: EpicScreen = {
  kind: 'page',
  signedIn: true,
  account: 'TestBunny',
  buyLabel: 'get',
  ownedCount: 0,
  otherGet: false,
  checkout: false,
  totals: [],
  captcha: false,
  done: null,
  buttons: [],
  marked: null,
};
const s = (over: Partial<EpicScreen> = {}): EpicScreen => ({ ...base, ...over });
const owned = s({ buyLabel: 'in library', ownedCount: 1 });

/** An Epic tab showing these screens, one look after another. press() may never answer. */
function epicTab(screens: EpicScreen[], opts: { pressHangs?: boolean; onLook?: () => void } = {}) {
  let index = -1;
  let shown = screens[0]!;
  return new FakePage(
    { [epicAddress(GAME)]: { html: '' }, 'https://store.epicgames.com/en-US/': { html: '' } },
    {
      readEpicScreen: (press: EpicPress | null) => {
        opts.onLook?.();
        if (press !== null) return { ...shown, marked: press };
        index = Math.min(index + 1, screens.length - 1);
        shown = screens[index]!;
        return shown;
      },
      press: () => (opts.pressHangs ? new Promise<boolean>(() => {}) : true),
    },
  );
}

function setup(tabs: FakePage[], opts: { timeoutMs?: number; pace?: Pace } = {}) {
  const db = openDb(join(tempDir(), 'lootbunny.db'));
  writeSettings(db, { stores: { steam: false, gog: false } });
  saveReadings(db, [{ store: 'epic', status: 'ok', offers: [offer] }], t0);
  const state = { opened: 0, closed: 0, claiming: false, steps: [] as string[] };
  const browser: StoreBrowser = {
    open: async () => {},
    close: async () => {},
    current: () => null,
    claiming: () => (state.claiming ? 'epic' : null),
    forget: () => {},
    async visit(_store, url, stay) {
      state.steps.push(`visit ${url}`);
      await stay();
    },
    async openForClaim(): Promise<ClaimSession> {
      state.steps.push('claim');
      const page = tabs[Math.min(state.opened, tabs.length - 1)]!;
      state.opened += 1;
      state.claiming = true;
      return {
        page,
        close: async () => {
          state.closed += 1;
          state.claiming = false;
        },
      };
    },
  };
  const claimer = new Claimer({
    db,
    browser,
    now: () => t0,
    log: { info: () => {}, error: () => {} },
    pace: opts.pace ?? NO_PACE,
    storeTimeoutMs: opts.timeoutMs ?? 5000,
  });
  return { db, claimer, state, browser };
}

const claims = (db: Db) =>
  db.prepare('SELECT result, reason FROM claims ORDER BY id').all() as Array<{
    result: string;
    reason: string | null;
  }>;
const kinds = (db: Db) =>
  (
    db.prepare('SELECT kind, data FROM events ORDER BY id').all() as Array<{ kind: string; data: string }>
  ).map((row) => ({ kind: row.kind, data: JSON.parse(row.data) as Record<string, unknown> }));

describe('Claimer in Epic', () => {
  it('claims a weekly game, closes Firefox and tells it once', async () => {
    const { db, claimer, state } = setup([epicTab([s(), s(), s({ done: 'launcher' }), owned])]);
    expect((await claimer.runRound(null)).epic).toMatchObject({ claimed: 1, session: 'ok' });
    expect(state).toMatchObject({ opened: 1, closed: 1 });
    expect(claims(db)).toEqual([
      { result: 'failed', reason: 'unconfirmed' },
      { result: 'claimed', reason: null },
    ]);
    expect(kinds(db)).toEqual([
      { kind: 'store_session_ok', data: {} },
      { kind: 'claims_done', data: { titles: ['Rustwater'] } },
    ]);
    expect(db.prepare("SELECT account_name FROM stores WHERE id = 'epic'").get()).toEqual({
      account_name: 'TestBunny',
    });
  });

  it("renews Epic's 8-hour session in a plain window before claiming, outside the claim's time", async () => {
    const pace: Pace = { ...NO_PACE, renew: () => new Promise((done) => setTimeout(done, 150)) };
    const tabs = [epicTab([s(), s(), s({ done: 'launcher' }), owned])];
    const { claimer, state } = setup(tabs, { pace, timeoutMs: 100 });
    expect((await claimer.runRound(null)).epic).toMatchObject({ claimed: 1, session: 'ok' });
    expect(state.steps).toEqual([`visit ${LOGIN_URLS.epic}`, 'claim']);
  });

  it('does not renew when it only looks at the session, right after the person signed in', async () => {
    const { claimer, state } = setup([epicTab([s()])]);
    await claimer.checkSession('epic');
    expect(state.steps).toEqual(['claim']);
  });

  it('leaves the claim for the next round when the browser is taken before it can renew', async () => {
    const { db, claimer, state, browser } = setup([epicTab([s()])]);
    browser.visit = async () => {
      throw new BrowserBusyError('steam');
    };
    expect((await claimer.runRound(null)).epic).toMatchObject({ postponed: true });
    expect(state.opened).toBe(0);
    expect(claims(db)).toEqual([]);
    expect(claimer.active()).toBeNull();
  });

  it('tells an order it could not confirm, even though it was counted so before "Get"', async () => {
    const { db, claimer } = setup([epicTab([s(), s(), s({ done: 'confirmed' }), s()])]);
    expect((await claimer.runRound(null)).epic).toMatchObject({ failed: 1 });
    expect(claims(db)).toEqual([{ result: 'failed', reason: 'unconfirmed' }]);
    expect(kinds(db).map((event) => event.kind)).toContain('claim_failed');
  });

  it('never takes a game claimed in a round that ran out of time for one you already had', async () => {
    const hung = epicTab([s(), s()], { pressHangs: true });
    const { db, claimer, state } = setup([hung, epicTab([owned])], { timeoutMs: 30 });
    await claimer.runRound(null);
    expect(state.closed).toBe(1);
    expect(claims(db)).toEqual([{ result: 'failed', reason: 'unconfirmed' }]);
    expect(db.prepare("SELECT state_reason FROM stores WHERE id = 'epic'").get()).toEqual({
      state_reason: 'timeout',
    });

    expect((await claimer.runRound(null)).epic).toMatchObject({ claimed: 1, owned: 0 });
    expect(claims(db).at(-1)).toEqual({ result: 'claimed', reason: null });
  });

  it('gives a person time to solve a captcha, and says so while it waits', async () => {
    const tick = () => new Promise<void>((done) => setTimeout(done, 5));
    const slow: Pace = { ...NO_PACE, poll: tick };
    let seen: ReturnType<Claimer['active']> = null;
    let looks = 0;
    const captcha = s({ checkout: true, totals: ['€0.00'], buttons: ['place order'], captcha: true });
    const screens = [
      s(),
      s(),
      ...Array.from({ length: 20 }, () => captcha),
      s({ checkout: true, totals: ['€0.00'], buttons: ['place order'] }),
      s({ checkout: true, totals: ['€0.00'], buttons: ['place order'] }),
      s({ done: 'confirmed' }),
      owned,
    ];
    const { db, claimer } = setup([], { timeoutMs: 40, pace: slow });
    const tab = epicTab(screens, {
      onLook: () => {
        looks += 1;
        if (looks === 10) seen = claimer.active();
      },
    });
    (claimer as unknown as { deps: { browser: StoreBrowser } }).deps.browser.openForClaim = async () => ({
      page: tab,
      close: async () => {},
    });

    expect((await claimer.runRound(null)).epic).toMatchObject({ claimed: 1 });
    expect(seen).toEqual({
      store: 'epic',
      title: 'Rustwater',
      captchaUntil: t0.getTime() + 10 * 60_000,
    });
    expect(claimer.active()).toBeNull();
    expect(kinds(db)).toContainEqual({ kind: 'claim_captcha', data: { offerId: 1, title: 'Rustwater' } });
  });

  it('leaves a captcha no one solved as failed, to try again next round', async () => {
    const captcha = s({ checkout: true, totals: ['€0.00'], buttons: ['place order'], captcha: true });
    const { db, claimer } = setup([epicTab([s(), s(), captcha])]);
    expect((await claimer.runRound(null)).epic).toMatchObject({ failed: 1 });
    expect(claims(db).at(-1)).toEqual({ result: 'failed', reason: 'captcha' });
    expect(claimer.active()).toBeNull();
  });

  it('asks for the person when Epic is signed out, and presses nothing', async () => {
    const tab = epicTab([s({ signedIn: false, account: null })]);
    const { db, claimer } = setup([tab]);
    await claimer.runRound(null);
    expect(tab.presses).toBe(0);
    expect(claims(db)).toEqual([]);
    expect(db.prepare("SELECT state, state_reason FROM stores WHERE id = 'epic'").get()).toEqual({
      state: 'needs_you',
      state_reason: 'signed_out',
    });
  });
});
