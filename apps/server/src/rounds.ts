import { STORE_IDS, type StoreId } from '@lootbunny/core';
import { discover, type StoreReading } from '@lootbunny/discovery';
import type { Db } from './db';
import { saveReadings } from './offers';
import { readSettings, type Settings } from './settings';

const HOUR = 3_600_000;

/**
 * When the next scheduled round is due. Fixed times are read in the process's time zone (the
 * container's TZ). A round that was due while LootBunny was off runs at once.
 */
export function nextRunAt(schedule: Settings['schedule'], lastStartedAt: Date | null, now: Date): Date {
  if (schedule.mode === 'interval') {
    if (!lastStartedAt) return now;
    const due = lastStartedAt.getTime() + schedule.hours * HOUR;
    return new Date(Math.max(due, now.getTime()));
  }
  if (lastStartedAt) {
    // The latest fixed time already past; a round started up to a minute early still covers it.
    const missed = [-1, 0]
      .flatMap((day) => schedule.times.map((time) => slot(now, day, time)))
      .filter((candidate) => candidate <= now)
      .at(-1);
    if (missed && missed.getTime() - 60_000 > lastStartedAt.getTime()) return now;
  }
  for (let day = 0; day < 2; day++) {
    for (const time of schedule.times) {
      const candidate = slot(now, day, time);
      if (candidate > now) return candidate;
    }
  }
  return new Date(now.getTime() + 24 * HOUR);
}

/** A fixed HH:MM time on the day `day` days from now's, in local time. */
function slot(now: Date, day: number, time: string): Date {
  const [hours, minutes] = time.split(':').map(Number) as [number, number];
  return new Date(now.getFullYear(), now.getMonth(), now.getDate() + day, hours, minutes);
}

export interface RoundsDeps {
  db: Db;
  fetch: typeof fetch;
  now: () => Date;
  log: { info(message: string): void; error(object: object, message: string): void };
  userAgent?: string;
  /** Claims after discovery. Without it a round only discovers. */
  claim?: (runId: number) => Promise<object>;
}

type Reason = 'scheduled' | 'manual';

/** One discovery round at a time, on the schedule from Settings or on demand. */
export class Rounds {
  private current: Promise<void> | null = null;
  private timer: ReturnType<typeof setTimeout> | null = null;
  private active = false;

  constructor(private readonly deps: RoundsDeps) {}

  running(): boolean {
    return this.current !== null;
  }

  lastStartedAt(): Date | null {
    const row = this.deps.db.prepare('SELECT max(started_at) AS at FROM runs').get() as { at: number | null };
    return row.at === null ? null : new Date(row.at);
  }

  nextAt(): Date {
    return nextRunAt(readSettings(this.deps.db).schedule, this.lastStartedAt(), this.deps.now());
  }

  /** Starts a round and gives its run id, or null when one is already running. */
  start(reason: Reason): number | null {
    if (this.current) return null;
    const startedAt = this.deps.now();
    const id = Number(
      this.deps.db
        .prepare('INSERT INTO runs (started_at, reason) VALUES (?, ?)')
        .run(startedAt.getTime(), reason).lastInsertRowid,
    );
    this.current = this.run(id, reason, startedAt)
      .catch((error: unknown) => {
        this.deps.log.error({ err: error }, 'The discovery round failed');
        this.finish(id, { error: 'The round failed. The log has the details.' });
        this.event('round_failed', null, { reason });
      })
      .finally(() => {
        this.current = null;
        this.reschedule();
      });
    return id;
  }

  /** Arms the timer for the next round; the first round runs at once if there has never been one. */
  begin(): void {
    this.active = true;
    this.reschedule();
  }

  /** Re-reads the schedule. Called whenever Settings change. */
  reschedule(): void {
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
    if (!this.active || this.current) return;
    const delay = Math.max(0, this.nextAt().getTime() - Date.now());
    // Timers cannot wait longer than about 24 days; the schedule never asks for more than one.
    this.timer = setTimeout(() => this.start('scheduled'), Math.min(delay, 2 ** 31 - 1));
    this.timer.unref?.();
  }

