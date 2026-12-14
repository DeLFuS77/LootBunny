import type { StoreId } from '@lootbunny/core';

/** An original price in minor units (cents), with its currency and where it came from. */
export interface Price {
  amount: number;
  currency: string;
  source: 'store' | 'gamerpower';
}

/** One game (or add-on) a store gives away right now. */
export interface DiscoveredOffer {
  store: StoreId;
  /** The store's own id for the offer, stable between readings. */
  storeOfferId: string;
  title: string;
  url: string;
  coverUrl: string | null;
  kind: 'game' | 'addon';
  startsAt: Date | null;
  endsAt: Date | null;
  price: Price | null;
  /** Share of positive user reviews, where the store shows one (Steam). */
  reviewPercent: number | null;
}

/**
 * What one reading of a store found.
 * - ok: the store answered as expected; `offers` may be empty.
 * - changed: the store answered, but not in the shape the reader knows. Its stored offers stay.
 * - unreachable: no usable answer (network, 5xx, 429).
 * - needs_browser: this store can only be read from a real browser page.
 */
export interface StoreReading {
  store: StoreId;
  status: 'ok' | 'changed' | 'unreachable' | 'needs_browser';
  offers: DiscoveredOffer[];
  detail?: string;
}
