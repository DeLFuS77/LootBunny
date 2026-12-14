// Reading the giveaway from the front page's embedded store state (finding the page's section list,
// then the GIVEAWAY_SECTION entry and its product) derives from "Free Game Claimer" by spin311
// (https://github.com/spin311/epic-free-games-claim), GPL-3.0.

import { currencyFor } from './money';
import { asDate, asRecord, asString, normaliseTitle } from './read';
import type { Price, StoreReading } from './types';

/** GOG's front page. Answers without a session and embeds its sections as JSON. */
export const GOG_HOME_URL = 'https://www.gog.com/en/';

const STATE = /<script id="gogcom-store-state" type="application\/json">([\s\S]*?)<\/script>/;

const changed = (detail: string): StoreReading => ({ store: 'gog', status: 'changed', offers: [], detail });

/** An entry's key without its query string ("sections.gog/v1/pages/2f?countryCode=ES" → "…/pages/2f"). */
const keyPath = (key: string) => key.split('?', 1)[0] ?? key;

export function parseGogHome(html: string, now: Date): StoreReading {
  const match = STATE.exec(html);
  if (!match?.[1]) return changed('The front page has no store state.');
  let state: Record<string, unknown> | null;
  try {
    state = asRecord(JSON.parse(match[1]));
  } catch {
    return changed('The front page store state is not valid JSON.');
  }
  if (!state) return changed('The front page store state is empty.');

  const pageKey = Object.keys(state).find((key) => /\/v1\/pages\/[^/]+$/.test(keyPath(key)));
  const sections = pageKey ? asRecord(asRecord(state[pageKey])?.body)?.sections : null;
  if (!Array.isArray(sections)) return changed('The front page lists no sections.');

  const giveaway = sections.map(asRecord).find((section) => section?.sectionType === 'GIVEAWAY_SECTION');
  const sectionId = asString(giveaway?.sectionId);
  if (!sectionId) return { store: 'gog', status: 'ok', offers: [] };

  const sectionKey = Object.keys(state).find((key) => keyPath(key).endsWith(`/sections/${sectionId}`));
  const properties = sectionKey ? asRecord(asRecord(asRecord(state[sectionKey])?.body)?.properties) : null;
  if (!properties) return changed('The front page lists a giveaway without its data.');

  const product = asRecord(properties.product);
  const endsAt = asDate(properties.endDate);
  const slug = asString(product?.slug);
  const title = asString(product?.title);
  if (!product || !title || (endsAt && endsAt <= now)) return { store: 'gog', status: 'ok', offers: [] };

  return {
    store: 'gog',
    status: 'ok',
    offers: [
      {
        store: 'gog',
        storeOfferId: asString(product.id) ?? slug ?? title,
        title,
        url: slug ? `https://www.gog.com/en/game/${slug}` : GOG_HOME_URL,
        coverUrl:
          asString(product.coverVertical) ?? asString(product.coverHorizontal) ?? asString(product.image),
        kind: 'game',
        startsAt: null,
        endsAt,
        price: null,
        reviewPercent: null,
      },
    ],
  };
}

/** GOG's public catalog, searched by title, priced for the country. */
export function gogCatalogUrl(title: string, country: string): string {
  const params = new URLSearchParams({
    limit: '20',
    query: `like:${title}`,
    productType: 'in:game,pack',
    countryCode: country,
    locale: 'en-US',
  });
  const currency = currencyFor(country);
  if (currency) params.set('currencyCode', currency);
  return `https://catalog.gog.com/v1/catalog?${params}`;
}

/** The base (undiscounted) price of the catalog product whose title is exactly this one. */
export function parseGogCatalogPrice(json: unknown, title: string): Price | null {
  const products = asRecord(json)?.products;
  if (!Array.isArray(products)) return null;
  const wanted = normaliseTitle(title);
  const product = products
    .map(asRecord)
    .find((entry) => normaliseTitle(asString(entry?.title) ?? '') === wanted);
  const base = asRecord(asRecord(product?.price)?.baseMoney);
  const amount = Number(base?.amount);
  const currency = asString(base?.currency);
  if (!currency || !Number.isFinite(amount) || amount <= 0) return null;
  return { amount: Math.round(amount * 100), currency, source: 'store' };
}
