import { render, screen, waitFor, within, fireEvent } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { App } from './App';
import type { Burrow, Settings, StoreRow } from './api';

vi.mock('@novnc/novnc', () => ({
  default: class {
    scaleViewport = false;
    resizeSession = false;
    addEventListener() {}
    disconnect() {}
    clipboardPasteFrom() {}
  },
}));

const SETTINGS: Settings = {
  stores: { epic: true, steam: true, gog: true, prime: true },
  schedule: { mode: 'interval', hours: 12, times: [] },
  steamMinReview: 0,
  country: 'ES',
  notifyOnClaim: true,
  sessionDays: 30,
  language: 'en',
};

const ROW = {
  stateReason: null,
  stateSince: null,
  accountName: null,
  sessionCheckedAt: null,
  browserOpen: false,
  claiming: false,
  captcha: null,
};
const STORES: StoreRow[] = [
  { id: 'epic', enabled: true, state: 'unknown', ...ROW },
  { id: 'steam', enabled: true, state: 'ok', ...ROW },
  { id: 'gog', enabled: true, state: 'unknown', ...ROW },
  { id: 'prime', enabled: false, state: 'error', ...ROW },
];

type Handler = (body: unknown) => { status?: number; body: unknown };
interface Call {
  method: string;
  path: string;
  body: unknown;
}

/** A fake server: one handler per "METHOD /path", recording every call. */
function fakeServer(routes: Record<string, Handler>) {
  const calls: Call[] = [];
  vi.stubGlobal(
    'fetch',
    vi.fn(async (path: string, init: RequestInit = {}) => {
      const method = init.method ?? 'GET';
      const body = typeof init.body === 'string' ? JSON.parse(init.body) : undefined;
      calls.push({ method, path, body });
      const handler = routes[`${method} ${path}`];
      const answer = handler
        ? handler(body)
        : { status: 404, body: { error: 'not_found', message: 'nothing' } };
      return new Response(JSON.stringify(answer.body), {
        status: answer.status ?? 200,
        headers: { 'content-type': 'application/json' },
      });
    }),
  );
  return { calls, routes };
}

const NO_ROUNDS: Burrow = {
  offers: [],
  stores: (['epic', 'steam', 'gog', 'prime'] as const).map((id) => ({
    id,
    enabled: true,
    state: 'unknown',
    stateSince: null,
    lastCheckedAt: null,
    lastCheck: null,
  })),
  events: [],
  nextRunAt: Date.now() + 60_000,
  lastRunAt: null,
  running: false,
};

function signedIn(extra: Record<string, Handler> = {}, settings: Settings = SETTINGS) {
  return fakeServer({
    'GET /api/auth/state': () => ({ body: { setup: true, authenticated: true } }),
    'GET /api/settings': () => ({ body: settings }),
    'GET /api/stores': () => ({ body: STORES }),
    'GET /api/burrow': () => ({ body: NO_ROUNDS }),
    ...extra,
  });
}

beforeEach(() => {
  localStorage.setItem('lootbunny.lang', 'en');
  window.history.replaceState(null, '', '/');
});
afterEach(() => {
  vi.unstubAllGlobals();
});

describe('first start', () => {
  it('shows only the form to create the password', async () => {
    fakeServer({ 'GET /api/auth/state': () => ({ body: { setup: false, authenticated: false } }) });
    render(<App />);
    expect(await screen.findByRole('heading', { name: 'Create the panel password' })).toBeInTheDocument();
    expect(screen.queryByRole('navigation')).not.toBeInTheDocument();
    expect(screen.queryByText('Settings')).not.toBeInTheDocument();
  });

  it('refuses a short password without asking the server', async () => {
    const server = fakeServer({
      'GET /api/auth/state': () => ({ body: { setup: false, authenticated: false } }),
    });
    render(<App />);
    const user = userEvent.setup();
    await user.type(await screen.findByLabelText('Password'), 'short');
    await user.type(screen.getByLabelText('Repeat it'), 'short');
    await user.click(screen.getByRole('button', { name: 'Create password' }));
    expect(await screen.findByText('Too short: at least 10 characters.')).toBeInTheDocument();
    expect(server.calls.filter((call) => call.path === '/api/auth/setup')).toHaveLength(0);
  });

  it('refuses two different passwords without asking the server', async () => {
    const server = fakeServer({
      'GET /api/auth/state': () => ({ body: { setup: false, authenticated: false } }),
    });
    render(<App />);
    const user = userEvent.setup();
    await user.type(await screen.findByLabelText('Password'), 'long enough one');
    await user.type(screen.getByLabelText('Repeat it'), 'long enough two');
    await user.click(screen.getByRole('button', { name: 'Create password' }));
    expect(await screen.findByText('The two passwords are different.')).toBeInTheDocument();
    expect(server.calls.filter((call) => call.path === '/api/auth/setup')).toHaveLength(0);
  });

  it('opens the panel once the password is created', async () => {
    let created = false;
    const server = fakeServer({
      'GET /api/auth/state': () => ({ body: { setup: created, authenticated: created } }),
      'POST /api/auth/setup': () => {
        created = true;
        return { body: { ok: true } };
      },
      'GET /api/settings': () => ({ body: SETTINGS }),
    });
    render(<App />);
    const user = userEvent.setup();
    await user.type(await screen.findByLabelText('Password'), 'contraseña-ñandú-🥕');
    await user.type(screen.getByLabelText('Repeat it'), 'contraseña-ñandú-🥕');
    await user.click(screen.getByRole('button', { name: 'Create password' }));
    expect(await screen.findByRole('navigation')).toBeInTheDocument();
    expect(server.calls.find((call) => call.path === '/api/auth/setup')?.body).toEqual({
      password: 'contraseña-ñandú-🥕',
    });
  });
});

