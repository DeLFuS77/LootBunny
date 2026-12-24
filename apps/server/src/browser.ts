import { mkdirSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import type { StoreId } from '@lootbunny/core';
import {
  connectWhenReady,
  freePort,
  puppeteerConnect,
  type ClaimSession,
  type Connect,
} from './claim/driver';
import { firefoxLauncher } from './firefox';

/** What the web layer needs from the browser: one store at a time. */
export interface StoreBrowser {
  /** Opens a plain window for the person (signing in, passing a check). */
  open(store: StoreId, url: string): Promise<void>;
  /** Closes the person's window. A claim's browser is left alone: the claim closes it. */
  close(): Promise<void>;
  /** The store whose window the person has open. */
  current(): StoreId | null;
  /**
   * Shows a page in a plain window, with no control channel, until `stay` ends, then closes it.
   * Busy while anything is open.
   */
  visit(store: StoreId, url: string, stay: () => Promise<void>): Promise<void>;
  /** Opens the store's profile with a control channel, for a claim. Busy while anything is open. */
  openForClaim(store: StoreId, url: string): Promise<ClaimSession>;
  /** The store a claim is using the browser for. */
  claiming(): StoreId | null;
  /** Deletes the store's profile, and with it the session. Busy while any browser is open. */
  forget(store: StoreId): void;
}

/** Where a person signs in to each store. */
export const LOGIN_URLS: Record<StoreId, string> = {
  // Back to the store once signed in: the store starts its own session from the account's, and
  // passes Cloudflare, while the browser is still a plain one.
  epic: 'https://www.epicgames.com/id/login?redirectUrl=https%3A%2F%2Fstore.epicgames.com%2Fen-US%2F',
  steam: 'https://store.steampowered.com/login/',
  gog: 'https://www.gog.com/en',
  prime: 'https://gaming.amazon.com/home',
};

export interface LaunchRequest {
  profileDir: string;
  url: string;
  /** A loopback port for WebDriver BiDi, only when LootBunny claims. */
  remotePort?: number;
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
  private readonly connect: Connect;
  private readonly port: () => Promise<number>;
  private readonly connectMs: number;
  /** The store that holds the browser, from the moment it starts opening, and for what. */
  private active: { store: StoreId; ready: Promise<LaunchedBrowser>; claim: boolean } | null = null;

  constructor(opts: {
    configDir: string;
    launch?: Launcher;
    connect?: Connect;
    freePort?: () => Promise<number>;
    connectMs?: number;
  }) {
    this.configDir = opts.configDir;
    this.launch = opts.launch ?? firefoxLauncher;
    this.connect = opts.connect ?? puppeteerConnect;
    this.port = opts.freePort ?? freePort;
    this.connectMs = opts.connectMs ?? 20_000;
  }

  current(): StoreId | null {
    return this.active && !this.active.claim ? this.active.store : null;
  }

  claiming(): StoreId | null {
    return this.active?.claim ? this.active.store : null;
  }

  async open(store: StoreId, url: string): Promise<void> {
    if (this.active) {
      if (this.active.store !== store || this.active.claim) throw new BrowserBusyError(this.active.store);
      await this.active.ready;
      return;
    }
    await this.openPlain(store, url, false);
  }

  async visit(store: StoreId, url: string, stay: () => Promise<void>): Promise<void> {
    if (this.active) throw new BrowserBusyError(this.active.store);
    const { browser, release } = await this.openPlain(store, url, true);
    try {
      await stay();
    } finally {
      await browser.close().catch(() => {});
      release();
    }
  }

  /** Starts a plain window and holds the browser for it. The caller has checked that it is free. */
  private async openPlain(
    store: StoreId,
    url: string,
    claim: boolean,
  ): Promise<{ browser: LaunchedBrowser; release: () => void }> {
    const release = () => {
      if (this.active === mine) this.active = null;
    };
    const profileDir = join(this.configDir, 'browser', store);
    mkdirSync(profileDir, { recursive: true });
    const mine: { store: StoreId; ready: Promise<LaunchedBrowser>; claim: boolean } = {
      store,
      claim,
      ready: this.launch({ profileDir, url, onClosed: release }),
    };
    this.active = mine;
    try {
      return { browser: await mine.ready, release };
    } catch (error) {
      release();
      throw error;
    }
  }

  async openForClaim(store: StoreId, url: string): Promise<ClaimSession> {
    if (this.active) throw new BrowserBusyError(this.active.store);
    const profileDir = join(this.configDir, 'browser', store);
    mkdirSync(profileDir, { recursive: true });
    let resolveReady!: (browser: LaunchedBrowser) => void;
    let rejectReady!: (error: unknown) => void;
    const mine = {
      store,
      claim: true,
      ready: new Promise<LaunchedBrowser>((resolve, reject) => {
        resolveReady = resolve;
        rejectReady = reject;
      }),
    };
    mine.ready.catch(() => {});
    this.active = mine;
    const release = () => {
      if (this.active === mine) this.active = null;
    };

    let launched: LaunchedBrowser | null = null;
    try {
      const remotePort = await this.port();
      launched = await this.launch({ profileDir, url, remotePort, onClosed: release });
      resolveReady(launched);
      const remote = await connectWhenReady(this.connect, remotePort, {
        timeoutMs: this.connectMs,
        everyMs: 500,
      });
      const page = await remote.page().catch(async (error: unknown) => {
        await remote.disconnect().catch(() => {});
        throw error;
      });
      const browser = launched;
      let closed = false;
      return {
        page,
        async close() {
          if (closed) return;
          closed = true;
          try {
            await remote.disconnect().catch(() => {});
            await browser.close().catch(() => {});
          } finally {
            release();
          }
        },
      };
    } catch (error) {
      rejectReady(error);
      await launched?.close().catch(() => {});
      release();
      throw error;
    }
  }

  forget(store: StoreId): void {
    if (this.active) throw new BrowserBusyError(this.active.store);
    rmSync(join(this.configDir, 'browser', store), { recursive: true, force: true });
  }

  async close(): Promise<void> {
    const closing = this.active;
    if (!closing || closing.claim) return;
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
