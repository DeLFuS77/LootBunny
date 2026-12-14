import cookie from '@fastify/cookie';
import fastifyStatic from '@fastify/static';
import websocket from '@fastify/websocket';
import Fastify, { type FastifyInstance, type FastifyReply, type FastifyRequest } from 'fastify';
import {
  PASSWORD_MAX,
  PASSWORD_MIN,
  SESSION_COOKIE,
  checkPassword,
  clearFailures,
  createPassword,
  createSession,
  endSession,
  hasPassword,
  isLockedOut,
  isSessionValid,
  normalisePassword,
  recordFailure,
} from './auth';
import { STORE_IDS, isStoreId } from '@lootbunny/core';
import { BrowserBusyError, LOGIN_URLS, type StoreBrowser } from './browser';
import type { Config } from './config';
import type { Db } from './db';
import { readBurrow } from './burrow';
import { registerRemote } from './remote';
import type { Pace } from './claim/page';
import { Claimer, CLAIM_STORES, type ClaimStore } from './claim/run';
import { forgetSession } from './claim/state';
import { Rounds } from './rounds';
import { SettingsError, readSettings, writeSettings } from './settings';

export interface AppDeps {
  db: Db;
  config: Config;
  browser: StoreBrowser;
  now?: () => Date;
  /** Where log lines go. Tests capture them; by default they go to standard output. */
  logStream?: { write(line: string): void };
  /** How often an open remote screen re-checks its session. Tests shorten it. */
  remoteRecheckMs?: number;
  /** Folder with the built panel. Without it, only the API is served. */
  webRoot?: string;
  /** How discovery reaches the stores. Tests pass saved answers. */
  discoveryFetch?: typeof fetch;
  /** Whether rounds run on the schedule (and a first one at start). On unless a test turns it off. */
  autoRounds?: boolean;
  /**
   * Claims in Steam and GOG after each round. main.ts turns it on; tests that are not about claiming
   * leave it off, and the others give their own waits.
   */
  claiming?: boolean | { pace?: Pace; storeTimeoutMs?: number };
}

/** How LootBunny names itself to the stores. */
const USER_AGENT = 'LootBunny/0.1';

/** Routes anyone can call. Everything else under /api needs a session. */
const OPEN_ROUTES = new Set([
  'GET /api/health',
  'GET /api/auth/state',
  'POST /api/auth/setup',
  'POST /api/auth/login',
  'POST /api/auth/logout',
]);

export function fail(reply: FastifyReply, status: number, error: string, message: string, extra?: object) {
  return reply.code(status).send({ error, message, ...extra });
}

function pathOf(request: FastifyRequest): string {
  return request.url.split('?', 1)[0] ?? request.url;
}

/** True when a browser sent the request from a page of another origin. */
function isCrossOrigin(request: FastifyRequest): boolean {
  const origin = request.headers.origin;
  if (!origin) return false;
  try {
    return new URL(origin).host !== request.headers.host;
  } catch {
    return true;
  }
}

