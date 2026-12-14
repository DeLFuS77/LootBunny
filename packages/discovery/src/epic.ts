// Parts of this file (how a product's page slug is chosen, and bundles getting their own path) derive
// from "Free Game Claimer" by spin311 (https://github.com/spin311/epic-free-games-claim), GPL-3.0.

import { asDate, asRecord, asString } from './read';
import type { DiscoveredOffer, Price, StoreReading } from './types';

const STORE = 'https://store.epicgames.com';

/** Epic's public list of weekly free games. Answers without a session or a browser. */
export function epicFreeGamesUrl(country: string): string {
  return `https://store-site-backend-static-ipv4.ak.epicgames.com/freeGamesPromotions?locale=en-US&country=${country}&allowCountries=${country}`;
}

function records(value: unknown): Record<string, unknown>[] {
  return Array.isArray(value) ? value.map(asRecord).filter((entry) => entry !== null) : [];
}

/** "cardpocalypse/home" and "/cardpocalypse/" both mean "cardpocalypse"; "[]" means none. */
function cleanSlug(raw: unknown): string | null {
  const slug = asString(raw)
    ?.replace(/^\/+|\/+$/g, '')
    .split('/')[0];
  return slug && slug !== '[]' ? slug : null;
}

function pageSlug(element: Record<string, unknown>): string | null {
  const mapped = [
    ...records(asRecord(element.catalogNs)?.mappings).map((mapping) => mapping.pageSlug),
    ...records(element.offerMappings).map((mapping) => mapping.pageSlug),
    element.productSlug,
  ];
  for (const candidate of mapped) {
    const slug = cleanSlug(candidate);
    if (slug) return slug;
  }
  return null;
}

/** The promotion running at `now` that makes the game free, if any. */
function freeWindow(element: Record<string, unknown>, now: Date): { start: Date; end: Date } | null {
  const groups = records(asRecord(element.promotions)?.promotionalOffers);
  for (const offer of groups.flatMap((group) => records(group.promotionalOffers))) {
    const start = asDate(offer.startDate);
    const end = asDate(offer.endDate);
    const percentage = asRecord(offer.discountSetting)?.discountPercentage;
    if (start && end && percentage === 0 && start <= now && now < end) return { start, end };
  }
  return null;
}

function storePrice(element: Record<string, unknown>): Price | null {
  const total = asRecord(asRecord(element.price)?.totalPrice);
  const original = total?.originalPrice;
  const currency = asString(total?.currencyCode);
  if (typeof original !== 'number' || original <= 0 || !currency) return null;
  const decimals = asRecord(total?.currencyInfo)?.decimals;
  const shift = typeof decimals === 'number' ? 2 - decimals : 0;
  return { amount: Math.round(original * 10 ** shift), currency, source: 'store' };
}

function cover(element: Record<string, unknown>): string | null {
  const images = records(element.keyImages);
  for (const type of ['OfferImageTall', 'Thumbnail', 'OfferImageWide']) {
    const url = asString(images.find((image) => image.type === type)?.url);
    if (url) return url;
  }
  return null;
}

/** Reads the weekly free-games answer. Only games free at `now` count; announced ones do not. */
export function parseEpicFreeGames(json: unknown, now: Date): StoreReading {
  const elements = asRecord(asRecord(asRecord(asRecord(json)?.data)?.Catalog)?.searchStore)?.elements;
  if (!Array.isArray(elements)) {
    return {
      store: 'epic',
      status: 'changed',
      offers: [],
      detail: 'The free-games answer has no game list.',
    };
  }

  const offers: DiscoveredOffer[] = [];
  for (const element of records(elements)) {
    const window = freeWindow(element, now);
    const id = asString(element.id);
    const title = asString(element.title);
    if (!window || !id || !title) continue;

    const slug = pageSlug(element);
    const bundle = records(element.categories).some((category) => category.path === 'bundles');
    const type = asString(element.offerType);
    offers.push({
      store: 'epic',
      storeOfferId: id,
      title,
      url: slug ? `${STORE}/${bundle ? 'bundle' : 'p'}/${slug}` : `${STORE}/free-games`,
      coverUrl: cover(element),
      kind: type === 'ADD_ON' || type === 'DLC' ? 'addon' : 'game',
      startsAt: window.start,
      endsAt: window.end,
      price: storePrice(element),
      reviewPercent: null,
    });
  }
  return { store: 'epic', status: 'ok', offers };
}
