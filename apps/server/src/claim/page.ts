import type { ClaimOutcome } from './claims';
import type { StorePage } from './driver';
import type { SessionSignal } from './state';

/** The waits of a claim. Tests replace them with none. */
export interface Pace {
  /** After a page loads, before touching it: a page clicked too soon ignores the click. */
  settle(): Promise<void>;
  /** Between two games of the same store. */
  between(): Promise<void>;
  /** Before looking again for a claim the store has not shown yet. */
  confirm(): Promise<void>;
  /** Between two looks at a page that is changing by itself, such as a checkout. */
  poll(): Promise<void>;
  /** While a plain window renews a store's session: its sign-in page, then back to the store. */
  renew(): Promise<void>;
}

const sleep = (ms: number) => new Promise<void>((done) => setTimeout(done, ms));

export const REAL_PACE: Pace = {
  settle: () => sleep(10_000),
  between: () => sleep(20_000 + Math.floor(Math.random() * 25_000)),
  confirm: () => sleep(10_000),
  poll: () => sleep(1_500),
  renew: () => sleep(30_000),
};

/** Epic's: a longer, more varied pause between games, as its checkout draws more attention. */
export const EPIC_PACE: Pace = {
  ...REAL_PACE,
  between: () => sleep(30_000 + Math.floor(Math.random() * 60_000)),
};

export const NO_PACE: Pace = {
  settle: async () => {},
  between: async () => {},
  confirm: async () => {},
  poll: async () => {},
  renew: async () => {},
};

/** What a claim tells the round while it works. */
export interface ClaimHooks {
  /**
   * About to press something that may claim the game: from now on, until the store shows it in the
   * library, it counts as unconfirmed, whatever stops the claim.
   */
  committing(): void;
  /** A captcha is waiting for a person (true), or is gone or given up on (false). */
  captcha(waiting: boolean): void;
}

export const NO_HOOKS: ClaimHooks = { committing: () => {}, captcha: () => {} };

/** What a claim of one game ended in. A store that stopped it (signed out, a check) has no outcome. */
export interface GameClaim {
  session: SessionSignal;
  outcome: ClaimOutcome | null;
}

/** An answer to a request the page sent itself. */
export interface PageAnswer {
  status: number;
  url: string;
  redirected: boolean;
  body: string;
}

/**
 * Sends a request as the page's own, with its cookies and origin. Runs inside the page, so it must
 * stay self-contained. Network failures come back as status 0.
 */
export async function pageFetch(address: string): Promise<PageAnswer> {
  try {
    const response = await fetch(address, {
      credentials: 'include',
      headers: { Accept: 'application/json' },
      cache: 'no-store',
      signal: AbortSignal.timeout(30_000),
    });
    return {
      status: response.status,
      url: response.url,
      redirected: response.redirected,
      body: (await response.text()).slice(0, 200_000),
    };
  } catch {
    return { status: 0, url: address, redirected: false, body: '' };
  }
}

export async function fetchInPage(page: StorePage, address: string): Promise<PageAnswer> {
  const answer = await page.evaluate(pageFetch, address);
  return answer && typeof answer.status === 'number'
    ? answer
    : { status: 0, url: address, redirected: false, body: '' };
}

/**
 * A check that stands between the person and the store: Cloudflare or a store's own. Only the
 * check page's own marks count: a store page may name Cloudflare's domain, for example in its
 * cookie list, or carry a Turnstile box on a form, without stopping anyone.
 */
export function isVerificationPage(html: string): boolean {
  return (
    /<title>\s*(Just a moment|Attention Required|One more step)/i.test(html) ||
    /cf-chl-|id="challenge-form"|\/cdn-cgi\/challenge-platform\//i.test(html)
  );
}

export function parseJson(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    return undefined;
  }
}