  /** Stops scheduling and waits for a running round to end. */
  async stop(): Promise<void> {
    this.active = false;
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
    await this.current;
  }

  private async run(id: number, reason: Reason, startedAt: Date): Promise<void> {
    const { db } = this.deps;
    const settings = readSettings(db);
    const stores = STORE_IDS.filter((store) => settings.stores[store]);
    const before = new Map(
      (
        db.prepare('SELECT id, last_check FROM stores').all() as Array<{
          id: StoreId;
          last_check: string | null;
        }>
      ).map((row) => [row.id, row.last_check]),
    );

    const readings = await discover({
      stores,
      country: settings.country,
      fetch: this.deps.fetch,
      now: startedAt,
      userAgent: this.deps.userAgent,
    });
    const { newOffers } = saveReadings(db, readings, this.deps.now());

    const failed = readings.filter(
      (reading) => reading.status === 'changed' || reading.status === 'unreachable',
    );
    db.transaction(() => {
      for (const reading of readings) this.noteStoreChange(reading, before.get(reading.store) ?? null);
      const title = db.prepare('SELECT store, title FROM offers WHERE id = ?');
      for (const offerId of newOffers) {
        const row = title.get(offerId) as { store: StoreId; title: string };
        this.event('offer_new', row.store, { offerId, title: row.title });
      }
    })();

    // Claiming never fails the round: each store's trouble is told in its own state.
    const claims: Record<string, object> = this.deps.claim
      ? ((await this.deps.claim(id).catch((error: unknown) => {
          this.deps.log.error({ err: error }, 'Claiming failed');
          return {};
        })) as Record<string, object>)
      : {};

    db.transaction(() => {
      const results: Record<string, object> = Object.fromEntries(
        readings.map((reading) => [reading.store, summary(reading)]),
      );
      for (const [store, claimed] of Object.entries(claims)) {
        results[store] = { ...results[store], claims: claimed };
      }
      this.finish(id, results);
      this.event('round_finished', null, {
        reason,
        found: readings.reduce((sum, reading) => sum + reading.offers.length, 0),
        new: newOffers.length,
        claimed: Object.values(claims).reduce(
          (sum, store) => sum + Number((store as { claimed?: number }).claimed ?? 0),
          0,
        ),
        failed: failed.map((reading) => reading.store),
      });
    })();
    this.deps.log.info(
      `Discovery round ${id} done: ${readings.map((reading) => `${reading.store} ${reading.status}`).join(', ')}.`,
    );
  }

  /** A store failing, or coming back, is told once, not every round. */
  private noteStoreChange(reading: StoreReading, previous: string | null): void {
    const wasFailing = previous === 'changed' || previous === 'unreachable';
    const isFailing = reading.status === 'changed' || reading.status === 'unreachable';
    if (isFailing && previous !== reading.status) {
      this.event('store_failed', reading.store, { status: reading.status, detail: reading.detail ?? null });
    } else if (wasFailing && reading.status === 'ok') {
      this.event('store_recovered', reading.store, {});
    }
  }

  private finish(id: number, results: object): void {
    this.deps.db
      .prepare('UPDATE runs SET finished_at = ?, results = ? WHERE id = ?')
      .run(this.deps.now().getTime(), JSON.stringify(results), id);
  }

  private event(kind: string, store: StoreId | null, data: object): void {
    this.deps.db
      .prepare('INSERT INTO events (at, kind, store, data) VALUES (?, ?, ?, ?)')
      .run(this.deps.now().getTime(), kind, store, JSON.stringify(data));
  }
}

function summary(reading: StoreReading) {
  return {
    status: reading.status,
    offers: reading.offers.length,
    ...(reading.detail ? { detail: reading.detail } : {}),
  };
}
