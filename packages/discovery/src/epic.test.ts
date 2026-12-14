import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { epicFreeGamesUrl, parseEpicFreeGames } from './epic';

const saved = JSON.parse(
  readFileSync(new URL('../fixtures/epic-free-games-constructed.json', import.meta.url), 'utf8'),
) as { data: { Catalog: { searchStore: { elements: Array<Record<string, unknown>> } } } };

const during = new Date('2026-12-14T12:00:00Z');

describe('epicFreeGamesUrl', () => {
  it('asks for the chosen country', () => {
    expect(epicFreeGamesUrl('ES')).toBe(
      'https://store-site-backend-static-ipv4.ak.epicgames.com/freeGamesPromotions?locale=en-US&country=ES&allowCountries=ES',
    );
  });
});

describe('parseEpicFreeGames', () => {
  it("lists this week's free game from a saved answer", () => {
    const reading = parseEpicFreeGames(saved, during);
    expect(reading.status).toBe('ok');
    expect(reading.offers).toHaveLength(1);
    const [game] = reading.offers;
    expect(game).toMatchObject({
      store: 'epic',
      storeOfferId: '0f1e2d3c4b5a69788796a5b4c3d2e1f0',
      title: 'Copperleaf Chronicles Deluxe Edition',
      url: 'https://store.epicgames.com/p/copperleaf-chronicles--deluxe-edition',
      kind: 'game',
      price: null,
      reviewPercent: null,
    });
    expect(game?.startsAt?.toISOString()).toBe('2026-12-10T16:00:00.000Z');
    expect(game?.endsAt?.toISOString()).toBe('2026-12-17T16:00:00.000Z');
    expect(game?.coverUrl).toMatch(/^https:\/\/cdn1\.epicgames\.com\//);
  });

  it('leaves out games only announced for later', () => {
    const titles = parseEpicFreeGames(saved, during).offers.map((offer) => offer.title);
    expect(titles.some((title) => title.startsWith('Saltwind Keep'))).toBe(false);
  });

  it('gives an empty reading once the giveaway is over', () => {
    const reading = parseEpicFreeGames(saved, new Date('2026-12-18T12:00:00Z'));
    expect(reading).toMatchObject({ status: 'ok', offers: [] });
  });

  it('says the store changed when the game list is missing', () => {
    expect(parseEpicFreeGames({ data: { Catalog: {} } }, during).status).toBe('changed');
    expect(parseEpicFreeGames('nonsense', during).status).toBe('changed');
  });

  it("keeps Epic's own price when it gives one", () => {
    const copy = structuredClone(saved);
    const element = copy.data.Catalog.searchStore.elements[1] as { price: { totalPrice: object } };
    element.price.totalPrice = { originalPrice: 2499, currencyCode: 'EUR', currencyInfo: { decimals: 2 } };
    const [game] = parseEpicFreeGames(copy, during).offers;
    expect(game?.price).toEqual({ amount: 2499, currency: 'EUR', source: 'store' });
  });

  it('marks add-ons and links bundles to their own page', () => {
    const copy = structuredClone(saved);
    const element = copy.data.Catalog.searchStore.elements[1] as Record<string, unknown>;
    element.offerType = 'ADD_ON';
    element.categories = [{ path: 'bundles' }];
    element.productSlug = 'some-pack/home';
    const [offer] = parseEpicFreeGames(copy, during).offers;
    expect(offer?.kind).toBe('addon');
    expect(offer?.url).toBe('https://store.epicgames.com/bundle/some-pack');
  });
});
