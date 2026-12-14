import { join } from 'node:path';
import { STORE_IDS } from '@lootbunny/core';
import { describe, expect, it } from 'vitest';
import Database from 'better-sqlite3';
import { MIGRATIONS, openDb } from './db';
import { tempDir } from './testing';

const TABLES = [
  'claims',
  'events',
  'login_attempts',
  'offers',
  'panel_sessions',
  'runs',
  'settings',
  'stores',
];

function tableNames(db: ReturnType<typeof openDb>): string[] {
  const rows = db
    .prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' ORDER BY name")
    .all() as Array<{ name: string }>;
  return rows.map((row) => row.name);
}

describe('openDb', () => {
  it('creates the eight tables and sets the latest schema version', () => {
    const db = openDb(join(tempDir(), 'lootbunny.db'));
    expect(tableNames(db)).toEqual(TABLES);
    expect(db.pragma('user_version', { simple: true })).toBe(MIGRATIONS.length);
    db.close();
  });

  it('can be opened twice without failing or duplicating rows', () => {
    const file = join(tempDir(), 'lootbunny.db');
    openDb(file).close();
    const db = openDb(file);
    expect(tableNames(db)).toEqual(TABLES);
    expect(db.pragma('user_version', { simple: true })).toBe(MIGRATIONS.length);
    expect(db.prepare('SELECT count(*) AS n FROM stores').get()).toEqual({ n: STORE_IDS.length });
    db.close();
  });

  it('seeds one row per store in the unknown state', () => {
    const db = openDb(join(tempDir(), 'lootbunny.db'));
    const rows = db.prepare('SELECT id, enabled, state FROM stores ORDER BY id').all();
    expect(rows).toEqual([...STORE_IDS].sort().map((id) => ({ id, enabled: 1, state: 'unknown' })));
    db.close();
  });

  it('refuses a store state outside the closed list', () => {
    const db = openDb(join(tempDir(), 'lootbunny.db'));
    expect(() => db.prepare("UPDATE stores SET state = 'weird' WHERE id = 'epic'").run()).toThrow(/CHECK/);
    db.close();
  });

  it('refuses a claim result outside the closed list', () => {
    const db = openDb(join(tempDir(), 'lootbunny.db'));
    db.prepare(
      "INSERT INTO offers (id, store, store_offer_id, title, first_seen_at) VALUES (1, 'epic', 'abc', 'Game', 0)",
    ).run();
    const insert = db.prepare('INSERT INTO claims (offer_id, result, at) VALUES (1, ?, 0)');
    expect(() => insert.run('claimed')).not.toThrow();
    expect(() => insert.run('code_pending')).not.toThrow();
    expect(() => insert.run('maybe')).toThrow(/CHECK/);
    db.close();
  });

  it('refuses to open a database written by a newer version', () => {
    const file = join(tempDir(), 'lootbunny.db');
    const db = openDb(file);
    db.pragma('user_version = 99');
    db.close();
    expect(() => openDb(file)).toThrow(/newer version/);
  });

  it('upgrades a version 1 database without losing its rows', () => {
    const file = join(tempDir(), 'lootbunny.db');
    const old = new Database(file);
    old.exec(MIGRATIONS[0]!);
    old.pragma('user_version = 1');
    old.prepare("INSERT INTO stores (id) VALUES ('epic')").run();
    old
      .prepare(
        "INSERT INTO offers (store, store_offer_id, title, first_seen_at) VALUES ('epic', 'abc', 'Game', 5)",
      )
      .run();
    old.close();

    const db = openDb(file);
    expect(db.pragma('user_version', { simple: true })).toBe(MIGRATIONS.length);
    expect(db.prepare('SELECT title, first_seen_at, last_seen_at, review_percent FROM offers').all()).toEqual(
      [{ title: 'Game', first_seen_at: 5, last_seen_at: null, review_percent: null }],
    );
    expect(() => db.prepare("UPDATE stores SET last_check = 'fine' WHERE id = 'epic'").run()).toThrow(
      /CHECK/,
    );
    db.close();
  });

  it('upgrades a version 2 database, marking a store that could not be read', () => {
    const file = join(tempDir(), 'lootbunny.db');
    const old = new Database(file);
    old.exec(MIGRATIONS[0]!);
    old.exec(MIGRATIONS[1]!);
    old.pragma('user_version = 2');
    old.prepare("INSERT INTO stores (id, state) VALUES ('epic', 'error'), ('gog', 'unknown')").run();
    old.close();

    const db = openDb(file);
    expect(db.pragma('user_version', { simple: true })).toBe(3);
    expect(
      db
        .prepare(
          "SELECT id, state, state_reason, session_state FROM stores WHERE id IN ('epic', 'gog') ORDER BY id",
        )
        .all(),
    ).toEqual([
      { id: 'epic', state: 'error', state_reason: 'reading', session_state: 'unknown' },
      { id: 'gog', state: 'unknown', state_reason: null, session_state: 'unknown' },
    ]);
    expect(() => db.prepare("UPDATE stores SET session_state = 'fine' WHERE id = 'epic'").run()).toThrow(
      /CHECK/,
    );
    db.close();
  });
});
