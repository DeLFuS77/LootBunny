// Sending Steam's own free-license form from its page, only when its address is the free-license
// one, the "Add to Account" link it is reached from, the age check's "View Page" answer, and reading
// the session from the store header derive from "Free Game Claimer" by spin311
// (https://github.com/spin311/epic-free-games-claim), GPL-3.0: steamFreeLicense.ts,
// steamAgeCheck.ts and loginState.ts.

import { parse, type HTMLElement as ParsedElement } from 'node-html-parser';
import type { ClaimOutcome } from './claims';
import type { StorePage } from './driver';
import { NO_HOOKS, isVerificationPage, type ClaimHooks, type GameClaim, type Pace } from './page';
import type { SessionSignal } from './state';

export const STEAM_STORE_URL = 'https://store.steampowered.com/';

/** What a Steam store page shows, read from its HTML. */
export interface SteamPageReading {
  kind: 'store' | 'agecheck' | 'login' | 'verification';
  session: SessionSignal;
  /** "In your library". */
  owned: boolean;
  /** The package of a purchase block discounted 100 % to nothing, with its free-license form. */
  freeSubId: number | null;
  /** A purchase block is free but its form is not the free-license one: never sent. */
  freeWithoutLicenseForm: boolean;
}

const pathOf = (url: string) => {
  try {
    return new URL(url).pathname;
  } catch {
    return '';
  }
};

/** The header tells the session: #global_actions is on every store page, #account_pulldown only signed in. */
function readSession(root: ParsedElement): SessionSignal {
  const actions = root.querySelector('#global_actions');
  if (!actions) return { state: 'unknown', detail: 'The Steam page has no store header.' };
  const pulldown = actions.querySelector('#account_pulldown');
  if (!pulldown) return { state: 'out' };
  const account = pulldown.textContent.trim();
  return { state: 'in', account: account || null };
}

function isFreeBlock(block: ParsedElement): boolean {
  const discount = block.querySelector('.discount_pct')?.textContent.trim();
  if (discount !== '-100%') return false;
  const final = block.querySelector('[data-price-final]')?.getAttribute('data-price-final');
  return final === '0';
}

