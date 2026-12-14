import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildApp } from './app';
import { BrowserManager } from './browser';
import { assertWritable, loadConfig } from './config';
import { openDb } from './db';
import { loadOrCreateKey } from './secrets';

function stop(message: string): never {
  console.error(message);
  process.exit(1);
}

let config;
try {
  config = loadConfig(process.env);
  assertWritable(config.configDir);
} catch (error) {
  stop((error as Error).message);
}

const db = openDb(join(config.configDir, 'lootbunny.db'));
loadOrCreateKey(config.configDir);
const browser = new BrowserManager({ configDir: config.configDir });

const bundled = fileURLToPath(new URL('../../web/dist', import.meta.url));
const webRoot = process.env.LOOTBUNNY_WEB ?? bundled;

const app = buildApp({
  db,
  config,
  browser,
  claiming: true,
  webRoot: existsSync(join(webRoot, 'index.html')) ? webRoot : undefined,
});

const shutdown = async (signal: string) => {
  app.log.info(`${signal} received, stopping.`);
  await browser.close().catch(() => {});
  await app.close().catch(() => {});
  db.close();
  process.exit(0);
};
process.on('SIGTERM', () => void shutdown('SIGTERM'));
process.on('SIGINT', () => void shutdown('SIGINT'));

await app.listen({ host: '0.0.0.0', port: config.port });
