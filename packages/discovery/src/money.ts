const SYMBOLS: Array<[RegExp, string]> = [
  [/US\$|\$/, 'USD'],
  [/€/, 'EUR'],
  [/£/, 'GBP'],
];

/**
 * Reads a price written for people ("4,99€", "$39.99", "1.299,00 €") into minor units.
 * Without a currency symbol, or without digits, it gives nothing rather than guess.
 */
export function parseMoney(text: string): { amount: number; currency: string } | null {
  const currency = SYMBOLS.find(([pattern]) => pattern.test(text))?.[1];
  const digits = text
    .match(/\d[\d.,\s]*/)?.[0]
    ?.replace(/\s/g, '')
    .replace(/[.,]+$/, '');
  if (!currency || !digits) return null;

  // The last separator followed by exactly two digits is the decimal one; any other is grouping.
  const decimal = digits.match(/[.,](\d{2})$/);
  const whole = (decimal ? digits.slice(0, -3) : digits).replace(/[.,]/g, '');
  if (!/^\d+$/.test(whole)) return null;
  return { amount: Number(whole) * 100 + (decimal ? Number(decimal[1]) : 0), currency };
}

const EURO_COUNTRIES = new Set(
  'AT BE CY DE EE ES FI FR GR HR IE IT LT LU LV MT NL PT SI SK AD MC SM VA ME XK'.split(' '),
);
const OTHER_CURRENCIES: Record<string, string> = { GB: 'GBP', US: 'USD', CH: 'CHF', PL: 'PLN', SE: 'SEK' };

/** The currency a store charges in a country, where it is known; null leaves the store to decide. */
export function currencyFor(country: string): string | null {
  return EURO_COUNTRIES.has(country) ? 'EUR' : (OTHER_CURRENCIES[country] ?? null);
}