export function buildApp(deps: AppDeps): FastifyInstance {
  const { db } = deps;
  const now = deps.now ?? (() => new Date());
  const app = Fastify({
    logger: deps.logStream ? { level: 'info', stream: deps.logStream } : { level: 'info' },
    bodyLimit: 64 * 1024,
  });

  const sessionDays = () => readSettings(db).sessionDays;

  const log = {
    info: (message: string) => app.log.info(message),
    error: (object: object, message: string) => app.log.error(object, message),
  };
  const claimer = deps.claiming
    ? new Claimer({
        db,
        browser: deps.browser,
        now,
        log,
        ...(typeof deps.claiming === 'object' ? deps.claiming : {}),
      })
    : null;

  const rounds = new Rounds({
    db,
    fetch: deps.discoveryFetch ?? fetch,
    now,
    log,
    userAgent: USER_AGENT,
    ...(claimer ? { claim: (runId: number) => claimer.runRound(runId) } : {}),
  });

  const startSession = (reply: FastifyReply) => {
    const session = createSession(db, now(), sessionDays());
    // No "Secure": the panel is usually reached over plain HTTP on the home network.
    reply.setCookie(SESSION_COOKIE, session.token, {
      httpOnly: true,
      sameSite: 'strict',
      path: '/',
      maxAge: session.maxAgeSeconds,
    });
  };

  app.setErrorHandler((error: { statusCode?: number; message: string }, request, reply) => {
    const status = error.statusCode ?? 500;
    if (status >= 500) {
      request.log.error({ err: error }, 'Request failed');
      return fail(reply, 500, 'internal', 'Something went wrong. The log has the details.');
    }
    return fail(reply, status, 'bad_request', error.message);
  });

  app.setNotFoundHandler((request, reply) => {
    // The panel decides its own screens: any other page address gets the panel itself.
    if (deps.webRoot && request.method === 'GET' && !pathOf(request).startsWith('/api/')) {
      return reply.type('text/html').sendFile('index.html');
    }
    return fail(reply, 404, 'not_found', 'There is nothing at this address.');
  });

  if (deps.webRoot) {
    app.register(fastifyStatic, { root: deps.webRoot, wildcard: false, index: ['index.html'] });
  }

  app.register(cookie);
  // Registered before the session guard below: the plugin can only drop the connection of a
  // refused upgrade when its own hook has seen the request first.
  app.register(websocket, { options: { maxPayload: 1024 * 1024 } });

  // Declared once both plugins are loaded, so these hooks see the parsed cookies.
  app.after(() => {
    app.addHook('onRequest', async (request, reply) => {
      const path = pathOf(request);
      if (!path.startsWith('/api/')) return;
      // SameSite does not tell apart two services on the same host with different ports.
      if (isCrossOrigin(request)) {
        return fail(reply, 403, 'cross_origin', 'This request came from another site.');
      }
      if (OPEN_ROUTES.has(`${request.method} ${path}`)) return;
      if (!isSessionValid(db, request.cookies[SESSION_COOKIE], now())) {
        return fail(reply, 401, 'unauthenticated', 'Sign in to the panel first.');
      }
    });

    app.get('/api/health', async () => ({ ok: true }));

    app.get('/api/auth/state', async (request) => ({
      setup: hasPassword(db),
      authenticated: isSessionValid(db, request.cookies[SESSION_COOKIE], now()),
    }));

    app.post('/api/auth/setup', async (request, reply) => {
      const password = normalisePassword((request.body as { password?: unknown } | undefined)?.password);
      if (password === null) {
        return fail(
          reply,
          400,
          'password_length',
          `The password must have between ${PASSWORD_MIN} and ${PASSWORD_MAX} characters.`,
        );
      }
      if (!(await createPassword(db, password))) {
        return fail(reply, 409, 'already_set_up', 'This panel already has a password.');
      }
      request.log.info('Panel password created.');
      startSession(reply);
      return { ok: true };
    });

    app.post('/api/auth/login', async (request, reply) => {
      if (!hasPassword(db)) {
        return fail(reply, 409, 'not_set_up', 'This panel has no password yet. Create one first.');
      }
      if (isLockedOut(db, request.ip, now())) {
        return fail(
          reply,
          429,
          'too_many_attempts',
          'Too many failed attempts. Wait 15 minutes and try again.',
        );
      }
      const password = normalisePassword((request.body as { password?: unknown } | undefined)?.password);
      if (password === null || !(await checkPassword(db, password))) {
        recordFailure(db, request.ip, now());
        request.log.warn('Failed panel login.');
        return fail(reply, 401, 'wrong_password', 'That is not the password.');
      }
      clearFailures(db, request.ip);
      startSession(reply);
      return { ok: true };
    });

    app.post('/api/auth/logout', async (request, reply) => {
      endSession(db, request.cookies[SESSION_COOKIE]);
      reply.clearCookie(SESSION_COOKIE, { path: '/' });
      return { ok: true };
    });

    registerRemote(app, { db, config: deps.config, now, recheckMs: deps.remoteRecheckMs });

    app.get('/api/stores', async () => {
      const rows = db
        .prepare(
          'SELECT id, enabled, state, state_reason, state_since, account_name, session_checked_at FROM stores',
        )
        .all() as Array<{
        id: string;
        enabled: number;
        state: string;
        state_reason: string | null;
        state_since: number | null;
        account_name: string | null;
        session_checked_at: number | null;
      }>;
      const open = deps.browser.current();
      const claiming = deps.browser.claiming();
      const work = claimer?.active() ?? null;
      return STORE_IDS.map((id) => {
        const row = rows.find((entry) => entry.id === id);
        return {
          id,
          enabled: row?.enabled === 1,
          state: row?.state ?? 'unknown',
          stateReason: row?.state_reason ?? null,
          stateSince: row?.state_since ?? null,
          accountName: row?.account_name ?? null,
          sessionCheckedAt: row?.session_checked_at ?? null,
          browserOpen: open === id,
          claiming: claiming === id,
          /** A captcha in the claim waiting for the person: for which game, and until when. */
          captcha:
            work?.store === id && work.captchaUntil !== null
              ? { title: work.title, until: work.captchaUntil }
              : null,
        };
      });
    });

    app.post('/api/stores/:id/login', async (request, reply) => {
      const { id } = request.params as { id: string };
      if (!isStoreId(id)) return fail(reply, 404, 'unknown_store', 'There is no store with that name.');
      try {
        await deps.browser.open(id, LOGIN_URLS[id]);
      } catch (error) {
        if (error instanceof BrowserBusyError) {
          return fail(reply, 409, 'browser_busy', error.message, { busy: error.store });
        }
        request.log.error({ err: error }, 'The browser did not start');
        return fail(
          reply,
          502,
          'browser_failed',
          'The browser could not be opened. The log has the details.',
        );
      }
      return { ok: true };
    });

    app.post('/api/stores/:id/logout', async (request, reply) => {
      const { id } = request.params as { id: string };
      if (!isStoreId(id)) return fail(reply, 404, 'unknown_store', 'There is no store with that name.');
      if (rounds.running()) {
        return fail(reply, 409, 'round_running', 'A round is running: try again when it ends.', {
          running: true,
        });
      }
      try {
        deps.browser.forget(id);
      } catch (error) {
        if (error instanceof BrowserBusyError) {
          return fail(reply, 409, 'browser_busy', error.message, { busy: error.store });
        }
        throw error;
      }
      forgetSession(db, id, now());
      request.log.info(`Signed out of ${id}: its browser profile was deleted.`);
      return { ok: true };
    });

    app.post('/api/remote/close', async () => {
      const store = deps.browser.current();
      await deps.browser.close();
      // After the person signs in or passes a check, the store shows its new state at once.
      if (claimer && store && (CLAIM_STORES as readonly string[]).includes(store) && !rounds.running()) {
        void claimer.checkSession(store as ClaimStore);
      }
      return { ok: true };
    });

    app.get('/api/burrow', async () => readBurrow(db, rounds, now(), claimer));

    app.post('/api/rounds', async (_request, reply) => {
      const id = rounds.start('manual');
      if (id === null) {
        return fail(reply, 409, 'round_running', 'A round is already running.', { running: true });
      }
      return reply.code(202).send({ id });
    });

    app.get('/api/settings', async () => readSettings(db));

    app.put('/api/settings', async (request, reply) => {
      try {
        const saved = writeSettings(db, request.body);
        rounds.reschedule();
        return saved;
      } catch (error) {
        if (error instanceof SettingsError) {
          return fail(reply, 400, 'invalid_settings', error.message, { field: error.field });
        }
        throw error;
      }
    });
  });

  app.addHook('onReady', async () => {
    if (!hasPassword(db)) app.log.warn('Panel has no password yet: open it and create one.');
    if (deps.autoRounds !== false) rounds.begin();
  });

  app.addHook('onClose', async () => {
    await rounds.stop();
  });

  return app;
}