describe('sign in', () => {
  it('shows the message when the password is rejected', async () => {
    fakeServer({
      'GET /api/auth/state': () => ({ body: { setup: true, authenticated: false } }),
      'POST /api/auth/login': () => ({ status: 401, body: { error: 'wrong_password', message: 'no' } }),
    });
    render(<App />);
    const user = userEvent.setup();
    await user.type(await screen.findByLabelText('Panel password'), 'not the password');
    await user.click(screen.getByRole('button', { name: 'Sign in' }));
    expect(await screen.findByText('That is not the password.')).toBeInTheDocument();
    expect(screen.queryByRole('navigation')).not.toBeInTheDocument();
  });

  it('says so when the address is locked out', async () => {
    fakeServer({
      'GET /api/auth/state': () => ({ body: { setup: true, authenticated: false } }),
      'POST /api/auth/login': () => ({ status: 429, body: { error: 'too_many_attempts', message: 'wait' } }),
    });
    render(<App />);
    const user = userEvent.setup();
    await user.type(await screen.findByLabelText('Panel password'), 'not the password');
    await user.click(screen.getByRole('button', { name: 'Sign in' }));
    expect(
      await screen.findByText('Too many failed attempts. Wait 15 minutes and try again.'),
    ).toBeInTheDocument();
  });

  it('goes back to sign-in when any call says the session is gone', async () => {
    let expired = false;
    signedIn({
      'GET /api/auth/state': () => ({ body: { setup: true, authenticated: !expired } }),
      'GET /api/stores': () =>
        expired ? { status: 401, body: { error: 'unauthenticated', message: 'Sign in' } } : { body: STORES },
    });
    render(<App />);
    const user = userEvent.setup();
    await screen.findByRole('navigation');
    expired = true;
    await user.click(screen.getByRole('button', { name: 'Stores' }));
    expect(await screen.findByRole('heading', { name: 'Welcome back' })).toBeInTheDocument();
    expect(screen.queryByRole('navigation')).not.toBeInTheDocument();
  });
});

describe('panel', () => {
  it('shows the four sections, with empty Burrow and Stats', async () => {
    signedIn();
    render(<App />);
    const nav = await screen.findByRole('navigation');
    expect(
      within(nav)
        .getAllByRole('button')
        .map((button) => button.textContent),
    ).toEqual(['Burrow', 'Stats', 'Stores', 'Settings']);
    expect(await screen.findByText('No rounds yet')).toBeInTheDocument();
    await userEvent.setup().click(within(nav).getByRole('button', { name: 'Stats' }));
    expect(screen.getByRole('heading', { name: "What you've saved" })).toBeInTheDocument();
    expect(screen.getByText('No rounds yet')).toBeInTheDocument();
  });

  it('marks the current section for assistive technology', async () => {
    signedIn();
    render(<App />);
    const nav = await screen.findByRole('navigation');
    await userEvent.setup().click(within(nav).getByRole('button', { name: 'Settings' }));
    expect(within(nav).getByRole('button', { name: 'Settings' })).toHaveAttribute('aria-current', 'page');
    expect(within(nav).getByRole('button', { name: 'Burrow' })).not.toHaveAttribute('aria-current');
  });
});

