import type { StoreId } from '@lootbunny/core';
import type { Db } from '../db';
import { currentOffers, type OfferRow } from '../offers';

export type ClaimResult = 'claimed' | 'owned' | 'failed' | 'skipped';

/** Why a claim failed or was skipped. A closed list: the panel has a sentence for each. */
export const CLAIM_REASONS = [
  'signed_out',
  'verification',
  'not_free',
  'age_gate',
  'bundle',
  'low_reviews',
  'unconfirmed',
  'not_running',
  'page_changed',
  'unreachable',
  'timeout',
  'browser_busy',
  'browser_failed',
  'region',
  'captcha',
] as const;
export type ClaimReason = (typeof CLAIM_REASONS)[number];

export interface ClaimOutcome {
  result: ClaimResult;
  reason: ClaimReason | null;
}

export interface LastClaim extends ClaimOutcome {
  at: number;
}

/** An offer a claim may still do something about, with its last result. */
export interface PendingOffer extends OfferRow {
  last: LastClaim | null;
}

const DONE: ReadonlySet<ClaimResult> = new Set(['claimed', 'owned']);

function lastClaim(db: Db, offerId: number): (LastClaim & { id: number }) | null {
  const row = db
    .prepare('SELECT id, result, reason, at FROM claims WHERE offer_id = ? ORDER BY at DESC, id DESC LIMIT 1')
    .get(offerId) as { id: number; result: ClaimResult; reason: ClaimReason | null; at: number } | undefined;
  return row ?? null;
}

/**
 * Saves what a claim found. A row is added only when the result or its reason changes, so the
 * history stays readable; the same answer again only moves the last row's time.
 *
 * "In your library" after a claim that the store answered but did not yet show is the claim
 * landing, not a game you already had.
 */
export function recordClaim(
  db: Db,
  offerId: number,
  outcome: ClaimOutcome,
  runId: number | null,
  now: Date,
): { outcome: ClaimOutcome; changed: boolean } {
  return db.transaction(() => {
    const last = lastClaim(db, offerId);
    let final = outcome;
    if (outcome.result === 'owned' && last?.result === 'failed' && last.reason === 'unconfirmed') {
      final = { result: 'claimed', reason: null };
    }
    if (last && last.result === final.result && last.reason === final.reason) {
      db.prepare('UPDATE claims SET at = ?, run_id = ? WHERE id = ?').run(now.getTime(), runId, last.id);
      return { outcome: final, changed: false };
    }
    db.prepare(
      'INSERT INTO claims (offer_id, account, result, reason, run_id, at) VALUES (?, ?, ?, ?, ?, ?)',
    ).run(offerId, '', final.result, final.reason, runId, now.getTime());
    return { outcome: final, changed: true };
  })();
}

/** The store's current games that are not claimed or owned yet, oldest end first. */
export function pendingOffers(db: Db, store: StoreId, now: Date): PendingOffer[] {
  return currentOffers(db, now)
    .filter((offer) => offer.store === store && offer.kind === 'game')
    .map((offer) => ({ ...offer, last: stripId(lastClaim(db, offer.id)) }))
    .filter((offer) => !offer.last || !DONE.has(offer.last.result));
}

/** The last result of each of these offers, for the Burrow. */
export function lastClaims(db: Db, offerIds: number[]): Map<number, LastClaim> {
  const found = new Map<number, LastClaim>();
  for (const id of offerIds) {
    const last = stripId(lastClaim(db, id));
    if (last) found.set(id, last);
  }
  return found;
}

function stripId(row: (LastClaim & { id: number }) | null): LastClaim | null {
  if (!row) return null;
  return { result: row.result, reason: row.reason, at: row.at };
}
