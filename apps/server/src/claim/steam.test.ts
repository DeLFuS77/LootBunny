import { describe, expect, it } from 'vitest';
import { FakePage, page } from './fake-page';
import { NO_PACE } from './page';
import { checkSteamSession, claimSteamGame, readSteamPage, steamPrecheck, STEAM_STORE_URL } from './steam';

const APP = 'https://store.steampowered.com/app/400001/Lantern_Row/';
const offer = { storeOfferId: 'app/400001', url: APP };
const paid = page('steam-app-paid-signed-out-constructed.html');
const free = page('steam-app-free-signed-in-constructed.html');
const owned = page('steam-app-owned-constructed.html');
const ageCheck = page('steam-agecheck-constructed.html');
const verification = page('verification-constructed.html');
const paidSignedIn = paid.replace(
  /<a class="global_action_link" href="https:\/\/store\.steampowered\.com\/login\/[^"]*">sign in<\/a>/,
  '<span id="account_pulldown">BunnyTester</span>',
);

describe('readSteamPage', () => {
  it('reads a signed-out page: no session, nothing owned, nothing free', () => {
    expect(readSteamPage(APP, paid)).toEqual({
      kind: 'store',
      session: { state: 'out' },
      owned: false,
      freeSubId: null,
      freeWithoutLicenseForm: false,
    });
  });

  it('finds the free package and the account on a free-to-keep page', () => {
    expect(readSteamPage(APP, free)).toMatchObject({
      session: { state: 'in', account: 'BunnyTester' },
      freeSubId: 600001,
      owned: false,
    });
  });

  it('never takes a free-looking block whose form fills the cart', () => {
    const cart = free.replace(
      'https://store.steampowered.com/freelicense/addfreelicense/600001',
      'https://store.steampowered.com/cart/addtocart?redirect=1',
    );
    expect(readSteamPage(APP, cart)).toMatchObject({ freeSubId: null, freeWithoutLicenseForm: true });
  });

  it('sees a game already in the library', () => {
    expect(readSteamPage(APP, owned)).toMatchObject({ owned: true });
  });

  it('cannot tell the session from a page without the store header', () => {
    expect(readSteamPage(APP, '<html><body>loading</body></html>').session.state).toBe('unknown');
  });

  it('knows the login page, the age check and a verification', () => {
    expect(readSteamPage('https://store.steampowered.com/login/?redir=app%2F400001', paid).kind).toBe(
      'login',
    );
    expect(readSteamPage('https://store.steampowered.com/agecheck/app/400001/', ageCheck).kind).toBe(
      'agecheck',
    );
    expect(readSteamPage(APP, verification)).toMatchObject({
      kind: 'verification',
      session: { state: 'verification' },
    });
  });
});

describe('steamPrecheck', () => {
  it('skips bundles and games under the minimum score, and claims games without a score', () => {
    expect(steamPrecheck({ storeOfferId: 'bundle/1', reviewPercent: 99 }, 0)).toEqual({
      result: 'skipped',
      reason: 'bundle',
    });
    expect(steamPrecheck({ storeOfferId: 'app/1', reviewPercent: 54 }, 70)).toEqual({
      result: 'skipped',
      reason: 'low_reviews',
    });
    expect(steamPrecheck({ storeOfferId: 'app/1', reviewPercent: 70 }, 70)).toBeNull();
    expect(steamPrecheck({ storeOfferId: 'app/1', reviewPercent: null }, 70)).toBeNull();
    expect(steamPrecheck({ storeOfferId: 'app/1', reviewPercent: 10 }, 0)).toBeNull();
  });
});

