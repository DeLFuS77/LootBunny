# Saved store responses

Answers the store readers are tested against. Each file name ends with the date it was fetched.

- **Real:** saved as the store sent it, at most trimmed to the part the reader looks at.
- **Constructed:** files whose name ends in `-constructed`. Built by hand from a real answer, because on
  the day of fetching that store had nothing free. They show the shape a free offer is expected to take;
  the live check (`npm run live`) is what tells whether the store still answers that way.

| File | Kind | Source |
|---|---|---|
| `epic-free-games-2026-12-14.json` | real | `store-site-backend-static-ipv4.ak.epicgames.com/freeGamesPromotions?locale=en-US&country=ES&allowCountries=ES` |
| `steam-search-empty-2026-12-14.json` | real | `store.steampowered.com/search/results/?sort_by=Price_ASC&maxprice=free&category1=998&specials=1&ndl=1&cc=es&l=english&infinite=1` (nothing free that day) |
| `steam-search-paid-2026-12-14.json` | real, trimmed to 5 rows | the same search with `maxprice=5`: partly discounted games, none free |
| `steam-search-free-constructed.json` | constructed | two rows of the paid answer (an app and a package) changed to -100 % and a final price of 0 |
| `steam-appdetails-2026-12-14.json` | real | `store.steampowered.com/api/appdetails?appids=357070&cc=es&filters=price_overview` |
| `gog-home-2026-12-14.html` | real, trimmed | `www.gog.com/en/`: only the `gogcom-store-state` block, and in it only the `sections.*` entries (no giveaway that day) |
| `gog-home-giveaway-constructed.html` | constructed | the real page above with a `GIVEAWAY_SECTION` added, in the shape GOG used for its Dead Age 2 giveaway (30-11-2026) as recorded by spin311's Free Game Claimer tests |
| `gog-catalog-2026-12-14.json` | real | `catalog.gog.com/v1/catalog?limit=2&query=like:witcher&order=desc:score&productType=in:game,pack&countryCode=ES&locale=en-US&currencyCode=EUR` |
| `gamerpower-2026-12-14.json` | real | `www.gamerpower.com/api/giveaways?type=game` |
