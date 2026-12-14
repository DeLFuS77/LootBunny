// Live, signed-out check of the store readers against the real stores. Kept out of `npm test`
// because it needs the network: run it with `npm run live`. It passes whether or not anything is
// free today, and fails when a store stops answering in the shape its reader knows.
import { describe, expect, it } from 'vitest';
import { discover } from '../src/discover';
import { GAMERPOWER_URL, parseGamerPower } from '../src/gamerpower';

const COUNTRY = process.env.LOOTBUNNY_LIVE_COUNTRY ?? 'ES';
const USER_AGENT = 'LootBunny/0.1';

describe('stores, signed out', () => {
  it('each store answers in the shape its reader knows', async () => {
    const readings = await discover({
      stores: ['epic', 'steam', 'gog', 'prime'],
      country: COUNTRY,
      fetch,
      now: new Date(),
      userAgent: USER_AGENT,
    });
    for (const reading of readings) {
      const offers = reading.offers.map((offer) => ({
        title: offer.title,
        ends: offer.endsAt?.toISOString() ?? null,
        price: offer.price,
        url: offer.url,
      }));
      console.log(reading.store, reading.status, reading.detail ?? '', JSON.stringify(offers));
    }
    expect(readings.map((reading) => [reading.store, reading.status])).toEqual([
      ['epic', 'ok'],
      ['steam', 'ok'],
      ['gog', 'ok'],
      ['prime', 'needs_browser'],
    ]);
  }, 60_000);

  it('GamerPower answers with a list of giveaways', async () => {
    const response = await fetch(GAMERPOWER_URL, { headers: { 'user-agent': USER_AGENT } });
    expect(response.status).toBe(200);
    expect(parseGamerPower(await response.json()).length).toBeGreaterThan(0);
  }, 30_000);
});
