import { STORE_IDS } from '@lootbunny/core';
import Database from 'better-sqlite3';

export type Db = Database.Database;

/** One entry per schema version, applied in order. Never edit a published entry: add a new one. */
export const MIGRATIONS: string[] = [
  `
  CREATE TABLE settings (
    key   TEXT PRIMARY KEY,
    value TEXT NOT NULL
  ) WITHOUT ROWID;

  CREATE TABLE panel_sessions (
    token_hash TEXT PRIMARY KEY,
    expires_at INTEGER NOT NULL
  ) WITHOUT ROWID;

  CREATE TABLE login_attempts (
    ip TEXT NOT NULL,
    at INTEGER NOT NULL
  );
  CREATE INDEX login_attempts_ip_at ON login_attempts (ip, at);

  CREATE TABLE stores (
    id          TEXT PRIMARY KEY,
    enabled     INTEGER NOT NULL DEFAULT 1 CHECK (enabled IN (0, 1)),
    state       TEXT NOT NULL DEFAULT 'unknown' CHECK (state IN ('ok', 'needs_you', 'error', 'unknown')),
    state_since INTEGER,
    last_ok_at  INTEGER
  ) WITHOUT ROWID;

  CREATE TABLE offers (
    id             INTEGER PRIMARY KEY,
    store          TEXT NOT NULL REFERENCES stores (id),
    store_offer_id TEXT NOT NULL,
    title          TEXT NOT NULL,
    url            TEXT,
    cover_url      TEXT,
    kind           TEXT NOT NULL DEFAULT 'game' CHECK (kind IN ('game', 'addon')),
    starts_at      INTEGER,
    ends_at        INTEGER,
    original_price INTEGER,
    currency       TEXT,
    price_source   TEXT,
    first_seen_at  INTEGER NOT NULL,
    UNIQUE (store, store_offer_id)
  );

  CREATE TABLE claims (
    id          INTEGER PRIMARY KEY,
    offer_id    INTEGER NOT NULL REFERENCES offers (id),
    account     TEXT NOT NULL DEFAULT '',
    result      TEXT NOT NULL CHECK (result IN ('claimed', 'owned', 'failed', 'skipped', 'code_pending')),
    reason      TEXT,
    code_sealed TEXT,
    at          INTEGER NOT NULL
  );
  CREATE INDEX claims_offer ON claims (offer_id, account);

  CREATE TABLE runs (
    id          INTEGER PRIMARY KEY,
    started_at  INTEGER NOT NULL,
    finished_at INTEGER,
    reason      TEXT NOT NULL CHECK (reason IN ('scheduled', 'manual')),
    results     TEXT NOT NULL DEFAULT '{}'
  );

  CREATE TABLE events (
    id     INTEGER PRIMARY KEY,
    at     INTEGER NOT NULL,
    kind   TEXT NOT NULL,
    store  TEXT REFERENCES stores (id),
    data   TEXT NOT NULL DEFAULT '{}'
  );
  CREATE INDEX events_at ON events (at);
  `,
  // 2: discovery. When each offer was last seen, and each store's last reading.
  `
  ALTER TABLE offers ADD COLUMN last_seen_at INTEGER;
  ALTER TABLE offers ADD COLUMN review_percent INTEGER;
  ALTER TABLE stores ADD COLUMN last_checked_at INTEGER;
  ALTER TABLE stores ADD COLUMN last_check TEXT
    CHECK (last_check IN ('ok', 'changed', 'unreachable', 'needs_browser'));
  ALTER TABLE stores ADD COLUMN last_read_at INTEGER;
  `,
  // 3: claiming. Each claim's round; a store's session kept apart from its reading.
  // state stays what the panel shows: the session's state, unless the store cannot be read
  // (state_reason 'reading'), which shows as an error until a good reading brings the session back.
  `
  ALTER TABLE claims ADD COLUMN run_id INTEGER REFERENCES runs (id);
  CREATE INDEX claims_offer_at ON claims (offer_id, at);
  ALTER TABLE stores ADD COLUMN state_reason TEXT;
  UPDATE stores SET state_reason = 'reading' WHERE state = 'error';
  ALTER TABLE stores ADD COLUMN session_state TEXT NOT NULL DEFAULT 'unknown'
    CHECK (session_state IN ('ok', 'needs_you', 'error', 'unknown'));
  ALTER TABLE stores ADD COLUMN session_reason TEXT;
  ALTER TABLE stores ADD COLUMN session_since INTEGER;
  ALTER TABLE stores ADD COLUMN session_checked_at INTEGER;
  ALTER TABLE stores ADD COLUMN session_unknown_count INTEGER NOT NULL DEFAULT 0;
  ALTER TABLE stores ADD COLUMN account_name TEXT;
  `,
];

/**
 * Opens the database, applies pending migrations and makes sure every store has its row.
 * Times are stored as milliseconds since the epoch; prices as minor units with their currency.
 */
export function openDb(file: string): Db {
  const db = new Database(file);
  db.pragma('journal_mode = WAL');
  db.pragma('foreign_keys = ON');
  db.pragma('busy_timeout = 5000');

  const version = db.pragma('user_version', { simple: true }) as number;
  if (version > MIGRATIONS.length) {
    db.close();
    throw new Error(
      `The database at ${file} was written by a newer version of LootBunny (schema ${version}). Update LootBunny or restore an older copy.`,
    );
  }

  MIGRATIONS.slice(version).forEach((sql, index) => {
    db.transaction(() => {
      db.exec(sql);
      db.pragma(`user_version = ${version + index + 1}`);
    })();
  });

  const seed = db.prepare('INSERT OR IGNORE INTO stores (id) VALUES (?)');
  db.transaction(() => {
    for (const id of STORE_IDS) seed.run(id);
  })();

  return db;
}
