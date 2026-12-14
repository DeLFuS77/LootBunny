// Claiming with Epic's own buttons, each pressed once, in the order "I accept" > "Add to library" >
// "Place Order", "Continue" on the "Device not supported" dialog, and what ends an order, derive
// from "Free Game Claimer" by spin311 (https://github.com/spin311/epic-free-games-claim), GPL-3.0:
// epic.content.ts and epicPurchaseDone.ts.

import type { ClaimOutcome } from './claims';
import { PRESS_MARK, type StorePage } from './driver';
import { readEpicScreen, type EpicCheckoutButton, type EpicPress, type EpicScreen } from './epic-screen';
import type { ClaimHooks, GameClaim, Pace } from './page';
import type { SessionSignal } from './state';

export const EPIC_STORE_URL = 'https://store.epicgames.com/en-US/';

/** Looks, one poll each, while a page still loads its buy button: about 45 s. */
export const LOADING_POLLS = 30;
/** Looks after "Get" before the order counts as unfinished: about 60 s... */
export const CHECKOUT_POLLS = 40;
/** ...and at least this many more after each press: about 30 s. */
export const AFTER_PRESS_POLLS = 20;
/** Looks while a captcha waits for a person: about 10 minutes. */
export const CAPTCHA_POLLS = 400;
/** How long a claim waits for a person to solve a captcha. */
export const CAPTCHA_WAIT_MS = 10 * 60_000;

/** Opens Epic's pages in English, so its labels are the ones read here. */
export function epicAddress(url: string): string {
  try {
    const address = new URL(url);
    address.searchParams.set('lang', 'en-US');
    return address.toString();
  } catch {
    return url;
  }
}

/** 0, 0.00, 0,00, €0.00, 0,00 €, US$0.00 or "Free". */
export function isZeroAmount(text: string): boolean {
  const bare = text.replace(/[\s ]/g, '').replace(/^(?:[A-Z]{1,3})?[^\d\w]?|[^\d\w]?(?:[A-Z]{3})?$/gi, '');
  return /^free$/i.test(text.trim()) || /^0+(?:[.,]0+)?$/.test(bare);
}

/** The money rule's checkout half: some total was read, and every one of them is zero. */
export function totalIsZero(totals: readonly string[]): boolean {
  return totals.length > 0 && totals.every(isZeroAmount);
}

export type EpicStep =
  | { action: 'done' }
  | { action: 'captcha' }
  | { action: 'press'; button: EpicCheckoutButton }
  | { action: 'stop'; reason: 'not_free' | 'verification' | 'signed_out' }
  | { action: 'wait' };

/**
 * What to do next in the checkout after "Get". "Place Order" is pressed only after reading a total
 * of zero; "Add to library" only when no total says otherwise. Each of those once.
 */
export function decideEpicStep(
  screen: EpicScreen,
  pressed: ReadonlySet<EpicCheckoutButton>,
  ownedBefore: number,
): EpicStep {
  if (screen.done || screen.ownedCount > ownedBefore) return { action: 'done' };
  if (screen.captcha) return { action: 'captcha' };
  if (screen.kind === 'verification') return { action: 'stop', reason: 'verification' };
  if (screen.signedIn === false) return { action: 'stop', reason: 'signed_out' };
  if (screen.buttons.includes('continue')) return { action: 'press', button: 'continue' };
  const paid = screen.totals.length > 0 && !totalIsZero(screen.totals);
  for (const button of ['i accept', 'add to library', 'place order'] as const) {
    if (!screen.buttons.includes(button) || pressed.has(button)) continue;
    if (button === 'i accept') return { action: 'press', button };
    if (paid) return { action: 'stop', reason: 'not_free' };
    if (button === 'add to library' || totalIsZero(screen.totals)) return { action: 'press', button };
    // "Place Order" with no total to read yet: wait for one.
  }
  return { action: 'wait' };
}

const look = (page: StorePage, press: EpicPress | null = null) =>
  page.evaluate(readEpicScreen, press, PRESS_MARK);

function isLoginPage(url: string): boolean {
  try {
    const address = new URL(url);
    return address.hostname.endsWith('epicgames.com') && address.pathname.startsWith('/id/login');
  } catch {
    return false;
  }
}

/** The session the store header shows. A page with no header to read is "could not tell". */
export function epicSession(screen: EpicScreen, url: string): SessionSignal {
  if (screen.kind === 'verification') return { state: 'verification' };
  if (isLoginPage(url) || screen.signedIn === false) return { state: 'out' };
  if (screen.signedIn === null) return { state: 'unknown', detail: 'The Epic page has no store header.' };
  return { state: 'in', account: screen.account };
}

/** Looks at the session on the store's front page, for a day with nothing to claim. */
export async function checkEpicSession(page: StorePage, pace: Pace): Promise<SessionSignal> {
  await page.goto(EPIC_STORE_URL);
  await pace.settle();
  return epicSession(await look(page), await page.url());
}

/**
 * Waits while a captcha is up, telling the hooks. True when it went; false when no one solved it
 * in time.
 */
async function waitOutCaptcha(page: StorePage, pace: Pace, hooks: ClaimHooks): Promise<boolean> {
  hooks.captcha(true);
  try {
    for (let poll = 0; poll < CAPTCHA_POLLS; poll++) {
      await pace.poll();
      if (!(await look(page)).captcha) return true;
    }
    return false;
  } finally {
    hooks.captcha(false);
  }
}

