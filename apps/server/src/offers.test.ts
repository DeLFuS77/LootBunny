import { join } from 'node:path';
import type { DiscoveredOffer, StoreReading } from '@lootbunny/discovery';
import { describe, expect, it } from 'vitest';
import { openDb, type Db } from './db';
import { currentOffers, saveReadings } from './offers';
import { tempDir } from './testing';

const t0 = new Date('2026-12-14T12:00:00Z');
const later = (hours: number) => new Date(t0.getTime() + hours * 3_600_000);

function offer(id: string, extra: Partial<DiscoveredOffer> = {}): DiscoveredOffer {
  return {
    store: 'epic',
    storeOfferId: id,
    title: `Game ${id}`,
    url: `https://store.epicgames.com/p/${id}`,
    coverUrl: null,
    kind: 'game',
    startsAt: null,
    endsAt: new Date('2026-12-17T16:00:00Z'),
    price: { amount: 3999, currency: 'USD', source: 'gamerpower' },
    reviewPercent: null,
    ...extra,
  };
}

const reading = (status: StoreReading['status'], offers: DiscoveredOffer[] = []): StoreReading => ({
  store: 'epic',
  status,
  offers,
});

function freshDb(): Db {
  return openDb(join(tempDir(), 'lootbunny.db'));
}

function store(db: Db) {
  return db
    .prepare(
      "SELECT state, state_since, last_checked_at, last_check, last_read_at FROM stores WHERE id = 'epic'",
    )
    .get();
}

describe('saveReadings', () => {
  it('stores an offer once, however often it is read', () => {
    const db = freshDb();
    const first = saveReadings(db, [reading('ok', [offer('a')])], t0);
    const second = saveReadings(db, [reading('ok', [offer('a', { title: 'Renamed' })])], later(1));
    expect(first.newOffers).toHaveLength(1);
    expect(second.newOffers).toEqual([]);
    expect(db.prepare('SELECT title, first_seen_at, last_seen_at FROM offers').all()).toEqual([
      { title: 'Renamed', first_seen_at: t0.getTime(), last_seen_at: later(1).getTime() },
    ]);
    db.close();
  });

  it('keeps a known price when a later reading brings none', () => {
    const db = freshDb();
    saveReadings(db, [reading('ok', [offer('a')])], t0);
    saveReadings(db, [reading('ok', [offer('a', { price: null })])], later(1));
    expect(currentOffers(db, later(1))[0]?.price).toEqual({
      amount: 3999,
      currency: 'USD',
      source: 'gamerpower',
    });
    db.close();
  });

  it('records when the store was checked and how it went', () => {
    const db = freshDb();
    saveReadings(db, [reading('ok')], t0);
    expect(store(db)).toEqual({
      state: 'unknown',
      state_since: null,
      last_checked_at: t0.getTime(),
      last_check: 'ok',
      last_read_at: t0.getTime(),
    });
    db.close();
  });
});

describe('currentOffers', () => {
  it('lists what the last good reading saw, with price and source', () => {
    const db = freshDb();
    saveReadings(db, [reading('ok', [offer('a', { reviewPercent: 91 })])], t0);
    expect(currentOffers(db, t0)).toEqual([
      expect.objectContaining({
        store: 'epic',
        storeOfferId: 'a',
        title: 'Game a',
        kind: 'game',
        endsAt: new Date('2026-12-17T16:00:00Z').getTime(),
        price: { amount: 3999, currency: 'USD', source: 'gamerpower' },
        reviewPercent: 91,
        firstSeenAt: t0.getTime(),
      }),
    ]);
    db.close();
  });

  it('drops a game that a later good reading no longer has', () => {
    const db = freshDb();
    saveReadings(db, [reading('ok', [offer('a'), offer('b')])], t0);
    saveReadings(db, [reading('ok', [offer('b')])], later(1));
    expect(currentOffers(db, later(1)).map((row) => row.storeOfferId)).toEqual(['b']);
    db.close();
  });

  it('keeps showing the offers of a store that failed, and marks the store in error', () => {
    const db = freshDb();
    saveReadings(db, [reading('ok', [offer('a')])], t0);
    saveReadings(db, [reading('changed')], later(1));
    expect(currentOffers(db, later(1)).map((row) => row.storeOfferId)).toEqual(['a']);
    expect(store(db)).toMatchObject({
      state: 'error',
      state_since: later(1).getTime(),
      last_check: 'changed',
    });

    saveReadings(db, [reading('unreachable')], later(2));
    expect(store(db)).toMatchObject({
      state: 'error',
      state_since: later(1).getTime(),
      last_check: 'unreachable',
    });
    db.close();
  });

  it('brings a store back from error after a good reading', () => {
    const db = freshDb();
    saveReadings(db, [reading('unreachable')], t0);
    saveReadings(db, [reading('ok')], later(1));
    expect(store(db)).toMatchObject({ state: 'unknown', state_since: later(1).getTime(), last_check: 'ok' });
    db.close();
  });

  it('does not touch the state of a store that only needs a browser', () => {
    const db = freshDb();
    saveReadings(db, [{ store: 'prime', status: 'needs_browser', offers: [] }], t0);
    expect(db.prepare("SELECT state, last_check FROM stores WHERE id = 'prime'").get()).toEqual({
      state: 'unknown',
      last_check: 'needs_browser',
    });
    db.close();
  });

  it('leaves out offers that have ended and stores that are switched off', () => {
    const db = freshDb();
    saveReadings(db, [reading('ok', [offer('a')])], t0);
    expect(currentOffers(db, new Date('2026-12-18T00:00:00Z'))).toEqual([]);
    db.prepare("UPDATE stores SET enabled = 0 WHERE id = 'epic'").run();
    expect(currentOffers(db, t0)).toEqual([]);
    db.close();
  });

  it('keeps offers without an end date while they are still seen', () => {
    const db = freshDb();
    saveReadings(db, [reading('ok', [offer('a', { endsAt: null })])], t0);
    expect(currentOffers(db, later(500))).toHaveLength(1);
    db.close();
  });
});