export function readSteamPage(url: string, html: string): SteamPageReading {
  const none = { owned: false, freeSubId: null, freeWithoutLicenseForm: false };
  if (isVerificationPage(html)) return { kind: 'verification', session: { state: 'verification' }, ...none };
  const path = pathOf(url);
  if (path.startsWith('/login')) return { kind: 'login', session: { state: 'out' }, ...none };

  const root = parse(html);
  const session = readSession(root);
  if (/^\/agecheck\//.test(path)) return { kind: 'agecheck', session, ...none };

  let freeSubId: number | null = null;
  let freeWithoutLicenseForm = false;
  for (const block of root.querySelectorAll('.game_area_purchase_game')) {
    if (!isFreeBlock(block)) continue;
    const href = block.querySelector('.btn_addtocart a')?.getAttribute('href') ?? '';
    const sub = href.match(/^javascript:\s*addToCart\(\s*(\d+)\s*\)\s*;?\s*$/i)?.[1];
    const form = sub ? block.querySelector(`form[name="add_to_cart_${sub}"]`) : null;
    if (sub && form?.getAttribute('action')?.includes('/freelicense/')) {
      freeSubId = Number(sub);
      break;
    }
    freeWithoutLicenseForm = true;
  }
  return {
    kind: 'store',
    session,
    owned: root.querySelector('.game_area_already_owned') !== null,
    freeSubId,
    freeWithoutLicenseForm,
  };
}

export type FreeLicenseAnswer = 'sent' | 'signed-out' | 'no-form' | 'failed';

/**
 * Sends the page's free-license form for this package, as Steam's "Add to Account" does, but with
 * fetch so the page stays until Steam answers. Only the free-license form: a paid package's form
 * fills the cart, and is never sent. Runs inside the page: it must stay self-contained.
 */
export async function sendFreeLicense(subId: number): Promise<FreeLicenseAnswer> {
  const form = document.querySelector<HTMLFormElement>(`form[name="add_to_cart_${subId}"]`);
  // The form's "action" input hides form.action, so read the attribute.
  const address = form?.getAttribute('action') ?? '';
  if (!form || !address.includes('/freelicense/')) return 'no-form';
  const body = new URLSearchParams();
  for (const [name, value] of new FormData(form)) {
    if (typeof value === 'string') body.append(name, value);
  }
  try {
    const response = await fetch(address, {
      method: 'POST',
      body,
      credentials: 'same-origin',
      signal: AbortSignal.timeout(30_000),
    });
    if (response.redirected && new URL(response.url).pathname.startsWith('/login')) return 'signed-out';
    return response.ok ? 'sent' : 'failed';
  } catch {
    return 'failed';
  }
}

/**
 * Answers Steam's age check with its own "View Page" button and an adult's date (1 January 1990,
 * or the earliest the form offers). Runs inside the page: it must stay self-contained.
 */
export function passAgeCheck(): 'sent' | 'no-form' {
  const button = document.querySelector<HTMLElement>('#view_product_page_btn');
  if (!button) return 'no-form';
  const choose = (id: string, pick: (options: HTMLOptionElement[]) => HTMLOptionElement | undefined) => {
    const select = document.getElementById(id);
    if (!(select instanceof HTMLSelectElement)) return;
    const option = pick([...select.options]);
    if (!option) return;
    select.value = option.value;
    select.dispatchEvent(new Event('change', { bubbles: true }));
  };
  choose('ageDay', (options) => options.find((option) => option.value === '1') ?? options[0]);
  choose('ageMonth', (options) => options[0]);
  choose(
    'ageYear',
    (options) =>
      options.find((option) => option.value === '1990') ??
      [...options].sort((a, b) => Number(a.value) - Number(b.value))[0],
  );
  button.click();
  return 'sent';
}

/**
 * What is decided without opening the browser: bundles are not claimed yet, and a game under the
 * minimum review score from Settings is skipped. A game Steam shows no score for is claimed.
 */
export function steamPrecheck(
  offer: { storeOfferId: string; reviewPercent: number | null },
  minReview: number,
): ClaimOutcome | null {
  if (offer.storeOfferId.startsWith('bundle/')) return { result: 'skipped', reason: 'bundle' };
  if (minReview > 0 && offer.reviewPercent !== null && offer.reviewPercent < minReview) {
    return { result: 'skipped', reason: 'low_reviews' };
  }
  return null;
}

async function look(page: StorePage, pace: Pace, address?: string): Promise<SteamPageReading> {
  if (address) await page.goto(address);
  await pace.settle();
  return readSteamPage(await page.url(), await page.html());
}

/** Only the store's own page settles a session: a signed-out header, a login page or a check. */
function stopped(reading: SteamPageReading): GameClaim | null {
  if (reading.session.state === 'in') return null;
  return { session: reading.session, outcome: null };
}

/** Looks at the session on the store's front page, for a day with nothing to claim. */
export async function checkSteamSession(page: StorePage, pace: Pace): Promise<SessionSignal> {
  return (await look(page, pace, STEAM_STORE_URL)).session;
}

/**
 * Claims one Steam game, at most three page loads: its page, and up to two reloads to see it in the
 * library. A game is claimed only when Steam shows it there.
 */
export async function claimSteamGame(
  page: StorePage,
  offer: { storeOfferId: string; url: string | null },
  pace: Pace,
  hooks: ClaimHooks = NO_HOOKS,
): Promise<GameClaim> {
  const address = offer.url ?? `${STEAM_STORE_URL}${offer.storeOfferId}/`;
  let reading = await look(page, pace, address);

  if (reading.kind === 'agecheck') {
    if (reading.session.state === 'out') return { session: reading.session, outcome: null };
    const answer = await page.evaluate(passAgeCheck);
    if (answer !== 'sent') {
      return { session: reading.session, outcome: { result: 'failed', reason: 'page_changed' } };
    }
    reading = await look(page, pace);
    if (reading.kind === 'agecheck') {
      return { session: reading.session, outcome: { result: 'failed', reason: 'age_gate' } };
    }
  }

  const stop = stopped(reading);
  if (stop) return stop;
  const session = reading.session;
  if (reading.owned) return { session, outcome: { result: 'owned', reason: null } };
  if (reading.freeSubId === null) return { session, outcome: { result: 'failed', reason: 'not_free' } };

  hooks.committing();
  const sent = await page.evaluate(sendFreeLicense, reading.freeSubId);
  if (sent === 'signed-out') return { session: { state: 'out' }, outcome: null };
  if (sent === 'no-form') return { session, outcome: { result: 'failed', reason: 'page_changed' } };
  if (sent !== 'sent') return { session, outcome: { result: 'failed', reason: 'unreachable' } };

  for (let attempt = 0; attempt < 2; attempt++) {
    await pace.confirm();
    const after = await look(page, pace, address);
    if (after.owned) return { session, outcome: { result: 'claimed', reason: null } };
    const stopAfter = stopped(after);
    if (stopAfter) return { session, outcome: { result: 'failed', reason: 'unconfirmed' } };
  }
  return { session, outcome: { result: 'failed', reason: 'unconfirmed' } };
}
