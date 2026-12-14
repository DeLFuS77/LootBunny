import { EventEmitter } from 'node:events';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { FIREFOX_PREFS, firefoxArgs, launchFirefox, type Spawn } from './firefox';
import { tempDir } from './testing';

/** A stand-in for the Firefox process: it records signals and exits when told to. */
function fakeProcess() {
  const child = Object.assign(new EventEmitter(), {
    signals: [] as string[],
    exitCode: null as number | null,
    stderr: new EventEmitter(),
    kill(signal: string) {
      child.signals.push(signal);
      return true;
    },
    exit(code: number) {
      child.exitCode = code;
      child.emit('exit', code, null);
    },
  });
  return child;
}

function fakeSpawn(behaviour: 'starts' | 'fails' | 'dies' = 'starts') {
  const calls: Array<{ command: string; args: string[]; env: NodeJS.ProcessEnv }> = [];
  const children: Array<ReturnType<typeof fakeProcess>> = [];
  const spawn: Spawn = (command, args, options) => {
    calls.push({ command, args, env: options.env });
    const child = fakeProcess();
    children.push(child);
    setTimeout(() => {
      if (behaviour === 'fails') child.emit('error', new Error('spawn firefox-esr ENOENT'));
      else if (behaviour === 'dies') {
        child.stderr.emit('data', Buffer.from('Firefox is already running, but is not responding.\n'));
        child.exit(1);
      } else child.emit('spawn');
    }, 1);
    return child as never;
  };
  return { spawn, calls, children };
}

const quick = { startupMs: 20, stopMs: 20 };

describe('firefoxArgs', () => {
  it('opens the url in its own profile, sized to the remote screen, with no control channel', () => {
    const args = firefoxArgs('/config/browser/epic', 'https://example.test/login');
    expect(args).toEqual([
      '--no-remote',
      '--profile',
      '/config/browser/epic',
      '--width',
      '1280',
      '--height',
      '800',
      'https://example.test/login',
    ]);
    expect(args.join(' ')).not.toMatch(/remote-debugging|marionette/);
  });

  it('adds the control port, before the url, only when claiming', () => {
    const args = firefoxArgs('/config/browser/steam', 'https://example.test/', 9411);
    expect(args.slice(-3)).toEqual(['--remote-debugging-port', '9411', 'https://example.test/']);
    expect(args.join(' ')).not.toMatch(/marionette|headless/);
  });
});

describe('launchFirefox', () => {
  it('starts Firefox ESR on the url and writes the profile preferences first', async () => {
    const profileDir = tempDir();
    const fake = fakeSpawn();
    await launchFirefox(
      { profileDir, url: 'https://example.test/login', onClosed: () => {} },
      { spawn: fake.spawn, ...quick },
    );
    expect(fake.calls[0]?.command).toBe('firefox-esr');
    expect(fake.calls[0]?.args).toEqual(firefoxArgs(profileDir, 'https://example.test/login'));
    const prefs = readFileSync(join(profileDir, 'user.js'), 'utf8');
    for (const [name, value] of Object.entries(FIREFOX_PREFS)) {
      expect(prefs).toContain(`user_pref(${JSON.stringify(name)}, ${JSON.stringify(value)});`);
    }
  });

  it('passes the control port on when one is asked for', async () => {
    const profileDir = tempDir();
    const fake = fakeSpawn();
    await launchFirefox(
      { profileDir, url: 'https://example.test/', remotePort: 9411, onClosed: () => {} },
      { spawn: fake.spawn, ...quick },
    );
    expect(fake.calls[0]?.args).toEqual(firefoxArgs(profileDir, 'https://example.test/', 9411));
  });

  it('keeps no first-run pages, crash prompts or data reporting', () => {
    expect(FIREFOX_PREFS).toMatchObject({
      'browser.shell.checkDefaultBrowser': false,
      'browser.aboutwelcome.enabled': false,
      'browser.sessionstore.resume_from_crash': false,
      'datareporting.policy.dataSubmissionEnabled': false,
      'toolkit.telemetry.reportingpolicy.firstRun': false,
    });
  });

  it('clears a lock left by a browser that did not shut down', async () => {
    const profileDir = tempDir();
    writeFileSync(join(profileDir, '.parentlock'), '');
    writeFileSync(join(profileDir, 'lock'), '');
    await launchFirefox(
      { profileDir, url: 'https://example.test', onClosed: () => {} },
      { spawn: fakeSpawn().spawn, ...quick },
    );
    expect(existsSync(join(profileDir, '.parentlock'))).toBe(false);
    expect(existsSync(join(profileDir, 'lock'))).toBe(false);
  });

  it('fails with a readable message when Firefox cannot be started', async () => {
    const launch = launchFirefox(
      { profileDir: tempDir(), url: 'https://example.test', onClosed: () => {} },
      { spawn: fakeSpawn('fails').spawn, ...quick },
    );
    await expect(launch).rejects.toThrow('Firefox could not start: spawn firefox-esr ENOENT');
  });

  it('fails, with what Firefox said, when it quits right after starting', async () => {
    let closed = false;
    const launch = launchFirefox(
      { profileDir: tempDir(), url: 'https://example.test', onClosed: () => (closed = true) },
      { spawn: fakeSpawn('dies').spawn, ...quick },
    );
    await expect(launch).rejects.toThrow('Firefox quit while starting (code 1): Firefox is already running');
    expect(closed).toBe(false);
  });

  it('reports a window the person closed', async () => {
    const fake = fakeSpawn();
    let closed = 0;
    await launchFirefox(
      { profileDir: tempDir(), url: 'https://example.test', onClosed: () => (closed += 1) },
      { spawn: fake.spawn, ...quick },
    );
    fake.children[0]?.exit(0);
    expect(closed).toBe(1);
  });

  it('closes politely, and does not report its own close as the person closing it', async () => {
    const fake = fakeSpawn();
    let closed = 0;
    const browser = await launchFirefox(
      { profileDir: tempDir(), url: 'https://example.test', onClosed: () => (closed += 1) },
      { spawn: fake.spawn, ...quick },
    );
    const child = fake.children[0]!;
    const closing = browser.close();
    expect(child.signals).toEqual(['SIGTERM']);
    child.exit(0);
    await closing;
    expect(closed).toBe(0);
  });

  it('forces Firefox to stop when it ignores the polite request', async () => {
    const fake = fakeSpawn();
    const browser = await launchFirefox(
      { profileDir: tempDir(), url: 'https://example.test', onClosed: () => {} },
      { spawn: fake.spawn, ...quick },
    );
    const child = fake.children[0]!;
    const closing = browser.close();
    setTimeout(() => child.exit(137), 40);
    await closing;
    expect(child.signals).toEqual(['SIGTERM', 'SIGKILL']);
  });
});
