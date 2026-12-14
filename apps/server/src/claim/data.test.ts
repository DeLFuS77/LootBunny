import { join } from 'node:path';
import type { DiscoveredOffer } from '@lootbunny/discovery';
import { describe, expect, it } from 'vitest';
import { openDb, type Db } from '../db';
import { saveReadings } from '../offers';
import { tempDir } from '../testing';
import { lastClaims, pendingOffers, recordClaim } from './claims';
import { recordSession, UNKNOWN_LIMIT } from './state';

const t0 = new Date('2026-12-14T12:00:00Z');
const later = (hours: number) => new Date(t0.getTime() + hours * 3_600_000);

function steamOffer(id: string): DiscoveredOffer {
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
    reviewPercent: 80,
  };
}

function withOffers(...ids: string[]): { db: Db; offerIds: number[] } {
  const db = openDb(join(tempDir(), 'lootbunny.db'));
  saveReadings(db, [{ store: 'steam', status: 'ok', offers: ids.map(steamOffer) }], t0);
  const offerIds = ids.map(
    (id) =>
      (db.prepare('SELECT id FROM offers WHERE store_offer_id = ?').get(`app/${id}`) as { id: number }).id,
  );
  return { db, offerIds };
}

const steam = (db: Db) =>
  db
    .prepare(
      "SELECT state, state_reason, session_state, session_reason, account_name, session_checked_at FROM stores WHERE id = 'steam'",
    )
    .get() as Record<string, unknown>;

describe('recordClaim', () => {
  it('adds a row only when the result changes', () => {
    const { db, offerIds } = withOffers('1');
    const id = offerIds[0]!;
    expect(recordClaim(db, id, { result: 'skipped', reason: 'low_reviews' }, null, t0).changed).toBe(true);
    expect(recordClaim(db, id, { result: 'skipped', reason: 'low_reviews' }, null, later(1)).changed).toBe(
      false,
    );
    expect(recordClaim(db, id, { result: 'failed', reason: 'signed_out' }, null, later(2)).changed).toBe(
      true,
    );
    const rows = db.prepare('SELECT result, reason, at FROM claims ORDER BY id').all();
    expect(rows).toEqual([
      { result: 'skipped', reason: 'low_reviews', at: later(1).getTime() },
      { result: 'failed', reason: 'signed_out', at: later(2).getTime() },
    ]);
    db.close();
  });

  it('counts "in the library" after an unconfirmed claim as claimed, not as already owned', () => {
    const { db, offerIds } = withOffers('1');
    const id = offerIds[0]!;
    recordClaim(db, id, { result: 'failed', reason: 'unconfirmed' }, null, t0);
    expect(recordClaim(db, id, { result: 'owned', reason: null }, null, later(1)).outcome).toEqual({
      result: 'claimed',
      reason: null,
    });
    db.close();
  });
});

describe('pendingOffers', () => {
  it('leaves out games already claimed or owned, and keeps failed and skipped ones', () => {
    const { db, offerIds } = withOffers('1', '2', '3', '4');
    const [a, b, c] = offerIds as [number, number, number];
    recordClaim(db, a, { result: 'claimed', reason: null }, null, t0);
    recordClaim(db, b, { result: 'owned', reason: null }, null, t0);
    recordClaim(db, c, { result: 'skipped', reason: 'low_reviews' }, null, t0);
    const pending = pendingOffers(db, 'steam', t0);
    expect(pending.map((offer) => offer.storeOfferId)).toEqual(['app/3', 'app/4']);
    expect(pending[0]?.last).toMatchObject({ result: 'skipped', reason: 'low_reviews' });
    expect(pending[1]?.last).toBeNull();
    expect(pendingOffers(db, 'gog', t0)).toEqual([]);
    expect(lastClaims(db, offerIds).get(a)).toMatchObject({ result: 'claimed' });
    db.close();
  });
});

describe('recordSession', () => {
  it('shows a good session as ok, with the account name', () => {
    const { db } = withOffers();
    const change = recordSession(db, 'steam', { state: 'in', account: 'Bunny' }, t0);
    expect(change).toMatchObject({ before: 'unknown', after: 'ok' });
    expect(steam(db)).toMatchObject({ state: 'ok', session_state: 'ok', account_name: 'Bunny' });
    db.close();
  });

  it('asks for the person when signed out or stopped by a check', () => {
    const { db } = withOffers();
    recordSession(db, 'steam', { state: 'out' }, t0);
    expect(steam(db)).toMatchObject({ state: 'needs_you', state_reason: 'signed_out' });
    recordSession(db, 'steam', { state: 'verification' }, later(1));
    expect(steam(db)).toMatchObject({ state: 'needs_you', state_reason: 'verification' });
    db.close();
  });

  it('never reads "could not tell" as signed out, until it happens too often', () => {
    const { db } = withOffers();
    recordSession(db, 'steam', { state: 'in', account: null }, t0);
    for (let i = 1; i < UNKNOWN_LIMIT; i++) {
      const change = recordSession(db, 'steam', { state: 'unknown', detail: 'no header' }, later(i));
      expect(change.after).toBe('ok');
    }
    expect(steam(db)).toMatchObject({ state: 'ok' });
    recordSession(db, 'steam', { state: 'unknown', detail: 'no header' }, later(UNKNOWN_LIMIT));
    expect(steam(db)).toMatchObject({ state: 'error', state_reason: 'session_unknown' });
    db.close();
  });

  it('starts counting again after a clear answer', () => {
    const { db } = withOffers();
    recordSession(db, 'steam', { state: 'unknown', detail: 'x' }, t0);
    recordSession(db, 'steam', { state: 'unknown', detail: 'x' }, later(1));
    recordSession(db, 'steam', { state: 'in', account: null }, later(2));
    recordSession(db, 'steam', { state: 'unknown', detail: 'x' }, later(3));
    expect(steam(db)).toMatchObject({ state: 'ok' });
    db.close();
  });

  it('keeps a reading error on show, and brings the session back when the store reads again', () => {
    const { db } = withOffers();
    recordSession(db, 'steam', { state: 'in', account: null }, t0);
    saveReadings(db, [{ store: 'steam', status: 'unreachable', offers: [] }], later(1));
    expect(steam(db)).toMatchObject({ state: 'error', state_reason: 'reading', session_state: 'ok' });
    recordSession(db, 'steam', { state: 'out' }, later(2));
    expect(steam(db)).toMatchObject({ state: 'error', state_reason: 'reading', session_state: 'needs_you' });
    saveReadings(db, [{ store: 'steam', status: 'ok', offers: [] }], later(3));
    expect(steam(db)).toMatchObject({ state: 'needs_you', state_reason: 'signed_out' });
    db.close();
  });

  it('is not cleared by a good reading when the error is the session', () => {
    const { db } = withOffers();
    recordSession(db, 'steam', { state: 'error', reason: 'timeout', detail: 'slow' }, t0);
    saveReadings(db, [{ store: 'steam', status: 'ok', offers: [] }], later(1));
    expect(steam(db)).toMatchObject({ state: 'error', state_reason: 'timeout' });
    db.close();
  });
});
