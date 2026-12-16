import { readFileSync } from 'node:fs';
import { GOG_HOME_URL } from '@lootbunny/discovery';
import { describe, expect, it } from 'vitest';
import { FakePage, page } from './fake-page';
import {
  checkGogSession,
  claimGogGiveaway,
  GOG_ACCOUNT_URL,
  GOG_CLAIM_URL,
  GOG_OWNED_URL,
  GOG_STATUS_URL,
  readGogClaim,
  readGogStatus,
} from './gog';
import { isVerificationPage, NO_PACE, type PageAnswer } from './page';

const discoveryFixture = (name: string) =>
  readFileSync(new URL(`../../../../packages/discovery/fixtures/${name}`, import.meta.url), 'utf8');
const homeWithGiveaway = discoveryFixture('gog-home-giveaway-constructed.html');
const homeWithout = discoveryFixture('gog-home-constructed.html');
const now = new Date('2026-12-14T12:00:00Z');
const GAME = '1900000001';

const answer = (status: number, body: string): PageAnswer => ({ status, url: '', redirected: false, body });
const signedOutStatus = answer(401, page('gog-status-signed-out-constructed.json'));
const signedOutAccount = answer(200, page('gog-account-signed-out-constructed.json'));

/** A gog.com page whose requests answer from this table, each a list used one per call. */
function gogTab(answers: Record<string, PageAnswer[]>, home = homeWithGiveaway) {
  const used: string[] = [];
  const tab = new FakePage(
    { [GOG_HOME_URL]: { html: home } },
    {
      pageFetch: (address: string) => {
        used.push(address);
        const list = answers[address];
        if (!list?.length) throw new Error(`No answer for ${address}`);
        return list.length > 1 ? list.shift() : list[0];
      },
    },
  );
  return { tab, used };
}

const account = [answer(200, '{"isLoggedIn":true,"username":"BunnyTester"}')];

describe('reading GOG answers', () => {
  it('reads the giveaway status', () => {
    expect(readGogStatus(signedOutStatus)).toEqual({ session: 'out' });
    expect(readGogStatus(answer(404, ''))).toEqual({ session: 'in', running: false, claimed: false });
    expect(readGogStatus(answer(200, '{"isClaimed":false}'))).toEqual({
      session: 'in',
      running: true,
      claimed: false,
    });
    expect(readGogStatus(answer(500, ''))).toMatchObject({ session: 'unknown' });
    expect(readGogStatus(answer(0, ''))).toMatchObject({ session: 'unknown' });
  });

  it('reads the claim answer', () => {
    expect(readGogClaim(answer(200, '{}'))).toBe('claimed');
    expect(readGogClaim(answer(200, '{"message":"Already claimed"}'))).toBe('already');
    expect(readGogClaim(answer(401, ''))).toBe('signed-out');
    expect(readGogClaim(answer(503, ''))).toBe('unreachable');
    expect(readGogClaim(answer(200, '{"message":"Something else"}'))).toBe('unexpected');
  });
});

