import { describe, expect, it } from 'vitest';
import {
  CAPTCHA_POLLS,
  CHECKOUT_POLLS,
  checkEpicSession,
  claimEpicGame,
  decideEpicStep,
  EPIC_STORE_URL,
  epicAddress,
  isZeroAmount,
  LOADING_POLLS,
  totalIsZero,
} from './epic';
import type { EpicPress, EpicScreen } from './epic-screen';
import { FakePage } from './fake-page';
import { NO_PACE, type ClaimHooks } from './page';

const GAME = 'https://store.epicgames.com/p/rustwater';
const ADDRESS = epicAddress(GAME);

const base: EpicScreen = {
  kind: 'page',
  signedIn: true,
  account: 'TestBunny',
  buyLabel: 'get',
  ownedCount: 0,
  otherGet: false,
  checkout: false,
  totals: [],
  captcha: false,
  done: null,
  buttons: [],
  marked: null,
};
const s = (over: Partial<EpicScreen> = {}): EpicScreen => ({ ...base, ...over });
const owned = s({ buyLabel: 'in library', ownedCount: 1 });
const placeOrder = (totals = ['€0.00']) => s({ checkout: true, totals, buttons: ['place order'] });

/**
 * An Epic page that shows these screens one look after another (the last one stays), and marks
 * what it is asked to when that is up. Records looks, presses and the hooks, in order.
 */
function epicPage(screens: EpicScreen[], opts: { url?: string; onMark?: (look: number) => EpicScreen } = {}) {
  const log: string[] = [];
  let index = -1;
  let shown = screens[0]!;
  let looks = 0;
  const page = new FakePage(
    {
      [ADDRESS]: { html: '', url: opts.url ?? ADDRESS },
      [EPIC_STORE_URL]: { html: '', url: opts.url ?? EPIC_STORE_URL },
    },
    {
      readEpicScreen: (press: EpicPress | null) => {
        looks += 1;
        if (press === null) {
          index = Math.min(index + 1, screens.length - 1);
          shown = screens[index]!;
          return shown;
        }
        const current = opts.onMark ? opts.onMark(looks) : shown;
        const up = press === 'get' ? current.buyLabel === 'get' : current.buttons.includes(press);
        return { ...current, marked: up ? press : null };
      },
      press: () => {
        log.push('press');
        return true;
      },
    },
  );
  const hooks: ClaimHooks = {
    committing: () => log.push('committing'),
    captcha: (waiting) => log.push(waiting ? 'captcha up' : 'captcha gone'),
  };
  const marks = () => page.calls.filter((call) => call.args[0] !== null).map((call) => call.args[0]);
  return { page, hooks, log, marks };
}

const claim = (fake: ReturnType<typeof epicPage>) =>
  claimEpicGame(fake.page, { url: GAME }, NO_PACE, fake.hooks);

describe('isZeroAmount and totalIsZero', () => {
  it('reads zero in the ways Epic may write it', () => {
    for (const text of ['0', '0.00', '0,00', '€0.00', '0,00 €', 'US$0.00', '€ 0,00', 'Free'])
      expect(isZeroAmount(text), text).toBe(true);
  });

  it('never reads a price as zero', () => {
    for (const text of ['€19.99', '0.01', '10,00 €', '€0.00 (was €19.99)', '', 'Total'])
      expect(isZeroAmount(text), text).toBe(false);
  });

  it('needs some total, all of them zero', () => {
    expect(totalIsZero([])).toBe(false);
    expect(totalIsZero(['€0.00', '€0.00'])).toBe(true);
    expect(totalIsZero(['€0.00', '€19.99'])).toBe(false);
  });
});

describe('decideEpicStep', () => {
  const none = new Set<never>();

  it('presses "Place Order" only over a zero total', () => {
    expect(decideEpicStep(placeOrder(['€0.00']), none, 0)).toEqual({
      action: 'press',
      button: 'place order',
    });
    expect(decideEpicStep(placeOrder(['€19.99']), none, 0)).toEqual({ action: 'stop', reason: 'not_free' });
    expect(decideEpicStep(placeOrder([]), none, 0)).toEqual({ action: 'wait' });
  });

  it('presses "Add to library" unless a total says otherwise', () => {
    const add = s({ checkout: true, buttons: ['add to library'] });
    expect(decideEpicStep(add, none, 0)).toEqual({ action: 'press', button: 'add to library' });
    expect(decideEpicStep({ ...add, totals: ['€4.99'] }, none, 0)).toEqual({
      action: 'stop',
      reason: 'not_free',
    });
  });

  it('presses "I accept" first, then the rest, each once', () => {
    const both = s({ checkout: true, totals: ['€0.00'], buttons: ['i accept', 'place order'] });
    expect(decideEpicStep(both, none, 0)).toEqual({ action: 'press', button: 'i accept' });
    expect(decideEpicStep(both, new Set(['i accept'] as const), 0)).toEqual({
      action: 'press',
      button: 'place order',
    });
    expect(decideEpicStep(both, new Set(['i accept', 'place order'] as const), 0)).toEqual({
      action: 'wait',
    });
  });

  it('touches nothing while a captcha is up', () => {
    expect(decideEpicStep({ ...placeOrder(), captcha: true }, none, 0)).toEqual({ action: 'captcha' });
  });

  it('is done on the confirmation, the launcher prompt or one more "In Library"', () => {
    expect(decideEpicStep(s({ done: 'confirmed' }), none, 0)).toEqual({ action: 'done' });
    expect(decideEpicStep(s({ done: 'launcher' }), none, 0)).toEqual({ action: 'done' });
    expect(decideEpicStep(s({ ownedCount: 2 }), none, 1)).toEqual({ action: 'done' });
    expect(decideEpicStep(s({ ownedCount: 1 }), none, 1)).toEqual({ action: 'wait' });
  });
});

