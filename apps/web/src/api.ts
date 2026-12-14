import type { StoreId } from '@lootbunny/core';

export type Lang = 'en' | 'es';

export interface Settings {
  stores: Record<StoreId, boolean>;
  schedule: { mode: 'interval' | 'times'; hours: 6 | 12 | 24; times: string[] };
  steamMinReview: number;
  country: string;
  notifyOnClaim: boolean;
  sessionDays: 1 | 7 | 30;
  language: Lang;
}

export type SettingsPatch = {
  [K in keyof Settings]?: Settings[K] extends object ? Partial<Settings[K]> : Settings[K];
};

export type StoreState = 'ok' | 'needs_you' | 'error' | 'unknown';

export interface StoreRow {
  id: StoreId;
  enabled: boolean;
  state: StoreState;
  /** Why the store shows its state: 'reading', or a session reason such as 'signed_out'. */
  stateReason: string | null;
  stateSince: number | null;
  accountName: string | null;
  sessionCheckedAt: number | null;
  browserOpen: boolean;
  /** LootBunny is claiming in this store right now. */
  claiming: boolean;
  /** A captcha in the claim waits for the person: for which game, and until when. */
  captcha?: { title: string | null; until: number } | null;
}

export interface Price {
  /** Minor units (cents). */
  amount: number;
  currency: string;
  source: 'store' | 'gamerpower';
}

export interface Offer {
  id: number;
  store: StoreId;
  storeOfferId: string;
  title: string;
  url: string | null;
  coverUrl: string | null;
  kind: 'game' | 'addon';
  startsAt: number | null;
  endsAt: number | null;
  price: Price | null;
  reviewPercent: number | null;
  firstSeenAt: number;
  /** The last claim result, or null when none was tried yet. */
  claim?: Claim | null;
}

export type ClaimResult = 'claimed' | 'owned' | 'failed' | 'skipped';

export interface Claim {
  result: ClaimResult;
  reason: string | null;
  at: number;
}

export type LastCheck = 'ok' | 'changed' | 'unreachable' | 'needs_browser';

export interface BurrowStore {
  id: StoreId;
  enabled: boolean;
  state: StoreState;
  stateSince: number | null;
  lastCheckedAt: number | null;
  lastCheck: LastCheck | null;
  stateReason?: string | null;
  accountName?: string | null;
  sessionCheckedAt?: number | null;
}

export interface BurrowEvent {
  id: number;
  at: number;
  kind: string;
  store: StoreId | null;
  data: Record<string, unknown>;
}

export interface Burrow {
  offers: Offer[];
  stores: BurrowStore[];
  events: BurrowEvent[];
  nextRunAt: number;
  lastRunAt: number | null;
  running: boolean;
  /** The store LootBunny is claiming in right now, the game, and until when a captcha waits. */
  claiming?: { store: StoreId; title: string | null; captchaUntil?: number | null } | null;
  steamMinReview?: number;
}

export interface AuthState {
  setup: boolean;
  authenticated: boolean;
}

/** An answer from the server that was not a success. `code` is the server's error name. */
export class ApiError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    message: string,
    readonly body: Record<string, unknown>,
  ) {
    super(message);
    this.name = 'ApiError';
  }
}

let onUnauthenticated: () => void = () => {};

/** Called whenever the server says the session is gone, so the panel can go back to sign-in. */
export function setUnauthenticatedHandler(handler: () => void): void {
  onUnauthenticated = handler;
}

export function notifyUnauthenticated(): void {
  onUnauthenticated();
}

async function request<T>(method: string, path: string, body?: unknown): Promise<T> {
  const response = await fetch(path, {
    method,
    credentials: 'same-origin',
    headers: body === undefined ? undefined : { 'content-type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const data = (await response.json().catch(() => ({}))) as Record<string, unknown>;
  if (!response.ok) {
    // A wrong password is also a 401, but it is not a lost session.
    if (response.status === 401 && !path.startsWith('/api/auth/')) onUnauthenticated();
    throw new ApiError(
      response.status,
      typeof data.error === 'string' ? data.error : 'unknown',
      typeof data.message === 'string' ? data.message : `HTTP ${response.status}`,
      data,
    );
  }
  return data as T;
}

export const api = {
  state: () => request<AuthState>('GET', '/api/auth/state'),
  setup: (password: string) => request<{ ok: true }>('POST', '/api/auth/setup', { password }),
  login: (password: string) => request<{ ok: true }>('POST', '/api/auth/login', { password }),
  logout: () => request<{ ok: true }>('POST', '/api/auth/logout'),
  settings: () => request<Settings>('GET', '/api/settings'),
  saveSettings: (patch: SettingsPatch) => request<Settings>('PUT', '/api/settings', patch),
  stores: () => request<StoreRow[]>('GET', '/api/stores'),
  openStore: (id: StoreId) => request<{ ok: true }>('POST', `/api/stores/${id}/login`),
  logoutStore: (id: StoreId) => request<{ ok: true }>('POST', `/api/stores/${id}/logout`),
  closeRemote: () => request<{ ok: true }>('POST', '/api/remote/close'),
  burrow: () => request<Burrow>('GET', '/api/burrow'),
  startRound: () => request<{ id: number }>('POST', '/api/rounds'),
};
