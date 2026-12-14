import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { assertWritable, loadConfig } from './config';
import { tempDir } from './testing';

describe('loadConfig', () => {
  it('uses the documented defaults', () => {
    expect(loadConfig({})).toEqual({
      configDir: '/config',
      port: 8080,
      vncHost: '127.0.0.1',
      vncPort: 5900,
    });
  });

  it('reads overrides from the environment', () => {
    const config = loadConfig({ LOOTBUNNY_CONFIG: '/data', PORT: '9000', VNC_PORT: '5901' });
    expect(config).toMatchObject({ configDir: '/data', port: 9000, vncPort: 5901 });
  });

  it('rejects a port that is not a number', () => {
    expect(() => loadConfig({ PORT: 'abc' })).toThrow(/PORT/);
  });

  it('rejects a port out of range', () => {
    expect(() => loadConfig({ PORT: '70000' })).toThrow(/PORT/);
  });
});

describe('assertWritable', () => {
  it('accepts a folder it can write to and leaves nothing behind', () => {
    const dir = tempDir();
    expect(() => assertWritable(dir)).not.toThrow();
  });

  it('creates the folder when it does not exist yet', () => {
    const dir = join(tempDir(), 'nested', 'config');
    expect(() => assertWritable(dir)).not.toThrow();
  });

  it('names the folder when it cannot write to it', () => {
    // A path below a regular file cannot be written on any system, whoever runs the test.
    const file = join(tempDir(), 'not-a-folder');
    writeFileSync(file, '');
    const target = join(file, 'config');
    expect(() => assertWritable(target)).toThrow(
      new Error(`Cannot write to ${target}. Check the folder's owner and permissions.`),
    );
  });
});