const result = (session: SessionSignal, outcome: ClaimOutcome): GameClaim => ({ session, outcome });

/**
 * Claims one of Epic's free games, at most three page loads: its page, and up to two reloads to see
 * it in the library. It is claimed only when its buy button says "In Library" after a reload.
 *
 * The money rule: only the product's own buy button, only when it says "Get", and in a checkout
 * "Place Order" only after every total reads zero. A captcha is never touched: the claim waits for
 * a person to solve it.
 */
export async function claimEpicGame(
  page: StorePage,
  offer: { url: string | null },
  pace: Pace,
  hooks: ClaimHooks,
): Promise<GameClaim> {
  if (!offer.url) return { session: { state: 'unknown', detail: 'No page for this offer.' }, outcome: null };
  const address = epicAddress(offer.url);
  await page.goto(address);
  await pace.settle();
  let screen = await look(page);
  for (let poll = 0; poll < LOADING_POLLS && isLoading(screen); poll++) {
    await pace.poll();
    screen = await look(page);
  }

  const session = epicSession(screen, await page.url());
  if (session.state !== 'in') return { session, outcome: null };
  if (screen.kind === 'region') return result(session, { result: 'skipped', reason: 'region' });
  if (screen.kind === 'gate') return result(session, { result: 'failed', reason: 'age_gate' });
  if (isLoading(screen)) return result(session, { result: 'failed', reason: 'page_changed' });
  if (screen.captcha) {
    if (!(await waitOutCaptcha(page, pace, hooks)))
      return result(session, { result: 'failed', reason: 'captcha' });
    screen = await look(page);
  }
  if (screen.buyLabel === 'in library') return result(session, { result: 'owned', reason: null });
  if (screen.buyLabel !== 'get') {
    return result(session, {
      result: 'failed',
      reason: screen.otherGet || screen.buyLabel === null ? 'page_changed' : 'not_free',
    });
  }

  const ownedBefore = screen.ownedCount;
  const marked = await look(page, 'get');
  if (marked.marked !== 'get') return result(session, { result: 'failed', reason: 'page_changed' });
  hooks.committing();
  if (!(await page.press())) return result(session, { result: 'failed', reason: 'page_changed' });

  const ended = await followCheckout(page, pace, hooks, ownedBefore);
  if (ended === 'signed_out') return result({ state: 'out' }, { result: 'failed', reason: 'unconfirmed' });
  if (ended === 'verification')
    return result({ state: 'verification' }, { result: 'failed', reason: 'verification' });
  if (ended !== 'done') return result(session, { result: 'failed', reason: ended });

  for (let attempt = 0; attempt < 2; attempt++) {
    if (attempt > 0) await pace.confirm();
    await page.goto(address);
    await pace.settle();
    const after = await look(page);
    if (after.buyLabel === 'in library') return result(session, { result: 'claimed', reason: null });
    if (after.kind === 'verification' || after.signedIn === false) break;
  }
  return result(session, { result: 'failed', reason: 'unconfirmed' });
}

function isLoading(screen: EpicScreen): boolean {
  return (
    screen.kind === 'loading' ||
    (screen.kind === 'page' && screen.buyLabel === null && screen.signedIn !== false && !screen.captcha)
  );
}

type CheckoutEnd = 'done' | 'not_free' | 'verification' | 'signed_out' | 'captcha' | 'unconfirmed';

/** Drives the checkout after "Get" until Epic says the order is done, or the time is up. */
async function followCheckout(
  page: StorePage,
  pace: Pace,
  hooks: ClaimHooks,
  ownedBefore: number,
): Promise<CheckoutEnd> {
  const pressed = new Set<EpicCheckoutButton>();
  let budget = CHECKOUT_POLLS;
  let placeOrderUnread = false;
  for (let poll = 0; poll < budget; poll++) {
    await pace.poll();
    const screen = await look(page);
    const step = decideEpicStep(screen, pressed, ownedBefore);
    placeOrderUnread = screen.buttons.includes('place order') && !pressed.has('place order');
    switch (step.action) {
      case 'done':
        return 'done';
      case 'stop':
        return step.reason;
      case 'captcha':
        if (!(await waitOutCaptcha(page, pace, hooks))) return 'captcha';
        // Epic may move on by itself, or want the interrupted step again.
        pressed.clear();
        budget = Math.max(budget, poll + AFTER_PRESS_POLLS);
        break;
      case 'press': {
        // Marked on a fresh look, which must call for the same press: the rule is checked on what
        // is pressed, not on what was there a moment ago.
        const again = await look(page, step.button);
        const still = decideEpicStep(again, pressed, ownedBefore);
        if (again.marked !== step.button || still.action !== 'press' || still.button !== step.button) break;
        if (await page.press()) {
          if (step.button !== 'continue') pressed.add(step.button);
          budget = Math.max(budget, poll + AFTER_PRESS_POLLS);
        }
        break;
      }
      case 'wait':
        break;
    }
  }
  // "Place Order" still up with no total ever read: never pressed, so nothing was bought.
  return placeOrderUnread ? 'not_free' : 'unconfirmed';
}