describe('claimSteamGame', () => {
  it('claims only when the reloaded page shows the game in the library', async () => {
    const tab = new FakePage({ [APP]: [{ html: free }, { html: owned }] }, { sendFreeLicense: () => 'sent' });
    const claim = await claimSteamGame(tab, offer, NO_PACE);
    expect(claim).toEqual({
      session: { state: 'in', account: 'BunnyTester' },
      outcome: { result: 'claimed', reason: null },
    });
    expect(tab.calls).toEqual([{ name: 'sendFreeLicense', args: [600001] }]);
    expect(tab.visits).toEqual([APP, APP]);
  });

  it('calls a claim Steam answered but never showed unconfirmed, after three page loads at most', async () => {
    const tab = new FakePage({ [APP]: { html: free } }, { sendFreeLicense: () => 'sent' });
    const claim = await claimSteamGame(tab, offer, NO_PACE);
    expect(claim.outcome).toEqual({ result: 'failed', reason: 'unconfirmed' });
    expect(tab.visits).toHaveLength(3);
  });

  it('sends nothing for a game already owned', async () => {
    const tab = new FakePage({ [APP]: { html: owned } });
    expect((await claimSteamGame(tab, offer, NO_PACE)).outcome).toEqual({ result: 'owned', reason: null });
    expect(tab.calls).toEqual([]);
  });

  it('sends nothing for a paid game, and never goes near the cart', async () => {
    const tab = new FakePage({ [APP]: { html: paidSignedIn } });
    expect((await claimSteamGame(tab, offer, NO_PACE)).outcome).toEqual({
      result: 'failed',
      reason: 'not_free',
    });
    expect(tab.calls).toEqual([]);
    expect(tab.visits.join(' ')).not.toMatch(/cart|checkout/);
  });

  it('stops for the person when signed out, sent to the login page or stopped by a check', async () => {
    for (const screen of [
      { html: paid },
      { url: 'https://store.steampowered.com/login/?redir=app%2F400001', html: paid },
      { html: verification },
    ]) {
      const tab = new FakePage({ [APP]: screen });
      const claim = await claimSteamGame(tab, offer, NO_PACE);
      expect(claim.outcome).toBeNull();
      expect(['out', 'verification']).toContain(claim.session.state);
      expect(tab.calls).toEqual([]);
    }
  });

  it('stops without an answer when it cannot tell the session', async () => {
    const tab = new FakePage({ [APP]: { html: '<html></html>' } });
    expect(await claimSteamGame(tab, offer, NO_PACE)).toEqual({
      session: { state: 'unknown', detail: 'The Steam page has no store header.' },
      outcome: null,
    });
  });

  it('reads a sign-out in Steam answer to the form as the session ending', async () => {
    const tab = new FakePage({ [APP]: { html: free } }, { sendFreeLicense: () => 'signed-out' });
    expect(await claimSteamGame(tab, offer, NO_PACE)).toEqual({ session: { state: 'out' }, outcome: null });
  });

  it('answers the age check once and claims on the page it leads to', async () => {
    const tab = new FakePage(
      {
        [APP]: [
          { url: 'https://store.steampowered.com/agecheck/app/400001/', html: ageCheck },
          { html: owned },
        ],
      },
      {
        passAgeCheck: () => {
          tab.show({ url: APP, html: free });
          return 'sent';
        },
        sendFreeLicense: () => 'sent',
      },
    );
    expect((await claimSteamGame(tab, offer, NO_PACE)).outcome).toEqual({ result: 'claimed', reason: null });
    expect(tab.calls.map((call) => call.name)).toEqual(['passAgeCheck', 'sendFreeLicense']);
  });

  it('counts the claim as unconfirmed before sending the free license', async () => {
    const tab = new FakePage({ [APP]: [{ html: free }, { html: owned }] }, { sendFreeLicense: () => 'sent' });
    let callsBefore: number | null = null;
    const hooks = { committing: () => (callsBefore = tab.calls.length), captcha: () => {} };
    expect((await claimSteamGame(tab, offer, NO_PACE, hooks)).outcome).toEqual({
      result: 'claimed',
      reason: null,
    });
    expect(callsBefore).toBe(0);
    expect(tab.calls.map((call) => call.name)).toEqual(['sendFreeLicense']);
  });

  it('gives up when the age check comes back after it was answered', async () => {
    const check = { url: 'https://store.steampowered.com/agecheck/app/400001/', html: ageCheck };
    const tab = new FakePage({ [APP]: check }, { passAgeCheck: () => 'sent' });
    expect((await claimSteamGame(tab, offer, NO_PACE)).outcome).toEqual({
      result: 'failed',
      reason: 'age_gate',
    });
  });

  it('looks at the session on the front page for the daily check', async () => {
    const tab = new FakePage({ [STEAM_STORE_URL]: { html: free } });
    expect(await checkSteamSession(tab, NO_PACE)).toEqual({ state: 'in', account: 'BunnyTester' });
  });
});
