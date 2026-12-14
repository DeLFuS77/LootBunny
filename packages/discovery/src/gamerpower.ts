import type { StoreId } from '@lootbunny/core';
import { parseMoney } from './money';
import { asRecord, asString, normaliseTitle } from './read';
import type { Price } from './types';

/**
 * GamerPower's list of game giveaways: no key, at most 10 requests a second, and its terms ask for a
 * visible link to gamerpower.com wherever its data is shown. LootBunny asks once per round.
 */
export const GAMERPOWER_URL = 'https://www.gamerpower.com/api/giveaways?type=game';

export interface GamerPowerEntry {
  title: string;
  platforms: string[];
  worth: Price | null;
}

const PLATFORM: Partial<Record<StoreId, string>> = {
  epic: 'Epic Games Store',
  steam: 'Steam',
  gog: 'GOG',
};

/** "Zi (Epic Games) Giveaway", "Dwarven Realms (Steam) Key Giveaway" → the game's own title. */
function gameTitle(text: string): string {
  return text
    .replace(/\s*\([^)]*\)\s*(?:key\s+)?giveaway\s*$/i, '')
    .replace(/\s+(?:key\s+)?giveaway\s*$/i, '')
    .trim();
}

export function parseGamerPower(json: unknown): GamerPowerEntry[] {
  if (!Array.isArray(json)) return [];
  const entries: GamerPowerEntry[] = [];
  for (const raw of json.map(asRecord)) {
    const title = asString(raw?.title);
    if (!raw || !title || (raw.status !== undefined && raw.status !== 'Active')) continue;
    const money = parseMoney(asString(raw.worth) ?? '');
    entries.push({
      title: gameTitle(title),
      platforms: (asString(raw.platforms) ?? '').split(',').map((platform) => platform.trim()),
      worth: money ? { ...money, source: 'gamerpower' } : null,
    });
  }
  return entries;
}

/** GamerPower's worth for this game in this store, only on an exact (normalised) title match. */
export function findWorth(entries: GamerPowerEntry[], store: StoreId, title: string): Price | null {
  const platform = PLATFORM[store];
  if (!platform) return null;
  const wanted = normaliseTitle(title);
  const match = entries.find(
    (entry) => entry.platforms.includes(platform) && normaliseTitle(entry.title) === wanted,
  );
  return match?.worth ?? null;
}
