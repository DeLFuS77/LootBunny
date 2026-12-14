// Reading what an Epic store page and its checkout show derives from "Free Game Claimer" by spin311
// (https://github.com/spin311/epic-free-games-claim), GPL-3.0: epicPageState.ts (the buy button,
// Epic's content gates, the region gate, Cloudflare's check), epicPurchaseDone.ts (how an order
// ends), helpers.ts (the visible hCaptcha frame, "Device not supported") and loginState.ts (the
// store header's isloggedin).

/** The checkout buttons a claim may press, besides the product's own "Get". Nothing else, ever. */
export type EpicCheckoutButton = 'continue' | 'i accept' | 'add to library' | 'place order';
export type EpicPress = 'get' | EpicCheckoutButton;

/** What an Epic page shows, read inside the page. Plain data only: it crosses to the server. */
export interface EpicScreen {
  /**
   * verification: Cloudflare's check instead of the store. region: Epic's region gate, which no
   * one can pass from this account. gate: another of Epic's gates (date of birth, age controls).
   * loading: a gate's spinner or a "Loading" buy button. page: anything else.
   */
  kind: 'verification' | 'region' | 'gate' | 'loading' | 'page';
  /** The store header's isloggedin: null when there is no header to read. */
  signedIn: boolean | null;
  /** The header's displayname, when signed in. */
  account: string | null;
  /** "get" when one of the product's buy buttons says so, else "in library", else the first one's label. */
  buyLabel: string | null;
  /** How many buy buttons say "In Library" (an owned add-on's too). */
  ownedCount: number;
  /** A "Get" somewhere that is not one of the product's buy buttons, such as an edition's card. */
  otherGet: boolean;
  /** A checkout is up: a purchase frame, or one of its buttons. */
  checkout: boolean;
  /** The amounts on the checkout's "Total" lines, as shown. */
  totals: string[];
  /** A captcha is waiting for a person: a visible, sized hCaptcha or Epic's own challenge frame. */
  captcha: boolean;
  /** Epic says the order is done: its confirmation text, or its launcher prompt. */
  done: 'confirmed' | 'launcher' | null;
  /** The checkout buttons that are up and enabled. */
  buttons: EpicCheckoutButton[];
  /** What this reading marked for press(), when asked to mark something and it was there. */
  marked: EpicPress | null;
}

/**
 * Reads the page and every same-origin frame. When `press` is given and that button is up, marks
 * it with `mark` for StorePage.press(). Runs inside the page: it must stay self-contained.
 */
