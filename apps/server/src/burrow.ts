import { STORE_IDS, type StoreId } from '@lootbunny/core';
import { lastClaims, type LastClaim } from './claim/claims';
import type { Claimer } from './claim/run';
import type { Db } from './db';
import { readSettings } from './settings';
import { currentOffers, type OfferRow } from './offers';
import type { Rounds } from './rounds';

export interface BurrowStore {
  id: StoreId;
  enabled: boolean;
  state: string;
  stateSince: number | null;
  lastCheckedAt: number | null;
  lastCheck: string | null;
  /** Why the store shows its state: 'reading', or a session reason such as 'signed_out'. */
  stateReason: string | null;
  /** The account's visible name, when the store gave it. */
  accountName: string | null;
  sessionCheckedAt: number | null;
}

export interface BurrowEvent {
  id: number;
  at: number;
  kind: string;
  store: StoreId | null;
  data: Record<string, unknown>;
}

export interface BurrowOffer extends OfferRow {
  /** The last claim result, or null when none was tried yet. */
  claim: LastClaim | null;
}

export interface Burrow {
  offers: BurrowOffer[];
  stores: BurrowStore[];
  events: BurrowEvent[];
  nextRunAt: number;
  lastRunAt: number | null;
  running: boolean;
  /**
   * The store a claim is working in right now, the game when it is one, and until when a captcha
   * waits for the person, while one does.
   */
  claiming: { store: StoreId; title: string | null; captchaUntil: number | null } | null;
  /** The minimum Steam review score from Settings, to explain a skipped game. */
  steamMinReview: number;
}

/** Everything the Burrow view shows, in one answer. Add-ons are not shown: they are never claimed yet. */
export function readBurrow(db: Db, rounds: Rounds, now: Date, claimer: Claimer | null = null): Burrow {
  const rows = db
    .prepare(
      `SELECT id, enabled, state, state_since, last_checked_at, last_check, state_reason, account_name,
              session_checked_at FROM stores`,
    )
    .all() as Array<{
    id: StoreId;
    enabled: number;
    state: string;
    state_since: number | null;
    last_checked_at: number | null;
    last_check: string | null;
    state_reason: string | null;
    account_name: string | null;
    session_checked_at: number | null;
  }>;
  const offers = currentOffers(db, now).filter((offer) => offer.kind === 'game');
  const claims = lastClaims(
    db,
    offers.map((offer) => offer.id),
  );
  const events = db
    .prepare('SELECT id, at, kind, store, data FROM events ORDER BY at DESC, id DESC LIMIT 8')
    .all() as Array<Omit<BurrowEvent, 'data'> & { data: string }>;
  return {
    offers: offers.map((offer) => ({ ...offer, claim: claims.get(offer.id) ?? null })),
    stores: STORE_IDS.map((id) => {
      const row = rows.find((entry) => entry.id === id);
      return {
        id,
        enabled: row?.enabled === 1,
        state: row?.state ?? 'unknown',
        stateSince: row?.state_since ?? null,
        lastCheckedAt: row?.last_checked_at ?? null,
        lastCheck: row?.last_check ?? null,
        stateReason: row?.state_reason ?? null,
        accountName: row?.account_name ?? null,
        sessionCheckedAt: row?.session_checked_at ?? null,
      };
    }),
    events: events.map((event) => ({ ...event, data: parseData(event.data) })),
    nextRunAt: rounds.nextAt().getTime(),
    lastRunAt: rounds.lastStartedAt()?.getTime() ?? null,
    running: rounds.running(),
    claiming: claimer?.active() ?? null,
    steamMinReview: readSettings(db).steamMinReview,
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