describe('claimEpicGame before pressing anything', () => {
  it('finds a game already in the library and presses nothing', async () => {
    const fake = epicPage([owned]);
    expect(await claim(fake)).toEqual({
      session: { state: 'in', account: 'TestBunny' },
      outcome: { result: 'owned', reason: null },
    });
    expect(fake.log).toEqual([]);
    expect(fake.page.visits).toEqual([ADDRESS]);
  });

  it('opens the page in English', () => {
    expect(ADDRESS).toBe('https://store.epicgames.com/p/rustwater?lang=en-US');
  });

  it('stops on a signed-out store, the sign-in page, a missing header and a check', async () => {
    expect((await claim(epicPage([s({ signedIn: false, account: null })]))).session).toEqual({
      state: 'out',
    });
    expect(
      (await claim(epicPage([s()], { url: 'https://www.epicgames.com/id/login?redirectUrl=x' }))).session,
    ).toEqual({
      state: 'out',
    });
    expect((await claim(epicPage([s({ signedIn: null, buyLabel: 'get' })]))).session.state).toBe('unknown');
    const checked = await claim(epicPage([s({ kind: 'verification', signedIn: null, buyLabel: null })]));
    expect(checked).toEqual({ session: { state: 'verification' }, outcome: null });
  });

  it('skips a game closed in this region and fails one behind a gate', async () => {
    expect((await claim(epicPage([s({ kind: 'region', buyLabel: null })]))).outcome).toEqual({
      result: 'skipped',
      reason: 'region',
    });
    expect((await claim(epicPage([s({ kind: 'gate', buyLabel: null })]))).outcome).toEqual({
      result: 'failed',
      reason: 'age_gate',
    });
  });

  it('never presses a paid buy button', async () => {
    const fake = epicPage([s({ buyLabel: 'buy now' })]);
    expect((await claim(fake)).outcome).toEqual({ result: 'failed', reason: 'not_free' });
    expect(fake.log).toEqual([]);
  });

  it('does not guess between editions', async () => {
    const fake = epicPage([s({ buyLabel: 'buy now', otherGet: true })]);
    expect((await claim(fake)).outcome).toEqual({ result: 'failed', reason: 'page_changed' });
    expect(fake.log).toEqual([]);
  });

  it('waits a while for a page still loading, then gives up', async () => {
    const fake = epicPage([s({ kind: 'loading', buyLabel: 'loading' })]);
    expect((await claim(fake)).outcome).toEqual({ result: 'failed', reason: 'page_changed' });
    expect(fake.page.calls).toHaveLength(LOADING_POLLS + 1);
    expect(fake.log).toEqual([]);
  });

  it('goes on once the page has loaded', async () => {
    const fake = epicPage([s({ buyLabel: null }), s({ buyLabel: null }), owned]);
    expect((await claim(fake)).outcome).toEqual({ result: 'owned', reason: null });
  });
});

