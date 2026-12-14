# Saved store responses

Answers the store readers are tested against. Each file name ends with the date it was fetched.

- **Real:** saved as the store sent it, at most trimmed to the part the reader looks at.
- **Constructed:** files whose name ends in `-constructed`. Built by hand from a real answer, because on
  the day of fetching that store had nothing free. They show the shape a free offer is expected to take;
  the live check (`npm run live`) is what tells whether the store still answers that way.

| File | Kind | Source |
|---|---|---|
| `epic-free-games-2026-12-14.json` | real | `store-site-backend-static-ipv4.ak.epicgames.com/freeGamesPromotions?locale=en-US&country=ES&allowCountries=ES` |
