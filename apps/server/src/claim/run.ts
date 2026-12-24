import type { StoreId } from '@lootbunny/core';
import { BrowserBusyError, LOGIN_URLS, type StoreBrowser } from '../browser';
import type { Db } from '../db';
import { readSettings } from '../settings';
import { pendingOffers, recordClaim, type ClaimOutcome, type PendingOffer } from './claims';
import type { ClaimSession, StorePage } from './driver';
import { CAPTCHA_WAIT_MS, checkEpicSession, claimEpicGame } from './epic';
import { checkGogSession, claimGogGiveaway } from './gog';
import { EPIC_PACE, REAL_PACE, type ClaimHooks, type GameClaim, type Pace } from './page';
import { recordSession, sessionCheckedAt, type SessionSignal } from './state';
import { checkSteamSession, claimSteamGame, steamPrecheck } from './steam';

/** The stores this step claims in. */
export const CLAIM_STORES = ['steam', 'gog', 'epic'] as const satisfies readonly StoreId[];
export type ClaimStore = (typeof CLAIM_STORES)[number];

const DAY = 24 * 3_600_000;
/** Games one store claims in one round; the rest wait for the next. */
export const GAMES_PER_ROUND = 3;

export interface StoreClaimSummary {
  claimed: number;
  owned: number;
  failed: number;
  skipped: number;
  session: string;
  postponed?: boolean;
}

export interface ClaimerDeps {
  db: Db;
  browser: StoreBrowser;
  now: () => Date;
  log: { info(message: string): void; error(object: object, message: string): void };
  /** Every store's waits; each store's own when left out. */
  pace?: Pace;
  /** How long one store may hold the browser in a round; each store's own when left out. */
  storeTimeoutMs?: number;
}

interface StoreAdapter {
  claim(page: StorePage, offer: PendingOffer, pace: Pace, now: Date, hooks: ClaimHooks): Promise<GameClaim>;
  check(page: StorePage, pace: Pace): Promise<SessionSignal>;
  pace: Pace;
  timeoutMs: number;
  /** A page to show in a plain window before a round's work, so the store renews its session. */
  renewUrl?: string;
}

const ADAPTERS: Record<ClaimStore, StoreAdapter> = {
  steam: {
    claim: (page, offer, pace) => claimSteamGame(page, offer, pace),
    check: checkSteamSession,
    pace: REAL_PACE,
    timeoutMs: 4 * 60_000,
  },
  gog: {
    claim: (page, offer, pace, now) => claimGogGiveaway(page, offer, pace, now),
    check: checkGogSession,
    pace: REAL_PACE,
    timeoutMs: 4 * 60_000,
  },
  // Epic's checkout takes longer, and a captcha in it adds its own wait (see withBrowser).
  epic: {
    claim: (page, offer, pace, _now, hooks) => claimEpicGame(page, offer, pace, hooks),
    check: checkEpicSession,
    pace: EPIC_PACE,
    timeoutMs: 8 * 60_000,
    // Epic's session lasts 8 hours, less than the time between rounds. Its sign-in page starts a new
    // one from the remembered sign-in, and a claim's browser is turned away there.
    renewUrl: LOGIN_URLS.epic,
  },
};

class TimedOut extends Error {}

/**
 * Claims in Steam and GOG after a round's discovery, one store at a time, each with the browser for
 * at most a few minutes. Only one claim or session look runs at a time.
 */
export class Claimer {
  private busyWith: ClaimStore | null = null;
  private busyTitle: string | null = null;
  /** Until when a captcha in the claim waits for a person, while one does. */
  private captchaUntil: number | null = null;

  constructor(private readonly deps: ClaimerDeps) {}

  private paceOf(store: ClaimStore): Pace {
    return this.deps.pace ?? ADAPTERS[store].pace;
  }

  /**
   * The store being claimed in or looked at right now, the game when it is a claim, and until when
   * a captcha in it waits for a person, while one does.
   */
  active(): { store: ClaimStore; title: string | null; captchaUntil: number | null } | null {
    return this.busyWith
      ? { store: this.busyWith, title: this.busyTitle, captchaUntil: this.captchaUntil }
      : null;
  }