describe('claimEpicGame through the order', () => {
  it('claims a game Epic adds without a checkout, leaving the launcher prompt alone', async () => {
    const fake = epicPage([s(), s(), s({ done: 'launcher' }), owned]);
    expect(await claim(fake)).toEqual({
      session: { state: 'in', account: 'TestBunny' },
      outcome: { result: 'claimed', reason: null },
    });
    expect(fake.log).toEqual(['committing', 'press']);
    expect(fake.marks()).toEqual(['get']);
    expect(fake.page.visits).toEqual([ADDRESS, ADDRESS]);
  });

  it('counts the claim as unconfirmed before pressing "Get"', async () => {
    const fake = epicPage([s(), s(), s({ done: 'launcher' }), owned]);
    await claim(fake);
    expect(fake.log.indexOf('committing')).toBeLessThan(fake.log.indexOf('press'));
  });

  it('goes through a checkout with a zero total and the EU consent', async () => {
    const fake = epicPage([
      s(),
      s(),
      placeOrder(),
      s({ checkout: true, buttons: ['i accept'] }),
      s({ done: 'confirmed' }),
      owned,
    ]);
    expect((await claim(fake)).outcome).toEqual({ result: 'claimed', reason: null });
    expect(fake.marks()).toEqual(['get', 'place order', 'i accept']);
    expect(fake.log.filter((entry) => entry === 'press')).toHaveLength(3);
  });

  it('presses "Continue" on "Device not supported"', async () => {
    const fake = epicPage([s(), s(), s({ buttons: ['continue'] }), s({ done: 'launcher' }), owned]);
    expect((await claim(fake)).outcome).toEqual({ result: 'claimed', reason: null });
    expect(fake.marks()).toEqual(['get', 'continue']);
  });

  it('never places an order whose total is not zero', async () => {
    const fake = epicPage([s(), s(), placeOrder(['€19.99'])]);
    expect((await claim(fake)).outcome).toEqual({ result: 'failed', reason: 'not_free' });
    expect(fake.marks()).toEqual(['get']);
  });

  it('never places an order whose total it cannot read', async () => {
    const fake = epicPage([s(), s(), placeOrder([])]);
    expect((await claim(fake)).outcome).toEqual({ result: 'failed', reason: 'not_free' });
    expect(fake.marks()).toEqual(['get']);
  });

  it('checks the rule again on the look that marks the button', async () => {
    const fake = epicPage([s(), s(), placeOrder()], {
      onMark: (look) => (look <= 3 ? s() : placeOrder(['€19.99'])),
    });
    await claim(fake);
    expect(fake.marks().filter((press) => press === 'place order').length).toBeGreaterThan(0);
    expect(fake.log.filter((entry) => entry === 'press')).toHaveLength(1);
  });

  it('presses "Place Order" once, even when the checkout seems to stay', async () => {
    const fake = epicPage([s(), s(), placeOrder()]);
    expect((await claim(fake)).outcome).toEqual({ result: 'failed', reason: 'unconfirmed' });
    expect(fake.log.filter((entry) => entry === 'press')).toHaveLength(2);
  });

  it('counts an order that never ends as unconfirmed', async () => {
    const fake = epicPage([s(), s()]);
    expect((await claim(fake)).outcome).toEqual({ result: 'failed', reason: 'unconfirmed' });
    expect(fake.page.calls.length).toBeGreaterThanOrEqual(CHECKOUT_POLLS);
  });

  it('counts an order Epic did not show in the library after two reloads as unconfirmed', async () => {
    const fake = epicPage([s(), s(), s({ done: 'confirmed' }), s()]);
    expect((await claim(fake)).outcome).toEqual({ result: 'failed', reason: 'unconfirmed' });
    expect(fake.page.visits).toEqual([ADDRESS, ADDRESS, ADDRESS]);
  });
});

describe('claimEpicGame and captchas', () => {
  it('waits for a person to solve a captcha in the checkout, then finishes the order', async () => {
    const fake = epicPage([
      s(),
      s(),
      { ...placeOrder(), captcha: true },
      { ...placeOrder(), captcha: true },
      placeOrder(),
      placeOrder(),
      s({ done: 'confirmed' }),
      owned,
    ]);
    expect((await claim(fake)).outcome).toEqual({ result: 'claimed', reason: null });
    expect(fake.log).toEqual(['committing', 'press', 'captcha up', 'captcha gone', 'press']);
  });

  it('gives up after the wait, having pressed nothing over the captcha', async () => {
    const fake = epicPage([s(), s(), { ...placeOrder(), captcha: true }]);
    expect((await claim(fake)).outcome).toEqual({ result: 'failed', reason: 'captcha' });
    expect(fake.log).toEqual(['committing', 'press', 'captcha up', 'captcha gone']);
    expect(fake.page.calls.length).toBeGreaterThan(CAPTCHA_POLLS);
  });

  it('waits for a captcha shown before "Get" too', async () => {
    const fake = epicPage([s({ captcha: true }), s({ captcha: true }), owned]);
    expect((await claim(fake)).outcome).toEqual({ result: 'owned', reason: null });
    expect(fake.log).toEqual(['captcha up', 'captcha gone']);
  });
});

describe('checkEpicSession', () => {
  it('reads the session and the account name on the front page', async () => {
    const fake = epicPage([s()]);
    expect(await checkEpicSession(fake.page, NO_PACE)).toEqual({ state: 'in', account: 'TestBunny' });
    expect(fake.page.visits).toEqual([EPIC_STORE_URL]);
  });

  it('reads a signed-out header and a missing one', async () => {
    expect(await checkEpicSession(epicPage([s({ signedIn: false })]).page, NO_PACE)).toEqual({
      state: 'out',
    });
    expect((await checkEpicSession(epicPage([s({ signedIn: null })]).page, NO_PACE)).state).toBe('unknown');
  });
});
