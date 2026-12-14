// @vitest-environment jsdom
import { beforeEach, describe, expect, it } from 'vitest';
import { PRESS_MARK } from './driver';
import { readEpicScreen } from './epic-screen';
import { page } from './fake-page';

function show(html: string): void {
  document.open();
  document.write(html);
  document.close();
}

/** Opens a same-origin frame over the page showing this saved checkout. */
function openFrame(html: string, src = 'about:blank#/purchase'): HTMLIFrameElement {
  const frame = document.createElement('iframe');
  frame.setAttribute('src', src);
  document.body.append(frame);
  const inner = frame.contentDocument!;
  inner.open();
  inner.write(html);
  inner.close();
  return frame;
}

/** jsdom lays nothing out: give an element a size, as a shown one has. */
function sized(element: Element, width = 300, height = 400): void {
  Object.defineProperty(element, 'getBoundingClientRect', {
    value: () => ({ width, height, top: 0, left: 0, right: width, bottom: height, x: 0, y: 0 }),
  });
}

const read = (press: Parameters<typeof readEpicScreen>[0] = null) => readEpicScreen(press, PRESS_MARK);
const markedText = (root: Document = document) =>
  root.querySelector(`[${PRESS_MARK}]`)?.textContent?.trim() ?? null;

beforeEach(() => show('<html><body></body></html>'));

describe('readEpicScreen on a product page', () => {
  it('reads "Get", the session and the account name', () => {
    show(page('epic-product-get-constructed.html'));
    expect(read()).toMatchObject({
      kind: 'page',
      signedIn: true,
      account: 'TestBunny',
      buyLabel: 'get',
      ownedCount: 0,
      otherGet: false,
      checkout: false,
      captcha: false,
      done: null,
      buttons: [],
      marked: null,
    });
  });

  it('does not take the translations in a script for a finished order', () => {
    show(page('epic-product-get-constructed.html'));
    expect(read().done).toBeNull();
  });

  it('reads "In Library"', () => {
    show(page('epic-product-owned-constructed.html'));
    expect(read()).toMatchObject({ buyLabel: 'in library', ownedCount: 1 });
  });

  it('reads a signed-out header, whose displayname says "null"', () => {
    show(page('epic-product-signed-out-constructed.html'));
    expect(read()).toMatchObject({ signedIn: false, account: null });
  });

  it('cannot tell the session without the store header', () => {
    show(page('epic-product-no-header-constructed.html'));
    expect(read()).toMatchObject({ signedIn: null, account: null });
  });

  it('reads a paid product', () => {
    show(page('epic-product-paid-constructed.html'));
    expect(read()).toMatchObject({ kind: 'page', buyLabel: 'buy now' });
  });

  it('tells a "Get" on an edition card from the product\'s own', () => {
    show(page('epic-product-editions-constructed.html'));
    expect(read()).toMatchObject({ buyLabel: 'buy now', otherGet: true });
  });

  it('reads a page still loading', () => {
    show(page('epic-product-loading-constructed.html'));
    expect(read().kind).toBe('loading');
  });

  it('reads the region gate and other gates', () => {
    show(page('epic-region-gate-constructed.html'));
    expect(read().kind).toBe('region');
    show(page('epic-age-gate-constructed.html'));
    expect(read().kind).toBe('gate');
  });

  it("reads Cloudflare's check", () => {
    show(page('verification-constructed.html'));
    expect(read().kind).toBe('verification');
  });
});

describe('readEpicScreen marking what to press', () => {
  it('marks only the product\'s own "Get"', () => {
    show(page('epic-product-get-constructed.html'));
    expect(read('get').marked).toBe('get');
    expect(document.querySelector(`[${PRESS_MARK}]`)?.className).toContain('_sidebarBuyButton_');
  });

  it('never marks an edition\'s "Get"', () => {
    show(page('epic-product-editions-constructed.html'));
    expect(read('get').marked).toBeNull();
    expect(markedText()).toBeNull();
  });

  it('never marks "In Library"', () => {
    show(page('epic-product-owned-constructed.html'));
    expect(read('get').marked).toBeNull();
  });

  it('takes an old mark away before marking again', () => {
    show(page('epic-device-dialog-constructed.html'));
    read('get');
    read('continue');
    expect(document.querySelectorAll(`[${PRESS_MARK}]`)).toHaveLength(1);
    expect(markedText()).toBe('Continue');
  });

  it('finds "Continue" only on the "Device not supported" dialog', () => {
    show(page('epic-device-dialog-constructed.html'));
    expect(read().buttons).toEqual(['continue']);
    show(page('epic-age-gate-constructed.html'));
    expect(read().buttons).toEqual([]);
  });
});