  /** The claim part of a round. Never throws: a store that fails is told in its state. */
  async runRound(runId: number | null): Promise<Partial<Record<ClaimStore, StoreClaimSummary>>> {
    const settings = readSettings(this.deps.db);
    const results: Partial<Record<ClaimStore, StoreClaimSummary>> = {};
    for (const store of CLAIM_STORES) {
      if (!settings.stores[store]) continue;
      try {
        results[store] = await this.runStore(store, runId, settings.steamMinReview);
      } catch (error) {
        this.deps.log.error({ err: error }, `Claiming in ${store} failed`);
      }
    }
    return results;
  }

  /** A session look on its own, as after the person closes the remote screen. */
  async checkSession(store: ClaimStore): Promise<void> {
    if (this.busyWith) return;
    if (!readSettings(this.deps.db).stores[store]) return;
    try {
      await this.withBrowser(store, async (page) => {
        this.applySession(store, await ADAPTERS[store].check(page, this.paceOf(store)));
      });
    } catch (error) {
      if (!(error instanceof BrowserBusyError))
        this.deps.log.error({ err: error }, `Checking ${store} failed`);
    }
  }

  private async runStore(
    store: ClaimStore,
    runId: number | null,
    minReview: number,
  ): Promise<StoreClaimSummary> {
    const summary: StoreClaimSummary = { claimed: 0, owned: 0, failed: 0, skipped: 0, session: 'unchanged' };
    const claimedTitles: string[] = [];
    /** Offers counted as unconfirmed before a press this round: their end is told even if the same. */
    const committed = new Set<number>();
    const save = (offer: PendingOffer, outcome: ClaimOutcome, extra: Record<string, unknown> = {}) => {
      const saved = recordClaim(this.deps.db, offer.id, outcome, runId, this.deps.now());
      summary[saved.outcome.result] += 1;
      if (!saved.changed && !committed.has(offer.id)) return;
      const data = { offerId: offer.id, title: offer.title, reason: saved.outcome.reason, ...extra };
      if (saved.outcome.result === 'claimed') claimedTitles.push(offer.title);
      else this.event(`claim_${saved.outcome.result}`, store, data);
    };

    const toClaim: PendingOffer[] = [];
    for (const offer of pendingOffers(this.deps.db, store, this.deps.now())) {
      const skip = store === 'steam' ? steamPrecheck(offer, minReview) : null;
      if (skip)
        save(
          offer,
          skip,
          skip.reason === 'low_reviews' ? { review: offer.reviewPercent, min: minReview } : {},
        );
      else toClaim.push(offer);
    }

    const lastLook = sessionCheckedAt(this.deps.db, store);
    const dailyLookDue = !lastLook || this.deps.now().getTime() - lastLook.getTime() >= DAY;
    if (toClaim.length === 0 && !dailyLookDue) return summary;

    if (this.deps.browser.current() || this.deps.browser.claiming()) {
      summary.postponed = true;
      if (toClaim.length > 0) this.eventOnce('store_postponed', store, {});
      return summary;
    }

    try {
      const pace = this.paceOf(store);
      const work = async (page: StorePage, stillOn: () => boolean, extend: (ms: number) => void) => {
        let session: SessionSignal | null = null;
        for (const [index, offer] of toClaim.slice(0, GAMES_PER_ROUND).entries()) {
          if (index > 0) await pace.between();
          this.busyTitle = offer.title;
          let extended = false;
          const hooks: ClaimHooks = {
            committing: () => {
              if (!stillOn()) return;
              committed.add(offer.id);
              recordClaim(
                this.deps.db,
                offer.id,
                { result: 'failed', reason: 'unconfirmed' },
                runId,
                this.deps.now(),
              );
            },
            captcha: (waiting) => {
              this.captchaUntil = waiting && stillOn() ? this.deps.now().getTime() + CAPTCHA_WAIT_MS : null;
              if (!waiting || !stillOn()) return;
              if (!extended) extend(CAPTCHA_WAIT_MS);
              extended = true;
              this.event('claim_captcha', store, { offerId: offer.id, title: offer.title });
            },
          };
          const claim = await ADAPTERS[store].claim(page, offer, pace, this.deps.now(), hooks);
          this.captchaUntil = null;
          if (!stillOn()) return;
          session = claim.session.state === 'unknown' && session ? session : claim.session;
          if (!claim.outcome) break;
          save(offer, claim.outcome);
        }
        if (!session) session = await ADAPTERS[store].check(page, pace);
        if (!stillOn()) return;
        summary.session = this.applySession(store, session);
      };
      await this.withBrowser(store, work, ADAPTERS[store].renewUrl);
    } catch (error) {
      if (error instanceof BrowserBusyError) {
        summary.postponed = true;
      } else if (error instanceof TimedOut) {
        summary.session = this.applySession(store, {
          state: 'error',
          reason: 'timeout',
          detail: error.message,
        });
      } else {
        this.deps.log.error({ err: error }, `The browser for ${store} failed`);
        summary.session = this.applySession(store, {
          state: 'error',
          reason: 'browser_failed',
          detail: error instanceof Error ? error.message : String(error),
        });
      }
    } finally {
      if (claimedTitles.length > 0) this.event('claims_done', store, { titles: claimedTitles });
    }
    return summary;
  }

