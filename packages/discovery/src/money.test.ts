import { describe, expect, it } from 'vitest';
import { parseMoney } from './money';

describe('parseMoney', () => {
  it('reads euro amounts written the Spanish way', () => {
    expect(parseMoney('4,99€')).toEqual({ amount: 499, currency: 'EUR' });
    expect(parseMoney('1.299,00 €')).toEqual({ amount: 129900, currency: 'EUR' });
  });

  it('reads dollar amounts', () => {
    expect(parseMoney('$39.99')).toEqual({ amount: 3999, currency: 'USD' });
    expect(parseMoney('US$ 5')).toEqual({ amount: 500, currency: 'USD' });
    expect(parseMoney('$1,299.50')).toEqual({ amount: 129950, currency: 'USD' });
  });

  it('ignores punctuation that follows the price', () => {
    expect(parseMoney('$9.99.')).toEqual({ amount: 999, currency: 'USD' });
    expect(parseMoney('4,99 €, then free')).toEqual({ amount: 499, currency: 'EUR' });
  });

  it('reads pounds', () => {
    expect(parseMoney('£12.49')).toEqual({ amount: 1249, currency: 'GBP' });
  });

  it('gives nothing for text that is not a price', () => {
    expect(parseMoney('Free')).toBeNull();
    expect(parseMoney('N/A')).toBeNull();
    expect(parseMoney('')).toBeNull();
    expect(parseMoney('12,99')).toBeNull();
  });
});
