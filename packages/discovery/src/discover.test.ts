import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { discover } from './discover';

const fixture = (name: string) => readFileSync(new URL(`../fixtures/${name}`, import.meta.url), 'utf8');
const now = new Date('2026-12-14T12:00:00Z');

type Route = (url: string) => Response | Promise<Response>;

/** A fetch that answers from saved files and records what was asked. */
function fakeFetch(routes: Record<string, Route>) {
  const asked: string[] = [];
  const impl = async (input: RequestInfo | URL) => {
    const url = String(input);
    asked.push(url);
    const match = Object.keys(routes).find((prefix) => url.startsWith(prefix));
    if (!match) return new Response('not found', { status: 404 });
    return routes[match]!(url);
  };
  return { fetch: impl as typeof fetch, asked };
}

const ok = (body: string) => () => new Response(body, { status: 200 });

const allStores = {
  'https://store-site-backend-static-ipv4.ak.epicgames.com/': ok(fixture('epic-free-games-constructed.json')),
  'https://store.steampowered.com/search/': ok(fixture('steam-search-free-constructed.json')),
  'https://www.gog.com/en/': ok(fixture('gog-home-giveaway-constructed.html')),
  'https://catalog.gog.com/': ok(fixture('gog-catalog-constructed.json')),
  'https://www.gamerpower.com/': ok(fixture('gamerpower-constructed.json')),
};

describe('discover', () => {
  it('reads every store and fills a missing price from GamerPower', async () => {
    const { fetch } = fakeFetch(allStores);
    const readings = await discover({ stores: ['epic', 'steam', 'gog', 'prime'], country: 'ES', fetch, now });

    expect(readings.map((reading) => [reading.store, reading.status])).toEqual([
      ['epic', 'ok'],
      ['steam', 'ok'],
      ['gog', 'ok'],
      ['prime', 'needs_browser'],
    ]);
    const epic = readings[0]!.offers[0]!;
    expect(epic.price).toEqual({ amount: 3999, currency: 'USD', source: 'gamerpower' });
    expect(readings[1]!.offers).toHaveLength(2);
    // Thornwick Hollow is in neither the catalog answer nor GamerPower's list: no price, no guess.
    expect(readings[2]!.offers[0]!.price).toBeNull();
  });

  it('asks Steam for the price when the search row has none', async () => {
    const search = JSON.parse(fixture('steam-search-free-constructed.json')) as { results_html: string };
    search.results_html = search.results_html.replace(
      /<div class="discount_original_price">[^<]*<\/div>/g,
      '',
    );
    const { fetch, asked } = fakeFetch({
      'https://store.steampowered.com/search/': ok(JSON.stringify(search)),
      'https://store.steampowered.com/api/appdetails': ok(fixture('steam-appdetails-constructed.json')),
      'https://www.gamerpower.com/': ok('[]'),
    });
    const [steam] = await discover({ stores: ['steam'], country: 'ES', fetch, now });
    expect(steam!.offers[0]!.price).toEqual({ amount: 499, currency: 'EUR', source: 'store' });
    expect(asked.filter((url) => url.includes('appdetails'))).toEqual([
      'https://store.steampowered.com/api/appdetails?appids=400001&cc=es&filters=price_overview',
    ]);
  });

  it('keeps going when one store is down', async () => {
    const { fetch, asked } = fakeFetch({
      ...allStores,
      'https://store.steampowered.com/search/': () => new Response('busy', { status: 503 }),
    });
    const readings = await discover({ stores: ['epic', 'steam'], country: 'ES', fetch, now });
    expect(readings.map((reading) => reading.status)).toEqual(['ok', 'unreachable']);
    // One retry, then it gives up.
    expect(asked.filter((url) => url.includes('/search/'))).toHaveLength(2);
  });

  it('treats a network failure as unreachable and a garbled answer as a change', async () => {
    const { fetch } = fakeFetch({
      'https://store-site-backend-static-ipv4.ak.epicgames.com/': () => {
        throw new TypeError('fetch failed');
      },
      'https://store.steampowered.com/search/': ok('<html>not json</html>'),
      'https://www.gamerpower.com/': ok('[]'),
    });
    const readings = await discover({ stores: ['epic', 'steam'], country: 'ES', fetch, now });
    expect(readings.map((reading) => reading.status)).toEqual(['unreachable', 'changed']);
  });

  it('never asks anything for Prime Gaming', async () => {
    const { fetch, asked } = fakeFetch(allStores);
    await discover({ stores: ['prime'], country: 'ES', fetch, now });
    expect(asked).toEqual([]);
  });

  it('still lists offers when GamerPower fails, just without its price', async () => {
    const { fetch } = fakeFetch({
      ...allStores,
      'https://www.gamerpower.com/': () => new Response('down', { status: 500 }),
    });
    const [epic] = await discover({ stores: ['epic'], country: 'ES', fetch, now });
    expect(epic!.status).toBe('ok');
    expect(epic!.offers[0]!.price).toBeNull();
  });

  it('only asks the stores it is given', async () => {
    const { fetch, asked } = fakeFetch(allStores);
    await discover({ stores: ['gog'], country: 'ES', fetch, now });
    expect(asked.some((url) => url.includes('epicgames') || url.includes('steampowered'))).toBe(false);
  });

  it('gives up on a request that takes too long', async () => {
    const slow = ((_: RequestInfo | URL, init?: RequestInit) =>
      new Promise((_resolve, reject) => {
        init?.signal?.addEventListener('abort', () => reject(new DOMException('timed out', 'TimeoutError')));
      })) as typeof fetch;
    const [epic] = await discover({ stores: ['epic'], country: 'ES', fetch: slow, now, timeoutMs: 20 });
    expect(epic!.status).toBe('unreachable');
  });
});