describe('readEpicScreen on the checkout', () => {
  it('reads the total and "Place Order" inside the purchase frame, and marks it there', () => {
    show(page('epic-product-get-constructed.html'));
    const frame = openFrame(page('epic-checkout-zero-constructed.html'));
    const screen = read('place order');
    expect(screen).toMatchObject({ checkout: true, totals: ['€0.00'], buttons: ['place order'] });
    expect(screen.marked).toBe('place order');
    expect(markedText(frame.contentDocument!)).toBe('Place Order');
  });

  it('reads a total that is not zero', () => {
    show(page('epic-product-get-constructed.html'));
    openFrame(page('epic-checkout-paid-constructed.html'));
    expect(read().totals).toEqual(['€19.99']);
  });

  it('reads no total when the checkout shows none', () => {
    show(page('epic-product-get-constructed.html'));
    openFrame(page('epic-checkout-no-total-constructed.html'));
    expect(read()).toMatchObject({ checkout: true, totals: [] });
  });

  it('sees a purchase frame it cannot read into as a checkout', () => {
    show(page('epic-product-get-constructed.html'));
    const frame = document.createElement('iframe');
    frame.setAttribute('src', 'https://www.epicgames.com/store/purchase?offers=1-x-y');
    Object.defineProperty(frame, 'contentDocument', { get: () => null });
    document.body.append(frame);
    expect(read()).toMatchObject({ checkout: true, totals: [], buttons: [] });
  });

  it('reads the EU withdrawal consent', () => {
    show(page('epic-product-get-constructed.html'));
    openFrame(page('epic-checkout-accept-constructed.html'));
    expect(read().buttons).toEqual(['i accept']);
  });

  it("reads Epic's launcher prompt as a finished order", () => {
    show(page('epic-launcher-prompt-constructed.html'));
    expect(read().done).toBe('launcher');
  });

  it('reads the confirmation text as a finished order', () => {
    show(page('epic-product-get-constructed.html'));
    openFrame('<html><body><h2>Thanks for your order!</h2></body></html>');
    expect(read().done).toBe('confirmed');
  });

  it('does not count a disabled button', () => {
    show(page('epic-product-get-constructed.html'));
    const frame = openFrame(page('epic-checkout-zero-constructed.html'));
    frame.contentDocument!.querySelector('button')!.setAttribute('disabled', '');
    expect(read('place order')).toMatchObject({ buttons: [], marked: null });
  });
});

describe('readEpicScreen and captchas', () => {
  it('sees a shown hCaptcha', () => {
    show(page('epic-product-get-constructed.html'));
    const captcha = document.createElement('iframe');
    captcha.setAttribute('src', 'https://newassets.hcaptcha.com/captcha/v1/abc/static/hcaptcha.html');
    sized(captcha);
    document.body.append(captcha);
    expect(read().captcha).toBe(true);
  });

  it('ignores the 0×0 hCaptcha frame every page carries, and a hidden one', () => {
    show(page('epic-product-get-constructed.html'));
    const idle = document.createElement('iframe');
    idle.setAttribute('src', 'https://newassets.hcaptcha.com/captcha/v1/abc/static/hcaptcha.html');
    sized(idle, 0, 0);
    const solved = idle.cloneNode() as HTMLIFrameElement;
    solved.style.visibility = 'hidden';
    sized(solved);
    document.body.append(idle, solved);
    expect(read().captcha).toBe(false);
  });

  it("sees Epic's own challenge inside the checkout", () => {
    show(page('epic-product-get-constructed.html'));
    const frame = openFrame(page('epic-checkout-zero-constructed.html'));
    const talon = frame.contentDocument!.createElement('div');
    talon.className = 'talon_challenge_container';
    sized(talon);
    frame.contentDocument!.body.append(talon);
    expect(read().captcha).toBe(true);
  });
});
