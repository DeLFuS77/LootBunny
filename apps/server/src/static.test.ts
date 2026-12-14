import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { buildApp } from './app';
import { openDb } from './db';
import { idleBrowser, tempDir } from './testing';

function harness(withPanel: boolean) {
  const dir = tempDir();
  const webRoot = join(dir, 'web');
  mkdirSync(join(webRoot, 'assets'), { recursive: true });
  writeFileSync(join(webRoot, 'index.html'), '<!doctype html><title>LootBunny</title>');
  writeFileSync(join(webRoot, 'assets', 'app.js'), 'console.log(1)');
  return buildApp({
    autoRounds: false,
    db: openDb(join(dir, 'lootbunny.db')),
    config: { configDir: dir, port: 0, vncHost: '127.0.0.1', vncPort: 1 },
    browser: idleBrowser(),
    logStream: { write: () => {} },
    webRoot: withPanel ? webRoot : undefined,
  });
}

describe('panel files', () => {
  it('serves the panel at the root and its assets', async () => {
    const app = harness(true);
    const root = await app.inject({ method: 'GET', url: '/' });
    expect(root.statusCode).toBe(200);
    expect(root.body).toContain('<title>LootBunny</title>');
    expect((await app.inject({ method: 'GET', url: '/assets/app.js' })).body).toBe('console.log(1)');
  });

  it('answers any other page address with the panel', async () => {
    const app = harness(true);
    const response = await app.inject({ method: 'GET', url: '/settings' });
    expect(response.statusCode).toBe(200);
    expect(response.headers['content-type']).toContain('text/html');
  });

  it('keeps unknown API addresses as errors, not as the panel', async () => {
    const app = harness(true);
    const response = await app.inject({ method: 'GET', url: '/api/health/nope' });
    expect(response.statusCode).toBe(401);
    expect(response.headers['content-type']).toContain('application/json');
  });

  it('answers 404 when there is no built panel', async () => {
    expect((await harness(false).inject({ method: 'GET', url: '/' })).statusCode).toBe(404);
  });
});
