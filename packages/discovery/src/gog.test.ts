import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { GOG_HOME_URL, gogCatalogUrl, parseGogCatalogPrice, parseGogHome } from './gog';

const text = (name: string) => readFileSync(new URL(`../fixtures/${name}`, import.meta.url), 'utf8');
const before = new Date('2026-12-14T12:00:00Z');

function page(state: object): string {
  return `<html><script id="gogcom-store-state" type="application/json">${JSON.stringify(state)}</script></html>`;
}

describe('parseGogHome', () => {
  it('reads the real front page without a giveaway as empty and healthy', () => {
    expect(GOG_HOME_URL).toBe('https://www.gog.com/en/');
    expect(parseGogHome(text('gog-home-2026-12-14.html'), before)).toEqual({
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
        storeOfferId: '1979865595',
        title: 'Dead Age 2',
        url: 'https://www.gog.com/en/game/dead_age_2',
        coverUrl: 'https://images.gog-statics.com/11df9d69.png',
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
    expect(gogCatalogUrl('Dead Age 2', 'ES')).toBe(
      'https://catalog.gog.com/v1/catalog?limit=20&query=like%3ADead+Age+2&productType=in%3Agame%2Cpack&countryCode=ES&locale=en-US&currencyCode=EUR',
    );
    expect(gogCatalogUrl('X', 'JP')).not.toContain('currencyCode');
  });

  it('reads the base price of the game with exactly that title', () => {
    const json: unknown = JSON.parse(text('gog-catalog-2026-12-14.json'));
    expect(parseGogCatalogPrice(json, 'Reigns: The Witcher')).toEqual({
      amount: 599,
      currency: 'EUR',
      source: 'store',
    });
    expect(parseGogCatalogPrice(json, 'Reigns')).toBeNull();
    expect(parseGogCatalogPrice({}, 'Reigns: The Witcher')).toBeNull();
  });
});
