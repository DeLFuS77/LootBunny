import type { StoreId } from '@lootbunny/core';

/** What the web layer needs from the browser: one store at a time. */
export interface StoreBrowser {
  open(store: StoreId, url: string): Promise<void>;
  close(): Promise<void>;
  current(): StoreId | null;
}
