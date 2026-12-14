import { parseMoney } from './money';
import { asRecord } from './read';
import type { DiscoveredOffer, Price, StoreReading } from './types';

const STORE = 'https://store.steampowered.com';
const ASSETS = 'https://shared.fastly.steamstatic.com/store_item_assets/steam/apps';

/**
 * Steam's search for paid games whose price is 0 right now, in its JSON form. Answers without a
 * session; `total_count` tells "nothing free" apart from a changed page.
 */
export function steamSearchUrl(country: string): string {
  return `${STORE}/search/results/?sort_by=Price_ASC&maxprice=free&category1=998&specials=1&ndl=1&cc=${country.toLowerCase()}&l=english&infinite=1`;
}

export function steamPriceUrl(appId: string, country: string): string {
  return `${STORE}/api/appdetails?appids=${appId}&cc=${country.toLowerCase()}&filters=price_overview`;
}

function decodeEntities(text: string): string {
  return text
    .replace(/&quot;/g, '"')
    .replace(/&#39;|&apos;/g, "'")
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&#(\d+);/g, (_, code: string) => String.fromCodePoint(Number(code)))
    .replace(/&amp;/g, '&');
}

function readRow(row: string): DiscoveredOffer | null {
  const link = row.match(/^<a href="(https:\/\/store\.steampowered\.com\/(app|sub|bundle)\/(\d+)\/[^"?]*)/);
  const title = row.match(/<span class="title">([^<]*)<\/span>/)?.[1];
  if (!link || !title) return null;
  const [, url, type, id] = link as unknown as [string, string, string, string];

  // Free means a full discount down to nothing; anything else in the list is not ours.
  const discount = row.match(/data-discount="(\d+)"/)?.[1];
  const final = row.match(/data-price-final="(\d+)"/)?.[1];
  if (discount !== '100' || final !== '0') return null;

  const original = row.match(/<div class="discount_original_price">([^<]*)<\/div>/)?.[1];
  const money = original ? parseMoney(decodeEntities(original)) : null;
  const review = row.match(/(\d{1,3})% of the [\d,.]+ user reviews/)?.[1];
  const capsule = row.match(/<div class="search_capsule"><img src="([^"]+)"/)?.[1];

  return {
    store: 'steam',
    storeOfferId: `${type}/${id}`,
    title: decodeEntities(title).trim(),
    url,
    coverUrl: type === 'app' ? `${ASSETS}/${id}/library_600x900.jpg` : (capsule ?? null),
    kind: 'game',
    startsAt: null,
    endsAt: null,
    price: money ? { ...money, source: 'store' } : null,
    reviewPercent: review ? Number(review) : null,
  };
}

export function parseSteamSearch(json: unknown): StoreReading {
  const answer = asRecord(json);
  const html = answer?.results_html;
  const count = answer?.total_count;
  if (typeof html !== 'string' || typeof count !== 'number') {
    return { store: 'steam', status: 'changed', offers: [], detail: 'The search answer has no result list.' };
  }

  const rows = html.split(/(?=<a href="https:\/\/store\.steampowered\.com\/)/).slice(1);
  if (count > 0 && rows.length === 0) {
    return { store: 'steam', status: 'changed', offers: [], detail: 'The search result rows have changed.' };
  }
  const offers = rows.map(readRow).filter((offer) => offer !== null);
  return { store: 'steam', status: 'ok', offers };
}

/** The regular price from Steam's app details, when the app has one. */
export function parseSteamPrice(json: unknown, appId: string): Price | null {
  const overview = asRecord(asRecord(asRecord(asRecord(json)?.[appId])?.data)?.price_overview);
  const amount = overview?.initial;
  const currency = overview?.currency;
  if (typeof amount !== 'number' || amount <= 0 || typeof currency !== 'string') return null;
  return { amount, currency, source: 'store' };
}
