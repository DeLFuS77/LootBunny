import type { StoreId } from '@lootbunny/core';
import type { Db } from '../db';

/**
 * What one look at a store's session found. "unknown" is "could not tell": it is never read as a
 * session that expired.
 */
export type SessionSignal =
  | { state: 'in'; account: string | null }
  | { state: 'out' }
  | { state: 'verification' }
  | { state: 'unknown'; detail: string }
  /** The claim could not even look: Firefox failed, took too long, or the page changed. */
  | { state: 'error'; reason: SessionErrorReason; detail: string };

export type SessionErrorReason = 'browser_failed' | 'timeout' | 'page_changed' | 'session_unknown';

export type SessionState = 'ok' | 'needs_you' | 'error' | 'unknown';

/** How many "could not tell" in a row before the store shows an error. */
export const UNKNOWN_LIMIT = 3;

export interface SessionChange {
  /** The session state before and after; equal when nothing changed. */
  before: SessionState;
  after: SessionState;
  reasonBefore: string | null;
  reason: string | null;
}

interface Row {
  session_state: SessionState;
  session_reason: string | null;
  session_unknown_count: number;
  state_reason: string | null;
}

/**
 * Saves a session look. The store's shown state follows the session, except while the store
 * cannot be read (state_reason 'reading'), which keeps showing that error until a good reading.
 */
export function recordSession(db: Db, store: StoreId, signal: SessionSignal, now: Date): SessionChange {
  const at = now.getTime();
  return db.transaction((): SessionChange => {
    const row = db
      .prepare(
        'SELECT session_state, session_reason, session_unknown_count, state_reason FROM stores WHERE id = ?',
      )
      .get(store) as Row;
    let state = row.session_state;
    let reason = row.session_reason;
    let unknownCount = 0;
    let account: string | null | undefined;

    switch (signal.state) {
      case 'in':
        state = 'ok';
        reason = null;
        account = signal.account;
        break;
      case 'out':
        state = 'needs_you';
        reason = 'signed_out';
        break;
      case 'verification':
        state = 'needs_you';
        reason = 'verification';
        break;
      case 'unknown':
        unknownCount = row.session_unknown_count + 1;
        if (unknownCount >= UNKNOWN_LIMIT) {
          state = 'error';
          reason = 'session_unknown';
        }
        break;
      case 'error':
        state = 'error';
        reason = signal.reason;
        break;
    }

    const changed = state !== row.session_state || reason !== row.session_reason;
    db.prepare(
      `UPDATE stores SET session_state = @state, session_reason = @reason, session_checked_at = @at,
         session_unknown_count = @unknownCount,
         session_since = CASE WHEN @changed THEN @at ELSE session_since END,
         account_name = CASE WHEN @hasAccount THEN @account ELSE account_name END
       WHERE id = @store`,
    ).run({
      state,
      reason,
      at,
      unknownCount,
      changed: changed ? 1 : 0,
      hasAccount: account !== undefined ? 1 : 0,
      account: account ?? null,
      store,
    });
    if (row.state_reason !== 'reading') {
      db.prepare(
        `UPDATE stores SET state = @state, state_reason = @reason,
           state_since = CASE WHEN state = @state AND coalesce(state_reason, '') = coalesce(@reason, '')
                              THEN state_since ELSE @at END
         WHERE id = @store`,
      ).run({ state, reason, at, store });
    }
    return { before: row.session_state, after: state, reasonBefore: row.session_reason, reason };
  })();
}

/**
 * The person signed out of a store from the panel: nothing is known about its session any more.
 * A reading error stays on show until the store answers again.
 */
export function forgetSession(db: Db, store: StoreId, now: Date): void {
  const at = now.getTime();
  db.transaction(() => {
    db.prepare(
      `UPDATE stores SET session_state = 'unknown', session_reason = NULL, session_since = @at,
         session_checked_at = NULL, session_unknown_count = 0, account_name = NULL
       WHERE id = @store`,
    ).run({ at, store });
    db.prepare(
      `UPDATE stores SET state = 'unknown', state_reason = NULL, state_since = @at
       WHERE id = @store AND coalesce(state_reason, '') <> 'reading'`,
    ).run({ at, store });
    db.prepare('INSERT INTO events (at, kind, store, data) VALUES (?, ?, ?, ?)').run(
      at,
      'store_signed_out',
      store,
      '{}',
    );
  })();
}

/** When the session was last looked at, to keep the daily look to one a day. */
export function sessionCheckedAt(db: Db, store: StoreId): Date | null {
  const row = db.prepare('SELECT session_checked_at AS at FROM stores WHERE id = ?').get(store) as {
    at: number | null;
  };
  return row.at === null ? null : new Date(row.at);
}