describe('settings', () => {
  it('saves the minimum Steam score and says it was saved', async () => {
    const server = signedIn({
      'PUT /api/settings': (body) => ({ body: { ...SETTINGS, ...(body as object) } }),
    });
    window.history.replaceState(null, '', '/settings');
    render(<App />);
    const slider = await screen.findByLabelText('Minimum Steam score');
    fireEvent.change(slider, { target: { value: '70' } });
    expect(await screen.findByText('Saved')).toBeInTheDocument();
    const puts = server.calls.filter((call) => call.method === 'PUT');
    expect(puts.at(-1)?.body).toEqual({ steamMinReview: 70 });
    expect(screen.getByText('Now: 70% positive reviews')).toBeInTheDocument();
  });

  it('still saves the score when the person leaves Settings right after moving it', async () => {
    const server = signedIn({
      'PUT /api/settings': (body) => ({ body: { ...SETTINGS, ...(body as object) } }),
    });
    window.history.replaceState(null, '', '/settings');
    render(<App />);
    fireEvent.change(await screen.findByLabelText('Minimum Steam score'), { target: { value: '70' } });
    await userEvent
      .setup()
      .click(within(screen.getByRole('navigation')).getByRole('button', { name: 'Stores' }));
    await waitFor(() =>
      expect(server.calls.filter((call) => call.method === 'PUT').at(-1)?.body).toEqual({
        steamMinReview: 70,
      }),
    );
  });

  it('saves a store switch', async () => {
    const server = signedIn({
      'PUT /api/settings': (body) => ({
        body: { ...SETTINGS, stores: { ...SETTINGS.stores, ...(body as { stores: object }).stores } },
      }),
    });
    window.history.replaceState(null, '', '/settings');
    render(<App />);
    await userEvent.setup().click(await screen.findByRole('checkbox', { name: 'GOG' }));
    await screen.findByText('Saved');
    expect(server.calls.filter((call) => call.method === 'PUT').at(-1)?.body).toEqual({
      stores: { gog: false },
    });
    expect(screen.getByRole('checkbox', { name: 'GOG' })).not.toBeChecked();
  });

  it('shows the server error and keeps the previous value', async () => {
    signedIn({
      'PUT /api/settings': (body) => {
        const schedule = (body as { schedule: Partial<Settings['schedule']> }).schedule;
        if (schedule.times?.some((time) => time.startsWith('25'))) {
          return {
            status: 400,
            body: {
              error: 'invalid_settings',
              message: 'Times are written as HH:MM.',
              field: 'schedule.times',
            },
          };
        }
        return { body: { ...SETTINGS, schedule: { ...SETTINGS.schedule, ...schedule } } };
      },
    });
    window.history.replaceState(null, '', '/settings');
    render(<App />);
    const user = userEvent.setup();
    await user.click(await screen.findByRole('radio', { name: 'At fixed times' }));
    const times = await screen.findByLabelText('Times');
    await user.clear(times);
    await user.type(times, '25:00');
    await user.tab();
    expect(await screen.findByText('Could not save: Times are written as HH:MM.')).toBeInTheDocument();
  });

  it('switches the panel to Spanish', async () => {
    signedIn({
      'PUT /api/settings': (body) => ({ body: { ...SETTINGS, ...(body as object) } }),
    });
    window.history.replaceState(null, '', '/settings');
    render(<App />);
    const nav = await screen.findByRole('navigation');
    await userEvent.setup().selectOptions(screen.getByLabelText('Panel language'), 'es');
    await waitFor(() => expect(within(nav).getByRole('button', { name: 'Ajustes' })).toBeInTheDocument());
    expect(within(nav).getByRole('button', { name: 'Madriguera' })).toBeInTheDocument();
    expect(document.documentElement.lang).toBe('es');
  });
});

