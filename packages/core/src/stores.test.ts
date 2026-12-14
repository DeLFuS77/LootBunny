import { describe, expect, it } from 'vitest';
import { STORE_IDS, isStoreId } from './stores';

describe('store ids', () => {
  it('lists exactly the four supported stores', () => {
    expect([...STORE_IDS]).toEqual(['epic', 'steam', 'gog', 'prime']);
  });

  it('accepts a known store', () => {
    expect(isStoreId('epic')).toBe(true);
  });

  it('rejects unknown stores and non-strings', () => {
    expect(isStoreId('origin')).toBe(false);
    expect(isStoreId(3)).toBe(false);
  });
});
