import { STORE_IDS, type StoreId } from '@lootbunny/core';
import type { Db } from './db';
import { currentOffers, type OfferRow } from './offers';
import type { Rounds } from './rounds';

export interface BurrowStore {
  id: StoreId;
  enabled: boolean;
  state: string;
  stateSince: number | null;
  lastCheckedAt: number | null;
  lastCheck: string | null;
}

export interface BurrowEvent {
  id: number;
  at: number;
  kind: string;
  store: StoreId | null;
  data: Record<string, unknown>;
}

export interface Burrow {
  offers: OfferRow[];
  stores: BurrowStore[];
  events: BurrowEvent[];
  nextRunAt: number;
  lastRunAt: number | null;
  running: boolean;
}

/** Everything the Burrow view shows, in one answer. Add-ons are not shown: they are never claimed yet. */
export function readBurrow(db: Db, rounds: Rounds, now: Date): Burrow {
  const rows = db
    .prepare('SELECT id, enabled, state, state_since, last_checked_at, last_check FROM stores')
    .all() as Array<{
    id: StoreId;
    enabled: number;
    state: string;
    state_since: number | null;
    last_checked_at: number | null;
    last_check: string | null;
  }>;
  const events = db
    .prepare('SELECT id, at, kind, store, data FROM events ORDER BY at DESC, id DESC LIMIT 8')
    .all() as Array<Omit<BurrowEvent, 'data'> & { data: string }>;
  return {
    offers: currentOffers(db, now).filter((offer) => offer.kind === 'game'),
    stores: STORE_IDS.map((id) => {
      const row = rows.find((entry) => entry.id === id);
      return {
        id,
        enabled: row?.enabled === 1,
        state: row?.state ?? 'unknown',
        stateSince: row?.state_since ?? null,
        lastCheckedAt: row?.last_checked_at ?? null,
        lastCheck: row?.last_check ?? null,
      };
    }),
    events: events.map((event) => ({ ...event, data: parseData(event.data) })),
    nextRunAt: rounds.nextAt().getTime(),
    lastRunAt: rounds.lastStartedAt()?.getTime() ?? null,
    running: rounds.running(),
  };
}

function parseData(text: string): Record<string, unknown> {
  try {
    const value: unknown = JSON.parse(text);
    return typeof value === 'object' && value !== null ? (value as Record<string, unknown>) : {};
  } catch {
    return {};
  }
}