describe('stores', () => {
  it('lists each store with its state', async () => {
    signedIn();
    window.history.replaceState(null, '', '/stores');
    render(<App />);
    expect(await screen.findByRole('heading', { name: /Epic Games/ })).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: /Steam/ })).toHaveTextContent('Fine');
    expect(screen.getByRole('heading', { name: /Prime Gaming/ })).toHaveTextContent('Error');
    expect(screen.getByText('Turned off in Settings.')).toBeInTheDocument();
  });

  it('says why a store needs the person, and what its session is', async () => {
    const at = new Date(2026, 11, 14, 13, 30).getTime();
    signedIn({
      'GET /api/stores': () => ({
        body: [
          { ...STORES[0], state: 'unknown' },
          {
            ...STORES[1],
            state: 'ok',
            accountName: 'BunnyTester',
            sessionCheckedAt: Date.now() - 2 * 3_600_000,
          },
          { ...STORES[2], state: 'needs_you', stateReason: 'verification', stateSince: at },
          { ...STORES[3], enabled: true, state: 'error', stateReason: 'session_unknown' },
        ],
      }),
    });
    window.history.replaceState(null, '', '/stores');
    render(<App />);
    expect(
      await screen.findByText('Signed in as BunnyTester. Last checked 2 hours ago.'),
    ).toBeInTheDocument();
    expect(screen.getByText('Not checked yet. Sign in to start.')).toBeInTheDocument();
    expect(screen.queryByText(/next step/)).not.toBeInTheDocument();
    expect(screen.getByText(/^GOG has asked for a check since /)).toBeInTheDocument();
    expect(screen.getAllByRole('button', { name: 'Open screen' })).toHaveLength(2);
    expect(screen.getByText(/I cannot tell whether your session is still active/)).toBeInTheDocument();
  });

  it('signs out of a store after asking', async () => {
    let state = 'ok';
    const server = signedIn({
      'GET /api/stores': () => ({
        body: [
          STORES[0],
          { ...STORES[1], state, accountName: state === 'ok' ? 'BunnyTester' : null },
          STORES[2],
          STORES[3],
        ],
      }),
      'POST /api/stores/steam/logout': () => {
        state = 'unknown';
        return { body: { ok: true } };
      },
    });
    window.history.replaceState(null, '', '/stores');
    render(<App />);
    const steam = (await screen.findByRole('heading', { name: /Steam/ })).closest('article')!;
    await userEvent.click(within(steam).getByRole('button', { name: 'Sign out' }));
    expect(within(steam).getByText(/^Sign out of Steam\?/)).toBeInTheDocument();
    expect(server.calls.some((call) => call.path === '/api/stores/steam/logout')).toBe(false);
    await userEvent.click(within(steam).getByRole('button', { name: 'Cancel' }));
    expect(within(steam).queryByText(/^Sign out of Steam\?/)).not.toBeInTheDocument();
    await userEvent.click(within(steam).getByRole('button', { name: 'Sign out' }));
    await userEvent.click(within(steam).getByRole('button', { name: 'Yes, sign out' }));
    expect(await within(steam).findByRole('button', { name: 'Sign in' })).toBeInTheDocument();
    expect(within(steam).getByRole('heading')).toHaveTextContent('Not checked');
  });

  it('keeps looking after the remote screen closes until the session check ends', async () => {
    let reads = 0;
    signedIn({
      'POST /api/stores/steam/login': () => ({ body: { ok: true } }),
      'POST /api/remote/close': () => ({ body: { ok: true } }),
      'GET /api/stores': () => {
        reads += 1;
        // Before the screen: unknown. Right after closing: checking. Then: signed in.
        const steam =
          reads <= 2
            ? { ...STORES[1], state: 'unknown' as const }
            : reads === 3
              ? { ...STORES[1], state: 'unknown' as const, claiming: true }
              : {
                  ...STORES[1],
                  state: 'ok' as const,
                  accountName: 'BunnyTester',
                  sessionCheckedAt: Date.now(),
                };
        return { body: [STORES[0], steam, STORES[2], STORES[3]] };
      },
    });
    window.history.replaceState(null, '', '/stores');
    render(<App />);
    const steam = (await screen.findByRole('heading', { name: /Steam/ })).closest('article')!;
    await userEvent.click(within(steam).getByRole('button', { name: 'Sign in' }));
    await userEvent.click(await screen.findByRole('button', { name: "I'm done" }));
    expect(await screen.findByText(/^Signed in as BunnyTester/, {}, { timeout: 8000 })).toBeInTheDocument();
  }, 12000);

  it('waits while LootBunny is claiming', async () => {
    signedIn({
      'GET /api/stores': () => ({
        body: [STORES[0], { ...STORES[1], claiming: true }, STORES[2], STORES[3]],
      }),
    });
    window.history.replaceState(null, '', '/stores');
    render(<App />);
    expect(
      await screen.findByText('LootBunny is claiming in Steam. The buttons wait until it is done.'),
    ).toBeInTheDocument();
    for (const button of screen.getAllByRole('button', { name: 'Sign in' })) expect(button).toBeDisabled();
  });

  it('tells a captcha waiting in an Epic claim and opens the screen on it', async () => {
    const until = new Date(2026, 11, 17, 17, 18).getTime();
    let reads = 0;
    const server = signedIn({
      'GET /api/stores': () => {
        reads += 1;
        const waiting = reads <= 2;
        return {
          body: [
            {
              ...STORES[0],
              state: 'ok',
              claiming: waiting,
              captcha: waiting ? { title: 'Rustwater', until } : null,
            },
            STORES[1],
            STORES[2],
            STORES[3],
          ],
        };
      },
    });
    window.history.replaceState(null, '', '/stores');
    render(<App />);
    expect(await screen.findByText('Epic Games asks for a captcha to claim Rustwater.')).toBeInTheDocument();
    expect(
      screen.getByText(
        'LootBunny waits until 17:18 without touching anything. Solve it yourself on the screen.',
      ),
    ).toBeInTheDocument();
    const epic = screen.getByRole('heading', { name: /Epic Games/ }).closest('article')!;
    expect(within(epic).getByRole('heading')).toHaveTextContent('Needs you');
    expect(within(epic).getByText('Captcha halfway through the order of Rustwater.')).toBeInTheDocument();

    await userEvent.click(screen.getByRole('button', { name: 'See screen' }));
    expect(await screen.findByRole('heading', { name: 'Solve the Epic Games captcha' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: "I'm done" })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Paste text' })).not.toBeInTheDocument();
    expect(screen.getByText('This screen closes by itself when the order ends.')).toBeInTheDocument();
    // The claim ends: the screen goes, without closing anyone's browser.
    expect(
      await screen.findByRole('heading', { name: 'Your stores' }, { timeout: 8000 }),
    ).toBeInTheDocument();
    expect(server.calls.some((call) => call.path === '/api/remote/close')).toBe(false);
  }, 12000);

  it('says the captcha in Spanish too', async () => {
    signedIn(
      {
        'GET /api/stores': () => ({
          body: [
            {
              ...STORES[0],
              claiming: true,
              captcha: { title: 'Rustwater', until: new Date(2026, 11, 17, 17, 18).getTime() },
            },
            STORES[1],
            STORES[2],
            STORES[3],
          ],
        }),
      },
      { ...SETTINGS, language: 'es' },
    );
    window.history.replaceState(null, '', '/stores');
    render(<App />);
    expect(
      await screen.findByText('Epic Games te pide un captcha para reclamar Rustwater.'),
    ).toBeInTheDocument();
    expect(
      screen.getByText('LootBunny espera hasta las 17:18 sin tocar nada. Resuélvelo tú en la pantalla.'),
    ).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Ver pantalla' })).toBeInTheDocument();
  });

  it('opens the remote screen when signing in to a store', async () => {
    const server = signedIn({ 'POST /api/stores/gog/login': () => ({ body: { ok: true } }) });
    window.history.replaceState(null, '', '/stores');
    render(<App />);
    const user = userEvent.setup();
    const gog = (await screen.findByRole('heading', { name: /GOG/ })).closest('article') as HTMLElement;
    await user.click(within(gog).getByRole('button', { name: 'Sign in' }));
    expect(await screen.findByRole('heading', { name: 'Sign in to GOG' })).toBeInTheDocument();
    expect(server.calls.some((call) => call.method === 'POST' && call.path === '/api/stores/gog/login')).toBe(
      true,
    );
  });

  it('closes the browser when the person is done', async () => {
    const server = signedIn({
      'POST /api/stores/gog/login': () => ({ body: { ok: true } }),
      'POST /api/remote/close': () => ({ body: { ok: true } }),
    });
    window.history.replaceState(null, '', '/stores');
    render(<App />);
    const user = userEvent.setup();
    const gog = (await screen.findByRole('heading', { name: /GOG/ })).closest('article') as HTMLElement;
    await user.click(within(gog).getByRole('button', { name: 'Sign in' }));
    await user.click(await screen.findByRole('button', { name: "I'm done" }));
    expect(await screen.findByRole('heading', { name: 'Your stores' })).toBeInTheDocument();
    expect(server.calls.some((call) => call.path === '/api/remote/close')).toBe(true);
  });

  it('names the store that holds the browser when it is busy', async () => {
    signedIn({
      'POST /api/stores/gog/login': () => ({
        status: 409,
        body: { error: 'browser_busy', message: 'The browser is in use by epic.', busy: 'epic' },
      }),
    });
    window.history.replaceState(null, '', '/stores');
    render(<App />);
    const user = userEvent.setup();
    const gog = (await screen.findByRole('heading', { name: /GOG/ })).closest('article') as HTMLElement;
    await user.click(within(gog).getByRole('button', { name: 'Sign in' }));
    expect(
      await screen.findByText('The browser is open with Epic Games. Close it to open another store.'),
    ).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'Your stores' })).toBeInTheDocument();
  });

  it('says so when the browser cannot start', async () => {
    signedIn({
      'POST /api/stores/epic/login': () => ({ status: 502, body: { error: 'browser_failed', message: 'x' } }),
    });
    window.history.replaceState(null, '', '/stores');
    render(<App />);
    const user = userEvent.setup();
    const epic = (await screen.findByRole('heading', { name: /Epic Games/ })).closest(
      'article',
    ) as HTMLElement;
    await user.click(within(epic).getByRole('button', { name: 'Sign in' }));
    expect(await screen.findByRole('alert')).toHaveTextContent(
      'The browser could not be opened. The log has the details.',
    );
  });
});

