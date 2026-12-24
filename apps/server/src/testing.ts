import type { StoreId } from '@lootbunny/core';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach } from 'vitest';
import type { StoreBrowser } from './browser';

const created: string[] = [];

afterEach(() => {
  for (const dir of created.splice(0)) {
    try {
      rmSync(dir, { recursive: true, force: true, maxRetries: 3 });
    } catch {
      // A file still held open on Windows is not worth failing a test for.
    }
  }
});

/** A fresh temporary folder, removed when the current test ends. */
export function tempDir(): string {
  const dir = mkdtempSync(join(tmpdir(), 'lootbunny-'));
  created.push(dir);
  return dir;
}

export function cookieFrom(response: { cookies: Array<{ name: string; value: string }> }): string {
  const cookie = response.cookies.find((entry) => entry.name === 'lb_session');
  if (!cookie) throw new Error('The response did not set the session cookie.');
  return cookie.value;
}

/** A browser that is never open, for tests that are not about it. */
export function idleBrowser(): StoreBrowser {
  return {
    open: async () => {},
    close: async () => {},
    current: (): StoreId | null => null,
    visit: async () => {},
    openForClaim: async () => {
      throw new Error('No browser in this test.');
    },
    claiming: (): StoreId | null => null,
    forget: () => {},
  };
}
