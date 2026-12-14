# Store answers for the discovery tests

Every file here is built by hand for the tests (its name ends in `-constructed`). Each one holds only
the fields and markup the store readers look at, in the shape the store answers with, filled with
fictional games, ids and prices. None of them is a saved store answer; the live check
(`npm run live`) is what tells whether the stores still answer in this shape.

| File | What it stands for |
|---|---|
| `epic-free-games-constructed.json` | Epic's `freeGamesPromotions` answer: one game free this week (price 0, cover image) and one only announced for later. |
| `steam-search-empty-constructed.json` | Steam's search for games free right now, with nothing free (`total_count` 0). |
| `steam-search-paid-constructed.json` | The same search with three partly discounted rows (two apps and a bundle), none free. |
| `steam-search-free-constructed.json` | The same search with two free rows: an app and a package (`sub/`) with its capsule image, an `&amp;` in its title and a review score. |
| `steam-appdetails-constructed.json` | Steam's `appdetails` price overview for the free app above. |
| `gog-home-constructed.html` | GOG's front page, only its `gogcom-store-state` block, with no giveaway. |
| `gog-home-giveaway-constructed.html` | The same page with a `GIVEAWAY_SECTION` and its product. |
| `gog-catalog-constructed.json` | GOG's catalog search: one discounted product with its base price and one without a price. |
| `gamerpower-constructed.json` | GamerPower's game giveaways: Epic, Steam (a key giveaway), itch.io, mobile (worth `N/A`) and one that has expired. |