export function readEpicScreen(press: EpicPress | null, mark: string): EpicScreen {
  const BUY = 'button[class*="_sidebarBuyButton_"], [data-testid="purchase-cta-button"]';
  const CHECKOUT_LABELS = ['continue', 'i accept', 'add to library', 'place order'];
  const clean = (text: string | null | undefined) => (text ?? '').replace(/\s+/g, ' ').trim();
  const label = (element: Element) => clean(element.textContent).toLowerCase();

  const roots: Document[] = [document];
  for (const frame of Array.from(document.querySelectorAll('iframe'))) {
    try {
      if (frame.contentDocument) roots.push(frame.contentDocument);
    } catch {
      // Another origin's frame, such as hCaptcha's.
    }
  }
  const frames = roots.slice(1);
  for (const root of roots) {
    for (const old of Array.from(root.querySelectorAll(`[${mark}]`))) old.removeAttribute(mark);
  }

  // Shown text only: the store page embeds its translations, "Thanks for your order" among them, in
  // scripts.
  const shownText = (root: Document | Element) => {
    const copy = ((root as Node).nodeType === 9 ? (root as Document).body : (root as Element))?.cloneNode(
      true,
    ) as Element | undefined;
    if (!copy) return '';
    for (const hidden of Array.from(copy.querySelectorAll('script, style, noscript, template')))
      hidden.remove();
    return clean(copy.textContent);
  };
  const isShown = (element: Element) => {
    const view = element.ownerDocument.defaultView;
    const style = view?.getComputedStyle(element);
    if (style && (style.visibility === 'hidden' || style.display === 'none')) return false;
    const box = element.getBoundingClientRect();
    return box.width > 0 && box.height > 0;
  };
  const enabled = (button: Element) => !(button as HTMLButtonElement).disabled;

  const title = clean(document.title);
  const verification =
    /^(just a moment|one more step|attention required)/i.test(title) ||
    document.querySelector('.cf_challenge_container, #challenge-form, #challenge-running') !== null;

  const header = document.querySelector('egs-navigation');
  const loggedIn = header?.getAttribute('isloggedin');
  const signedIn = loggedIn === 'true' ? true : loggedIn === 'false' ? false : null;
  const displayName = clean(header?.getAttribute('displayname'));
  const account = signedIn && displayName && displayName !== 'null' ? displayName : null;

  const buyButtons = Array.from(document.querySelectorAll(BUY));
  const buyLabels = buyButtons.map(label);
  const buyLabel = buyLabels.includes('get')
    ? 'get'
    : buyLabels.includes('in library')
      ? 'in library'
      : (buyLabels[0] ?? null);
  const ownedCount = buyLabels.filter((text) => text === 'in library').length;
  const otherGet = roots.some((root) =>
    Array.from(root.querySelectorAll('button')).some(
      (button) => label(button) === 'get' && !buyButtons.includes(button),
    ),
  );

  const gate = document.querySelector('section[data-testid="content-gate"]');
  const gateText = gate ? `${gate.getAttribute('aria-label') ?? ''} ${clean(gate.textContent)}` : '';
  const kind: EpicScreen['kind'] = verification
    ? 'verification'
    : gate
      ? /unavailable in your (platform or )?region/i.test(gateText)
        ? 'region'
        : 'gate'
      : document.querySelector('[data-testid="content-gate-loading"]') || buyLabel === 'loading'
        ? 'loading'
        : 'page';

  // The checkout's buttons, in its frame or in a dialog over the page. "Continue" only on the
  // "Device not supported" dialog: other "Continue" buttons are not the checkout's.
  const found = new Map<string, Element>();
  for (const root of roots) {
    for (const dialog of Array.from(root.querySelectorAll('[role="dialog"]'))) {
      if (!/not (supported|compatible)/i.test(shownText(dialog))) continue;
      const button = Array.from(dialog.querySelectorAll('button')).find(
        (candidate) => label(candidate) === 'continue' && enabled(candidate),
      );
      if (button && !found.has('continue')) found.set('continue', button);
    }
    for (const button of Array.from(root.querySelectorAll('button'))) {
      const text = label(button);
      if (text === 'continue' || !CHECKOUT_LABELS.includes(text) || !enabled(button)) continue;
      if (!found.has(text)) found.set(text, button);
    }
  }
  const buttons = CHECKOUT_LABELS.filter((text) => found.has(text)) as EpicCheckoutButton[];
  const purchaseFrame = Array.from(document.querySelectorAll('iframe')).some((frame) =>
    /\/purchase|\/checkout|payment/i.test(frame.getAttribute('src') ?? ''),
  );
  const checkout = purchaseFrame || found.has('place order') || found.has('add to library');

  // A "Total" label's row: the amount next to it. Only in the checkout's frames and dialogs.
  const totals: string[] = [];
  const totalRoots: Array<Document | Element> = [
    ...frames,
    ...roots.flatMap((root) => Array.from(root.querySelectorAll('[role="dialog"]'))),
  ];
  for (const root of totalRoots) {
    for (const leaf of Array.from(root.querySelectorAll('*'))) {
      if (leaf.children.length > 0 || !/^total:?$/i.test(clean(leaf.textContent))) continue;
      let row = leaf.parentElement;
      for (let depth = 0; row && depth < 3; depth++, row = row.parentElement) {
        const amounts = Array.from(row.querySelectorAll('*'))
          .filter((cell) => cell !== leaf && cell.children.length === 0)
          .map((cell) => clean(cell.textContent))
          .filter((text) => /\d|free/i.test(text));
        if (amounts.length > 0) {
          totals.push(amounts[amounts.length - 1]!);
          break;
        }
      }
    }
  }

  const captcha = roots.some((root) =>
    Array.from(
      root.querySelectorAll(
        'iframe[src*="hcaptcha.com"], #talon_frame_checkout_free_prod, .talon_challenge_container',
      ),
    ).some(isShown),
  );

  const confirmed = roots.some((root) =>
    /thanks for your order|it['’]s all yours|has been added to your library/i.test(shownText(root)),
  );
  const launcher = roots.some(
    (root) =>
      root.querySelector(
        '#launcher-onboard-install-prompt-title, #launcher-onboard-rewards-intro-title, #launcher-onboard-install-retry-title',
      ) !== null,
  );

  let marked: EpicPress | null = null;
  if (press === 'get') {
    const button = buyButtons.find((candidate) => label(candidate) === 'get' && enabled(candidate));
    if (button) {
      button.setAttribute(mark, '');
      marked = 'get';
    }
  } else if (press && found.has(press)) {
    found.get(press)!.setAttribute(mark, '');
    marked = press;
  }

  return {
    kind,
    signedIn,
    account,
    buyLabel,
    ownedCount,
    otherGet,
    checkout,
    totals,
    captcha,
    done: confirmed ? 'confirmed' : launcher ? 'launcher' : null,
    buttons,
    marked,
  };
}