describe('Burrow', () => {
  const MINUTE = 60_000;
  const now = Date.now();
  const checked = (id: 'epic' | 'steam' | 'gog' | 'prime', lastCheck: string, extra = {}) => ({
    id,
    enabled: true,
    state: 'unknown',
    stateSince: null,
    lastCheckedAt: now - 2 * MINUTE,
    lastCheck,
    ...extra,
  });
  const offer = (id: number, extra: object) => ({
    id,
    store: 'epic',
    storeOfferId: String(id),
    title: 'Game',
    url: null,
    coverUrl: null,
    kind: 'game',
    startsAt: null,
    endsAt: null,
    price: null,
    reviewPercent: null,
    firstSeenAt: now,
    ...extra,
  });
  const WITH_OFFERS: Burrow = {
    offers: [
      offer(1, {
        title: 'Skull and Bones Deluxe Edition',
        coverUrl: 'https://cdn1.epicgames.com/offer/cover.jpg',
        endsAt: now + 3 * 24 * 60 * MINUTE,
        price: { amount: 3999, currency: 'USD', source: 'gamerpower' },
      }),
      offer(2, {
        store: 'steam',
        title: 'Rustwater',
        price: { amount: 1479, currency: 'EUR', source: 'store' },
      }),
    ] as Burrow['offers'],
    stores: [
      checked('epic', 'ok'),
      checked('steam', 'ok'),
      checked('gog', 'unreachable', { state: 'error', stateSince: now - 20 * MINUTE }),
      checked('prime', 'needs_browser'),
    ] as Burrow['stores'],
    events: [
      {
        id: 2,
        at: now - 2 * MINUTE,
        kind: 'round_finished',
        store: null,
        data: { reason: 'manual', found: 2, new: 1, failed: ['gog'] },
      },
      {
        id: 1,
        at: now - 2 * MINUTE,
        kind: 'offer_new',
        store: 'epic',
        data: { title: 'Skull and Bones Deluxe Edition' },
      },
    ],
    nextRunAt: now + 12 * 60 * MINUTE,
    lastRunAt: now - 2 * MINUTE,
    running: false,
  };

  it("shows this week's free games with their store, end and original price", async () => {
    signedIn({ 'GET /api/burrow': () => ({ body: WITH_OFFERS }) });
    render(<App />);
    expect(
      await screen.findByRole('heading', { name: 'There are 2 free games this week' }),
    ).toBeInTheDocument();
    const shelf = screen.getByRole('list', { name: 'Free games' });
    const cards = within(shelf).getAllByRole('listitem');
    expect(cards).toHaveLength(2);
    expect(within(cards[0]!).getByText('Skull and Bones Deluxe Edition')).toBeInTheDocument();
    expect(within(cards[0]!).getByText(/^Epic Games, until /)).toBeInTheDocument();
    expect(within(cards[0]!).getByText('$39.99')).toBeInTheDocument();
    expect(within(cards[1]!).getByText('Steam')).toBeInTheDocument();
    expect(within(cards[1]!).getByText('€14.79')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'GamerPower' })).toHaveAttribute(
      'href',
      'https://www.gamerpower.com',
    );
  });

  it('only credits GamerPower when one of its prices is shown', async () => {
    signedIn({
      'GET /api/burrow': () => ({ body: { ...WITH_OFFERS, offers: WITH_OFFERS.offers.slice(1) } }),
    });
    render(<App />);
    expect(
      await screen.findByRole('heading', { name: 'There is 1 free game this week' }),
    ).toBeInTheDocument();
    expect(screen.queryByRole('link', { name: 'GamerPower' })).not.toBeInTheDocument();
  });

  const CLAIMING: Burrow = {
    ...WITH_OFFERS,
    steamMinReview: 70,
    offers: [
      offer(1, {
        store: 'steam',
        title: 'Rustwater',
        price: { amount: 1479, currency: 'EUR', source: 'store' },
        claim: { result: 'claimed', reason: null, at: now },
      }),
      offer(2, {
        store: 'steam',
        title: 'Paper Kingdoms',
        reviewPercent: 54,
        claim: { result: 'skipped', reason: 'low_reviews', at: now },
      }),
      offer(3, { store: 'steam', title: 'Lantern Row', claim: { result: 'owned', reason: null, at: now } }),
      offer(4, { store: 'gog', title: 'Moss & Ember', claim: null }),
      offer(5, { title: 'Skull and Bones Deluxe Edition' }),
    ] as Burrow['offers'],
    stores: [
      checked('epic', 'ok'),
      checked('steam', 'ok', { state: 'ok', accountName: 'BunnyTester' }),
      checked('gog', 'ok', { state: 'needs_you', stateReason: 'signed_out' }),
      checked('prime', 'needs_browser'),
    ] as Burrow['stores'],
    events: [
      {
        id: 6,
        at: now - MINUTE,
        kind: 'round_finished',
        store: null,
        data: { reason: 'manual', found: 5, new: 0, claimed: 1 },
      },
      { id: 5, at: now - MINUTE, kind: 'store_needs_you', store: 'gog', data: { reason: 'signed_out' } },
      { id: 4, at: now - MINUTE, kind: 'claims_done', store: 'steam', data: { titles: ['Rustwater'] } },
      { id: 3, at: now - MINUTE, kind: 'claim_owned', store: 'steam', data: { title: 'Lantern Row' } },
      {
        id: 2,
        at: now - MINUTE,
        kind: 'claim_skipped',
        store: 'steam',
        data: { title: 'Paper Kingdoms', reason: 'low_reviews', review: 54, min: 70 },
      },
      { id: 1, at: now - MINUTE, kind: 'store_session_ok', store: 'steam', data: {} },
    ],
  };

  it('shows what each claim came to on its card', async () => {
    signedIn({ 'GET /api/burrow': () => ({ body: CLAIMING }) });
    render(<App />);
    expect(
      await screen.findByText('I have claimed 1 in Steam. GOG needs you to sign in.'),
    ).toBeInTheDocument();
    const cards = within(screen.getByRole('list', { name: 'Free games' })).getAllByRole('listitem');
    expect(within(cards[0]!).getByText('Claimed')).toHaveClass('badge', 'ok');
    expect(within(cards[0]!).getByText('Was worth')).toBeInTheDocument();
    expect(within(cards[1]!).getByText('Skipped')).toHaveClass('badge', 'unknown');
    expect(within(cards[1]!).getByText('54 % positive reviews; you ask for 70 %')).toBeInTheDocument();
    expect(within(cards[2]!).getByText('You had it')).toHaveClass('badge', 'unknown');
    expect(within(cards[3]!).getByText('Needs you')).toHaveClass('badge', 'needs_you');
    expect(within(cards[3]!).getByText('Sign in to GOG to claim it')).toBeInTheDocument();
    expect(within(cards[4]!).queryByText('Not claimed yet')).not.toBeInTheDocument();
    expect(screen.queryByText('Error')).not.toBeInTheDocument();
  });

  it('shows the session of each store, and sends the person to Stores when one needs them', async () => {
    signedIn({ 'GET /api/burrow': () => ({ body: CLAIMING }) });
    render(<App />);
    const stores = await screen.findByRole('region', { name: 'Your stores' });
    expect(within(stores).getByText('Signed in as BunnyTester. Checked 2 minutes ago')).toBeInTheDocument();
    expect(within(stores).getByText('Fine')).toHaveClass('badge', 'ok');
    expect(within(stores).getByText('Your session has expired. Sign in so I can claim.')).toBeInTheDocument();
    await userEvent.click(within(stores).getByRole('button', { name: 'Sign in' }));
    expect(await screen.findByRole('heading', { name: 'Your stores', level: 1 })).toBeInTheDocument();
  });

  it('tells the latest claims in words', async () => {
    signedIn({ 'GET /api/burrow': () => ({ body: CLAIMING }) });
    render(<App />);
    const recent = await screen.findByRole('region', { name: 'Latest' });
    for (const line of [
      'Manual round: 5 free games, 1 claimed.',
      'GOG needs you to sign in.',
      'Rustwater, claimed in Steam.',
      'You already had Lantern Row in Steam.',
      'Paper Kingdoms is not claimed: 54 % positive reviews, you ask for 70 %.',
      'Steam session active.',
    ]) {
      expect(within(recent).getByText(line)).toBeInTheDocument();
    }
  });

  it('says it in Spanish too', async () => {
    signedIn({ 'GET /api/burrow': () => ({ body: CLAIMING }) }, { ...SETTINGS, language: 'es' });
    render(<App />);
    expect(
      await screen.findByText('He reclamado 1 en Steam. GOG necesita que inicies sesión.'),
    ).toBeInTheDocument();
    expect(screen.getByText('Ya lo tenías')).toBeInTheDocument();
    expect(
      screen.getByText('Paper Kingdoms no se reclama: 54 % de reseñas positivas, pides 70 %.'),
    ).toBeInTheDocument();
    expect(screen.getByText('Sesión activa como BunnyTester. Comprobada hace 2 minutos')).toBeInTheDocument();
  });

  it('shows the store and the game being claimed in the sidebar', async () => {
    signedIn({
      'GET /api/burrow': () => ({
        body: { ...CLAIMING, running: true, claiming: { store: 'steam', title: 'Rustwater' } },
      }),
    });
    render(<App />);
    expect(await screen.findByText('Claiming in Steam…')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Check now' })).toBeDisabled();
  });

  it('says how each store went, with a failing one as an error', async () => {
    signedIn({ 'GET /api/burrow': () => ({ body: WITH_OFFERS }) });
    render(<App />);
    const stores = await screen.findByRole('region', { name: 'Your stores' });
    expect(within(stores).getAllByText('Checked 2 minutes ago')).toHaveLength(2);
    expect(within(stores).getByText(/^Not answering since /)).toBeInTheDocument();
    expect(within(stores).getByText('Error')).toHaveClass('badge', 'error');
    expect(within(stores).getByText(/Amazon only shows its list inside a browser/)).toBeInTheDocument();
    const recent = screen.getByRole('region', { name: 'Latest' });
    expect(within(recent).getByText('Manual round: 2 free games, 1 new.')).toBeInTheDocument();
    expect(
      within(recent).getByText('New in Epic Games: Skull and Bones Deluxe Edition.'),
    ).toBeInTheDocument();
  });

  it('says so when a round found nothing free', async () => {
    signedIn({
      'GET /api/burrow': () => ({ body: { ...WITH_OFFERS, offers: [], events: [] } }),
    });
    render(<App />);
    expect(await screen.findByRole('heading', { name: 'No free games right now' })).toBeInTheDocument();
    expect(screen.getByText('Nothing free at the moment')).toBeInTheDocument();
  });

  it('checks now on demand and shows the round running', async () => {
    let running = false;
    const server = signedIn({
      'GET /api/burrow': () => ({ body: { ...WITH_OFFERS, running } }),
      'POST /api/rounds': () => {
        running = true;
        return { status: 202, body: { id: 7 } };
      },
    });
    render(<App />);
    await userEvent.click(await screen.findByRole('button', { name: 'Check now' }));
    expect(server.calls.some((call) => call.method === 'POST' && call.path === '/api/rounds')).toBe(true);
    expect(await screen.findByText('Checking…')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Check now' })).toBeDisabled();
  });

  it('shows the round running when one had already started', async () => {
    let running = false;
    const server = signedIn({
      'GET /api/burrow': () => ({ body: { ...WITH_OFFERS, running } }),
      'POST /api/rounds': () => {
        running = true;
        return { status: 409, body: { error: 'round_running', message: 'busy', running: true } };
      },
    });
    render(<App />);
    await userEvent.click(await screen.findByRole('button', { name: 'Check now' }));
    expect(server.calls.some((call) => call.method === 'POST' && call.path === '/api/rounds')).toBe(true);
    expect(await screen.findByText('Checking…')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Check now' })).toBeDisabled();
  });

  it('does not claim to have looked when no store could be read', async () => {
    signedIn({
      'GET /api/burrow': () => ({
        body: {
          ...WITH_OFFERS,
          offers: [],
          stores: WITH_OFFERS.stores.map((store) =>
            store.id === 'prime'
              ? store
              : { ...store, lastCheck: 'unreachable', state: 'error', stateSince: now },
          ),
        },
      }),
    });
    render(<App />);
    expect(await screen.findByRole('heading', { name: 'No free games right now' })).toBeInTheDocument();
    expect(
      screen.getByText(/^No store answered in the last round\. I will look again at \d\d:\d\d\.$/),
    ).toBeInTheDocument();
  });

  it('shows the countdown to the next round', async () => {
    signedIn({ 'GET /api/burrow': () => ({ body: WITH_OFFERS }) });
    render(<App />);
    expect(await screen.findByText(/^(11 h 59 min|12 h 0 min)$/)).toBeInTheDocument();
    expect(screen.getByText(/^until the next round, at \d\d:\d\d$/)).toBeInTheDocument();
  });

  const EPIC: Burrow = {
    ...WITH_OFFERS,
    offers: [
      offer(1, { title: 'Rustwater', claim: { result: 'claimed', reason: null, at: now } }),
      offer(2, { title: 'Paper Kingdoms', claim: { result: 'skipped', reason: 'region', at: now } }),
      offer(3, { title: 'Lantern Row', claim: { result: 'failed', reason: 'not_free', at: now } }),
      offer(4, { title: 'Moss & Ember', claim: { result: 'failed', reason: 'captcha', at: now } }),
      offer(5, {
        store: 'steam',
        title: 'Ash Hollow',
        claim: { result: 'failed', reason: 'not_free', at: now },
      }),
    ] as Burrow['offers'],
    stores: [
      checked('epic', 'ok', { state: 'ok', accountName: 'TestBunny', sessionCheckedAt: now - 2 * MINUTE }),
      checked('steam', 'ok'),
      checked('gog', 'ok'),
      checked('prime', 'needs_browser'),
    ] as Burrow['stores'],
    events: [
      { id: 6, at: now - MINUTE, kind: 'claim_captcha', store: 'epic', data: { title: 'Rustwater' } },
      {
        id: 5,
        at: now - MINUTE,
        kind: 'claim_failed',
        store: 'epic',
        data: { title: 'Moss & Ember', reason: 'captcha' },
      },
      {
        id: 4,
        at: now - MINUTE,
        kind: 'claim_failed',
        store: 'epic',
        data: { title: 'Lantern Row', reason: 'not_free' },
      },
      {
        id: 3,
        at: now - MINUTE,
        kind: 'claim_skipped',
        store: 'epic',
        data: { title: 'Paper Kingdoms', reason: 'region' },
      },
      { id: 2, at: now - MINUTE, kind: 'claims_done', store: 'epic', data: { titles: ['Rustwater'] } },
      { id: 1, at: now - MINUTE, kind: 'store_session_ok', store: 'epic', data: {} },
    ],
  };

  it('shows what Epic claims came to', async () => {
    signedIn({ 'GET /api/burrow': () => ({ body: EPIC }) });
    render(<App />);
    expect(await screen.findByText('I have claimed 1 in Epic Games.')).toBeInTheDocument();
    const cards = within(screen.getByRole('list', { name: 'Free games' })).getAllByRole('listitem');
    expect(within(cards[0]!).getByText('Claimed')).toHaveClass('badge', 'ok');
    expect(within(cards[1]!).getByText('Skipped')).toHaveClass('badge', 'unknown');
    expect(within(cards[1]!).getByText('Not available in your region')).toBeInTheDocument();
    expect(
      within(cards[2]!).getByText('The order did not come to 0; I did not place it'),
    ).toBeInTheDocument();
    expect(
      within(cards[3]!).getByText('Epic Games asked for a captcha and no one solved it; I will try again'),
    ).toBeInTheDocument();
    expect(within(cards[4]!).getByText('No longer free in Steam')).toBeInTheDocument();
    const stores = screen.getByRole('region', { name: 'Your stores' });
    expect(within(stores).getByText('Signed in as TestBunny. Checked 2 minutes ago')).toBeInTheDocument();
    const recent = screen.getByRole('region', { name: 'Latest' });
    for (const line of [
      'Epic Games asks for a captcha to claim Rustwater. Solve it from Stores in the next 10 minutes.',
      'No one solved the Epic Games captcha for Moss & Ember. I will try again next round.',
      'I did not place the order for Lantern Row in Epic Games: it did not come to 0.',
      'Paper Kingdoms is not claimed: it is not available in your region.',
      'Rustwater, claimed in Epic Games.',
    ]) {
      expect(within(recent).getByText(line)).toBeInTheDocument();
    }
  });

  it('says Epic claims in Spanish too', async () => {
    signedIn({ 'GET /api/burrow': () => ({ body: EPIC }) }, { ...SETTINGS, language: 'es' });
    render(<App />);
    expect(await screen.findByText('He reclamado 1 en Epic Games.')).toBeInTheDocument();
    for (const line of [
      'No está disponible en tu región',
      'El pedido no salía a 0 €; no lo he hecho',
      'Epic Games pidió un captcha y nadie lo resolvió; lo reintento',
      'Epic Games te pide un captcha para reclamar Rustwater. Resuélvelo desde Tiendas en los próximos 10 minutos.',
      'Nadie ha resuelto el captcha de Epic Games para Moss & Ember. Lo reintento en la próxima ronda.',
      'No he hecho el pedido de Lantern Row en Epic Games: no salía a 0 €.',
      'Paper Kingdoms no se reclama: no está disponible en tu región.',
    ]) {
      expect(screen.getByText(line)).toBeInTheDocument();
    }
  });

  it('says in the sidebar when a captcha waits for the person', async () => {
    signedIn({
      'GET /api/burrow': () => ({
        body: {
          ...EPIC,
          running: true,
          claiming: { store: 'epic', title: 'Rustwater', captchaUntil: now + 10 * MINUTE },
        },
      }),
    });
    render(<App />);
    expect(await screen.findByText('Asks for a captcha')).toBeInTheDocument();
    expect(screen.getByText('Epic Games · Rustwater')).toBeInTheDocument();
  });

  it('speaks Spanish when the panel does', async () => {
    signedIn({ 'GET /api/burrow': () => ({ body: WITH_OFFERS }) }, { ...SETTINGS, language: 'es' });
    render(<App />);
    expect(
      await screen.findByRole('heading', { name: 'Hay 2 juegos gratis esta semana' }),
    ).toBeInTheDocument();
    expect(screen.getByText('39,99 US$')).toBeInTheDocument();
    expect(screen.getByText('Ronda manual: 2 juegos gratis, 1 nuevo.')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Comprobar ahora' })).toBeInTheDocument();
  });
});
