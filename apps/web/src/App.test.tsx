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

const STORES: StoreRow[] = [
  { id: 'epic', enabled: true, state: 'unknown', browserOpen: false },
  { id: 'steam', enabled: true, state: 'ok', browserOpen: false },
  { id: 'gog', enabled: true, state: 'unknown', browserOpen: false },
  { id: 'prime', enabled: false, state: 'error', browserOpen: false },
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
      'POST /api/stores/steam/login': () => ({
        status: 409,
        body: { error: 'browser_busy', message: 'The browser is in use by epic.', busy: 'epic' },
      }),
    });
    window.history.replaceState(null, '', '/stores');
    render(<App />);
    const user = userEvent.setup();
    const steam = (await screen.findByRole('heading', { name: /Steam/ })).closest('article') as HTMLElement;
    await user.click(within(steam).getByRole('button', { name: 'Sign in' }));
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
