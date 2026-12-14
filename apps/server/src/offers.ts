import type { StoreId } from '@lootbunny/core';
import type { Price, StoreReading } from '@lootbunny/discovery';
import type { Db } from './db';

/** An offer as the panel sees it. Times are milliseconds since the epoch. */
export interface OfferRow {
  id: number;
  store: StoreId;
  storeOfferId: string;
  title: string;
  url: string | null;
  coverUrl: string | null;
  kind: 'game' | 'addon';
  startsAt: number | null;
  endsAt: number | null;
  price: Price | null;
  reviewPercent: number | null;
  firstSeenAt: number;
}

const time = (date: Date | null) => (date ? date.getTime() : null);

/**
 * Saves what one round read. A good reading updates its store's offers and marks them seen; a failed
 * one leaves them alone and puts the store in error, so a store that changed never reads as "nothing
 * free". The next good reading brings back the store's session state, which only claims write.
 */
export function saveReadings(db: Db, readings: StoreReading[], now: Date): { newOffers: number[] } {
  const at = now.getTime();
  const find = db.prepare('SELECT id FROM offers WHERE store = ? AND store_offer_id = ?');
  const upsert = db.prepare(`
    INSERT INTO offers (store, store_offer_id, title, url, cover_url, kind, starts_at, ends_at,
                        original_price, currency, price_source, review_percent, first_seen_at, last_seen_at)
    VALUES (@store, @storeOfferId, @title, @url, @coverUrl, @kind, @startsAt, @endsAt,
            @amount, @currency, @source, @reviewPercent, @at, @at)
    ON CONFLICT (store, store_offer_id) DO UPDATE SET
      title = excluded.title, url = excluded.url, cover_url = excluded.cover_url, kind = excluded.kind,
      starts_at = excluded.starts_at, ends_at = excluded.ends_at,
      original_price = coalesce(excluded.original_price, original_price),
      currency = CASE WHEN excluded.original_price IS NULL THEN currency ELSE excluded.currency END,
      price_source = CASE WHEN excluded.original_price IS NULL THEN price_source ELSE excluded.price_source END,
      review_percent = coalesce(excluded.review_percent, review_percent),
      last_seen_at = excluded.last_seen_at
    RETURNING id`);
  // A good reading only clears an error that came from reading: the store then shows its session again.
  const goodRead = db.prepare(`
    UPDATE stores SET last_checked_at = @at, last_check = 'ok', last_read_at = @at,
      state_since = CASE WHEN state_reason = 'reading' THEN coalesce(session_since, @at) ELSE state_since END,
      state = CASE WHEN state_reason = 'reading' THEN session_state ELSE state END,
      state_reason = CASE WHEN state_reason = 'reading' THEN session_reason ELSE state_reason END
    WHERE id = @store`);
  const failedRead = db.prepare(`
    UPDATE stores SET last_checked_at = @at, last_check = @status,
      state_since = CASE WHEN state = 'error' THEN state_since ELSE @at END,
      state = 'error', state_reason = 'reading'
    WHERE id = @store`);
  const browserOnly = db.prepare(
    "UPDATE stores SET last_checked_at = @at, last_check = 'needs_browser' WHERE id = @store",
  );

  const newOffers: number[] = [];
  db.transaction(() => {
    for (const reading of readings) {
      const { store } = reading;
      if (reading.status === 'needs_browser') {
        browserOnly.run({ at, store });
        continue;
      }
      if (reading.status !== 'ok') {
        failedRead.run({ at, store, status: reading.status });
        continue;
      }
      for (const offer of reading.offers) {
        const known = find.get(store, offer.storeOfferId);
        const row = upsert.get({
          store,
          storeOfferId: offer.storeOfferId,
          title: offer.title,
          url: offer.url,
          coverUrl: offer.coverUrl,
          kind: offer.kind,
          startsAt: time(offer.startsAt),
          endsAt: time(offer.endsAt),
          amount: offer.price?.amount ?? null,
          currency: offer.price?.currency ?? null,
          source: offer.price?.source ?? null,
          reviewPercent: offer.reviewPercent,
          at,
        }) as { id: number };
        if (!known) newOffers.push(row.id);
      }
      goodRead.run({ at, store });
    }
  })();
  return { newOffers };
}

interface Row {
  id: number;
  store: StoreId;
  store_offer_id: string;
  title: string;
  url: string | null;
  cover_url: string | null;
  kind: 'game' | 'addon';
  starts_at: number | null;
  ends_at: number | null;
  original_price: number | null;
  currency: string | null;
  price_source: Price['source'] | null;
  review_percent: number | null;
  first_seen_at: number;
}

/**
 * Offers free now: seen in their store's last good reading, not past their end, store switched on.
 * A store whose last reading failed keeps showing what it had until each offer's end.
 */
export function currentOffers(db: Db, now: Date): OfferRow[] {
  const rows = db
    .prepare(
      `SELECT o.* FROM offers o JOIN stores s ON s.id = o.store
       WHERE s.enabled = 1 AND o.last_seen_at = s.last_read_at AND (o.ends_at IS NULL OR o.ends_at > ?)
       ORDER BY o.ends_at IS NULL, o.ends_at, o.first_seen_at, o.id`,
    )
    .all(now.getTime()) as Row[];
  return rows.map((row) => ({
    id: row.id,
    store: row.store,
    storeOfferId: row.store_offer_id,
    title: row.title,
    url: row.url,
    coverUrl: row.cover_url,
    kind: row.kind,
    startsAt: row.starts_at,
    endsAt: row.ends_at,
    price:
      row.original_price !== null && row.currency && row.price_source
        ? { amount: row.original_price, currency: row.currency, source: row.price_source }
        : null,
    reviewPercent: row.review_percent,
    firstSeenAt: row.first_seen_at,
  }));
}
