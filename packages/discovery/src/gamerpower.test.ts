import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { GAMERPOWER_URL, findWorth, parseGamerPower } from './gamerpower';

const entries = parseGamerPower(
  JSON.parse(readFileSync(new URL('../fixtures/gamerpower-constructed.json', import.meta.url), 'utf8')),
);

describe('GamerPower', () => {
  it('asks once for every game giveaway', () => {
    expect(GAMERPOWER_URL).toBe('https://www.gamerpower.com/api/giveaways?type=game');
  });

  it('reads the list', () => {
    expect(entries.length).toBe(6);
    expect(entries).toContainEqual({
      title: 'Copperleaf Chronicles Deluxe Edition',
      platforms: ['PC', 'Epic Games Store'],
      worth: { amount: 3999, currency: 'USD', source: 'gamerpower' },
    });
  });

  it('finds the worth of a game in the same store with the same title', () => {
    expect(findWorth(entries, 'epic', 'Copperleaf Chronicles Deluxe Edition')).toEqual({
      amount: 3999,
      currency: 'USD',
      source: 'gamerpower',
    });
    expect(findWorth(entries, 'epic', 'COPPERLEAF CHRONICLES – Deluxe Edition')).not.toBeNull();
  });

  it('does not take a price from another store or a similar title', () => {
    expect(findWorth(entries, 'steam', 'Copperleaf Chronicles Deluxe Edition')).toBeNull();
    expect(findWorth(entries, 'epic', 'Fen 2')).toBeNull();
    expect(findWorth(entries, 'epic', 'Copperleaf Chronicles')).toBeNull();
  });

  it('gives no price for a worth it cannot read', () => {
    const list = parseGamerPower([
      { title: 'Nameless (Steam) Giveaway', worth: 'N/A', platforms: 'PC, Steam', status: 'Active' },
    ]);
    expect(findWorth(list, 'steam', 'Nameless')).toBeNull();
  });

  it('skips giveaways that are no longer active and answers that are not a list', () => {
    expect(
      parseGamerPower([{ title: 'Old (GOG) Giveaway', worth: '$5', platforms: 'GOG', status: 'Expired' }]),
    ).toEqual([]);
    expect(parseGamerPower({ status: 0 })).toEqual([]);
  });
});
