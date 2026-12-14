import { createServer } from 'node:net';

/**
 * The one page a claim works in. Everything a claim does to a store goes through this, so the
 * claim code is tested against saved pages, and the store's own page sends every request.
 */
export interface StorePage {
  /** Opens the address and waits for the page to finish loading. */
  goto(url: string): Promise<void>;
  /** Where the page is now, after any redirect. */
  url(): Promise<string>;
  /** The page's current HTML. */
  html(): Promise<string>;
  /** Runs a self-contained function inside the page, as the page's own script. */
  evaluate<T, A extends unknown[]>(fn: (...args: A) => T | Promise<T>, ...args: A): Promise<T>;
}

/** A browser reached over WebDriver BiDi. */
export interface RemoteBrowser {
  page(): Promise<StorePage>;
  disconnect(): Promise<void>;
}

/** Reaches a Firefox that listens on this loopback port. Rejects while it is not listening yet. */
export type Connect = (port: number) => Promise<RemoteBrowser>;

/** A browser lent to a claim. close() always ends Firefox, whatever happened. */
export interface ClaimSession {
  page: StorePage;
  close(): Promise<void>;
}

/** A free port on the loopback interface, for Firefox's control channel. */
export function freePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const server = createServer();
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => {
      const address = server.address();
      const port = typeof address === 'object' && address ? address.port : 0;
      server.close(() => (port ? resolve(port) : reject(new Error('No free port.'))));
    });
  });
}

/** Tries to connect until Firefox listens, or the time is up. */
export async function connectWhenReady(
  connect: Connect,
  port: number,
  opts: { timeoutMs: number; everyMs: number; sleep?: (ms: number) => Promise<void> },
): Promise<RemoteBrowser> {
  const sleep = opts.sleep ?? ((ms: number) => new Promise<void>((done) => setTimeout(done, ms)));
  const deadline = Date.now() + opts.timeoutMs;
  let last: unknown;
  for (;;) {
    try {
      return await connect(port);
    } catch (error) {
      last = error;
    }
    if (Date.now() + opts.everyMs > deadline) break;
    await sleep(opts.everyMs);
  }
  const why = last instanceof Error ? last.message : String(last);
  throw new Error(`Firefox did not open its control channel in time: ${why}`);
}

/** The real connection, through puppeteer-core. Loaded only when a claim runs. */
export const puppeteerConnect: Connect = async (port) => {
  const { default: puppeteer } = await import('puppeteer-core');
  const browser = await puppeteer.connect({
    browserWSEndpoint: `ws://127.0.0.1:${port}/session`,
    protocol: 'webDriverBiDi',
    defaultViewport: null,
  });
  return {
    async page() {
      const pages = await browser.pages();
      const page = pages[0] ?? (await browser.newPage());
      return {
        async goto(url) {
          await page.goto(url, { waitUntil: 'load', timeout: 60_000 });
        },
        async url() {
          return page.url();
        },
        async html() {
          return page.content();
        },
        async evaluate(fn, ...args) {
          return (await page.evaluate(fn as never, ...(args as unknown as never[]))) as never;
        },
      };
    },
    async disconnect() {
      await browser.disconnect();
    },
  };
};
