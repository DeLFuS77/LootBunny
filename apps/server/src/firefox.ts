import { spawn as nodeSpawn, type ChildProcess, type SpawnOptions } from 'node:child_process';
import { rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import type { LaunchedBrowser, Launcher, LaunchRequest } from './browser';

/**
 * Stores check who is at the keyboard. A browser started by an automation tool is turned away
 * (Epic's Cloudflare check loops, its login answers "Incorrect response"), while a plain Firefox
 * is let in. So the person signs in through a plain Firefox: no control channel, no flags.
 */
export const FIREFOX_PREFS: Record<string, boolean | string | number> = {
  'browser.shell.checkDefaultBrowser': false,
  'browser.aboutwelcome.enabled': false,
  'browser.startup.homepage_override.mstone': 'ignore',
  'startup.homepage_welcome_url': '',
  'browser.sessionstore.resume_from_crash': false,
  'browser.tabs.warnOnClose': false,
  'datareporting.policy.dataSubmissionEnabled': false,
  'datareporting.healthreport.uploadEnabled': false,
  'toolkit.telemetry.reportingpolicy.firstRun': false,
  'app.update.auto': false,
  'signon.rememberSignons': false,
  // The image has no speech service; without this Firefox shows a bar about it on every page.
  'media.webspeech.synth.enabled': false,
};

export type Spawn = (
  command: string,
  args: string[],
  options: SpawnOptions & { env: NodeJS.ProcessEnv },
) => ChildProcess;

export interface FirefoxOptions {
  spawn?: Spawn;
  /** How long Firefox must stay up to count as started. */
  startupMs?: number;
  /** How long a polite close may take before it is forced. */
  stopMs?: number;
}

/**
 * Firefox's arguments. A control port is only given when LootBunny claims; signing in never has one.
 * Firefox listens on it on the loopback interface only.
 */
export function firefoxArgs(profileDir: string, url: string, remotePort?: number): string[] {
  const control = remotePort === undefined ? [] : ['--remote-debugging-port', String(remotePort)];
  return ['--no-remote', '--profile', profileDir, '--width', '1280', '--height', '800', ...control, url];
}

function writePrefs(profileDir: string): void {
  const lines = Object.entries(FIREFOX_PREFS).map(
    ([name, value]) => `user_pref(${JSON.stringify(name)}, ${JSON.stringify(value)});`,
  );
  writeFileSync(join(profileDir, 'user.js'), `${lines.join('\n')}\n`);
}

/** Only one browser runs at a time, so a lock left in the profile is from one that crashed. */
function clearStaleLock(profileDir: string): void {
  for (const name of ['lock', '.parentlock']) rmSync(join(profileDir, name), { force: true });
}

export function launchFirefox(
  request: LaunchRequest,
  options: FirefoxOptions = {},
): Promise<LaunchedBrowser> {
  const { profileDir, url, onClosed, remotePort } = request;
  const spawn = options.spawn ?? (nodeSpawn as Spawn);
  const startupMs = options.startupMs ?? 2000;
  const stopMs = options.stopMs ?? 10_000;

  writePrefs(profileDir);
  clearStaleLock(profileDir);
  const child = spawn('firefox-esr', firefoxArgs(profileDir, url, remotePort), {
    env: { ...process.env },
    stdio: ['ignore', 'ignore', 'pipe'],
  });

  let said = '';
  child.stderr?.on('data', (chunk: Buffer) => {
    said = (said + chunk.toString()).slice(-2000);
  });
  const lastWords = () =>
    said
      .split('\n')
      .map((line) => line.trim())
      .filter((line) => line && !/dbus|a11y|glib|Sandbox:/i.test(line))
      .slice(-2)
      .join(' ');

  return new Promise<LaunchedBrowser>((resolve, reject) => {
    let started = false;
    let closing = false;
    const exited = new Promise<void>((done) => child.once('exit', () => done()));

    child.once('error', (error) => {
      if (!started) reject(new Error(`Firefox could not start: ${error.message}`));
    });
    child.once('exit', (code) => {
      if (!started) {
        reject(new Error(`Firefox quit while starting (code ${code}): ${lastWords() || 'no message'}`));
      } else if (!closing) {
        onClosed();
      }
    });
    child.once('spawn', () => {
      setTimeout(() => {
        if (child.exitCode !== null) return;
        started = true;
        resolve({
          async close() {
            if (child.exitCode !== null) return;
            closing = true;
            child.kill('SIGTERM');
            let timer: NodeJS.Timeout | undefined;
            const forced = new Promise<void>((done) => {
              timer = setTimeout(() => {
                if (child.exitCode === null) child.kill('SIGKILL');
                done();
              }, stopMs);
            });
            await Promise.race([exited, forced]);
            await exited;
            clearTimeout(timer);
          },
        });
      }, startupMs);
    });
  });
}

export const firefoxLauncher: Launcher = (request) => launchFirefox(request);
