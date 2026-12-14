import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import type { StoreId } from '@lootbunny/core';
import { firefoxLauncher } from './firefox';

/** What the web layer needs from the browser: one store at a time. */
export interface StoreBrowser {
  open(store: StoreId, url: string): Promise<void>;
  close(): Promise<void>;
  current(): StoreId | null;
}

/** Where a person signs in to each store. */
export const LOGIN_URLS: Record<StoreId, string> = {
  epic: 'https://www.epicgames.com/id/login',
  steam: 'https://store.steampowered.com/login/',
  gog: 'https://www.gog.com/en',
  prime: 'https://gaming.amazon.com/home',
};

export interface LaunchRequest {
  profileDir: string;
  url: string;
  /** Called when the window goes away without close() being asked for. */
  onClosed: () => void;
}

export interface LaunchedBrowser {
  close(): Promise<void>;
}

/** Starts a browser window. Tests replace it; the real one is a plain Firefox (see firefox.ts). */
export type Launcher = (request: LaunchRequest) => Promise<LaunchedBrowser>;

export class BrowserBusyError extends Error {
  constructor(readonly store: StoreId) {
    super(`The browser is in use by ${store}.`);
    this.name = 'BrowserBusyError';
  }
}

/**
 * One store browser at a time, each store with its own persistent profile, so the session a
 * person starts by hand survives restarts. No passwords pass through here.
 */
export class BrowserManager implements StoreBrowser {
  private readonly configDir: string;
  private readonly launch: Launcher;
  /** The store that holds the browser, from the moment it starts opening. */
  private active: { store: StoreId; ready: Promise<LaunchedBrowser> } | null = null;

  constructor(opts: { configDir: string; launch?: Launcher }) {
    this.configDir = opts.configDir;
    this.launch = opts.launch ?? firefoxLauncher;
  }

  current(): StoreId | null {
    return this.active?.store ?? null;
  }

  async open(store: StoreId, url: string): Promise<void> {
    if (this.active) {
      if (this.active.store !== store) throw new BrowserBusyError(this.active.store);
      await this.active.ready;
      return;
    }
    const profileDir = join(this.configDir, 'browser', store);
    mkdirSync(profileDir, { recursive: true });
    const mine: { store: StoreId; ready: Promise<LaunchedBrowser> } = {
      store,
      ready: this.launch({
        profileDir,
        url,
        onClosed: () => {
          if (this.active === mine) this.active = null;
        },
      }),
    };
    this.active = mine;
    try {
      await mine.ready;
    } catch (error) {
      if (this.active === mine) this.active = null;
      throw error;
    }
  }

  async close(): Promise<void> {
    const closing = this.active;
    if (!closing) return;
    try {
      const browser = await closing.ready;
      await browser.close();
    } catch {
      // It never started or is already gone: either way there is nothing left to close.
    } finally {
      if (this.active === closing) this.active = null;
    }
  }
}
