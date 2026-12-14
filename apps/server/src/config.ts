import { mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

export interface Config {
  configDir: string;
  port: number;
  vncHost: string;
  vncPort: number;
}

function readPort(env: NodeJS.ProcessEnv, name: string, fallback: number): number {
  const raw = env[name];
  if (raw === undefined || raw === '') return fallback;
  const port = Number(raw);
  if (!Number.isInteger(port) || port < 1 || port > 65535) {
    throw new Error(`${name} must be a port number between 1 and 65535, got "${raw}".`);
  }
  return port;
}

export function loadConfig(env: NodeJS.ProcessEnv): Config {
  return {
    configDir: env.LOOTBUNNY_CONFIG || '/config',
    port: readPort(env, 'PORT', 8080),
    vncHost: env.VNC_HOST || '127.0.0.1',
    vncPort: readPort(env, 'VNC_PORT', 5900),
  };
}

/**
 * Proves the config folder can be written by writing to it. Checking permission bits is not
 * enough: they mean nothing to root and little on network shares.
 */
export function assertWritable(configDir: string): void {
  const probe = join(configDir, `.write-test-${process.pid}`);
  try {
    mkdirSync(configDir, { recursive: true });
    writeFileSync(probe, '');
    rmSync(probe, { force: true });
  } catch {
    throw new Error(`Cannot write to ${configDir}. Check the folder's owner and permissions.`);
  }
}
