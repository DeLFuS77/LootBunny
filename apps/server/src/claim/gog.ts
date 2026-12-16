// The giveaway's status, claim and owned-games requests sent from a gog.com page, and how their
// answers are read (401 signed out, 404 no giveaway, {} claimed, "Already claimed"), derive from
// "Free Game Claimer" by spin311 (https://github.com/spin311/epic-free-games-claim), GPL-3.0:
// gogGiveaway.ts.

import { GOG_HOME_URL, parseGogHome } from '@lootbunny/discovery';
import type { StorePage } from './driver';
import {
  NO_HOOKS,
  fetchInPage,
  isVerificationPage,
  parseJson,
  type ClaimHooks,
  type GameClaim,
  type Pace,
  type PageAnswer,
} from './page';
import type { SessionSignal } from './state';

export const GOG_STATUS_URL = 'https://www.gog.com/giveaway/status';
export const GOG_CLAIM_URL = 'https://www.gog.com/giveaway/claim';
export const GOG_OWNED_URL = 'https://www.gog.com/user/data/games';
export const GOG_ACCOUNT_URL = 'https://menu.gog.com/v1/account/basic';

const record = (value: unknown) =>
  typeof value === 'object' && value !== null && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;

/** What GOG's giveaway status says, asked from one of its pages. */
export type GogStatus =
  | { session: 'in'; running: boolean; claimed: boolean }
  | { session: 'out' }
  | { session: 'unknown'; detail: string };

export function readGogStatus(answer: PageAnswer): GogStatus {
  if (answer.status === 401 || answer.status === 403) return { session: 'out' };
  if (answer.status === 404) return { session: 'in', running: false, claimed: false };
  if (answer.status === 200) {
    const body = record(parseJson(answer.body));
    if (body) return { session: 'in', running: true, claimed: body.isClaimed === true };
  }
  return { session: 'unknown', detail: `GOG's giveaway status answered ${answer.status || 'nothing'}.` };
}

export type GogClaimAnswer = 'claimed' | 'already' | 'signed-out' | 'unreachable' | 'unexpected';

export function readGogClaim(answer: PageAnswer): GogClaimAnswer {
  if (answer.status === 401 || answer.status === 403) return 'signed-out';
  if (answer.status === 0 || answer.status === 429 || answer.status >= 500) return 'unreachable';
  if (answer.status !== 200) return 'unexpected';
  const text = answer.body.trim();
  const body = text === '' ? {} : record(parseJson(text));
  if (!body) return 'unexpected';
  if (Object.keys(body).length === 0) return 'claimed';
  return typeof body.message === 'string' && /already\s+claimed/i.test(body.message)
    ? 'already'
    : 'unexpected';
}

/** The ids of the games on the account, or null when GOG did not say. */
export function readGogOwned(answer: PageAnswer): Set<number> | null {
  if (answer.status !== 200) return null;
  const owned = record(parseJson(answer.body))?.owned;
  if (!Array.isArray(owned)) return null;
  return new Set(owned.filter((id): id is number => typeof id === 'number'));
}

export function readGogAccount(answer: PageAnswer): string | null {
  if (answer.status !== 200) return null;
  const body = record(parseJson(answer.body));
  if (body?.isLoggedIn !== true) return null;
  return typeof body.username === 'string' && body.username.trim() ? body.username.trim() : null;
}

interface Look {
  html: string;
  status: GogStatus;
  session: SessionSignal;
}

/** Opens the front page and asks, from it, who is signed in. One page load. */
async function look(page: StorePage, pace: Pace): Promise<Look> {
  await page.goto(GOG_HOME_URL);
  await pace.settle();
  const html = await page.html();
  if (isVerificationPage(html)) {
    return { html, status: { session: 'unknown', detail: 'check' }, session: { state: 'verification' } };
  }
  const status = readGogStatus(await fetchInPage(page, GOG_STATUS_URL));
  if (status.session === 'out') return { html, status, session: { state: 'out' } };
  if (status.session === 'unknown')
    return { html, status, session: { state: 'unknown', detail: status.detail } };
  // The name is only for the panel: a failure to read it changes nothing.
  const account = readGogAccount(
    await fetchInPage(page, GOG_ACCOUNT_URL).catch(() => ({
      status: 0,
      url: '',
      redirected: false,
      body: '',
    })),
  );
  return { html, status, session: { state: 'in', account } };
}

export async function checkGogSession(page: StorePage, pace: Pace): Promise<SessionSignal> {
  return (await look(page, pace)).session;
}

/**
 * Claims GOG's running giveaway, if it is the offer asked for: GOG's claim takes whatever runs, so
 * the front page is read again first. Claimed only when GOG lists the game on the account.
 */
export async function claimGogGiveaway(
  page: StorePage,
  offer: { storeOfferId: string },
  pace: Pace,
  now: Date,
  hooks: ClaimHooks = NO_HOOKS,
): Promise<GameClaim> {
  const seen = await look(page, pace);
  const { session, status } = seen;
  if (session.state !== 'in' || status.session !== 'in') return { session, outcome: null };
  if (!status.running) return { session, outcome: { result: 'skipped', reason: 'not_running' } };
  if (status.claimed) return { session, outcome: { result: 'owned', reason: null } };

  const reading = parseGogHome(seen.html, now);
  if (reading.status !== 'ok') return { session, outcome: { result: 'failed', reason: 'page_changed' } };
  if (reading.offers[0]?.storeOfferId !== offer.storeOfferId) {
    return { session, outcome: { result: 'skipped', reason: 'not_running' } };
  }

  hooks.committing();
  const answer = readGogClaim(await fetchInPage(page, GOG_CLAIM_URL));
  if (answer === 'signed-out') return { session: { state: 'out' }, outcome: null };
  if (answer === 'already') return { session, outcome: { result: 'owned', reason: null } };
  if (answer === 'unreachable') return { session, outcome: { result: 'failed', reason: 'unreachable' } };
  if (answer === 'unexpected') return { session, outcome: { result: 'failed', reason: 'page_changed' } };

  const productId = Number(offer.storeOfferId);
  for (let attempt = 0; attempt < 2; attempt++) {
    if (attempt > 0) await pace.confirm();
    const owned = readGogOwned(await fetchInPage(page, GOG_OWNED_URL));
    if (owned?.has(productId)) return { session, outcome: { result: 'claimed', reason: null } };
    const again = readGogStatus(await fetchInPage(page, GOG_STATUS_URL));
    if (again.session === 'in' && again.claimed)
      return { session, outcome: { result: 'claimed', reason: null } };
  }
  return { session, outcome: { result: 'failed', reason: 'unconfirmed' } };
}
