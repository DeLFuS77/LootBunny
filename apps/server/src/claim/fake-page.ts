import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { StorePage } from './driver';

/** A saved page from this folder's fixtures. */
export const page = (name: string) => readFileSync(join(import.meta.dirname, 'fixtures', name), 'utf8');

type Screen = { url?: string; html: string };
type Handler = (...args: never[]) => unknown;

/**
 * A browser page for tests: each address shows a saved page (or a list of them, one per visit),
 * and functions run "in the page" answer from handlers named after them.
 */
export class FakePage implements StorePage {
  visits: string[] = [];
  /** How many times press() clicked something. */
  presses = 0;
  calls: Array<{ name: string; args: unknown[] }> = [];
  private here: Screen = { url: 'about:blank', html: '' };
  private shown = new Map<string, number>();

  constructor(
    private readonly screens: Record<string, Screen | Screen[]>,
    private readonly handlers: Record<string, Handler> = {},
  ) {}

  /** What the page shows next without a visit, as after a click that reloads it. */
  show(screen: Screen): void {
    this.here = screen;
  }

  async goto(url: string): Promise<void> {
    this.visits.push(url);
    const entry = this.screens[url];
    if (!entry) throw new Error(`No saved page for ${url}`);
    const list = Array.isArray(entry) ? entry : [entry];
    const index = this.shown.get(url) ?? 0;
    this.shown.set(url, index + 1);
    const screen = list[Math.min(index, list.length - 1)]!;
    this.here = { url: screen.url ?? url, html: screen.html };
  }

  async url(): Promise<string> {
    return this.here.url ?? 'about:blank';
  }

  async html(): Promise<string> {
    return this.here.html;
  }

  /** Answers from a "press" handler when there is one, else clicks as if something were marked. */
  async press(): Promise<boolean> {
    const handler = this.handlers.press as (() => boolean | Promise<boolean>) | undefined;
    const pressed = handler ? await handler() : true;
    if (pressed) this.presses += 1;
    return pressed;
  }

  async evaluate<T, A extends unknown[]>(fn: (...args: A) => T | Promise<T>, ...args: A): Promise<T> {
    this.calls.push({ name: fn.name, args });
    const handler = this.handlers[fn.name];
    if (!handler) throw new Error(`The test page has no answer for ${fn.name}`);
    return (await (handler as (...a: unknown[]) => unknown)(...args)) as T;
  }
}
