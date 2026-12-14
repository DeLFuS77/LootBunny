import type { StoreId } from '@lootbunny/core';
import { epicFreeGamesUrl, parseEpicFreeGames } from './epic';
import { GAMERPOWER_URL, findWorth, parseGamerPower } from './gamerpower';
import { GOG_HOME_URL, gogCatalogUrl, parseGogCatalogPrice, parseGogHome } from './gog';
import { parseSteamPrice, parseSteamSearch, steamPriceUrl, steamSearchUrl } from './steam';
import type { DiscoveredOffer, StoreReading } from './types';

export interface DiscoverOptions {
  stores: readonly StoreId[];
  /** Two-letter country the prices are asked for, like ES. */
  country: string;
  fetch: typeof fetch;
  now: Date;
  /** Per request. One retry follows a failed request. */
  timeoutMs?: number;
  /** Sent where the runtime allows it (a server can, a browser extension cannot). */
  userAgent?: string;
}

class Unreachable extends Error {}

type Get = (url: string, accept?: string) => Promise<string>;

function makeGet(options: DiscoverOptions): Get {
  const timeoutMs = options.timeoutMs ?? 15_000;
  const once = async (url: string, accept: string) => {
    const headers: Record<string, string> = { accept };
    if (options.userAgent) headers['user-agent'] = options.userAgent;
    let response: Response;
    try {
      response = await options.fetch(url, { headers, signal: AbortSignal.timeout(timeoutMs) });
    } catch (error) {
      throw new Unreachable(`No answer from ${new URL(url).host}: ${(error as Error).message}`);
    }
    if (!response.ok) throw new Unreachable(`${new URL(url).host} answered ${response.status}.`);
    return response.text();
  };
  return async (url, accept = 'application/json') => {
    try {
      return await once(url, accept);
    } catch (error) {
      if (!(error instanceof Unreachable)) throw error;
      return once(url, accept);
    }
  };
}

function parseJson(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    return undefined;
  }
}

/** Fills prices one offer at a time; a failed price request leaves that price empty. */
async function fillPrices(offers: DiscoveredOffer[], lookup: (offer: DiscoveredOffer) => Promise<void>) {
  for (const offer of offers) {
    if (offer.price) continue;
    try {
      await lookup(offer);
    } catch {
      // A missing price is not worth failing the reading for.
    }
  }
}

async function readStore(store: StoreId, get: Get, options: DiscoverOptions): Promise<StoreReading> {
  const { country, now } = options;
  switch (store) {
    case 'epic':
      return parseEpicFreeGames(parseJson(await get(epicFreeGamesUrl(country))), now);
    case 'steam': {
      const reading = parseSteamSearch(parseJson(await get(steamSearchUrl(country))));
      await fillPrices(reading.offers, async (offer) => {
        const [type, id] = offer.storeOfferId.split('/');
        if (type !== 'app' || !id) return;
        offer.price = parseSteamPrice(parseJson(await get(steamPriceUrl(id, country))), id);
      });
      return reading;
    }
    case 'gog': {
      const reading = parseGogHome(await get(GOG_HOME_URL, 'text/html'), now);
      await fillPrices(reading.offers, async (offer) => {
        offer.price = parseGogCatalogPrice(
          parseJson(await get(gogCatalogUrl(offer.title, country))),
          offer.title,
        );
      });
      return reading;
    }
    case 'prime':
      // Amazon lists Prime Gaming's games only to its own pages in a real browser.
      return {
        store,
        status: 'needs_browser',
        offers: [],
        detail: 'Prime Gaming can only be read from a browser.',
      };
  }
}

/**
 * Reads the given stores at once, without a session. One store failing does not stop the others.
 * Offers still without a price get GamerPower's, asked once for the whole round.
 */
export async function discover(options: DiscoverOptions): Promise<StoreReading[]> {
  const get = makeGet(options);
  const readings = await Promise.all(
    options.stores.map(async (store): Promise<StoreReading> => {
      try {
        return await readStore(store, get, options);
      } catch (error) {
        if (error instanceof Unreachable)
          return { store, status: 'unreachable', offers: [], detail: error.message };
        throw error;
      }
    }),
  );

  const unpriced = readings.flatMap((reading) => reading.offers).filter((offer) => !offer.price);
  if (unpriced.length > 0) {
    try {
      const entries = parseGamerPower(parseJson(await get(GAMERPOWER_URL)));
      for (const offer of unpriced) offer.price = findWorth(entries, offer.store, offer.title);
    } catch (error) {
      if (!(error instanceof Unreachable)) throw error;
    }
  }
  return readings;
}
