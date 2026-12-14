export const STORE_IDS = ['epic', 'steam', 'gog', 'prime'] as const;

export type StoreId = (typeof STORE_IDS)[number];

export function isStoreId(value: unknown): value is StoreId {
  return typeof value === 'string' && (STORE_IDS as readonly string[]).includes(value);
}
