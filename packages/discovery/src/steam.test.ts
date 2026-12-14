import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { parseSteamPrice, parseSteamSearch, steamPriceUrl, steamSearchUrl } from './steam';

const fixture = (name: string): unknown =>
  JSON.parse(readFileSync(new URL(`../fixtures/${name}`, import.meta.url), 'utf8'));

describe('steam urls', () => {
  it('search for paid games that are free now, priced for the chosen country', () => {
    expect(steamSearchUrl('ES')).toBe(
      'https://store.steampowered.com/search/results/?sort_by=Price_ASC&maxprice=free&category1=998&specials=1&ndl=1&cc=es&l=english&infinite=1',
    );
    expect(steamPriceUrl('400001', 'ES')).toBe(
      'https://store.steampowered.com/api/appdetails?appids=400001&cc=es&filters=price_overview',
    );
  });
});

describe('parseSteamSearch', () => {
  it('reads an answer with nothing free as an empty, healthy reading', () => {
    expect(parseSteamSearch(fixture('steam-search-empty-constructed.json'))).toEqual({
      store: 'steam',
      status: 'ok',
      offers: [],
    });
  });

  it('ignores games that are only partly discounted', () => {
    expect(parseSteamSearch(fixture('steam-search-paid-constructed.json'))).toMatchObject({
      status: 'ok',
      offers: [],
    });
  });

  it('lists games and packages that are free, with their price, score and a clean link', () => {
    const reading = parseSteamSearch(fixture('steam-search-free-constructed.json'));
    expect(reading.status).toBe('ok');
    expect(reading.offers).toEqual([
      {
        store: 'steam',
        storeOfferId: 'app/400001',
        title: 'Lantern Row',
        url: 'https://store.steampowered.com/app/400001/Lantern_Row/',
        coverUrl:
          'https://shared.fastly.steamstatic.com/store_item_assets/steam/apps/400001/library_600x900.jpg',
        kind: 'game',
        startsAt: null,
        endsAt: null,
        price: { amount: 499, currency: 'EUR', source: 'store' },
        reviewPercent: 92,
      },
      expect.objectContaining({
        storeOfferId: 'sub/500001',
        title: 'Moss & Marrow Pack',
        url: 'https://store.steampowered.com/sub/500001/',
        reviewPercent: 88,
        price: { amount: 499, currency: 'EUR', source: 'store' },
      }),
    ]);
    expect(reading.offers[1]?.coverUrl).toMatch(/subs\/500001\/.*capsule_231x87\.jpg/);
  });

  it('says the store changed when the answer is not the search result', () => {
    expect(parseSteamSearch({ success: 1 }).status).toBe('changed');
    expect(parseSteamSearch({ results_html: '' }).status).toBe('changed');
    expect(parseSteamSearch(null).status).toBe('changed');
  });

  it('says the store changed when it counts results but no row can be read', () => {
    expect(parseSteamSearch({ results_html: '<div>new layout</div>', total_count: 3 }).status).toBe(
      'changed',
    );
  });
});

describe('parseSteamPrice', () => {
  it('reads the regular price from the app details', () => {
    expect(parseSteamPrice(fixture('steam-appdetails-constructed.json'), '400001')).toEqual({
      amount: 499,
      currency: 'EUR',
      source: 'store',
    });
  });

  it('gives nothing for an unknown app or a free one', () => {
    expect(parseSteamPrice({ '1': { success: false } }, '1')).toBeNull();
    expect(parseSteamPrice({ '2': { success: true, data: [] } }, '2')).toBeNull();
  });
});