  /**
   * Lends the store's browser to some work, for at most the store's time, which the work may
   * extend (a captcha waiting for a person). Firefox is closed whatever happens; work that outlives
   * its time sees stillOn() turn false and saves nothing more. The visit to `renewUrl`, when given,
   * comes first and does not count towards that time.
   */
  private async withBrowser(
    store: ClaimStore,
    work: (page: StorePage, stillOn: () => boolean, extend: (ms: number) => void) => Promise<void>,
    renewUrl?: string,
  ): Promise<void> {
    this.busyWith = store;
    let session: ClaimSession | null = null;
    let on = true;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let allowedMs = this.deps.storeTimeoutMs ?? ADAPTERS[store].timeoutMs;
    let extend: (ms: number) => void = () => {};
    try {
      if (renewUrl) await this.deps.browser.visit(store, renewUrl, () => this.paceOf(store).renew());
      const started = Date.now();
      const timeout = new Promise<never>((_, reject) => {
        const arm = () => {
          clearTimeout(timer);
          timer = setTimeout(
            () => {
              on = false;
              reject(new TimedOut(`${store} took longer than ${Math.round(allowedMs / 1000)} s.`));
            },
            Math.max(0, started + allowedMs - Date.now()),
          );
        };
        extend = (ms) => {
          if (!on) return;
          allowedMs += ms;
          arm();
        };
        arm();
      });
      timeout.catch(() => {});
      const opened = this.deps.browser.openForClaim(store, 'about:blank');
      opened.then(
        (value) => {
          session = value;
          if (!on) void value.close();
        },
        () => {},
      );
      const ready = await Promise.race([opened, timeout]);
      await Promise.race([work(ready.page, () => on, extend), timeout]);
    } finally {
      on = false;
      clearTimeout(timer);
      await (session as ClaimSession | null)?.close().catch(() => {});
      this.busyWith = null;
      this.busyTitle = null;
      this.captchaUntil = null;
    }
  }

  /** Saves a session look and tells its change once. Gives the state the store has now. */
  private applySession(store: ClaimStore, signal: SessionSignal): string {
    const change = recordSession(this.deps.db, store, signal, this.deps.now());
    const changed = change.after !== change.before || change.reason !== change.reasonBefore;
    if (signal.state === 'unknown')
      this.deps.log.info(`Could not tell the ${store} session: ${signal.detail}`);
    if (signal.state === 'error') this.deps.log.info(`${store}: ${signal.detail}`);
    if (changed) {
      if (change.after === 'ok') this.event('store_session_ok', store, {});
      else if (change.after === 'needs_you') this.event('store_needs_you', store, { reason: change.reason });
      else if (change.after === 'error') this.event('store_session_error', store, { reason: change.reason });
    }
    return change.after;
  }

  private event(kind: string, store: StoreId, data: object): void {
    this.deps.db
      .prepare('INSERT INTO events (at, kind, store, data) VALUES (?, ?, ?, ?)')
      .run(this.deps.now().getTime(), kind, store, JSON.stringify(data));
  }

  /** Told again only after something else about this store was told. */
  private eventOnce(kind: string, store: StoreId, data: object): void {
    const last = this.deps.db
      .prepare('SELECT kind FROM events WHERE store = ? ORDER BY at DESC, id DESC LIMIT 1')
      .get(store) as { kind: string } | undefined;
    if (last?.kind !== kind) this.event(kind, store, data);
  }
}
