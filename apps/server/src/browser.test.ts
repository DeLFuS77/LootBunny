import { existsSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { buildApp } from './app';
import { BrowserBusyError, BrowserManager, LOGIN_URLS, type Launcher } from './browser';
import { openDb } from './db';
import type { Connect, StorePage } from './claim/driver';
import { cookieFrom, tempDir } from './testing';

/** A launcher that opens nothing and remembers what it was asked. */
function fakeLauncher() {
  const launches: Array<{ profileDir: string; url: string }> = [];
  const windows: Array<{ closed: boolean; closedByUser: () => void }> = [];
  let failure: Error | null = null;
  let gate: Promise<void> | null = null;
  const launch: Launcher = async ({ profileDir, url, onClosed }) => {
    launches.push({ profileDir, url });
    if (gate) await gate;
    if (failure) throw failure;
    const window = { closed: false, closedByUser: onClosed };
    windows.push(window);
    return {
      close: async () => {
        window.closed = true;
      },
    };
  };
  return {
    launch,
    launches,
    windows,
    failWith: (error: Error | null) => {
      failure = error;
    },
    holdUntil: (promise: Promise<void>) => {
      gate = promise;
    },
  };
}

describe('BrowserManager', () => {
  it('opens a store with its own profile folder', async () => {
    const configDir = tempDir();
    const fake = fakeLauncher();
    const browser = new BrowserManager({ configDir, launch: fake.launch });
    expect(browser.current()).toBeNull();
    await browser.open('epic', 'https://example.test/login');
    expect(fake.launches).toEqual([
      { profileDir: join(configDir, 'browser', 'epic'), url: 'https://example.test/login' },
    ]);
    expect(existsSync(join(configDir, 'browser', 'epic'))).toBe(true);
    expect(browser.current()).toBe('epic');
  });

  it('refuses a second store while one is open, and names the one in use', async () => {
    const fake = fakeLauncher();
    const browser = new BrowserManager({ configDir: tempDir(), launch: fake.launch });
    await browser.open('epic', 'https://example.test/epic');
    const second = browser.open('steam', 'https://example.test/steam');
    await expect(second).rejects.toBeInstanceOf(BrowserBusyError);
    await expect(second).rejects.toMatchObject({ store: 'epic' });
    expect(fake.launches).toHaveLength(1);
    expect(browser.current()).toBe('epic');
  });

  it('refuses a second store while the first is still starting', async () => {
    const fake = fakeLauncher();
    let release = () => {};
    fake.holdUntil(new Promise<void>((resolve) => (release = resolve)));
    const browser = new BrowserManager({ configDir: tempDir(), launch: fake.launch });
    const first = browser.open('epic', 'https://example.test/epic');
    await expect(browser.open('steam', 'https://example.test/steam')).rejects.toMatchObject({
      store: 'epic',
    });
    release();
    await first;
    expect(fake.launches).toHaveLength(1);
  });

  it('does not open a second window when the same store is asked again', async () => {
    const fake = fakeLauncher();
    const browser = new BrowserManager({ configDir: tempDir(), launch: fake.launch });
    await browser.open('epic', 'https://example.test/epic');
    await browser.open('epic', 'https://example.test/epic');
    expect(fake.launches).toHaveLength(1);
  });

  it('opens another store once the first is closed', async () => {
    const fake = fakeLauncher();
    const browser = new BrowserManager({ configDir: tempDir(), launch: fake.launch });
    await browser.open('epic', 'https://example.test/epic');
    await browser.close();
    expect(fake.windows[0]?.closed).toBe(true);
    expect(browser.current()).toBeNull();
    await browser.open('steam', 'https://example.test/steam');
    expect(browser.current()).toBe('steam');
  });

  it('is free again when the browser fails to start', async () => {
    const fake = fakeLauncher();
    fake.failWith(new Error('no display'));
    const browser = new BrowserManager({ configDir: tempDir(), launch: fake.launch });
    await expect(browser.open('epic', 'https://example.test/epic')).rejects.toThrow('no display');
    expect(browser.current()).toBeNull();
    fake.failWith(null);
    await browser.open('steam', 'https://example.test/steam');
    expect(browser.current()).toBe('steam');
  });

  it('is free again when the window goes away by itself', async () => {
    const fake = fakeLauncher();
    const browser = new BrowserManager({ configDir: tempDir(), launch: fake.launch });
    await browser.open('epic', 'https://example.test/epic');
    fake.windows[0]?.closedByUser();
    expect(browser.current()).toBeNull();
  });

  it('closing with nothing open does nothing', async () => {
    const browser = new BrowserManager({ configDir: tempDir(), launch: fakeLauncher().launch });
    await expect(browser.close()).resolves.toBeUndefined();
  });
});

/** A control channel that answers after some failed tries, and remembers being let go. */
function fakeConnect(failures = 0) {
  const state = { tries: 0, ports: [] as number[], disconnected: 0 };
  const page: StorePage = {
    goto: async () => {},
    url: async () => 'https://example.test/',
    html: async () => '<html></html>',
    evaluate: async () => undefined as never,
    press: async () => false,
  };
  const connect: Connect = async (port) => {
    state.tries += 1;
    state.ports.push(port);
    if (state.tries <= failures) throw new Error('connection refused');
    return {
      page: async () => page,
      disconnect: async () => {
        state.disconnected += 1;
      },
    };
  };
  return { connect, state, page };
}

describe('BrowserManager for a claim', () => {
  const claimManager = (fake: ReturnType<typeof fakeLauncher>, connect: Connect, connectMs = 50) =>
    new BrowserManager({
      configDir: tempDir(),
      launch: fake.launch,
      connect,
      freePort: async () => 9411,
      connectMs,
    });

  it('opens the store profile with a loopback control port and hands over its page', async () => {
    const fake = fakeLauncher();
    const control = fakeConnect(2);
    const ports: Array<number | undefined> = [];
    const browser = new BrowserManager({
      configDir: tempDir(),
      launch: async (request) => {
        ports.push(request.remotePort);
        return fake.launch(request);
      },
      connect: control.connect,
      freePort: async () => 9411,
      connectMs: 5000,
    });
    const session = await browser.openForClaim('steam', 'https://store.steampowered.com/');
    expect(ports).toEqual([9411]);
    expect(control.state.ports).toEqual([9411, 9411, 9411]);
    expect(session.page).toBe(control.page);
    expect(browser.claiming()).toBe('steam');
    expect(browser.current()).toBeNull();
  });

  it('visits a page in a plain window, keeps the person out meanwhile, and closes it', async () => {
    const ports: Array<number | undefined> = [];
    const fake = fakeLauncher();
    const browser = new BrowserManager({
      configDir: tempDir(),
      launch: async (request) => {
        ports.push(request.remotePort);
        return fake.launch(request);
      },
    });
    await browser.visit('epic', 'https://example.test/login', async () => {
      expect(browser.claiming()).toBe('epic');
      expect(browser.current()).toBeNull();
      await expect(browser.open('epic', 'https://example.test/')).rejects.toBeInstanceOf(BrowserBusyError);
      expect(fake.windows[0]?.closed).toBe(false);
    });
    expect(ports).toEqual([undefined]);
    expect(fake.windows[0]?.closed).toBe(true);
    expect(browser.claiming()).toBeNull();
  });

  it('never visits in a window the person has open, and closes its own when the wait fails', async () => {
    const fake = fakeLauncher();
    const browser = claimManager(fake, fakeConnect().connect);
    await browser.open('epic', 'https://example.test/login');
    const visit = (stay: () => Promise<void>) => browser.visit('epic', 'https://example.test/', stay);
    await expect(visit(async () => {})).rejects.toBeInstanceOf(BrowserBusyError);
    expect(fake.windows[0]?.closed).toBe(false);
    await browser.close();
    await expect(visit(() => Promise.reject(new Error('stopped')))).rejects.toThrow('stopped');
    expect(fake.windows[1]?.closed).toBe(true);
    expect(browser.claiming()).toBeNull();
  });

  it('closes Firefox and frees the browser when the claim is done', async () => {
    const fake = fakeLauncher();
    const control = fakeConnect();
    const browser = claimManager(fake, control.connect);
    const session = await browser.openForClaim('gog', 'https://www.gog.com/en/');
    await session.close();
    expect(control.state.disconnected).toBe(1);
    expect(fake.windows[0]?.closed).toBe(true);
    expect(browser.claiming()).toBeNull();
  });

  it('closes Firefox when the control channel never answers', async () => {
    const fake = fakeLauncher();
    const browser = claimManager(fake, fakeConnect(1000).connect, 30);
    await expect(browser.openForClaim('steam', 'https://example.test/')).rejects.toThrow(
      'Firefox did not open its control channel in time',
    );
    expect(fake.windows[0]?.closed).toBe(true);
    expect(browser.claiming()).toBeNull();
  });

  it('is busy while the person has any store open, and never takes their window', async () => {
    const fake = fakeLauncher();
    const browser = claimManager(fake, fakeConnect().connect);
    await browser.open('steam', 'https://example.test/login');
    await expect(browser.openForClaim('steam', 'https://example.test/')).rejects.toBeInstanceOf(
      BrowserBusyError,
    );
    expect(fake.windows).toHaveLength(1);
    expect(fake.windows[0]?.closed).toBe(false);
  });

  it('keeps the person out while a claim runs, and the remote close leaves the claim alone', async () => {
    const fake = fakeLauncher();
    const browser = claimManager(fake, fakeConnect().connect);
    await browser.openForClaim('steam', 'https://example.test/');
    await expect(browser.open('steam', 'https://example.test/login')).rejects.toBeInstanceOf(
      BrowserBusyError,
    );
    await browser.close();
    expect(fake.windows[0]?.closed).toBe(false);
    expect(browser.claiming()).toBe('steam');
  });

  it('is free again when Firefox fails to start for a claim', async () => {
    const fake = fakeLauncher();
    fake.failWith(new Error('Firefox could not start'));
    const browser = claimManager(fake, fakeConnect().connect);
    await expect(browser.openForClaim('steam', 'https://example.test/')).rejects.toThrow(
      'Firefox could not start',
    );
    expect(browser.claiming()).toBeNull();
  });
});

describe('store routes', () => {
  async function harness() {
    const configDir = tempDir();
    const db = openDb(join(configDir, 'lootbunny.db'));
    const fake = fakeLauncher();
    const browser = new BrowserManager({ configDir, launch: fake.launch });
    const app = buildApp({
      autoRounds: false,
      db,
      config: { configDir, port: 0, vncHost: '127.0.0.1', vncPort: 1 },
      browser,
      logStream: { write: () => {} },
    });
    const setup = await app.inject({
      method: 'POST',
      url: '/api/auth/setup',
      payload: { password: 'correct horse battery' },
    });
    const cookies = { lb_session: cookieFrom(setup) };
    const post = (url: string) => app.inject({ method: 'POST', url, cookies });
    return { app, db, fake, browser, cookies, post, configDir };
  }

  it('need a session', async () => {
    const { app } = await harness();
    expect((await app.inject({ method: 'GET', url: '/api/stores' })).statusCode).toBe(401);
    expect((await app.inject({ method: 'POST', url: '/api/stores/epic/login' })).statusCode).toBe(401);
    expect((await app.inject({ method: 'POST', url: '/api/remote/close' })).statusCode).toBe(401);
  });

  it('list the four stores with their state', async () => {
    const { app, cookies, db } = await harness();
    db.prepare("UPDATE stores SET enabled = 0, state = 'needs_you' WHERE id = 'prime'").run();
    db.prepare(
      "UPDATE stores SET state = 'ok', account_name = 'BunnyTester', session_checked_at = 5 WHERE id = 'steam'",
    ).run();
    const response = await app.inject({ method: 'GET', url: '/api/stores', cookies });
    const none = { stateReason: null, stateSince: null, accountName: null, sessionCheckedAt: null };
    const closed = { browserOpen: false, claiming: false, captcha: null };
    expect(response.json()).toEqual([
      { id: 'epic', enabled: true, state: 'unknown', ...none, ...closed },
      {
        id: 'steam',
        enabled: true,
        state: 'ok',
        ...none,
        accountName: 'BunnyTester',
        sessionCheckedAt: 5,
        ...closed,
      },
      { id: 'gog', enabled: true, state: 'unknown', ...none, ...closed },
      { id: 'prime', enabled: false, state: 'needs_you', ...none, ...closed },
    ]);
  });

  it('open the login page of the store', async () => {
    const { app, cookies, post, fake } = await harness();
    const response = await post('/api/stores/epic/login');
    expect(response.statusCode).toBe(200);
    expect(fake.launches[0]?.url).toBe(LOGIN_URLS.epic);
    const stores = (await app.inject({ method: 'GET', url: '/api/stores', cookies })).json();
    expect(stores.map((store: { browserOpen: boolean }) => store.browserOpen)).toEqual([
      true,
      false,
      false,
      false,
    ]);
  });

  it('answer 409 with the store in use when the browser is busy', async () => {
    const { post, fake } = await harness();
    await post('/api/stores/epic/login');
    const response = await post('/api/stores/steam/login');
    expect(response.statusCode).toBe(409);
    expect(response.json()).toMatchObject({ busy: 'epic' });
    expect(fake.launches).toHaveLength(1);
  });

  it('answer 404 for a store that does not exist', async () => {
    const { post, fake } = await harness();
    expect((await post('/api/stores/origin/login')).statusCode).toBe(404);
    expect(fake.launches).toHaveLength(0);
  });

  it('close the browser so another store can use it', async () => {
    const { post, browser } = await harness();
    await post('/api/stores/epic/login');
    expect((await post('/api/remote/close')).statusCode).toBe(200);
    expect(browser.current()).toBeNull();
    expect((await post('/api/stores/steam/login')).statusCode).toBe(200);
  });

  it('forget a store session: its profile goes, and the store is unknown again', async () => {
    const { app, cookies, post, db, configDir } = await harness();
    await post('/api/stores/steam/login');
    await post('/api/remote/close');
    const profile = join(configDir, 'browser', 'steam');
    writeFileSync(join(profile, 'cookies.sqlite'), 'session');
    db.prepare(
      `UPDATE stores SET state = 'ok', session_state = 'ok', account_name = 'BunnyTester',
         session_checked_at = 5 WHERE id = 'steam'`,
    ).run();
    const response = await post('/api/stores/steam/logout');
    expect(response.statusCode).toBe(200);
    expect(existsSync(profile)).toBe(false);
    const steam = (await app.inject({ method: 'GET', url: '/api/stores', cookies }))
      .json()
      .find((store: { id: string }) => store.id === 'steam');
    expect(steam).toMatchObject({ state: 'unknown', accountName: null, sessionCheckedAt: null });
    const event = db.prepare('SELECT kind, store FROM events ORDER BY id DESC LIMIT 1').get();
    expect(event).toEqual({ kind: 'store_signed_out', store: 'steam' });
  });

  it('do not forget a session while that browser is open', async () => {
    const { post, configDir } = await harness();
    await post('/api/stores/steam/login');
    const response = await post('/api/stores/steam/logout');
    expect(response.statusCode).toBe(409);
    expect(response.json()).toMatchObject({ busy: 'steam' });
    expect(existsSync(join(configDir, 'browser', 'steam'))).toBe(true);
  });

  it('answer 502 with a readable message when the browser cannot start', async () => {
    const { post, fake } = await harness();
    fake.failWith(new Error('Missing X server'));
    const response = await post('/api/stores/epic/login');
    expect(response.statusCode).toBe(502);
    expect(response.json().error).toBe('browser_failed');
  });
});

describe('LOGIN_URLS', () => {
  it('has the login page of each store', () => {
    expect(LOGIN_URLS).toEqual({
      epic: 'https://www.epicgames.com/id/login?redirectUrl=https%3A%2F%2Fstore.epicgames.com%2Fen-US%2F',
      steam: 'https://store.steampowered.com/login/',
      gog: 'https://www.gog.com/en',
      prime: 'https://gaming.amazon.com/home',
    });
  });
});