describe('claimGogGiveaway', () => {
  it('claims the running giveaway and confirms it in the owned games', async () => {
    const { tab, used } = gogTab({
      [GOG_STATUS_URL]: [answer(200, '{"isClaimed":false}')],
      [GOG_ACCOUNT_URL]: account,
      [GOG_CLAIM_URL]: [answer(200, '{}')],
      [GOG_OWNED_URL]: [answer(200, `{"owned":[1,${GAME}]}`)],
    });
    expect(await claimGogGiveaway(tab, { storeOfferId: GAME }, NO_PACE, now)).toEqual({
      session: { state: 'in', account: 'BunnyTester' },
      outcome: { result: 'claimed', reason: null },
    });
    expect(used.filter((address) => address === GOG_CLAIM_URL)).toHaveLength(1);
    expect(tab.visits).toEqual([GOG_HOME_URL]);
  });

  it('counts the claim as unconfirmed before sending it', async () => {
    const { tab, used } = gogTab({
      [GOG_STATUS_URL]: [answer(200, '{"isClaimed":false}')],
      [GOG_ACCOUNT_URL]: account,
      [GOG_CLAIM_URL]: [answer(200, '{}')],
      [GOG_OWNED_URL]: [answer(200, `{"owned":[${GAME}]}`)],
    });
    let sentBefore: string[] | null = null;
    const hooks = { committing: () => (sentBefore = [...used]), captcha: () => {} };
    await claimGogGiveaway(tab, { storeOfferId: GAME }, NO_PACE, now, hooks);
    expect(sentBefore).not.toBeNull();
    expect(sentBefore).not.toContain(GOG_CLAIM_URL);
  });

  it('does not call a claim GOG never lists claimed', async () => {
    const { tab } = gogTab({
      [GOG_STATUS_URL]: [answer(200, '{"isClaimed":false}')],
      [GOG_ACCOUNT_URL]: account,
      [GOG_CLAIM_URL]: [answer(200, '{}')],
      [GOG_OWNED_URL]: [answer(200, '{"owned":[1]}')],
    });
    expect((await claimGogGiveaway(tab, { storeOfferId: GAME }, NO_PACE, now)).outcome).toEqual({
      result: 'failed',
      reason: 'unconfirmed',
    });
  });

  it('sends no claim when the account already has it', async () => {
    const { tab, used } = gogTab({
      [GOG_STATUS_URL]: [answer(200, '{"isClaimed":true}')],
      [GOG_ACCOUNT_URL]: account,
    });
    expect((await claimGogGiveaway(tab, { storeOfferId: GAME }, NO_PACE, now)).outcome).toEqual({
      result: 'owned',
      reason: null,
    });
    expect(used).not.toContain(GOG_CLAIM_URL);
  });

  it('takes "Already claimed" as owned', async () => {
    const { tab } = gogTab({
      [GOG_STATUS_URL]: [answer(200, '{"isClaimed":false}')],
      [GOG_ACCOUNT_URL]: account,
      [GOG_CLAIM_URL]: [answer(200, '{"message":"Already claimed"}')],
    });
    expect((await claimGogGiveaway(tab, { storeOfferId: GAME }, NO_PACE, now)).outcome).toEqual({
      result: 'owned',
      reason: null,
    });
  });

  it('sends no claim when the running giveaway is another game', async () => {
    const { tab, used } = gogTab({
      [GOG_STATUS_URL]: [answer(200, '{"isClaimed":false}')],
      [GOG_ACCOUNT_URL]: account,
    });
    expect((await claimGogGiveaway(tab, { storeOfferId: '42' }, NO_PACE, now)).outcome).toEqual({
      result: 'skipped',
      reason: 'not_running',
    });
    expect(used).not.toContain(GOG_CLAIM_URL);
  });

  it('sends no claim when no giveaway runs any more', async () => {
    const { tab, used } = gogTab(
      { [GOG_STATUS_URL]: [answer(404, '')], [GOG_ACCOUNT_URL]: account },
      homeWithout,
    );
    expect((await claimGogGiveaway(tab, { storeOfferId: GAME }, NO_PACE, now)).outcome).toEqual({
      result: 'skipped',
      reason: 'not_running',
    });
    expect(used).not.toContain(GOG_CLAIM_URL);
  });

  it('stops for the person when signed out, and sends nothing', async () => {
    const { tab, used } = gogTab({
      [GOG_STATUS_URL]: [signedOutStatus],
      [GOG_ACCOUNT_URL]: [signedOutAccount],
    });
    expect(await claimGogGiveaway(tab, { storeOfferId: GAME }, NO_PACE, now)).toEqual({
      session: { state: 'out' },
      outcome: null,
    });
    expect(used).toEqual([GOG_STATUS_URL]);
  });

  it('cannot tell the session when GOG does not answer, and sends nothing', async () => {
    const { tab, used } = gogTab({ [GOG_STATUS_URL]: [answer(502, '')] });
    const claim = await claimGogGiveaway(tab, { storeOfferId: GAME }, NO_PACE, now);
    expect(claim.session.state).toBe('unknown');
    expect(claim.outcome).toBeNull();
    expect(used).toEqual([GOG_STATUS_URL]);
  });

  it('stops at a verification page without asking anything', async () => {
    const tab = new FakePage({ [GOG_HOME_URL]: { html: page('verification-constructed.html') } });
    expect(await claimGogGiveaway(tab, { storeOfferId: GAME }, NO_PACE, now)).toEqual({
      session: { state: 'verification' },
      outcome: null,
    });
    expect(tab.calls).toEqual([]);
  });

  it('does not take the cookie list naming Cloudflare for a verification', async () => {
    // Seen on gog.com in Firefox: the cookie declaration lists Turnstile's cookie by its domain.
    const cookies =
      '<table><tr><td class="CookieDeclarationTableCell">cf.turnstile.u</td>' +
      '<td class="CookieDeclarationTableCell">challenges.cloudflare.com</td></tr></table>';
    const home = homeWithout.replace('</body>', `${cookies}</body>`);
    expect(isVerificationPage(home)).toBe(false);
    const tab = new FakePage(
      { [GOG_HOME_URL]: { html: home } },
      { pageFetch: (url: unknown) => (url === GOG_STATUS_URL ? answer(401, '') : answer(404, '')) },
    );
    expect(await checkGogSession(tab, NO_PACE)).toEqual({ state: 'out' });
  });

  it('reads a sign-out on the claim itself as the session ending', async () => {
    const { tab } = gogTab({
      [GOG_STATUS_URL]: [answer(200, '{"isClaimed":false}')],
      [GOG_ACCOUNT_URL]: account,
      [GOG_CLAIM_URL]: [answer(401, '')],
    });
    expect(await claimGogGiveaway(tab, { storeOfferId: GAME }, NO_PACE, now)).toEqual({
      session: { state: 'out' },
      outcome: null,
    });
  });

  it('checks the session alone, with the account name when GOG gives it', async () => {
    const { tab } = gogTab({ [GOG_STATUS_URL]: [answer(404, '')], [GOG_ACCOUNT_URL]: [signedOutAccount] });
    expect(await checkGogSession(tab, NO_PACE)).toEqual({ state: 'in', account: null });
  });
});
