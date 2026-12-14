import { once } from 'node:events';
import { type AddressInfo, type Server, type Socket, createServer } from 'node:net';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import WebSocket from 'ws';
import { buildApp } from './app';
import { openDb } from './db';
import { cookieFrom, idleBrowser, tempDir } from './testing';

const closers: Array<() => Promise<unknown> | unknown> = [];
afterEach(async () => {
  for (const close of closers.splice(0).reverse()) await close();
});

/** A stand-in for the VNC server: sends back whatever it receives. */
async function echoServer() {
  const sockets: Socket[] = [];
  const server: Server = createServer((socket) => {
    sockets.push(socket);
    socket.on('error', () => {});
    socket.on('data', (chunk) => socket.write(chunk));
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  closers.push(() => {
    for (const socket of sockets) socket.destroy();
    server.close();
  });
  return { port: (server.address() as AddressInfo).port, sockets, server };
}

async function freePort(): Promise<number> {
  const server = createServer();
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const { port } = server.address() as AddressInfo;
  server.close();
  await once(server, 'close');
  return port;
}

async function harness(vncPort: number) {
  const dir = tempDir();
  const db = openDb(join(dir, 'lootbunny.db'));
  const clock = { now: new Date('2026-12-14T12:00:00Z') };
  const app = buildApp({
    autoRounds: false,
    db,
    config: { configDir: dir, port: 0, vncHost: '127.0.0.1', vncPort },
    browser: idleBrowser(),
    now: () => clock.now,
    logStream: { write: () => {} },
    remoteRecheckMs: 25,
  });
  await app.listen({ port: 0, host: '127.0.0.1' });
  closers.push(() => app.close());
  const setup = await app.inject({
    method: 'POST',
    url: '/api/auth/setup',
    payload: { password: 'correct horse battery' },
  });
  const cookie = cookieFrom(setup);
  const url = `ws://127.0.0.1:${(app.server.address() as AddressInfo).port}/api/remote/ws`;
  const connect = (headers: Record<string, string> = { cookie: `lb_session=${cookie}` }) => {
    const socket = new WebSocket(url, { headers });
    closers.push(() => socket.terminate());
    return socket;
  };
  return { app, clock, connect, url };
}

function rejection(socket: WebSocket): Promise<number | undefined> {
  return new Promise((resolve, reject) => {
    socket.on('unexpected-response', (request, response) => {
      resolve(response.statusCode);
      // Listening to this event makes us responsible for dropping the refused request.
      request.destroy();
    });
    socket.on('open', () => reject(new Error('The connection was accepted.')));
    socket.on('error', () => {});
  });
}

function closeCode(socket: WebSocket): Promise<number> {
  return new Promise((resolve) => socket.on('close', (code) => resolve(code)));
}

describe('remote screen bridge', () => {
  it('refuses a connection without a session, before any upgrade', async () => {
    const vnc = await echoServer();
    const { connect } = await harness(vnc.port);
    expect(await rejection(connect({}))).toBe(401);
    expect(await rejection(connect({ cookie: 'lb_session=made-up' }))).toBe(401);
    expect(vnc.sockets).toHaveLength(0);
  });

  it('refuses a connection opened by a page from another origin', async () => {
    const vnc = await echoServer();
    const { connect, app } = await harness(vnc.port);
    const setup = await app.inject({
      method: 'POST',
      url: '/api/auth/login',
      payload: { password: 'correct horse battery' },
    });
    const socket = connect({ cookie: `lb_session=${cookieFrom(setup)}`, origin: 'http://127.0.0.1:3000' });
    expect(await rejection(socket)).toBe(403);
  });

  it('carries bytes both ways, unchanged', async () => {
    const vnc = await echoServer();
    const { connect } = await harness(vnc.port);
    const socket = connect();
    const sent = Buffer.from([0, 1, 2, 250, 251, 252, 253, 254, 255]);
    // Sent before the bridge reaches the VNC server: it must not be lost.
    socket.on('open', () => socket.send(sent));
    const [received, isBinary] = (await once(socket, 'message')) as [Buffer, boolean];
    expect(isBinary).toBe(true);
    expect(Buffer.from(received).equals(sent)).toBe(true);
  });

  it('closes the VNC connection when the panel leaves', async () => {
    const vnc = await echoServer();
    const { connect } = await harness(vnc.port);
    const socket = connect();
    socket.on('open', () => socket.send('x'));
    await once(socket, 'message');
    const tcp = vnc.sockets[0];
    if (!tcp) throw new Error('The bridge never reached the VNC server.');
    socket.close();
    await once(tcp, 'close');
    expect(tcp.destroyed).toBe(true);
  });

  it('closes the panel connection when the VNC server goes away', async () => {
    const vnc = await echoServer();
    const { connect } = await harness(vnc.port);
    const socket = connect();
    socket.on('open', () => socket.send('x'));
    await once(socket, 'message');
    const closed = closeCode(socket);
    vnc.sockets[0]?.destroy();
    expect(await closed).toBe(1000);
  });

  it('closes with 4401 when the session expires while it is open', async () => {
    const vnc = await echoServer();
    const { connect, clock } = await harness(vnc.port);
    const socket = connect();
    socket.on('open', () => socket.send('x'));
    await once(socket, 'message');
    const closed = closeCode(socket);
    clock.now = new Date(clock.now.getTime() + 31 * 24 * 60 * 60 * 1000);
    expect(await closed).toBe(4401);
    const tcp = vnc.sockets[0];
    if (tcp && !tcp.destroyed) await once(tcp, 'close');
    expect(tcp?.destroyed).toBe(true);
  });

  it('closes with 1011 when the screen is not there', async () => {
    const { connect } = await harness(await freePort());
    expect(await closeCode(connect())).toBe(1011);
  });
});
