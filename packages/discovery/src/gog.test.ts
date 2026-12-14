import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { GOG_HOME_URL, gogCatalogUrl, parseGogCatalogPrice, parseGogHome } from './gog';

const text = (name: string) => readFileSync(new URL(`../fixtures/${name}`, import.meta.url), 'utf8');
const before = new Date('2026-12-14T12:00:00Z');

function page(state: object): string {
  return `<html><script id="gogcom-store-state" type="application/json">${JSON.stringify(state)}</script></html>`;
}

describe('parseGogHome', () => {
  it('reads the front page without a giveaway as empty and healthy', () => {
    expect(GOG_HOME_URL).toBe('https://www.gog.com/en/');
    expect(parseGogHome(text('gog-home-constructed.html'), before)).toEqual({
      store: 'gog',
      status: 'ok',
      offers: [],
    });
  });

  it('reads a running giveaway', () => {
    const reading = parseGogHome(text('gog-home-giveaway-constructed.html'), before);
    expect(reading.status).toBe('ok');
    expect(reading.offers).toEqual([
      {
        store: 'gog',
        storeOfferId: '1900000001',
        title: 'Thornwick Hollow',
        url: 'https://www.gog.com/en/game/thornwick_hollow',
        coverUrl: 'https://images.gog-statics.com/thornwick_hollow.png',
        kind: 'game',
        startsAt: null,
        endsAt: new Date('2026-12-16T14:00:59.000Z'),
        price: null,
        reviewPercent: null,
      },
    ]);
  });

  it('drops a giveaway that has ended', () => {
    const reading = parseGogHome(
      text('gog-home-giveaway-constructed.html'),
      new Date('2026-12-17T00:00:00Z'),
    );
    expect(reading).toMatchObject({ status: 'ok', offers: [] });
  });

  it('says the store changed when the page has no store state or no sections', () => {
    expect(parseGogHome('<html>new layout</html>', before).status).toBe('changed');
    expect(parseGogHome(page({ other: {} }), before).status).toBe('changed');
    expect(
      parseGogHome('<script id="gogcom-store-state" type="application/json">{broken</script>', before).status,
    ).toBe('changed');
  });

  it('says the store changed when a listed giveaway section has no data', () => {
    const html = page({
      'sections.gog/v1/pages/2f?countryCode=ES': {
        status: 200,
        body: { sections: [{ sectionId: 'g1', sectionType: 'GIVEAWAY_SECTION' }] },
      },
    });
    expect(parseGogHome(html, before).status).toBe('changed');
  });
});

describe('GOG catalog price', () => {
  it('builds a title search in the country currency', () => {
    expect(gogCatalogUrl('Thornwick Hollow', 'ES')).toBe(
      'https://catalog.gog.com/v1/catalog?limit=20&query=like%3AThornwick+Hollow&productType=in%3Agame%2Cpack&countryCode=ES&locale=en-US&currencyCode=EUR',
    );
    expect(gogCatalogUrl('X', 'JP')).not.toContain('currencyCode');
  });

  it('reads the base price of the game with exactly that title', () => {
    const json: unknown = JSON.parse(text('gog-catalog-constructed.json'));
    expect(parseGogCatalogPrice(json, 'Ember Court: The Tides')).toEqual({
      amount: 599,
      currency: 'EUR',
      source: 'store',
    });
    expect(parseGogCatalogPrice(json, 'Ember Court')).toBeNull();
    expect(parseGogCatalogPrice({}, 'Ember Court: The Tides')).toBeNull();
  });
});
