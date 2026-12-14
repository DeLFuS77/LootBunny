import { STORE_IDS, type StoreId } from '@lootbunny/core';
import { z } from 'zod';
import type { Db } from './db';

const SETTINGS_KEY = 'app.settings';

const StoresSchema = z.strictObject({
  epic: z.boolean(),
  steam: z.boolean(),
  gog: z.boolean(),
  prime: z.boolean(),
} satisfies Record<StoreId, z.ZodBoolean>);

const ScheduleFields = z.strictObject({
  mode: z.enum(['interval', 'times']),
  hours: z.union([z.literal(6), z.literal(12), z.literal(24)]),
  times: z
    .array(z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, 'Times are written as HH:MM, from 00:00 to 23:59.'))
    .max(24)
    .transform((times) => [...new Set(times)].sort()),
});

const OtherFields = {
  steamMinReview: z.number().int().min(0).max(100),
  country: z.string().regex(/^[A-Z]{2}$/, 'The country is a two-letter code, like ES.'),
  notifyOnClaim: z.boolean(),
  sessionDays: z.union([z.literal(1), z.literal(7), z.literal(30)]),
  language: z.enum(['en', 'es']),
};

export const SettingsSchema = z.strictObject({
  stores: StoresSchema,
  schedule: ScheduleFields.refine((schedule) => schedule.mode !== 'times' || schedule.times.length > 0, {
    path: ['times'],
    message: 'Fixed times need at least one time.',
  }),
  ...OtherFields,
});

const PatchSchema = z
  .strictObject({
    stores: StoresSchema.partial(),
    schedule: ScheduleFields.partial(),
    ...OtherFields,
  })
  .partial();

export type Settings = z.infer<typeof SettingsSchema>;

export const DEFAULT_SETTINGS: Settings = {
  stores: { epic: true, steam: true, gog: true, prime: true },
  schedule: { mode: 'interval', hours: 12, times: [] },
  steamMinReview: 0,
  country: 'ES',
  notifyOnClaim: true,
  sessionDays: 30,
  language: 'en',
};

/** A rejected change, with the field at fault so the panel can point at it. */
export class SettingsError extends Error {
  constructor(
    message: string,
    readonly field: string,
  ) {
    super(message);
    this.name = 'SettingsError';
  }
}

function toSettingsError(error: z.ZodError): SettingsError {
  const issue = error.issues[0];
  const field = issue ? issue.path.join('.') : '';
  return new SettingsError(issue?.message ?? 'These settings are not valid.', field);
}

/** Which stores are on lives in the stores table, so there is one place to ask. */
function readStoreSwitches(db: Db): Settings['stores'] {
  const rows = db.prepare('SELECT id, enabled FROM stores').all() as Array<{ id: string; enabled: number }>;
  const stores = { ...DEFAULT_SETTINGS.stores };
  for (const id of STORE_IDS) {
    const row = rows.find((entry) => entry.id === id);
    if (row) stores[id] = row.enabled === 1;
  }
  return stores;
}

export function readSettings(db: Db): Settings {
  const row = db.prepare('SELECT value FROM settings WHERE key = ?').get(SETTINGS_KEY) as
    | { value: string }
    | undefined;
  const stores = readStoreSwitches(db);
  if (row) {
    try {
      const stored = JSON.parse(row.value) as Partial<Settings>;
      const parsed = SettingsSchema.safeParse({
        ...DEFAULT_SETTINGS,
        ...stored,
        schedule: { ...DEFAULT_SETTINGS.schedule, ...stored.schedule },
        stores,
      });
      if (parsed.success) return parsed.data;
    } catch {
      // Damaged value: fall through to the defaults rather than refuse to start.
    }
  }
  return { ...DEFAULT_SETTINGS, schedule: { ...DEFAULT_SETTINGS.schedule }, stores };
}

/** Applies a partial change. Throws SettingsError, and changes nothing, when it is not valid. */
export function writeSettings(db: Db, patch: unknown): Settings {
  const parsedPatch = PatchSchema.safeParse(patch);
  if (!parsedPatch.success) throw toSettingsError(parsedPatch.error);

  const current = readSettings(db);
  const merged = SettingsSchema.safeParse({
    ...current,
    ...parsedPatch.data,
    stores: { ...current.stores, ...parsedPatch.data.stores },
    schedule: { ...current.schedule, ...parsedPatch.data.schedule },
  });
  if (!merged.success) throw toSettingsError(merged.error);

  const { stores, ...rest } = merged.data;
  const setEnabled = db.prepare('UPDATE stores SET enabled = ? WHERE id = ?');
  db.transaction(() => {
    db.prepare('INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT (key) DO UPDATE SET value = excluded.value').run(
      SETTINGS_KEY,
      JSON.stringify(rest),
    );
    for (const id of STORE_IDS) setEnabled.run(stores[id] ? 1 : 0, id);
  })();
  return merged.data;
}
