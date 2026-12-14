import { connect } from 'node:net';
import type { FastifyInstance } from 'fastify';
import { SESSION_COOKIE, isSessionValid } from './auth';
import type { Config } from './config';
import type { Db } from './db';

export const CLOSE_SESSION_EXPIRED = 4401;
const CLOSE_NORMAL = 1000;
const CLOSE_SCREEN_UNAVAILABLE = 1011;
/** Stop reading from the screen while this much is still waiting to reach a slow panel. */
const HIGH_WATER_BYTES = 4 * 1024 * 1024;

export interface RemoteDeps {
  db: Db;
  config: Pick<Config, 'vncHost' | 'vncPort'>;
  now: () => Date;
  /** How often an open bridge checks that its session is still valid. */
  recheckMs?: number;
}

/**
 * The remote screen has no port of its own: this route carries the VNC bytes over a WebSocket.
 * The session guard in app.ts runs before the upgrade, so a visitor without a session gets a
 * plain 401 and never reaches the screen. The WebSocket plugin must already be registered.
 */
export function registerRemote(app: FastifyInstance, deps: RemoteDeps): void {
  const recheckMs = deps.recheckMs ?? 60_000;

  app.get('/api/remote/ws', { websocket: true }, (socket, request) => {
    const token = request.cookies[SESSION_COOKIE];
    const vnc = connect({ host: deps.config.vncHost, port: deps.config.vncPort });
    let vncOpen = false;
    const waiting: Buffer[] = [];

    const recheck = setInterval(() => {
      if (!isSessionValid(deps.db, token, deps.now())) {
        socket.close(CLOSE_SESSION_EXPIRED, 'Session expired');
      }
    }, recheckMs);

    vnc.on('connect', () => {
      vncOpen = true;
      for (const chunk of waiting.splice(0)) vnc.write(chunk);
    });

    vnc.on('data', (chunk) => {
      socket.send(chunk, { binary: true }, () => {
        if (vnc.isPaused() && socket.bufferedAmount < HIGH_WATER_BYTES) vnc.resume();
      });
      if (socket.bufferedAmount >= HIGH_WATER_BYTES) vnc.pause();
    });

    vnc.on('error', (error) => {
      request.log.warn({ err: error.message }, 'Remote screen connection failed');
      socket.close(CLOSE_SCREEN_UNAVAILABLE, 'Remote screen unavailable');
    });

    vnc.on('close', () => {
      if (socket.readyState === socket.OPEN) socket.close(CLOSE_NORMAL);
    });

    socket.on('message', (data: Buffer | ArrayBuffer | Buffer[]) => {
      const chunk = Array.isArray(data) ? Buffer.concat(data) : Buffer.from(data as ArrayBuffer);
      if (vncOpen) vnc.write(chunk);
      else waiting.push(chunk);
    });

    socket.on('error', () => vnc.destroy());

    socket.on('close', () => {
      clearInterval(recheck);
      vnc.destroy();
    });
  });
}
